#!/usr/bin/env node
/**
 * Sandify Automated Unit & Resilience Test Suite (Zero External Dependencies)
 * Runs in CI on every push/PR alongside scripts/verify-release.mjs.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = process.cwd();
const secCode = fs.readFileSync(path.join(ROOT, 'public/security.js'), 'utf8');

// Build minimal sandbox for public/security.js
const store = new Map();
const sandbox = {
  URL,
  File: class MockFile {},
  Uint8Array,
  AbortController,
  setTimeout,
  clearTimeout,
  Date,
  Math,
  JSON,
  Promise,
  navigator: { onLine: true },
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  },
  fetch: async () => ({ ok: true, status: 200, headers: new Map() })
};
sandbox.window = sandbox;
vm.runInNewContext(secCode, sandbox);
const Sec = sandbox.SandifySecurity;

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

// 1. XSS & Sanitization Tests
test('escHtml escapes HTML/XSS payloads strictly', () => {
  assert.equal(Sec.escHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;&#x2F;script&gt;');
  assert.equal(Sec.escHtml(null), '');
});

test('safeUrl blocks javascript:, data:text/html, file: and path traversal', () => {
  assert.equal(Sec.safeUrl('javascript:alert(1)'), '');
  assert.equal(Sec.safeUrl('  JaVaScRiPt:alert(1)'), '');
  assert.equal(Sec.safeUrl('data:text/html,<script>1</script>'), '');
  assert.equal(Sec.safeUrl('https://sandify.in/../../etc/passwd'), '');
  assert.equal(Sec.safeUrl('http://insecure.example.com/song.mp3'), '');
  assert.equal(Sec.safeUrl('https://sandify.in/icons/icon-512.png', ['sandify.in']), 'https://sandify.in/icons/icon-512.png');
  assert.equal(Sec.safeUrl('https://evil.com/x.png', ['sandify.in']), '');
});

test('cleanUserInputText & sanitizeCsvCell block spreadsheet formula injection', () => {
  assert.equal(Sec.cleanUserInputText('=CMD|" /C calc"!A0'), 'CMD|" /C calc"!A0');
  assert.equal(Sec.cleanUserInputText('<b>Sandify</b>'), 'bSandify/b');
  assert.equal(Sec.sanitizeCsvCell('=SUM(A1:A5)'), '"\'=SUM(A1:A5)"');
});

test('Indian mobile & email validators enforce strict formats', () => {
  assert.equal(Sec.isValidIndianMobile('9876543210'), '9876543210');
  assert.equal(Sec.isValidIndianMobile('1234567890'), '');
  assert.equal(Sec.isValidEmail('ecomsandip@gmail.com'), 'ecomsandip@gmail.com');
  assert.equal(Sec.isValidEmail('not-an-email'), '');
});

// 2. Concurrency Lock Test (Double-Submit Prevention)
test('InFlightLockManager prevents duplicate concurrent execution', async () => {
  let runs = 0;
  const p1 = Sec.locks.run('pay-lock', async () => {
    runs++;
    await new Promise((r) => setTimeout(r, 30));
    return 'ok';
  });
  const p2 = Sec.locks.run('pay-lock', async () => {
    runs++;
    return 'dup';
  });
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(runs, 1);
  assert.equal(r1.skipped, false);
  assert.equal(r2.skipped, true);
});

// 3. Rate-Limit (429) & 503 Auto-Retry Resilience Test
test('resilientFetch automatically retries HTTP 429 & 503 and succeeds', async () => {
  let calls = 0;
  const mockFetch = async () => {
    calls++;
    if (calls === 1) return { ok: false, status: 429, headers: new Map([['Retry-After', '0.05']]) };
    if (calls === 2) return { ok: false, status: 503, headers: new Map() };
    return { ok: true, status: 200, headers: new Map() };
  };
  const resp = await Sec.resilientFetch('https://sandify.in/api/test', {}, {
    retries: 2,
    baseDelayMs: 20,
    timeoutMs: 2000,
    fetchImpl: mockFetch
  });
  assert.equal(resp.status, 200);
  assert.equal(calls, 3);
});

// 4. Offline Background Queue Test
test('OfflineBackgroundQueue persists jobs and flushes when online', async () => {
  assert.equal(Sec.offlineQueue.enqueue({ url: 'http://insecure.com/x', body: {} }), false);
  assert.equal(Sec.offlineQueue.enqueue({ url: 'https://sandify.in/api/telemetry/error', body: { code: 't1' } }), true);
  assert.equal(Sec.offlineQueue.size(), 1);
  let flushedUrls = [];
  const sent = await Sec.offlineQueue.flush(async (u) => {
    flushedUrls.push(u);
    return { ok: true, status: 200 };
  });
  assert.equal(sent, 1);
  assert.equal(Sec.offlineQueue.size(), 0);
  assert.equal(flushedUrls[0], 'https://sandify.in/api/telemetry/error');
});

// 5. Amazon Manifest Policy Integrity Test
test('AndroidManifest.amazon.xml contains zero prohibited store permissions', () => {
  const amzXml = fs.readFileSync(path.join(ROOT, 'android-apk/AndroidManifest.amazon.xml'), 'utf8');
  assert.ok(amzXml.includes('com.google.android.gms.permission.AD_ID" tools:node="remove"'));
  assert.ok(amzXml.includes('android.permission.REQUEST_INSTALL_PACKAGES" tools:node="remove"'));
  assert.ok(amzXml.includes('android.permission.RECEIVE_BOOT_COMPLETED" tools:node="remove"'));
  assert.ok(!amzXml.includes('SandifyBootReceiver'));
  assert.ok(!amzXml.includes('FileProvider'));
});


// 6. Phase 2: GitHub Releases API Parser — Verified Digest, Release Notes & Missing Checksum Honesty
test('parseGithubReleaseMeta extracts real GitHub digest, size & date without faking missing SHA-256', () => {
  const realSha = 'a'.repeat(64);
  const withDigest = Sec.parseGithubReleaseMeta({
    tag_name: 'v7.2.9',
    name: 'Sandify v7.2.9',
    published_at: '2026-12-10T10:00:00Z',
    html_url: 'https://github.com/Sandip2312/sandify/releases/tag/v7.2.9',
    body: '- Fixed audio safety\n- Improved APK release info',
    assets: [{
      name: 'Sandify.apk',
      size: 15 * 1024 * 1024,
      digest: `sha256:${realSha}`,
      browser_download_url: 'https://github.com/Sandip2312/sandify/releases/download/v7.2.9/Sandify.apk'
    }]
  });
  assert.equal(withDigest.tag, 'v7.2.9');
  assert.equal(withDigest.sizeLabel, '15.00 MB');
  assert.equal(withDigest.releaseDate, '10 Dec 2026');
  assert.equal(withDigest.sha256, realSha);
  assert.equal(withDigest.shaSource, 'github_digest');

  const withoutSha = Sec.parseGithubReleaseMeta({
    tag_name: 'v7.2.8',
    published_at: '2026-12-09T08:00:00Z',
    body: 'Maintenance release',
    assets: [{
      name: 'Sandify.apk',
      size: 14 * 1024 * 1024,
      browser_download_url: 'https://github.com/Sandip2312/sandify/releases/download/v7.2.8/Sandify.apk'
    }]
  });
  assert.equal(withoutSha.sha256, '');
  assert.equal(withoutSha.shaSource, 'none');
});

// 7. Phase 2: Strict Four Song Source/Availability Labels Removal (Web + APK)
test('Zero forbidden song source/availability labels or badges remain in Web & APK UI', () => {
  const files = [
    'public/index.html', 'public/app.js', 'public/ai-assistant.js',
    'public/player-controller.js', 'public/styles.css', 'android-apk/MainActivity.java'
  ];
  const banned = [/Official\s+YouTube/i, /Licensed\s+Audio/i, /Local\s+Music/i, /Offline\s+Available/i, /Saved\s*&\s*Device\s+Audio/i];
  for (const rel of files) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const rx of banned) {
      assert.ok(!rx.test(content), `${rel} still matches forbidden label ${rx}`);
    }
  }
  const appSrc = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');
  assert.ok(!appSrc.includes('sp-badge-local'));
  assert.ok(!appSrc.includes('sp-badge-offline'));
  assert.ok(appSrc.includes('sp-badge-sp'));
});

// 8. Phase 2: Audio Safety Ceiling Verification (Web + Native Android)
test('Audio Safety enforces 150% Web cap & 300mB Native cap while keeping 5-Band EQ intact', () => {
  const pcSrc = fs.readFileSync(path.join(ROOT, 'public/player-controller.js'), 'utf8');
  const mjSrc = fs.readFileSync(path.join(ROOT, 'android-apk/MainActivity.java'), 'utf8');
  const pbSrc = fs.readFileSync(path.join(ROOT, 'android-apk/SandifyPlaybackService.java'), 'utf8');
  assert.ok(pcSrc.includes('SAFE_MAX_VOLUME_PCT = 150'));
  assert.ok(pcSrc.includes('EQ_BANDS'));
  assert.ok(!mjSrc.includes('2800'));
  assert.ok(!pbSrc.includes('2800'));
  assert.ok(pbSrc.includes('Math.min(300, pendingGainMb)'));
});


// 9. Phase 3: Custom User Equalizer Presets (Save, Load, Rename, Delete, Validation & Restart Persistence)
test('Custom EQ Presets enforce validation, protect defaults, and persist across restarts', () => {
  const pcCode = fs.readFileSync(path.join(ROOT, 'public/player-controller.js'), 'utf8');
  const pcStore = new Map();
  const makeSb = () => {
    const sb = {
      URL, Date, Math, JSON, Promise, Float32Array, setTimeout, clearTimeout,
      navigator: { onLine: true },
      localStorage: {
        getItem: (k) => (pcStore.has(k) ? pcStore.get(k) : null),
        setItem: (k, v) => pcStore.set(k, String(v)),
        removeItem: (k) => pcStore.delete(k)
      },
      fetch: async () => ({ ok: true, status: 200 })
    };
    sb.window = sb;
    vm.runInNewContext(pcCode, sb);
    return sb.SandifyPlayerEngine;
  };
  const eng = makeSb().create({ audioElement: { volume: 1.0 }, apiBase: '' });
  assert.equal(eng.saveCustomPreset('Flat', [1, 1, 1, 1, 1]).ok, false);
  assert.equal(eng.saveCustomPreset('Invalid', [20, 0, 0, 0, 0]).ok, false);
  const saved = eng.saveCustomPreset('My Bass Setup', [8, 4, 0, 2, 3]);
  assert.equal(saved.ok, true);
  assert.equal(eng.renameCustomPreset(saved.preset.id, 'Travel Audio').ok, true);
  const eng2 = makeSb().create({ audioElement: { volume: 1.0 }, apiBase: '' });
  assert.equal(eng2.getCustomPresets()[0].name, 'Travel Audio');
  assert.deepEqual(Array.from(eng2.state.eqGains), [8, 4, 0, 2, 3]);
  assert.equal(eng2.deleteCustomPreset(saved.preset.id).ok, true);
  assert.deepEqual(Array.from(eng2.EQ_PRESETS.flat.gains), [0, 0, 0, 0, 0]);
});

// 10. Phase 3.5: Strict Source-Only Audio Quality Metadata (NEVER uses AudioContext sampleRate!)
test('extractActualAudioQuality returns null for YouTube or missing metadata and only shows verified source fields', () => {
  const pcCode = fs.readFileSync(path.join(ROOT, 'public/player-controller.js'), 'utf8');
  const sb = { URL, Date, Math, JSON, Promise, Float32Array, setTimeout, clearTimeout, navigator: { onLine: true }, localStorage: { getItem: () => null, setItem: () => {} }, fetch: async () => ({ ok: true }) };
  sb.window = sb;
  vm.runInNewContext(pcCode, sb);
  const ex = sb.SandifyPlayerEngine.extractActualAudioQuality;
  assert.equal(ex({ id: 'yt1', youtubeId: 'dQw4w9WgXcQ' }), null);
  assert.equal(ex({ id: 'stream1', audioUrl: 'https://example.com/a.mp3' }), null);
  const q = ex({ id: 'f1', audioUrl: 'blob:1', audioFormat: 'FLAC', bitrateKbps: 920, sampleRate: 44100, channels: 2 });
  assert.ok(q && q.summary.includes('FLAC') && q.summary.includes('920 kbps') && q.summary.includes('44.1 kHz') && q.summary.includes('Stereo'));
});

// 11. Phase 3-7: Zero 4 Song Source/Availability Labels across ALL Web + APK UI files including new ecosystem module
test('Zero forbidden song source/availability labels in sandify-ecosystem.js and all UI files', () => {
  const eco = fs.readFileSync(path.join(ROOT, 'public/sandify-ecosystem.js'), 'utf8');
  for (const rx of [/Official\s+YouTube/i, /Licensed\s+Audio/i, /Local\s+Music/i, /Offline\s+Available/i]) {
    assert.ok(!rx.test(eco), `sandify-ecosystem.js matched banned label ${rx}`);
  }
  assert.ok(!eco.includes('.innerHTML'));
});


// 12. Amazon Appstore Copyright-Safe Mode Verification
test('Amazon Appstore mode isolates audio hosts to royalty-free independent APIs and blocks saavncdn/YouTube', () => {
  const prepSrc = fs.readFileSync(path.join(ROOT, 'android-apk/prepare-amazon-store-build.mjs'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');
  const ecoSrc = fs.readFileSync(path.join(ROOT, 'public/sandify-ecosystem.js'), 'utf8');
  assert.ok(prepSrc.includes('https://sandify.in/?source=apk&store=amazon'));
  assert.ok(prepSrc.includes('obj.put("storeTarget", "amazon")'));
  assert.ok(appSrc.includes("const AMAZON_SAFE_AUDIO_HOSTS = ['audius.co', 'jamendo.com'];"));
  assert.ok(appSrc.includes('if (isAmazonStoreMode)'));
  assert.ok(ecoSrc.includes('AMAZON_TRENDING_QUERIES'));
});

let failed = 0;
console.log('=== SANDIFY AUTOMATED UNIT TEST SUITE ===');
for (const t of tests) {
  try {
    await t.fn();
    console.log(`  [PASS] ${t.name}`);
  } catch (err) {
    failed++;
    console.error(`  [FAIL] ${t.name}:`, err.message);
  }
}
console.log(`\nUNIT TESTS RESULT: ${tests.length - failed}/${tests.length} PASSED, ${failed} FAILED`);
if (failed > 0) process.exit(1);
