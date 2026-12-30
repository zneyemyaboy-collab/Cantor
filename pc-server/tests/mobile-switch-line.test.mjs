import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { createMobileTransport } from "../public/mobile-transport.js";

const source = await readFile(new URL("../public/mobile.js", import.meta.url), "utf8");
function section(start, end) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, start);
  return source.slice(from, to);
}

function page(mobileApi = { hasOutstanding: () => false }) {
  const inputs = {};
  const scope = {
    window: {}, mobileApi, dotPage: undefined, focusDesk: undefined,
    $: id => inputs[id] ??= { value: "", hidden: true, dataset: {} },
    state: {
      chatAttachments: [], newAttachments: [], wxAttachments: [], wxCapturedFiles: [],
      activeThread: { live: true }, queuedTurns: [{ id: "already-accepted" }],
    },
    chatDrafts: new Map(), heldDrafts: new Map(), chatSends: new Set(),
    approvalsInFlight: new Map(), approvalCards: new Map(), queueActions: new Map(),
    preferenceSaves: new Set(), wxCaptureRequestId: "", wxReviewSnapshot: null,
    apiPost() {}, readFileAsDataUrl() {}, compressImageIfNeeded() {}, compressImageToBlob() {},
  };
  vm.runInNewContext([
    section("let draftOperations =", "function getAttachList("),
    section("window.LoomaCanSwitchLine =", "let shareImports ="),
  ].join("\n"), scope);
  return { scope, canSwitch: scope.window.LoomaCanSwitchLine };
}

test("switching lines cannot replace an open Dot page, a held draft or an uncertain send", () => {
  const { scope, canSwitch } = page();
  assert.equal(canSwitch(true), true);
  let protectedState = true;
  scope.dotPage = { protected: () => protectedState };
  assert.equal(canSwitch(), false);
  assert.equal(canSwitch(true), false);
  protectedState = false;
  assert.equal(canSwitch(), true);
});

test("the focus desk protects unsubmitted drafts on both sides of a home switch", () => {
  const { scope, canSwitch } = page();
  let drafts = 1;
  scope.focusDesk = { protected: () => drafts > 0 };
  assert.equal(canSwitch(true), false);
  assert.equal(canSwitch(false), false);
  drafts = 0;
  assert.equal(canSwitch(true), true);
});

test("the native switch probe returns only a boolean and protects hidden drafts, even whitespace and files", () => {
  const { scope, canSwitch } = page();
  assert.deepEqual(Object.keys(scope.window), ["LoomaCanSwitchLine"]);
  assert.equal(canSwitch(), true);
  scope.state.sseConnected = true;
  assert.equal(canSwitch(), false, "live stream outweighs a failed native probe");
  assert.equal(canSwitch(true), true);
  scope.state.sseConnected = false;
  for (const id of ["promptInput", "newPromptInput", "wxRawTextInput", "newWsNameInput", "notifyWebhookSecretInput"]) {
    const input = scope.$(id);
    input.value = " ";
    assert.equal(canSwitch(), false, id);
    assert.equal(canSwitch(true), false, id);
    assert.equal(input.value, " ");
    input.value = "";
  }
  for (const field of ["chatAttachments", "newAttachments", "wxAttachments", "wxCapturedFiles"]) {
    scope.state[field].push({ name: "sample.png" });
    assert.equal(canSwitch(), false, field);
    scope.state[field].pop();
  }
  scope.chatDrafts.set("other", { text: "pending", attachments: [] });
  assert.equal(canSwitch(), false);
  scope.chatDrafts.clear();
  scope.heldDrafts.set("other", [{ text: "", attachments: [{}] }]);
  assert.equal(canSwitch(), false);
  scope.heldDrafts.clear();
  assert.equal(canSwitch(), true);
  const lookup = scope.$;
  scope.$ = id => id === "newPromptInput" ? null : lookup(id);
  assert.equal(canSwitch(), false, "incomplete DOM must fail closed");
});

