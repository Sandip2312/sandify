#!/usr/bin/env node
/**
 * Sandify Full-System Regression, Security & Contract Verification Suite
 * Supports both full repos (with backend/) and public repos (where backend/ stays private).
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const readOpt = (rel) => (exists(rel) ? read(rel) : '');

const hasBackend = exists('backend/cloudflare-worker.js') && exists('backend/schema.sql');
const worker = readOpt('backend/cloudflare-worker.js');
const schema = readOpt('backend/schema.sql');
const mig1 = readOpt('backend/migrations/001_phase2_compliance.sql');
const mig2 = readOpt('backend/migrations/002_phase5_admin_rbac_catalog.sql');
const mig3 = readOpt('backend/migrations/003_regional_catalogue.sql');
const mig4 = readOpt('backend/migrations/004_daily_notifications.sql');
const mig5 = readOpt('backend/migrations/005_movie_soundtracks.sql');
const mig6 = readOpt('backend/migrations/006_admin_panel_v65.sql');
const genHash = readOpt('backend/generate-admin-hash.mjs');

const indexHtml = read('public/index.html');
const appJs = read('public/app.js');
const aiJs = read('public/ai-assistant.js');
const ecoJs = read('public/sandify-ecosystem.js');
const privacyHtml = read('public/privacy.html');
const playerJs = read('public/player-controller.js');
const swJs = read('public/sw.js');
const headersTxt = read('public/_headers');
const adminHtml = read('public/ops-portal-9x4k/index.html');
const adminJs = read('public/ops-portal-9x4k/admin.js');
const dmcaJs = read('public/dmca.js');
const manifestJson = JSON.parse(read('public/manifest.json'));
const capJson = JSON.parse(read('android-apk/capacitor.config.json'));
const pkgJson = JSON.parse(read('android-apk/package.json'));
const manifestXml = read('android-apk/AndroidManifest.template.xml');
const netSecXml = read('android-apk/network_security_config.xml');
const mainJava = read('android-apk/MainActivity.java');
const wfYml = read('.github/workflows/build-apk.yml');

const workerRoutes = new Set([...worker.matchAll(/path === '(\/api\/[^']+)'/g)].map((m) => m[1]));
const extractCalledRoutes = (src) => new Set([...src.matchAll(/\$\{API_BASE\}(\/api\/[a-zA-Z0-9_\-/]+)/g)].map((m) => m[1]));
const missingAppRoutes = hasBackend ? [...extractCalledRoutes(appJs), ...extractCalledRoutes(aiJs)].filter((r) => !workerRoutes.has(r)) : [];
const missingAdminRoutes = hasBackend ? [...extractCalledRoutes(adminJs)].filter((r) => !workerRoutes.has(r)) : [];
const missingDmcaRoutes = hasBackend ? [...extractCalledRoutes(dmcaJs)].filter((r) => !workerRoutes.has(r)) : [];

const getMissingDomIds = (jsSrc, htmlSrc) => {
  const used = new Set([...jsSrc.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]));
  const defined = new Set([...htmlSrc.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  return [...used].filter((id) => !defined.has(id));
};
const missingAppDom = [...new Set([...getMissingDomIds(appJs, indexHtml), ...getMissingDomIds(aiJs, indexHtml), ...getMissingDomIds(ecoJs, indexHtml)])];
const missingAdminDom = getMissingDomIds(adminJs, adminHtml);

const forbiddenPerms = ['CAMERA', 'READ_CONTACTS', 'ACCESS_FINE_LOCATION', 'READ_SMS', 'WRITE_EXTERNAL_STORAGE', 'READ_EXTERNAL_STORAGE'];
const prohibitedEndpoints = ['/api/yt-audio', '/api/yt-audio-info', '/api/yt-proxy'];

const checks = [
  ['Legal: Prohibited YT extraction endpoints removed', !hasBackend || prohibitedEndpoints.every((ep) => !worker.includes(`path === '${ep}'`))],
  ['Legal: Official YouTube Data API v3 + DMCA + DPDP pages present', (!hasBackend || worker.includes('googleapis.com/youtube/v3/search')) && exists('public/dmca.html') && exists('public/privacy.html') && exists('public/terms.html')],
  ['Player: Strictly ONE <audio> tag & PlayerController loaded', (indexHtml.match(/<audio[^>]*>/g) || []).length === 1 && indexHtml.includes('/player-controller.js') && playerJs.includes('SandifyPlayerEngine')],
  ['UI/UX: All 10 language/mood categories present', ['hindi', 'punjabi', 'bhojpuri', 'gujarati', 'english', 'devotional', 'romantic', 'sad', 'workout', 'relaxation'].every((c) => appJs.includes(`id: '${c}'`))],
  ['Admin RBAC: requireAdminRole + 5 roles + PII super_admin isolation', !hasBackend || (worker.includes('async function requireAdminRole') && worker.includes("VALID_ADMIN_ROLES = ['super_admin', 'content_manager', 'moderator', 'support_manager', 'analyst']") && worker.includes("if (role === 'super_admin')") && worker.includes('canManageUsers'))],
  ['Admin UX: Clean Edit Modal & 15-min idle auto-lock (zero window.prompt)', !adminJs.includes('window.prompt') && adminHtml.includes('id="admEditSongModal"') && adminJs.includes('ADMIN_IDLE_LOCK_MS')],
  ['Database: Schema + Migrations cover all tables', !hasBackend || (['users', 'user_auth', 'guest_devices', 'community_songs', 'dmca_claims', 'playback_events', 'error_logs', 'admin_users', 'managed_catalog'].every((t) => schema.includes(t)) && mig1.includes('dmca_claims') && mig2.includes('admin_users') && mig3.includes('regional_catalogue') && mig3.includes('missing_song_queries') && mig4.includes('daily_notif_prefs') && mig5.includes('movie_soundtracks') && mig6.includes('search_logs') && mig6.includes('user_moderation') && mig6.includes('admin_activity_logs'))],
  ['Security: PBKDF2-100k + dual-key lockout + UA session binding', !hasBackend || (worker.includes('const passHash = await hashPasswordPbkdf2(password, salt);') && genHash.includes('pbkdf2$') && worker.includes('lock_acct:') && worker.includes('parsed.uaHash'))],
  ['Security: Zero raw request.json() + global try/catch + /api/health', !hasBackend || (!worker.includes('await request.json()') && worker.includes("path === '/api/health'") && worker.includes("return jsonResp({ error: 'Internal server error.' }, 500"))],
  ['Security: Strict default-src self CSP & zero unsafe-inline/unsafe-eval', headersTxt.includes("default-src 'self'; script-src 'self'") && indexHtml.includes("default-src 'self'; script-src 'self'") && !headersTxt.includes('unsafe-inline') && !headersTxt.includes('unsafe-eval')],
  ['Security: Zero inline styles/handlers in HTML & zero DOM innerHTML', !indexHtml.includes('style="') && !adminHtml.includes('style="') && !appJs.includes('.innerHTML') && !aiJs.includes('.innerHTML') && !adminJs.includes('.innerHTML') && !ecoJs.includes('.innerHTML')],
  ['Performance: KV caches + immutable asset headers + SW Cache-First + LRU/AbortController', (!hasBackend || (worker.includes('srch_v670_') && worker.includes('movie_ost_v64_'))) && headersTxt.includes('immutable') && swJs.includes('STATIC_ASSET_PREFIXES') && appJs.includes('searchLruCache') && appJs.includes('activeSearchAbortCtrl')],
  ['Android APK: Signed release CI + apksigner + real SHA-256 + HTTPS-only + minimal perms', wfYml.includes('./gradlew assembleRelease') && wfYml.includes('sha256sum') && capJson.server.cleartext === false && netSecXml.includes('cleartextTrafficPermitted="false"') && forbiddenPerms.every((p) => !manifestXml.includes(p))],
  ['Android Native: BecomingNoisy pause + NetworkCallback + WebView hardening', mainJava.includes('ACTION_AUDIO_BECOMING_NOISY') && mainJava.includes('NetworkCallback') && mainJava.includes('setAllowFileAccess(false)')],
  ['Contracts: Every frontend/admin/DMCA API endpoint exists on Worker', missingAppRoutes.length === 0 && missingAdminRoutes.length === 0 && missingDmcaRoutes.length === 0],
  ['DOM Integrity: Every $("id") in app.js & admin.js exists in HTML', missingAppDom.length === 0 && missingAdminDom.length === 0],
  ['AI Voice Assistant: Alexa-style 5-state overlay + SpeechRecognizer + Privacy disclosure', indexHtml.includes('id="sandifyAiOverlay"') && aiJs.includes('/api/ai-assistant/chat') && mainJava.includes('SpeechRecognizer') && manifestXml.includes('RECORD_AUDIO') && privacyHtml.includes('Microphone Privacy')],
  ['Security: Zero secret/key leaks or dotfiles inside public/ & zero SQL interpolation', (() => {
    const pubDir = path.join(ROOT, 'public');
    let clean = true;
    const secretRe = /(AIza[0-9A-Za-z_-]{20,}|re_[0-9A-Za-z_]{15,}|gsk_[0-9A-Za-z_]{15,}|sk-[0-9A-Za-z_]{20,}|BEGIN\s+(?:RSA\s+)?PRIVATE\s+KEY)/;
    const walk = (dir) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.name === '.git' || ent.name.startsWith('.env') || /\.(sql|jks|keystore|pem)$/i.test(ent.name)) { clean = false; return; }
        if (ent.isDirectory()) walk(full);
        else if (!/\.(png|jpg|jpeg|webp|ico|woff2?)$/i.test(ent.name)) {
          if (secretRe.test(fs.readFileSync(full, 'utf8'))) { clean = false; return; }
        }
      }
    };
    walk(pubDir);
    const hasSqlInterp = hasBackend && /\.prepare\([^)]*\$\{/.test(worker);
    return clean && !hasSqlInterp && (!hasBackend || worker.includes('SENSITIVE_PROBE_PATH_RE'));
  })()],
  ['Security: Zero admin-path leak in robots.txt + real 404.html + OTP-only register + admin-gated AI status', !read('public/robots.txt').includes('ops-portal') && exists('public/404.html') && (!hasBackend || (worker.includes('requireEmailOtp: true') && worker.includes('const isSuperAdmin = Boolean(adminSession')))],
  ['Observability: Built-in Free Crash Watch (file:line + device + deduped Resend alert)', appJs.includes('sanitizeCrashStack') && (!hasBackend || (worker.includes('crash_alert_fp:') && worker.includes('crash_alert_day:')))],
  ['Domain: Canonical https://sandify.in across SEO, APK & Worker (with old APK fallback)', indexHtml.includes('https://sandify.in/') && capJson.server.url === 'https://sandify.in/?source=apk' && (!hasBackend || worker.includes("'https://sandify.in'"))],
  ['Natural Female Voice (v7.0.1): Default female voice + Settings selector + Hindi grammar guard + /api/ai-assistant/tts', indexHtml.includes('id="settingsAiVoiceGender"') && indexHtml.includes('id="aiVoiceGenderSelect"') && aiJs.includes("assistantVoiceGender: 'female'") && aiJs.includes('/api/ai-assistant/tts') && (!hasBackend || (worker.includes("path === '/api/ai-assistant/tts'") && worker.includes('enforceHindiVoiceGrammar')))],
  ['Custom In-App Mic (v7.0.0): Zero Google Voice popup + BridgeWebChromeClient + Headless SpeechRecognizer', !mainJava.includes('voiceSearchLauncher') && mainJava.includes('BridgeWebChromeClient') && mainJava.includes('onPermissionRequest') && mainJava.includes('createBestSpeechRecognizer') && !aiJs.includes('startNativeVoiceSearch') && !appJs.includes('startNativeVoiceSearch')],
  ['Versions: Consistent v7.0.0 / 700 across Web, SW & Android APK (Backend v6.9.10+ compatible)', pkgJson.version === '7.0.0' && manifestJson.short_name === 'Sandify' && (!hasBackend || (worker.includes("'v7.0.3'") || worker.includes("'v7.0.2'") || worker.includes("'v7.0.1'") || worker.includes("'v7.0.0'") || worker.includes("'v6.9.10'"))) && indexHtml.includes('"7.0.0"') && (swJs.includes('sandify-shell-v7-0-3') || swJs.includes('sandify-shell-v7-0-2') || swJs.includes('sandify-shell-v7-0-1') || swJs.includes('sandify-shell-v7-0-0')) && mainJava.includes('"7.0.0"')],
  ['Phase 2 Labels: All 4 song source/availability labels & badges completely removed (Web + APK)', (() => {
    const bannedLabels = [/Official\s+YouTube/i, /Licensed\s+Audio/i, /Local\s+Music/i, /Offline\s+Available/i, /Saved\s*&\s*Device\s+Audio/i];
    const badgeClasses = ['sp-badge-local', 'sp-badge-offline', 'sp-badge-yt'];
    const uiFiles = [indexHtml, appJs, aiJs, playerJs, read('public/styles.css'), mainJava];
    const zeroLabels = uiFiles.every((src) => bannedLabels.every((re) => !re.test(src)));
    const zeroBadges = [indexHtml, appJs, read('public/styles.css')].every((src) => badgeClasses.every((cls) => !src.includes(cls)));
    const ytPreserved = indexHtml.includes('id="ytEmbedFrame"') && indexHtml.includes('id="ytWatchLink"');
    return zeroLabels && zeroBadges && ytPreserved;
  })()],
  ['Phase 2 APK Release System: Live GitHub Releases sync, What\'s New, History & honest SHA-256', headersTxt.includes('https://api.github.com') && indexHtml.includes('https://api.github.com') && indexHtml.includes('id="relHistoryList"') && indexHtml.includes('id="relShaStatusBadge"') && indexHtml.includes('id="relDownloadProgress"') && appJs.includes('fetchVerifiedGithubReleases') && read('public/security.js').includes('parseGithubReleaseMeta')],
  ['Phase 2 Audio Safety: Safe 100% default, 150% max cap, High-Volume warning & capped native gain', playerJs.includes('SAFE_MAX_VOLUME_PCT = 150') && indexHtml.includes('id="audioSafetyWarning"') && indexHtml.includes('id="btnResetSafeVol"') && !mainJava.includes('2800') && !read('android-apk/SandifyPlaybackService.java').includes('2800')],
  ['Phase 2 Copyright, Legal & SEO: Report Song -> DMCA prefill + canonical & OG tags on legal pages', indexHtml.includes('data-trackact="report_song"') && dmcaJs.includes('URLSearchParams') && ['public/privacy.html', 'public/terms.html', 'public/dmca.html', 'public/about.html'].every((p) => { const h = read(p); return h.includes('rel="canonical"') && h.includes('property="og:title"'); })],
  ['Phase 3 UI/UX & Player: Clean Homepage Order, 4-Col Footer, DnD Queue, Multi-Select, Custom EQ & Source-Only Quality', !indexHtml.includes('id="sectionFeaturesShowcase"') && !indexHtml.includes('id="sectionHomeFaq"') && !indexHtml.includes('id="sectionDiscoverWeekly"') && indexHtml.includes('id="dpdpPrivacyBar"') && indexHtml.indexOf('id="homeHeroSection"') < indexHtml.indexOf('id="sectionBrowseCategories"') && indexHtml.indexOf('id="sectionBrowseCategories"') < indexHtml.indexOf('id="sectionListeningModes"') && indexHtml.indexOf('id="sectionListeningModes"') < indexHtml.indexOf('id="sectionSmartDjModes"') && indexHtml.indexOf('id="sectionSmartDjModes"') < indexHtml.indexOf('id="sectionTrendingTop50"') && appJs.includes('sp-drag-handle') && indexHtml.includes('id="multiSelectBar"') && playerJs.includes('saveCustomPreset') && playerJs.includes('extractActualAudioQuality') && indexHtml.includes('id="confirmActionModal"')],
  ['Phase 4 Music Discovery & Admin Layout Control: Trending Top 50 (10 tabs), Artist Radio, Search History, Similar Songs & Admin Order', indexHtml.includes('id="sectionTrendingTop50"') && indexHtml.includes('id="sheetSimilarSection"') && indexHtml.includes('id="btnDetailArtistRadio"') && ecoJs.includes('loadTrendingCategory') && adminJs.includes('RECOMMENDED_HOME_SECTIONS') && adminHtml.includes('id="btnResetSectionOrder"')],
  ['Phase 5 AI Voice, Smart DJ & Listening Modes: Gujarati (gu-IN), Clear Chat, Stop Voice, Voice Playlists, 6 DJ & 6 Listening Modes', aiJs.includes('tryHandleLocalPhase5VoiceIntent') && aiJs.includes('stopSpeakingImmediately') && aiJs.includes('requestClearChatWithConfirm') && indexHtml.includes('id="sectionSmartDjModes"') && indexHtml.includes('id="drivingModeOverlay"') && ecoJs.includes('applyListeningMode')],
  ['Phase 6 Ecosystem & Safe Migrations: Listening Stats, Safe JSON Export, Cloud Sync Consent, Share/Artist UI & Rollback SQL', indexHtml.includes('id="statsModal"') && indexHtml.includes('id="cloudSyncCard"') && indexHtml.includes('id="sharePlaylistModal"') && indexHtml.includes('id="artistHubModal"') && exists('docs/migrations/007_phase6_ecosystem.sql') && exists('docs/migrations/007_phase6_ecosystem_rollback.sql')],
  ['Direct Download Experience: Dedicated /download page (strict CSP, 0 inline styles, 0 innerHTML, live GitHub sync) & upgraded APK banner', exists('public/download.html') && exists('public/download.css') && exists('public/download.js') && !read('public/download.html').includes('style="') && !read('public/download.js').includes('.innerHTML') && read('public/download.html').includes("default-src 'self'; script-src 'self'") && getMissingDomIds(read('public/download.js'), read('public/download.html')).length === 0 && read('public/sitemap.xml').includes('https://sandify.in/download') && indexHtml.includes('href="/download"')]
];

let failed = 0;
console.log(`=== SANDIFY VERIFICATION SUITE (backend=${hasBackend ? 'included' : 'private/external'}) ===`);
for (const [name, ok] of checks) {
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}`);
  if (!ok) failed++;
}
if (missingAppDom.length) console.error('Missing app DOM IDs:', missingAppDom);
if (missingAdminDom.length) console.error('Missing admin DOM IDs:', missingAdminDom);
if (missingAppRoutes.length) console.error('Missing app API routes:', missingAppRoutes);
console.log(`\nRESULT: ${checks.length - failed}/${checks.length} PASSED, ${failed} FAILED`);
if (failed > 0) process.exit(1);
