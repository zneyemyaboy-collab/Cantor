import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../../", import.meta.url);
const readRepo = (rel) => readFile(new URL(rel, root), "utf8");

test("Independent mobile releases keep Android v1.0.2 packaging and HarmonyOS v1.0.5 metadata consistent", async () => {
  const gradle = await readRepo("android-app/app/build.gradle.kts");
  const harmony = JSON.parse(await readRepo("harmony-app/AppScope/app.json5"));
  const ps1 = await readRepo("android-app/build-and-install.ps1");
  const sh = await readRepo("android-app/build-and-install.sh");

  assert.match(gradle, /versionCode\s*=\s*10002\b/);
  assert.match(gradle, /versionName\s*=\s*"1\.0\.2"/);
  assert.equal(harmony.app.versionName, "1.0.5");
  assert.equal(harmony.app.versionCode, 1000006);
  assert.match(ps1, /Cantor-android-v1\.0\.2\.apk/);
  assert.match(ps1, /\$BuildOnly -and \$InstallOnly/);
  assert.match(sh, /Cantor-android-v1\.0\.2\.apk/);
  assert.match(sh, /--build-only.*--install-only/);
});

test("Android manifest registers single/multi share and content open-with intents", async () => {
  const manifest = await readRepo("android-app/app/src/main/AndroidManifest.xml");
  assert.match(manifest, /android\.intent\.action\.SEND/);
  assert.match(manifest, /android\.intent\.action\.SEND_MULTIPLE/);
  assert.match(manifest, /android:scheme="content"/);
  assert.match(manifest, /application\/vnd\.openxmlformats-officedocument\.presentationml\.presentation/);
  assert.match(manifest, /android:launchMode="singleTask"/);
});

test("Android ConnectionStore and LineHealth isolate relay PCs and enforce strict health verification", async () => {
  const store = await readRepo("android-app/app/src/main/java/com/looma/remote/ConnectionStore.kt");
  const health = await readRepo("android-app/app/src/main/java/com/looma/remote/LineHealth.kt");
  const main = await readRepo("android-app/app/src/main/java/com/looma/remote/MainActivity.kt");

  // Relay prefix & per-computer isolation
  assert.match(store, /internal fun relayPrefix\(raw: String\): String/);
  assert.match(store, /internal fun profileBase\(profile: ConnectionProfile\): String/);
  assert.match(store, /internal fun matchesProfile\(profile: ConnectionProfile, url: String\): Boolean/);
  assert.match(store, /matchesProfile\(it,\s*parsed\.connectUrl\)/);
  assert.match(store, /AUTHORITY_BAD_CHARS_RE/);
  assert.match(store, /second in 64\.\.127/);

  // Relay health probe uses first-party cookie, never follows redirects, caps body size
  assert.match(health, /relayPrefix\(profile\.connectUrl\)\.isNotEmpty\(\)\s*->\s*"中继"/);
  assert.match(health, /CookieManager\.getInstance\(\)\.getCookie\(endpoint\)/);
  assert.match(health, /if \(isRelay && relayCookie\.isEmpty\(\)\) return null/);
  assert.match(health, /connection\.instanceFollowRedirects = false/);
  assert.match(health, /CharArray\(4_096\)/);

  // MainActivity never accepts empty/foreign lineId as known PC, uses exponential recovery backoff
  assert.doesNotMatch(main, /current\.lineId\.isEmpty\(\)\)/);
  assert.match(main, /lineRecoveryDelayMs = minOf\(lineRecoveryDelayMs \* 2L, 15_000L\)/);
  assert.match(main, /MIXED_CONTENT_NEVER_ALLOW/);
  assert.match(main, /val generation = pendingFileGeneration/);
  assert.match(main, /generation != pageGeneration/);
  assert.match(main, /EXTRA_ALLOW_MULTIPLE, true/);
  assert.match(main, /matchesProfile\(profile,\s*fullUrl\)/);
});

test("Android SharedFiles and JS bridge match mobile-share.js protocol and safety limits", async () => {
  const shared = await readRepo("android-app/app/src/main/java/com/looma/remote/SharedFiles.kt");
  const main = await readRepo("android-app/app/src/main/java/com/looma/remote/MainActivity.kt");
  const webShare = await readRepo("pc-server/public/mobile-share.js");

  assert.match(shared, /MAX_SHARED_FILES = 10\b/);
  assert.match(shared, /MAX_SHARED_BYTES = 60L \* 1024L \* 1024L/);
  assert.match(shared, /MAX_SHARED_FILE_BYTES = 40L \* 1024L \* 1024L/);
  assert.match(shared, /Regex\("\^sh_\[0-9_\]\{6,48\}\$"\)/);
  assert.match(shared, /Base64\.NO_WRAP/);
  assert.match(shared, /dst\.length\(\) != saved/);
  assert.match(shared, /dst\.delete\(\)/);

  assert.match(main, /fun consumePendingShare\(\): String/);
  assert.match(main, /fun readSharedFileChunk\(token: String, offset: Double, length: Double\): String/);
  assert.match(main, /fun releaseSharedFiles\(tokensJson: String\)/);
  assert.match(main, /window\.LoomaImportPendingShare && window\.LoomaImportPendingShare\(\)/);
  assert.match(webShare, /readSharedFileChunk/);
  assert.match(webShare, /releaseSharedFiles/);
});

test("mobile.css renders markdown blockquotes in minimal Claude style without accent box fill", async () => {
  const css = await readRepo("pc-server/public/mobile.css");
  const html = await readRepo("pc-server/public/mobile.html");
  const block = css.match(/\.msg-agent blockquote\s*\{[\s\S]*?\}/)?.[0] || "";
  assert.ok(block, "expected .msg-agent blockquote rule");
  assert.match(block, /background:\s*transparent/);
  assert.match(block, /border-left:\s*2px solid var\(--quote-border\)/);
  assert.doesNotMatch(block, /var\(--accent\)/);

  // Attachment preview strip sits above the model/effort control chips so controls stay anchored to the input
  const attachIdx = html.indexOf('id="chatAttachStrip"');
  const controlsIdx = html.indexOf('id="chatControlsRow"');
  assert.ok(attachIdx > 0 && controlsIdx > 0 && attachIdx < controlsIdx, "chatAttachStrip must sit above chatControlsRow");
});