test("unsubmitted choices and free answers on detached cards survive thread changes", () => {
  const { scope, canSwitch } = page();
  const field = { value: "draft" };
  let checked = false;
  scope.approvalCards.set("detached", {
    querySelector: selector => selector === "input:checked" && checked,
    querySelectorAll: selector => selector === "[data-q-free]" ? [field] : [],
  });
  assert.equal(canSwitch(), false);
  field.value = "";
  assert.equal(canSwitch(), true);
  checked = true;
  assert.equal(canSwitch(), false);
  scope.approvalCards.delete("detached");
  assert.equal(canSwitch(), true);
});

test("unresolved writes, recording, capture, and local submissions block automatic replacement", () => {
  const { scope, canSwitch } = page();
  for (const entries of [scope.chatSends, scope.preferenceSaves, scope.approvalsInFlight, scope.queueActions]) {
    if (entries.add) entries.add("other");
    else entries.set("other", "waiting");
    assert.equal(canSwitch(), false);
    entries.clear();
    assert.equal(canSwitch(), true);
  }
  for (const key of ["wxCaptureRequestId", "wxReviewSnapshot"]) {
    scope[key] = "active";
    assert.equal(canSwitch(), false, key);
    scope[key] = null;
  }
  scope.$("submitNewTaskBtn").disabled = true;
  assert.equal(canSwitch(), false);
  scope.$("submitNewTaskBtn").disabled = false;
  assert.equal(canSwitch(), true);
  assert.equal(page({}).canSwitch(), false, "mixed cached assets must fail closed");
});

test("background uploads keep the page across concurrent compression and cancellation, even after file removal", async () => {
  const { scope, canSwitch } = page();
  const uploads = [];
  scope.uploadAttachments = () => new Promise((resolve, reject) => uploads.push({ resolve, reject }));
  const first = { file: {} }, second = { file: {} };
  scope.prewarmChatAttachment(first, "a");
  scope.prewarmChatAttachment(second, "b");
  assert.equal(canSwitch(), false);
  uploads[1].resolve({ savedFiles: [{}] });
  await second._preupload.promise;
  assert.equal(canSwitch(), false);
  uploads[0].reject(new Error("cancelled"));
  await first._preupload.promise;
  assert.equal(canSwitch(), true);
});

test("concurrent writes block until settled, but an offline read or probe does not lock failover", async () => {
  const replies = new Map();
  const api = createMobileTransport({
    base: "", fetchImpl: path => new Promise(resolve => replies.set(path, resolve)),
  });
  const { canSwitch } = page(api);
  const probe = api.post("/api/thread/files/probe");
  const read = api.get("/api/threads");
  assert.equal(canSwitch(), true);
  const cancel = api.post("/api/thread/queue/cancel");
  const update = api.post("/api/thread/queue/update");
  assert.equal(canSwitch(), false);
  replies.get("/api/thread/queue/cancel")(Response.json({}, { status: 409 }));
  await assert.rejects(cancel, { status: 409 });
  assert.equal(canSwitch(), false);
  replies.get("/api/thread/queue/update")(Response.json({}));
  await update;
  assert.equal(canSwitch(), true);
  replies.get("/api/thread/files/probe")(Response.json({}));
  replies.get("/api/threads")(Response.json({}));
  await Promise.all([probe, read]);
});

test("an ambiguous delivery blocks failover until receipt recovery, without replaying the write", async () => {
  let offline = true;
  let writes = 0;
  const api = createMobileTransport({
    base: "", wait: async () => {}, makeId: () => "id", storage: () => null,
    fetchImpl: async route => {
      if (route !== "/api/delivery/status") writes++;
      if (offline) throw new TypeError("offline");
      return Response.json({ state: "accepted" });
    },
  });
  const { canSwitch } = page(api);
  await assert.rejects(api.post("/api/turn", { text: "draft" }), { uncertain: true });
  assert.equal(canSwitch(), false);
  offline = false;
  await api.recover(() => {});
  assert.equal(canSwitch(), true);
  assert.equal(writes, 1);
});
