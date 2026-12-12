import fs from 'node:fs';
import path from 'node:path';

const androidAppDir = process.argv[2] || 'android-apk/android/app';
const javaDir = path.join(androidAppDir, 'src/main/java/com/sandify/music');
const mainJavaPath = path.join(javaDir, 'MainActivity.java');
const assetsPubDir = path.join(androidAppDir, 'src/main/assets/public');

/**
 * Removes a balanced `{ ... }` block starting at `signatureRegex` (respects string literals).
 */
function removeBraceBlock(src, signatureRegex, replacement = '') {
  const m = signatureRegex.exec(src);
  if (!m) return src;
  const startIdx = m.index;
  const openIdx = src.indexOf('{', startIdx);
  if (openIdx === -1) return src;
  let depth = 0;
  let inStr = false;
  let esc = false;
  let endIdx = -1;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        endIdx = i + 1;
        break;
      }
    }
  }
  if (endIdx === -1) throw new Error(`Unclosed brace block for ${signatureRegex}`);
  // Consume optional trailing newline
  if (src[endIdx] === '\r') endIdx++;
  if (src[endIdx] === '\n') endIdx++;
  return src.slice(0, startIdx) + replacement + src.slice(endIdx);
}

/**
 * Removes a balanced `call(...);` statement starting at `signatureRegex` (respects string literals).
 */
function removeParenStatement(src, signatureRegex, replacement = '') {
  const m = signatureRegex.exec(src);
  if (!m) return src;
  const startIdx = m.index;
  const openIdx = src.indexOf('(', startIdx);
  if (openIdx === -1) return src;
  let depth = 0;
  let inStr = false;
  let esc = false;
  let endIdx = -1;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) {
        endIdx = i + 1;
        break;
      }
    }
  }
  if (endIdx === -1) throw new Error(`Unclosed paren statement for ${signatureRegex}`);
  while (endIdx < src.length && (src[endIdx] === ' ' || src[endIdx] === '\t')) endIdx++;
  if (src[endIdx] === ';') endIdx++;
  if (src[endIdx] === '\r') endIdx++;
  if (src[endIdx] === '\n') endIdx++;
  return src.slice(0, startIdx) + replacement + src.slice(endIdx);
}

// 1. Remove non-store Java services/receivers & APK FileProvider XML from ephemeral build tree
for (const fileToRemove of [
  path.join(javaDir, 'SandifyBootReceiver.java'),
  path.join(javaDir, 'SandifyDailyNotificationReceiver.java'),
  path.join(javaDir, 'SandifyDailyNotificationScheduler.java'),
  path.join(javaDir, 'SandifyWakeWordService.java'),
  path.join(androidAppDir, 'src/main/res/xml/file_paths.xml'),
]) {
  if (fs.existsSync(fileToRemove)) {
    fs.unlinkSync(fileToRemove);
    console.log(`[Amazon] Removed non-store file: ${fileToRemove}`);
  }
}

// 2. Sanitize ephemeral MainActivity.java for strict Amazon Appstore policy compliance
let java = fs.readFileSync(mainJavaPath, 'utf8');

// 2a. Remove FileProvider import & pendingApkInstallFile field
java = java.replace(/^import androidx\.core\.content\.FileProvider;\r?\n/m, '');
java = java.replace(/^\s*private File pendingApkInstallFile = null;\r?\n/m, '');

