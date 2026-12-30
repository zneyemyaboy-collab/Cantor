import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../../", import.meta.url);
const readRepo = (rel) => readFile(new URL(rel, root), "utf8");

test("Coordinated mobile releases keep Android v1.2.1 packaging and HarmonyOS v1.2.1 metadata consistent", async () => {
  const gradle = await readRepo("android-app/app/build.gradle.kts");
  const harmony = JSON.parse(await readRepo("harmony-app/AppScope/app.json5"));
  const ps1 = await readRepo("android-app/build-and-install.ps1");
  const sh = await readRepo("android-app/build-and-install.sh");

  assert.match(gradle, /versionCode\s*=\s*10201\b/);
  assert.match(gradle, /versionName\s*=\s*"1\.2\.1"/);
  assert.equal(harmony.app.versionName, "1.2.1");
  assert.equal(harmony.app.versionCode, 1000201);
  assert.equal(harmony.app.bundleName, "com.agentremote.cantor");
  assert.match(ps1, /Cantor-android-v1\.2\.1\.apk/);
  assert.match(ps1, /\$BuildOnly -and \$InstallOnly/);
  assert.match(sh, /Cantor-android-v1\.2\.1\.apk/);
  assert.match(sh, /--build-only.*--install-only/);
});

test("phone camera selection is independent of gallery, document and QR pickers", async () => {
  const main = await readRepo("android-app/app/src/main/java/com/looma/remote/MainActivity.kt");
  const manifest = await readRepo("android-app/app/src/main/AndroidManifest.xml");
  const paths = await readRepo("android-app/app/src/main/res/xml/camera_paths.xml");
  const ark = await readRepo("harmony-app/entry/src/main/ets/pages/Index.ets");
  assert.match(main, /isCaptureEnabled == true && isImageOnly/);
  assert.match(main, /ActivityResultContracts\.TakePicture\(\)/);
  assert.match(main, /pendingFileGeneration == pageGeneration && pairedPage\(\)/);
  assert.match(manifest, /androidx\.core\.content\.FileProvider[\s\S]*?android:exported="false"/);
  assert.match(paths, /cache-path name="photos" path="camera\/"/);
  assert.doesNotMatch(paths, /root-path|external-path|path="\."/);
  assert.match(ark, /fileSelector\.isCapture\(\)/);
  assert.match(ark, /cameraPicker\.pick\(context, \[cameraPicker\.PickerMediaType\.PHOTO\], profile\)/);
  assert.match(ark, /saveUri: uri/);
  assert.match(ark, /generation !== this\.pageGeneration \|\| result\.resultCode !== 0/);
  assert.match(ark, /new picker\.DocumentViewPicker/);
  assert.match(ark, /if \(this\.photoPending\) return '1'/);
  for (const code of [main, ark]) assert.match(code, /supportsCameraCapture\(\)/);
});

test("Android manifest registers single/multi share and content open-with intents", async () => {
  const manifest = await readRepo("android-app/app/src/main/AndroidManifest.xml");
  assert.match(manifest, /android\.intent\.action\.SEND/);
  assert.match(manifest, /android\.intent\.action\.SEND_MULTIPLE/);
  assert.match(manifest, /android:scheme="content"/);
  assert.match(manifest, /application\/vnd\.openxmlformats-officedocument\.presentationml\.presentation/);
  assert.match(manifest, /android:launchMode="singleTask"/);
  assert.match(manifest, /android:name="\.DotCatchUp"[\s\S]*android:permission="android.permission.BIND_JOB_SERVICE"/);
  const catchUp = await readRepo("android-app/app/src/main/java/com/looma/remote/DotCatchUp.kt");
  assert.match(catchUp, /DotAlerts\.enabled\(this, id\)/);
  assert.match(catchUp, /profile\.origin\.startsWith\("https:\/\/"\)/);
  assert.match(catchUp, /probeLine\(profile\)\?\.lineId != known/);
  assert.match(catchUp, /instanceFollowRedirects = false/);
  assert.match(catchUp, /\.optJSONObject\(0\)\?\.optString\("id"\)/);
  assert.doesNotMatch(catchUp, /\/api\/thread|\/api\/attention\/page/);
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
  assert.doesNotMatch(shared, /MAX_SHARED_(?:FILE_)?BYTES/);
  assert.match(shared, /usableSpace/);
  assert.match(main, /fun saveFileBlock\(/);
  assert.match(main, /window\.LoomaFileSaveAck/);
  assert.match(main, /window\.LoomaCanSwitchLine/);
  assert.match(main, /fun syncPalette\(/);
  assert.match(main, /deliverPendingThreadToWeb\(attempt \+ 1\)/);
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
