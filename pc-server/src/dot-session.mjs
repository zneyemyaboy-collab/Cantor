import { createHash, randomBytes, randomInt, timingSafeEqual, verify } from "node:crypto";
import { phoneKey } from "./dot-trust.mjs";
import { dotKey, dotResumeProof } from "../public/dot-wire.js";

const states = new Set(["ready", "foreground", "draft", "dialog", "busy", "uncertain", "unavailable", "attachment", "changed", "local", "manual"]);
const stages = new Set(["rejected", "submitted", "confirmed", "replying", "answered", "uncertain"]);
const reasons = new Set(["preflight", "foreground", "local", "draft", "attachment", "dialog", "busy", "timeout",
  "edited", "newRow", "afterClick", "noEcho", "echoChanged", "replyChanged", "noReply"]);
const validId = id => typeof id === "string" && /^[a-f0-9]{32}$/.test(id);
const validText = text => typeof text === "string" && text.length <= 4000 && text.trim() &&
  !/[\x00-\x08\x0b-\x1f\x7f]/.test(text);
const codeMatches = (value, code) => typeof value === "string" && /^[0-9]{8}$/.test(value) &&
  code.length === 8 && timingSafeEqual(Buffer.from(value), Buffer.from(code));

// A single local native host belongs to one explicit Chrome document and one phone.
// Operations from mobile clients are never passed through as native/browser commands.
export function newDotSession({ id, instanceId, write, end, lookup, trust, now = Date.now, waitMs = 12000 }) {
  const key = dotKey();
  const start = now();
  const pairUntil = start + 180000;
  let permanent=!!trust?.saved;
  let pin = permanent ? "" : String(randomInt(100000000)).padStart(8, "0");
  let peer = null, attempts = 0, lastUse = start, closed = false;
  let device = permanent ? phoneKey(trust.saved.device) : null, rememberUntil = 0;
  const challenges = new Map(), denied = new Set();
  let rev = 1, state = "unavailable", lastSeen = start, lastSend = null;
  let messages = [], pending = null, wait = null, highest = 0;
  let presenceSeq = 0, liveUntil = 0;
  const used = new Set(), recentSequences = new Set();
  const publish = () => { rev++; wait?.(); };
  const snapshot = () => ({ rev, state, messages, lastSend });
  const isExpired = () => closed || (!permanent && (rememberUntil ? now() >= rememberUntil :
    now() >= start + 12 * 3600000 || (peer ? now() - lastUse >= 30 * 60000 : now() >= pairUntil)));
  const connected = () => ({ ...snapshot(), remembered: permanent || !!rememberUntil, resumable: !!device, permanent });
  function revoke(){
    if (permanent) trust.revoke();
    permanent=false;
  }

  // Reconnection requires the key enrolled with the original PIN. A previous
  // transport, even if it races a long poll, cannot keep using the new channel.
  function restore(data, pub, reply) {
    if (!device || peer===pub || isExpired()) return null;
    const at=now();
    for (const [k,v] of challenges) if (v.expires<=at) challenges.delete(k);
    if (data.op==="challenge") {
      if (challenges.size>=8 || challenges.has(pub)) return null;
      const challenge=randomBytes(32).toString("hex");
      challenges.set(pub,{challenge,expires:at+30000});
      return reply({challenge});
    }
    const ticket=challenges.get(pub);
    if (data.op!=="resume" || !ticket || typeof data.signature!=="string" ||
        !/^[A-Za-z0-9+/]{86}==$/.test(data.signature)) return null;
    challenges.delete(pub);
    const proof=dotResumeProof(id,instanceId,key.pub,pub,ticket.challenge);
    if (!verify("sha256",proof,{key:device,dsaEncoding:"ieee-p1363"},Buffer.from(data.signature,"base64"))) return null;
    if (liveUntil) write({kind:"mobile",until:0});
    challenges.clear();
    if (!peer) write({kind:"paired",permanent});
    peer=pub;
    highest=data.seq;
    recentSequences.clear();
    recentSequences.add(data.seq);
    presenceSeq=liveUntil=0;
    lastUse=at;
    publish();
    return reply(connected());
  }

  // Only the authenticated, replay-checked phone's open Dot view can create
  // this short lease. Never pass through a phone-supplied window, URL or action.
  function presence(data, visible) {
    if (data.seq <= presenceSeq) return;
    presenceSeq = data.seq;
    const current = now();
    if (!visible) {
      if (liveUntil) write({ kind: "mobile", until: 0 });
      liveUntil = 0;
      return;
    }
    const entering = current >= liveUntil || data.rev === -1;
    if (!entering && liveUntil - current > 12000) return;
    liveUntil = current + 18000;
    write({ kind: "mobile", until: liveUntil, entering });
  }

  function close() {
    if (closed) return;
    closed = true;
    wait?.();
    key.close();
    device = null;
    challenges.clear();
    denied.clear();
    messages = [];
    lastSend = pending = peer = null;
    pin = "";
    used.clear();
    recentSequences.clear();
  }
  function stop(reason) {
    if (closed) return;
    close();
    end(reason);
  }
  function tick() {
    if (isExpired()) return stop("expired");
    if (now() - lastSeen > 65000) return stop("lost");
    if (pending && now() > pending.until) {
      lastSend = { requestId: pending.id, stage: "uncertain", reason: "noEcho" };
      pending = null;
      state = "uncertain";
      publish();
    }
    if (now() - lastSeen > 30000 && state !== "unavailable") {
      state = "unavailable";
      publish();
    }
  }
  function fromBrowser(event) {
    if (closed) return;
    if (event?.kind==="revoke") {
      try { revoke(); } catch { return write({kind:"revokeFailed"}); }
      return stop("closed");
    }
    if (event?.kind === "bye") return stop("closed");
    if (event?.kind !== "view" || !states.has(event.state)) return;
    lastSeen = now();
    // An unrelated heartbeat cannot unlock a send whose outcome is unknown.
    const matches = peer && validId(event.requestId) && event.requestId === lastSend?.requestId;
    const unresolved = lastSend?.stage === "uncertain" &&
      !(matches && ["rejected", "confirmed", "replying", "answered"].includes(event.stage));
    const nextState = unresolved ? "uncertain" : event.state;
    let change = state !== nextState;
    state = nextState;
    if (matches && stages.has(event.stage) && lastSend.stage !== "rejected" &&
        !(unresolved && event.stage === "submitted")) {
      const reason = reasons.has(event.reason) ? event.reason : undefined;
      if (lastSend.stage !== event.stage || lastSend.reason !== reason) {
        change = true;
        lastSend = { requestId: event.requestId, stage: event.stage, ...(reason ? {reason} : {}) };
      }
      if (event.stage !== "submitted") pending = null;
      if (Array.isArray(event.messages) && event.messages.length <= 24) {
        // No HTML, original account IDs, URLs of tabs, accessibility data or attachments.
        const clean = [];
        let total = 0;
        for (const item of [...event.messages].reverse()) {
          if (!["me", "dot"].includes(item?.role) || typeof item.text !== "string" ||
              item.text.length > 12000 || (total += item.text.length) > 40000) break;
          clean.unshift({ role: item.role, text: item.text });
        }
        if (JSON.stringify(clean) !== JSON.stringify(messages)) { messages = clean; change = true; }
      }
    }
    if (change) publish();
  }
  function pause(signal) {
    return new Promise(resolve => {
      const resume = () => {
        if (wait === resume) wait = null;
        clearTimeout(timer);
        signal?.removeEventListener("abort", resume);
        resolve();
      };
      const timer = setTimeout(resume, waitMs);
      wait?.();
      wait = resume;
      signal?.addEventListener("abort", resume, { once: true });
      if (signal?.aborted) resume();
    });
  }
  async function handle(packet, signal) {
    if (isExpired()) { stop("expired"); return null; }
    let data;
    try { data = key.open(packet, device ? null : peer); } catch { return null; }
    if (data?.id !== id || data.instanceId !== instanceId || !Number.isSafeInteger(data.seq) || data.seq < 1) return null;
    const reply = result => closed ? null : key.seal(packet.pub, { id, request: packet.nonce, data: result });
    if ((peer || permanent) && packet.pub!==peer) return restore(data,packet.pub,reply);
    if (!peer) {
      // A mobile reload can interrupt the first pairing before the request
      // leaves the phone. A signed negative receipt lets it discard only
      // that unconfirmed enrollment, without spending a PIN attempt.
      if (data.op==="challenge") return reply({needsPin:true});
      if (data.op !== "pair") return null;
      if (!codeMatches(data.pin, pin)) {
        const fingerprint=createHash("sha256").update(JSON.stringify([packet.pub,packet.nonce,packet.box])).digest("hex");
        if (denied.has(fingerprint)) return null;
        denied.add(fingerprint);
        if (++attempts >= 5) {
          const final=reply({error:"locked",remaining:0});
          stop("locked");
          return final;
        }
        return reply({ error: "pin", remaining:5-attempts });
      }
      if (data.permanent===true && (!trust || data.remember!==true || !data.device)) return reply({error:"device"});
      if (data.remember===true && data.device!==undefined) {
        try {
          const candidate=phoneKey(data.device);
          if (data.permanent===true) {
            trust.enroll(id,data.device);
            permanent=true;
          }
          device=candidate;
        } catch { return reply({error:"device"}); }
      }
      if (data.remember===true && !permanent) rememberUntil=now()+86400000;
      denied.clear();
      pin = "";
      peer = packet.pub;
      write({ kind: "paired", ...(permanent?{permanent:true}:{}) });
    } else if (data.op === "pair") return null;
    // A watch and a send can arrive out of order. No signed envelope can run twice.
    if (data.seq <= highest - 16 || recentSequences.has(data.seq)) return null;
    highest = Math.max(highest, data.seq);
    recentSequences.add(data.seq);
    for (const n of recentSequences) if (n <= highest - 16) recentSequences.delete(n);
    lastUse = now();
    switch (data.op) {
      case "pair":
      case "confirmPair":
        return reply(connected());
      case "preview": {
        if (!lookup) return reply({error:"unavailable"});
        try { return reply(lookup(data.query)); }
        catch { return reply({error:"unavailable"}); }
      }
      case "watch":
        if (!Number.isSafeInteger(data.rev) || data.rev < -1 || signal?.aborted) return null;
        presence(data, true);
        if (data.rev === rev) await pause(signal);
        if (isExpired() || packet.pub!==peer || signal?.aborted) return null;
        return reply(data.rev === rev ? { rev, unchanged: true } : snapshot());
      case "leave":
        presence(data, false);
        return reply({ left: true });
      case "send": {
        if (!validId(data.requestId) || !validText(data.text)) return reply({ error: "invalid" });
        if (used.has(data.requestId)) return reply({ error: "duplicate", ...snapshot() });
        if (data.rev !== rev || state !== "ready" || pending || lastSend?.stage === "uncertain" ||
            now() - lastSeen > 30000 || used.size >= 1000) {
          return reply({ error: "paused", ...snapshot() });
        }
        used.add(data.requestId);
        lastSend = { requestId: data.requestId, stage: "submitted" };
        pending = { id: data.requestId, until: now() + 15000 };
        state = "busy";
        publish();
        write({ kind: "send", requestId: data.requestId, text: data.text.trim(), expires: now() + 8000 });
        return reply(snapshot());
      }
      case "end": {
        try { revoke(); } catch { return reply({error:"revoke"}); }
        const result = reply({ ended: true });
        stop("closed");
        return result;
      }
      default: return null;
    }
  }
  return {
    publicKey: key.pub, handle, tick, close, fromBrowser,
    announce() { if (!closed && !peer) write(permanent ? {kind:"trusted"} : { kind: "pairing", pin, pairUntil }); }
  };
}