// 2b. Remove SandifyWakeWordService listener calls (balanced parens!) & single-line calls
java = removeParenStatement(java, /^[ \t]*SandifyWakeWordService\.setWakeCommandListener\(/m, '');
java = removeParenStatement(java, /^[ \t]*SandifyWakeWordService\.setWakeStatusListener\(/m, '');
java = java.replace(/^[ \t]*SandifyWakeWordService\.[^\n]*\r?\n/gm, '');

// 2c. Remove SandifyDailyNotification setup & balanced if-blocks
java = java.replace(/^[ \t]*SandifyDailyNotificationReceiver\.ensureChannel\(this\);\r?\n/gm, '');
java = java.replace(/^[ \t]*SandifyDailyNotificationScheduler\.rescheduleFromStorage\(this\);\r?\n/gm, '');
java = removeBraceBlock(java, /^[ \t]*if \(getIntent\(\) != null && getIntent\(\)\.hasExtra\(SandifyDailyNotificationReceiver\.EXTRA_TARGET\)\)\s*\{/m, '');
java = removeBraceBlock(java, /^[ \t]*if \(intent != null && intent\.hasExtra\(SandifyDailyNotificationReceiver\.EXTRA_TARGET\)\)\s*\{/m, '');

// 2d. Remove APK sideloader methods completely (zero FileProvider, zero package-archive, zero unknown-sources!)
java = removeBraceBlock(java, /^[ \t]*private void launchApkPackageInstaller\s*\([^)]*\)\s*\{/m, '    // Amazon Store Build: Updates managed exclusively by Amazon Appstore\n');
java = removeBraceBlock(java, /^[ \t]*@JavascriptInterface\r?\n[ \t]*public void downloadAndInstallUpdate\s*\([^)]*\)\s*\{/m, '        // Amazon Store Build: Self-updater omitted\n');

// 2e. Remove battery opt & pendingApkInstallFile hooks in onResume()
java = java.replace(/^[ \t]*dispatchJs\("if\(typeof window\.sandifyOnBatteryOptStatusChanged[^\n]*\r?\n/gm, '');
java = removeBraceBlock(java, /^[ \t]*if \(pendingApkInstallFile != null && pendingApkInstallFile\.exists\(\)\)\s*\{/m, '');

// 2f. Replace WakeWord & Battery internal helpers with safe no-ops
java = removeBraceBlock(java, /^[ \t]*private void startWakeWordServiceInternal\s*\(\s*\)\s*\{/m, '    private void startWakeWordServiceInternal() {}\n');
java = removeBraceBlock(java, /^[ \t]*private void triggerBackgroundVoiceOnceInternal\s*\(\s*\)\s*\{/m, '    private void triggerBackgroundVoiceOnceInternal() {}\n');
java = removeBraceBlock(java, /^[ \t]*private void stopWakeWordServiceInternal\s*\(\s*\)\s*\{/m, '    private void stopWakeWordServiceInternal() {}\n');
java = removeBraceBlock(java, /^[ \t]*private boolean isBatteryOptimizationIgnoredInternal\s*\(\s*\)\s*\{/m, '    private boolean isBatteryOptimizationIgnoredInternal() { return true; }\n');
java = removeBraceBlock(java, /^[ \t]*private void requestBatteryUnrestrictedInternal\s*\(\s*\)\s*\{/m, '    private void requestBatteryUnrestrictedInternal() {}\n');

// 2g. Stub out Daily Notification bridge methods (no AlarmManager / out-of-app notifs)
java = removeBraceBlock(java, /^[ \t]*@JavascriptInterface\r?\n[ \t]*public boolean hasNativeDailyNotifications\s*\(\s*\)\s*\{/m, '        @JavascriptInterface\n        public boolean hasNativeDailyNotifications() { return false; }\n');
java = removeBraceBlock(java, /^[ \t]*@JavascriptInterface\r?\n[ \t]*public int scheduleDailyNotifications\s*\([^)]*\)\s*\{/m, '        @JavascriptInterface\n        public int scheduleDailyNotifications(String scheduleJson) { return 0; }\n');
java = removeBraceBlock(java, /^[ \t]*@JavascriptInterface\r?\n[ \t]*public void cancelDailyNotifications\s*\(\s*\)\s*\{/m, '        @JavascriptInterface\n        public void cancelDailyNotifications() {}\n');
java = removeBraceBlock(java, /^[ \t]*@JavascriptInterface\r?\n[ \t]*public void sendTestDailyNotification\s*\([^)]*\)\s*\{/m, '        @JavascriptInterface\n        public void sendTestDailyNotification(String title, String body, String target) {}\n');

// 2h. Stub out WakeWord bridge flags
java = removeBraceBlock(java, /^[ \t]*@JavascriptInterface\r?\n[ \t]*public boolean hasBackgroundWakeWord\s*\(\s*\)\s*\{/m, '        @JavascriptInterface\n        public boolean hasBackgroundWakeWord() { return false; }\n');
java = removeBraceBlock(java, /^[ \t]*@JavascriptInterface\r?\n[ \t]*public boolean hasOfflineWakeWord\s*\(\s*\)\s*\{/m, '        @JavascriptInterface\n        public boolean hasOfflineWakeWord() { return false; }\n');
java = removeBraceBlock(java, /^[ \t]*@JavascriptInterface\r?\n[ \t]*public boolean isBackgroundWakeWordRunning\s*\(\s*\)\s*\{/m, '        @JavascriptInterface\n        public boolean isBackgroundWakeWordRunning() { return false; }\n');

// 2i. Update getAppInfo() flags & Amazon Store Mode URL cleanly
java = java.replace('obj.put("selfUpdater", true);', 'obj.put("selfUpdater", false);\n                obj.put("storeTarget", "amazon");');
java = java.replace('obj.put("backgroundWakeWord", true);', 'obj.put("backgroundWakeWord", false);');
java = java.replace('SITE_ORIGIN + "/?source=apk"', 'SITE_ORIGIN + "/?source=apk&store=amazon"');

// Final strict guard on sanitized MainActivity.java
for (const forbidden of [
  'FileProvider',
  'ACTION_MANAGE_UNKNOWN_APP_SOURCES',
  'package-archive',
  'ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  'SandifyWakeWordService',
  'SandifyDailyNotification',
  'SandifyBootReceiver',
  'downloadAndInstallUpdate',
]) {
  if (java.includes(forbidden)) {
    throw new Error(`[Amazon Sanitizer] Forbidden symbol still present in MainActivity.java: ${forbidden}`);
  }
}

fs.writeFileSync(mainJavaPath, java, 'utf8');
console.log('[Amazon] Sanitized MainActivity.java cleanly (0 forbidden symbols, balanced AST)');

// 2j. Patch ephemeral Capacitor config inside Android assets so Amazon APK loads ?source=apk&store=amazon
const capAssetCfgPath = path.join(androidAppDir, 'src/main/assets/capacitor.config.json');
if (fs.existsSync(capAssetCfgPath)) {
  try {
    const capObj = JSON.parse(fs.readFileSync(capAssetCfgPath, 'utf8'));
    if (capObj && capObj.server) {
      capObj.server.url = 'https://sandify.in/?source=apk&store=amazon';
    }
    fs.writeFileSync(capAssetCfgPath, JSON.stringify(capObj, null, 2), 'utf8');
    console.log('[Amazon] Patched ephemeral capacitor.config.json -> ?source=apk&store=amazon');
  } catch (err) {
    console.warn('[Amazon] Could not patch ephemeral capacitor.config.json:', err.message);
  }
}

// 3. Prune bundled assets/public/ inside APK to ONLY offline-fallback.html & icons/
//    (Capacitor loads https://sandify.in/?source=apk live — eliminates admin/fingerprinting JS strings from APK!)
if (fs.existsSync(assetsPubDir)) {
  for (const ent of fs.readdirSync(assetsPubDir, { withFileTypes: true })) {
    if (ent.name === 'offline-fallback.html' || ent.name === 'icons') continue;
    const p = path.join(assetsPubDir, ent.name);
    fs.rmSync(p, { recursive: true, force: true });
  }
  console.log('[Amazon] Pruned assets/public/ to offline-fallback.html + icons/ only');
}
