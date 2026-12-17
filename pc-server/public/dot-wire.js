// The existing Cantor app proxy sees only ephemeral public keys, nonces and ciphertext.
// One channel per binding. Never persist box keys, pairing codes or payloads.
import nacl from "./vendor/nacl-fast.js?v=1.0.3";

const enc = new TextEncoder();
const dec = new TextDecoder("utf-8", { fatal: true });
function encode(data) {
  let binary = "";
  for (let i = 0; i < data.length; i += 8192) binary += String.fromCharCode(...data.subarray(i, i + 8192));
  return btoa(binary);
}
function decode(b64, size) {
  if (typeof b64 !== "string" || !b64 || b64.length > 512000) throw new Error("bad envelope");
  const value = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  if ((size && value.length !== size) || encode(value) !== b64) throw new Error("bad encoding");
  return value;
}
export function dotKey() {
  const pair = nacl.box.keyPair();
  const pub = encode(pair.publicKey);
  let closed = false;
  function channel(peer) {
    if (closed || pub === peer) throw new Error("invalid channel");
    const remote = decode(peer, 32);
    // Reject low-order public keys instead of accepting a predictable shared key.
    const shared = nacl.scalarMult(pair.secretKey, remote);
    const invalid = !shared.some(Boolean);
    shared.fill(0);
    if (invalid) throw new Error("invalid peer");
    return remote;
  }
  return {
    pub,
    close() { closed = true; pair.secretKey.fill(0); },
    seal(peer, message) {
      const nonce = nacl.randomBytes(24);
      const bytes = enc.encode(JSON.stringify({ v: 1, from: pub, to: peer, message }));
      try {
        return { pub, nonce: encode(nonce), box: encode(nacl.box(bytes, nonce, channel(peer), pair.secretKey)) };
      } finally { bytes.fill(0); }
    },
    open(packet, expected) {
      if (!packet || (expected && packet.pub !== expected)) throw new Error("unexpected peer");
      const bytes = nacl.box.open(decode(packet.box), decode(packet.nonce, 24), channel(packet.pub), pair.secretKey);
      if (!bytes) throw new Error("not authenticated");
      try {
        const data = JSON.parse(dec.decode(bytes));
        if (data.v !== 1 || data.to !== pub || data.from !== packet.pub || !data.message) throw new Error("bad peer");
        return data.message;
      } finally { bytes.fill(0); }
    }
  };
}

export function makeDotClient(app, post) {
  const peer = app.capabilities?.find(x => x.startsWith("dot-v1:"))?.slice(7);
  if (!/^cantor-dot-[a-f0-9]{24}$/.test(app.id) || app.enabledInstanceIds?.length !== 1 ||
      !app.enabledInstanceIds[0] || !peer) throw new Error("invalid binding");
  const key = dotKey();
  const instanceId = app.enabledInstanceIds[0];
  let sequence = 0;
  return {
    close: key.close,
    publicKey: key.pub,
    async call(op, fields = {}, signal) {
      const request = key.seal(peer, { ...fields, op, id: app.id, instanceId, seq: ++sequence });
      const response = await post("/apps/" + app.id + "/api/dot", request, signal);
      const reply = key.open(response, peer);
      if (reply.request !== request.nonce || reply.id !== app.id) throw new Error("wrong response");
      return reply.data;
    }
  };
}
// Bind the proof to this Cantor host, selected Chrome document and both
// ephemeral transport keys. Never use text supplied by the webpage as a proof.
export function dotResumeProof(id, instance, host, phone, challenge) {
  return enc.encode(JSON.stringify(["cantor-dot-resume-v1",id,instance,host,phone,challenge]));
}
export function newDotRequestId() {
  return [...nacl.randomBytes(16)].map(n => n.toString(16).padStart(2,"0")).join("");
}
