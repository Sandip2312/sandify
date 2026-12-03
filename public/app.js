/* ============================================================================
 * Sandify v3.2 — Spotify Web & Android APK Engine (app.js)
 * Upgrades in v3.2:
 *  - Server-Side Device-Locked 30-Min Daily Guest Limit (Mobile & PC Fingerprint)
 *    Syncs with Cloudflare D1 so cache clear / Incognito / reinstall cannot bypass!
 *  - Prominent Login & Sign Up directly inside Android APK & Website
 *    (Auto-hides "Download APK" & Google WebView popup when inside Android APK)
 *  - Login-Gated Dual-Engine Spotify Playlist Importer (requires Free Sandify ID;
 *    shows clear Login/Signup error if guest tries to fetch; supports spotify.link & share text)
 *  - Real Artist Photos + Real Thumbnails + 300%+ Bluetooth Volume & Bass Booster
 *  - True Offline Mode (IndexedDB Blobs), Taste Auto-Play, Weekly "Sandify" Auto-Playlist
 *  - Pure DOM rendering (ZERO untrusted DOM strings), Strict Security & DPDP Controls
 * ============================================================================ */
'use strict';

(function () {
  const Sec = window.SandifySecurity;
  const OffDB = window.SandifyOfflineDB;

  const API_BASE = 'https://sandify-api.sandip2312.workers.dev';
  const GUEST_DAILY_LIMIT_SEC = 30 * 60;
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  const AUTO_SANDIFY_THRESHOLD = 4;

  const ALLOWED_IMAGE_HOSTS = [
    'saavncdn.com',
    'i.scdn.co',
    'mosaic.scdn.co',
    'image-cdn-ak.spotifycdn.com',
    'image-cdn-fa.spotifycdn.com',
    'lh3.googleusercontent.com'
  ];
  const ALLOWED_AUDIO_HOSTS = [
    'saavncdn.com',
    'cdnsrv.jio.com',
    new URL(API_BASE).hostname
  ];

  const LS_LIKED = 'sandify_liked_v1';
  const LS_HISTORY = 'sandify_history_v1';
  const LS_PLAYLISTS = 'sandify_playlists_v1';
  const LS_AUTO_SANDIFY = 'sandify_auto_playlist_v3';
  const LS_WEEKLY_PLAYS = 'sandify_weekly_plays_v3';
  const LS_TASTE = 'sandify_taste_v3';
  const LS_GUEST_USAGE = 'sandify_guest_usage_v2';
  const LS_MEMBER_PROFILE = 'sandify_member_v2';
  const LS_VISUALS_CACHE = 'sandify_visuals_cache_v31';
  const LS_BOOST_PREF = 'sandify_boost_pref_v31';

  const RECOMMENDED_COLLECTIONS = [
    { id: 'rec_bolly', title: 'Bollywood Central', sub: 'Jab baje toh seedha dil ke taar chhede', query: 'bollywood central romantic hits 2026', grad: 'grad-bollywood', tag: 'Hindi' },
    { id: 'rec_punjabi', title: 'Punjabi 101', sub: 'Ultimate 101 Punjabi Hits with Diljit & Shubh', query: 'punjabi hits diljit shubh karan aujla', grad: 'grad-punjabi', tag: 'Punjabi' },
    { id: 'rec_bhojpuri', title: 'Bhojpuri Hits', sub: 'Non-stop Pawan Singh, Khesari & viral tracks', query: 'bhojpuri trending hits pawan singh khesari', grad: 'grad-bhojpuri', tag: 'Bhojpuri' },
    { id: 'rec_haryanvi', title: 'Haryanvi 101', sub: 'Ultimate Haryanvi hits & desi bangers', query: 'haryanvi top hits 2026', grad: 'grad-haryanvi', tag: 'Hindi' },
    { id: 'rec_indie', title: 'Indie India', sub: 'Best of the Indian Indie scene', query: 'indian indie acoustic hits anuv jain', grad: 'grad-indie', tag: 'Hindi' },
    { id: 'rec_tamil', title: 'Kollywood Cream', sub: 'Finest collection of Tamil hits', query: 'latest tamil hits anirudh', grad: 'grad-tamil', tag: 'Music' },
    { id: 'rec_telugu', title: 'Tollywood Pearls', sub: 'Finest Telugu songs of the year', query: 'latest telugu hits 2026', grad: 'grad-telugu', tag: 'Music' }
  ];

  const POPULAR_ARTISTS = [
    { name: 'Arijit Singh', query: 'Arijit Singh best songs', grad: 'grad-radio-gold' },
    { name: 'Yo Yo Honey Singh', query: 'Yo Yo Honey Singh hits', grad: 'grad-bollywood' },
    { name: 'Diljit Dosanjh', query: 'Diljit Dosanjh hits', grad: 'grad-radio-mint' },
    { name: 'Atif Aslam', query: 'Atif Aslam romantic songs', grad: 'grad-punjabi' },
    { name: 'Udit Narayan', query: 'Udit Narayan 90s hits', grad: 'grad-radio-lavender' },
    { name: 'A.R. Rahman', query: 'AR Rahman top songs', grad: 'grad-radio-aqua' },
    { name: 'Anirudh Ravichander', query: 'Anirudh Ravichander hits', grad: 'grad-tamil' },
    { name: 'Pawan Singh', query: 'Pawan Singh bhojpuri hits', grad: 'grad-bhojpuri' },
    { name: 'Vishal-Shekhar', query: 'Vishal Shekhar bollywood hits', grad: 'grad-radio-peach' },
    { name: 'Shreya Ghoshal', query: 'Shreya Ghoshal melody hits', grad: 'grad-radio-coral' }
  ];

  const POPULAR_RADIOS = [
    { artistKey: 'Arijit Singh', name: 'Arijit Singh Radio', sub: 'With Pritam, Sachet Tandon, Jeet Gannguli', query: 'Arijit Singh Pritam romantic', grad: 'grad-radio-gold', dark: true },
    { artistKey: 'Diljit Dosanjh', name: 'Diljit Dosanjh Radio', sub: 'With AP Dhillon, Karan Aujla, Shubh', query: 'Diljit Dosanjh AP Dhillon Shubh', grad: 'grad-radio-mint', dark: true },
    { artistKey: 'Sidhu Moose Wala', name: 'Sidhu Moose Wala Radio', sub: 'With Shubh, Sharry Mann, Prem Dhillon', query: 'Sidhu Moose Wala Punjabi', grad: 'grad-radio-lavender', dark: true },
    { artistKey: 'A.R. Rahman', name: 'A.R. Rahman Radio', sub: 'With Hariharan, Sonu Nigam, Mohit Chauhan', query: 'AR Rahman Hindi classics', grad: 'grad-radio-gold', dark: true },
    { artistKey: 'Kishore Kumar', name: 'Kishore Kumar Radio', sub: 'With Mukesh, Mohammed Rafi, RD Burman', query: 'Kishore Kumar evergreen hits', grad: 'grad-radio-coral', dark: true },
    { artistKey: 'KK', name: 'KK Radio', sub: 'With Pritam, Atif Aslam, Vishal Mishra', query: 'KK evergreen bollywood songs', grad: 'grad-radio-aqua', dark: true },
    { artistKey: 'Shreya Ghoshal', name: 'Shreya Ghoshal Radio', sub: 'With Sachin-Jigar, Vishal-Shekhar, Atif', query: 'Shreya Ghoshal romantic songs', grad: 'grad-radio-peach', dark: true }
  ];

  const FEATURED_CHARTS = [
    { id: 'ch_top50', title: 'Top 50 India', badge: 'DAILY CHART', sub: 'Your daily update of the most played tracks in India', query: 'top 50 india trending hindi 2026', grad: 'grad-chart-top50' },
    { id: 'ch_hindi', title: 'Hot Hits Hindi', badge: 'WEEKLY CHART', sub: 'Hottest Hindi music India is listening to', query: 'hot hits hindi 2026', grad: 'grad-chart-india' },
    { id: 'ch_punjabi', title: 'Hot Hits Punjabi', badge: 'WEEKLY CHART', sub: 'Catch the hottest Punjabi bangers', query: 'hot hits punjabi 2026', grad: 'grad-punjabi' },
    { id: 'ch_best2026', title: 'Best of 2026', badge: '2026 SPECIAL', sub: 'Most streamed tracks of 2026', query: 'best bollywood songs 2026', grad: 'grad-best2026' },
    { id: 'ch_global', title: 'Top 50 Global', badge: 'DAILY CHART', sub: 'Top English & international viral hits', query: 'top english pop hits 2026', grad: 'grad-chart-global' },
    { id: 'ch_bhojpuri', title: 'Top Songs Bhojpuri', badge: 'REGIONAL CHART', sub: 'Trending Bhojpuri chartbusters', query: 'top bhojpuri songs 2026', grad: 'grad-chart-purple' }
  ];

  // Runtime state
  let currentQueue = [];
  let currentIndex = -1;
  let currentTrack = null;
  let isQueuePlaylistMode = false;
  let isShuffle = false;
  let isRepeat = false;
  let activeBlobUrl = null;
  let offlineIds = new Set();
  let offlineRecords = [];
  let activeView = 'home';
  let activeLibFilter = 'all';
  let activeHomeFilter = 'all';
  let currentDetailState = null;
  let deferredPwaPrompt = null;
  let pendingGoogleIdToken = null;
  let googleInitDone = false;
  let toastTimer = null;

  // Device Fingerprint & Server-Synced 30-Min Trial State
  let deviceId = '';
  let deviceType = 'Detecting...';
  let serverUsedSec = 0;
  let unsyncedDeltaSec = 0;
  let serverDeviceLocked = false;
  let inAndroidApk = false;

  // Real artwork map
  let visualsMap = { artists: {}, collections: {} };

  // Web Audio API 300%+ Bluetooth Volume & Bass Booster Engine
  let audioCtx = null;
  let gainNode = null;
  let bassFilterNode = null;
  let compressorNode = null;
  let webAudioReady = false;
  let boostVolumePct = 100;
  let bassBoostEnabled = false;

  let publicConfig = {
    totalDownloads: 0,
    totalUsers: 0,
    appVersion: 'v3.2.0',
    apkSize: '12 MB',
    apkDownloadUrl: '',
    noticeText: 'Sandify Official Android APK & Offline Music Player',
    accentColor: '#1ed760',
    googleClientId: ''
  };

  const $ = (id) => document.getElementById(id);

  function showToast(msg) {
    const el = $('toastBar');
    el.textContent = Sec.cleanUserInputText(msg, 120);
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 3600);
  }

  function todayKeyIST() {
    const istMs = Date.now() + (5.5 * 60 * 60 * 1000);
    return new Date(istMs).toISOString().slice(0, 10);
  }

  function readLocalJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeLocalJson(key, data) {
    try { localStorage.setItem(key, JSON.stringify(data)); } catch { /* quota */ }
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function sanitizeTrack(raw) {
    return {
      id: Sec.cleanUserInputText(raw.id || `${raw.title}-${raw.artist}`, 80),
      title: Sec.cleanUserInputText(raw.title || 'Unknown Track', 120),
      artist: Sec.cleanUserInputText(raw.artist || 'Unknown Artist', 120),
      cover: Sec.safeUrl(raw.cover || '', ALLOWED_IMAGE_HOSTS) || '/icons/icon-192.png',
      audioUrl: Sec.safeUrl(raw.audioUrl || '', ALLOWED_AUDIO_HOSTS),
      source: raw.source === 'spotify' ? 'spotify' : 'stream'
    };
  }

  // --------------------------------------------------------------------------
  // 0A. DEVICE FINGERPRINTING (Catches Exact Mobile / PC even after Cache Clear!)
  // --------------------------------------------------------------------------
  function detectDeviceEnvironment() {
    const ua = navigator.userAgent || '';
    inAndroidApk = Boolean(
      window.Capacitor ||
      window.location.protocol === 'capacitor:' ||
      (window.location.hostname === 'localhost' && /Android/i.test(ua))
    );

    if (/Android/i.test(ua)) {
      deviceType = inAndroidApk ? 'Android Mobile (APK)' : 'Android Mobile';
    } else if (/iPhone|iPad|iPod/i.test(ua)) {
      deviceType = 'iPhone / iPad';
    } else if (/Windows/i.test(ua)) {
      deviceType = 'Windows PC';
    } else if (/Macintosh|Mac OS/i.test(ua)) {
      deviceType = 'Mac PC';
    } else if (/Linux/i.test(ua)) {
      deviceType = 'Linux PC';
    } else {
      deviceType = 'Mobile / PC';
    }

    // Inside Android APK: hide "Download APK" button/banner & Web-only Google popup
    if (inAndroidApk) {
      $('btnDownloadApkTop').classList.add('hidden');
      $('apkBannerStrip').classList.add('hidden');
      $('googleStepBox').classList.add('hidden');
    }
  }

  function getWebGlRenderer() {
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl') || c.getContext('experimental-webgl');
      if (!gl) return 'nogl';
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      return dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : 'gl';
    } catch {
      return 'nogl';
    }
  }

  async function computeDeviceFingerprint() {
    const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } })();
    const rawSignals = [
      screen.width,
      screen.height,
      screen.colorDepth,
      Math.round((window.devicePixelRatio || 1) * 100),
      tz,
      navigator.language || '',
      navigator.platform || '',
      navigator.hardwareConcurrency || 0,
      navigator.deviceMemory || 0,
      navigator.maxTouchPoints || 0,
      getWebGlRenderer()
    ].join('|');

    try {
      const buf = new TextEncoder().encode(`sandify-dev-v32:${rawSignals}`);
      const hashBuf = await crypto.subtle.digest('SHA-256', buf);
      deviceId = Array.from(new Uint8Array(hashBuf)).slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      // Fallback non-crypto deterministic hash
      let h = 2166136261;
      for (let i = 0; i < rawSignals.length; i++) {
        h ^= rawSignals.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      deviceId = 'dev' + Math.abs(h).toString(16).padStart(12, '0');
    }
    updateDeviceBadgeUi();
  }

  function updateDeviceBadgeUi() {
    const shortId = deviceId ? deviceId.slice(0, 8).toUpperCase() : '...';
    const typeEl = $('deviceBadgeType');
    if (typeEl) typeEl.textContent = `${deviceType} (ID: ${shortId})`;

    const timeEl = $('deviceBadgeTime');
    if (timeEl) {
      if (isLifetimeUnlocked()) {
        timeEl.textContent = 'Lifetime Free Unlocked';
      } else {
        const left = Math.max(0, GUEST_DAILY_LIMIT_SEC - getEffectiveGuestUsedSec());
        timeEl.textContent = left > 0 ? `Guest: ${formatTime(left)} left` : '30-Min Limit Over';
      }
    }
  }

  function getLocalGuestSecToday() {
    const rec = readLocalJson(LS_GUEST_USAGE, { date: todayKeyIST(), sec: 0 });
    return (rec && rec.date === todayKeyIST()) ? Math.max(0, Math.floor(Number(rec.sec) || 0)) : 0;
  }

  function saveLocalGuestSecToday(sec) {
    writeLocalJson(LS_GUEST_USAGE, { date: todayKeyIST(), sec: Math.max(0, Math.floor(sec)) });
  }

  function getEffectiveGuestUsedSec() {
    return Math.min(GUEST_DAILY_LIMIT_SEC, Math.max(getLocalGuestSecToday(), serverUsedSec + unsyncedDeltaSec));
  }

  async function syncGuestDeviceWithServer(forceDelta) {
    if (isLifetimeUnlocked() || !navigator.onLine || !deviceId) return;
    const deltaToSend = typeof forceDelta === 'number' ? forceDelta : unsyncedDeltaSec;
    unsyncedDeltaSec = Math.max(0, unsyncedDeltaSec - deltaToSend);

    try {
      const res = await fetch(`${API_BASE}/api/guest/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId, deviceType, deltaSec: deltaToSend })
      });
      if (!res.ok) return;
      const data = await res.json();
      if (Number.isFinite(Number(data.usedSeconds))) {
        serverUsedSec = Math.max(serverUsedSec, Math.floor(Number(data.usedSeconds)));
        saveLocalGuestSecToday(Math.max(getLocalGuestSecToday(), serverUsedSec));
      }
      serverDeviceLocked = Boolean(data.locked || serverUsedSec >= GUEST_DAILY_LIMIT_SEC);
      updateMemberUi();
      if (serverDeviceLocked) {
        const audio = $('audioEngine');
        if (audio && !audio.paused) audio.pause();
      }
    } catch {
      unsyncedDeltaSec += deltaToSend;
    }
  }

  // --------------------------------------------------------------------------
  // 0B. WEB AUDIO 300%+ BLUETOOTH VOLUME & BASS BOOSTER ENGINE
  // --------------------------------------------------------------------------
  function ensureWebAudioBooster() {
    const audio = $('audioEngine');
    if (webAudioReady) {
      if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return true;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx || !audio) return false;
    try {
      audioCtx = new Ctx();
      const source = audioCtx.createMediaElementSource(audio);

      bassFilterNode = audioCtx.createBiquadFilter();
      bassFilterNode.type = 'lowshelf';
      bassFilterNode.frequency.value = 85;
      bassFilterNode.gain.value = bassBoostEnabled ? 7 : 0;

      gainNode = audioCtx.createGain();
      gainNode.gain.value = Math.max(0, Math.min(3.5, boostVolumePct / 100));

      compressorNode = audioCtx.createDynamicsCompressor();
      compressorNode.threshold.value = -6;
      compressorNode.knee.value = 18;
      compressorNode.ratio.value = 10;
      compressorNode.attack.value = 0.003;
      compressorNode.release.value = 0.18;

      source.connect(bassFilterNode);
      bassFilterNode.connect(gainNode);
      gainNode.connect(compressorNode);
      compressorNode.connect(audioCtx.destination);

      audio.volume = 1.0;
      webAudioReady = true;
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return true;
    } catch {
      return false;
    }
  }

  function setBoostVolume(pct, savePref = true) {
    const clamped = Math.max(0, Math.min(350, Math.round(Number(pct) || 100)));
    boostVolumePct = clamped;
    const audio = $('audioEngine');
    if (clamped > 100) ensureWebAudioBooster();

    if (webAudioReady && gainNode) {
      gainNode.gain.setTargetAtTime(clamped / 100, audioCtx.currentTime, 0.02);
      audio.volume = 1.0;
    } else if (audio) {
      audio.volume = Math.min(1, clamped / 100);
    }

    if ($('volumeBar')) $('volumeBar').value = Math.min(300, clamped);
    if ($('sheetVolBar')) $('sheetVolBar').value = Math.min(300, clamped);
    if ($('modalVolBar')) $('modalVolBar').value = clamped;

    const labelText = `${clamped}%`;
    ['volPctLabel', 'sheetVolPct', 'modalVolPct'].forEach((id) => {
      const el = $(id);
      if (el) { el.textContent = labelText; el.classList.toggle('boosted', clamped > 100); }
    });

    const btDesk = $('btnOpenBoostModal');
    if (btDesk) {
      btDesk.classList.toggle('active', clamped > 100 || bassBoostEnabled);
      btDesk.textContent = clamped > 100 ? `BT ${clamped}%` : 'BT Boost';
    }
    const btMob = $('btnPlayerBoostMob');
    if (btMob) {
      btMob.classList.toggle('active', clamped > 100 || bassBoostEnabled);
      btMob.textContent = clamped > 100 ? `${clamped}%` : '300%';
    }
    document.querySelectorAll('[data-volpreset]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.volpreset) === clamped);
    });
    if (savePref) writeLocalJson(LS_BOOST_PREF, { pct: clamped, bass: bassBoostEnabled });
  }

  function toggleBassBoost() {
    ensureWebAudioBooster();
    bassBoostEnabled = !bassBoostEnabled;
    if (bassFilterNode && audioCtx) {
      bassFilterNode.gain.setTargetAtTime(bassBoostEnabled ? 7 : 0, audioCtx.currentTime, 0.03);
    }
    if ($('btnSheetBassToggle')) {
      $('btnSheetBassToggle').textContent = bassBoostEnabled ? 'Bass Boost: ON' : 'Bass Boost: OFF';
      $('btnSheetBassToggle').classList.toggle('active', bassBoostEnabled);
    }
    if ($('btnModalBassToggle')) {
      $('btnModalBassToggle').textContent = bassBoostEnabled ? 'Bluetooth Bass Boost: ON' : 'Bluetooth Bass Boost: OFF';
      $('btnModalBassToggle').classList.toggle('btn-primary', bassBoostEnabled);
      $('btnModalBassToggle').classList.toggle('btn-secondary', !bassBoostEnabled);
    }
    writeLocalJson(LS_BOOST_PREF, { pct: boostVolumePct, bass: bassBoostEnabled });
    showToast(bassBoostEnabled ? 'Bluetooth Bass Boost ON (+7dB)' : 'Bluetooth Bass Boost OFF');
  }

  // --------------------------------------------------------------------------
  // 1. AUTO-PLAYLIST "Sandify" (4+ Plays/Week) & TASTE ENGINE
  // --------------------------------------------------------------------------
  function getAutoSandifyTracks() {
    const arr = readLocalJson(LS_AUTO_SANDIFY, []);
    return Array.isArray(arr) ? arr : [];
  }

  function recordPlayForTasteAndAutoPlaylist(track) {
    if (!track || !track.id) return;
    const now = Date.now();
    const weekly = readLocalJson(LS_WEEKLY_PLAYS, {});
    const prevList = Array.isArray(weekly[track.id]) ? weekly[track.id] : [];
    const recent = prevList.filter((ts) => now - ts <= WEEK_MS);
    recent.push(now);
    weekly[track.id] = recent;
    Object.keys(weekly).forEach((k) => {
      if (!Array.isArray(weekly[k]) || !weekly[k].some((ts) => now - ts <= WEEK_MS)) delete weekly[k];
    });
    writeLocalJson(LS_WEEKLY_PLAYS, weekly);

    if (recent.length >= AUTO_SANDIFY_THRESHOLD) {
      const autoList = getAutoSandifyTracks();
      if (!autoList.some((t) => t.id === track.id)) {
        autoList.unshift(sanitizeTrack(track));
        writeLocalJson(LS_AUTO_SANDIFY, autoList.slice(0, 150));
        showToast(`"${track.title}" auto-added to your "Sandify" playlist (${recent.length} plays this week)!`);
        renderLibraryAll();
        renderHomeQuickGrid();
      }
    }

    const taste = readLocalJson(LS_TASTE, { artists: {} });
    if (!taste.artists) taste.artists = {};
    const primaryArtist = String(track.artist || '').split(',')[0].trim();
    if (primaryArtist && primaryArtist.toLowerCase() !== 'unknown artist') {
      taste.artists[primaryArtist] = (taste.artists[primaryArtist] || 0) + 1;
      taste.artists = Object.fromEntries(Object.entries(taste.artists).sort((a, b) => b[1] - a[1]).slice(0, 25));
      writeLocalJson(LS_TASTE, taste);
    }
  }

  function getTopTasteArtistsString() {
    const taste = readLocalJson(LS_TASTE, { artists: {} });
    return Object.entries(taste.artists || {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n]) => n).join(' ');
  }

  async function refillTasteBasedAutoQueue(seedTrack) {
    if (!navigator.onLine) return;
    const primaryArtist = String((seedTrack && seedTrack.artist) || '').split(',')[0].trim();
    const tasteStr = getTopTasteArtistsString();
    try {
      const res = await fetch(`${API_BASE}/api/recommend?artist=${encodeURIComponent(primaryArtist)}&taste=${encodeURIComponent(tasteStr)}`);
      if (!res.ok) return;
      const data = await res.json();
      const recs = Array.isArray(data.tracks) ? data.tracks.map(sanitizeTrack) : [];
      const existingIds = new Set(currentQueue.map((t) => t.id));
      const fresh = recs.filter((t) => !existingIds.has(t.id));
      if (fresh.length) {
        currentQueue = currentQueue.concat(fresh.slice(0, 12));
        renderQueueModal();
      }
    } catch { /* ignore */ }
  }

  // --------------------------------------------------------------------------
  // 2. TRUE OFFLINE MODE (IndexedDB Blobs)
  // --------------------------------------------------------------------------
  async function refreshOfflineCacheState() {
    try {
      offlineRecords = await OffDB.getAllOfflineTracks();
      offlineIds = new Set(offlineRecords.map((r) => r.id));
    } catch {
      offlineRecords = [];
      offlineIds = new Set();
    }
    renderLibraryAll();
    renderHomeQuickGrid();
    if (activeView === 'offline') renderOfflineView();
    updatePlayerButtons();
  }

  async function saveTrackForOffline(track) {
    if (!track) return;
    if (offlineIds.has(track.id)) { showToast('Already saved for Offline listening!'); return; }
    if (!navigator.onLine) { showToast('Connect to internet once to save song offline.'); return; }

    await Sec.locks.run(`offline-${track.id}`, async () => {
      showToast(`Saving "${track.title}" for offline playback...`);
      try {
        let audioUrl = track.audioUrl;
        if (!audioUrl) audioUrl = await resolveTrackAudioIfNeeded(track);
        const safeAudio = Sec.safeUrl(audioUrl, ALLOWED_AUDIO_HOSTS);
        if (!safeAudio) throw new Error('Audio link unavailable.');

        const res = await fetch(`${API_BASE}/api/audio-proxy?url=${encodeURIComponent(safeAudio)}`);
        if (!res.ok) throw new Error('Offline download failed.');
        const audioBlob = await res.blob();
        if (!audioBlob || audioBlob.size < 1024) throw new Error('Empty audio data.');

        await OffDB.saveTrackOffline(track, audioBlob, null);
        await refreshOfflineCacheState();
        showToast(`Saved Offline! "${track.title}" ab bina internet ke chalega.`);
      } catch (err) {
        showToast(Sec.cleanUserInputText(err.message || 'Could not save offline.', 100));
      }
    });
  }

  async function savePlaylistForOffline(tracks) {
    if (!Array.isArray(tracks) || !tracks.length) return;
    const toSave = tracks.filter((t) => !offlineIds.has(t.id)).slice(0, 15);
    if (!toSave.length) { showToast('Songs in this playlist are already saved offline!'); return; }
    showToast(`Saving ${toSave.length} songs offline...`);
    let done = 0;
    for (const t of toSave) {
      try {
        let url = t.audioUrl;
        if (!url) url = await resolveTrackAudioIfNeeded(t);
        const safeAudio = Sec.safeUrl(url, ALLOWED_AUDIO_HOSTS);
        if (!safeAudio) continue;
        const res = await fetch(`${API_BASE}/api/audio-proxy?url=${encodeURIComponent(safeAudio)}`);
        if (!res.ok) continue;
        const blob = await res.blob();
        if (blob && blob.size > 1024) { await OffDB.saveTrackOffline(t, blob, null); done++; }
      } catch { /* skip */ }
    }
    await refreshOfflineCacheState();
    showToast(`Offline ready: ${done} songs saved to your phone!`);
  }

  function updateOnlineBadge() {
    const badge = $('offlineStatusBadge');
    if (navigator.onLine) badge.classList.add('hidden');
    else { badge.classList.remove('hidden'); showToast('Offline Mode — Playing from Offline Downloads!'); }
  }

  // --------------------------------------------------------------------------
  // 3. AUTHENTICATION (APK & WEB SIGNUP/LOGIN + DEVICE-LOCKED 30-MIN TRIAL)
  // --------------------------------------------------------------------------
  function getMember() {
    const m = readLocalJson(LS_MEMBER_PROFILE, null);
    return (m && m.plan === 'lifetime_free' && typeof m.token === 'string' && m.token.length >= 24) ? m : null;
  }

  function isLifetimeUnlocked() { return Boolean(getMember()); }

  function updateMemberUi() {
    const chip = $('btnTrialChip');
    const loginTop = $('btnLoginSignupTop');
    const loginMobLib = $('btnLoginMobLib');
    const heroBtn = $('btnOpenSignupHero');
    const delBtn = $('btnDeleteMyAccount');
    const importGate = $('importLoginGate');
    const member = getMember();

    if (member) {
      const first = Sec.cleanUserInputText(member.name || 'Member', 16).split(' ')[0];
      chip.textContent = `${first} • Free`;
      chip.classList.add('unlocked');
      loginTop.textContent = 'Account';
      if (loginMobLib) loginMobLib.textContent = `${first} (Free)`;
      heroBtn.classList.add('hidden');
      delBtn.classList.remove('hidden');
      if (importGate) importGate.classList.add('hidden');
      updateDeviceBadgeUi();
      return;
    }

    const left = Math.max(0, GUEST_DAILY_LIMIT_SEC - getEffectiveGuestUsedSec());
    chip.classList.remove('unlocked');
    chip.textContent = left > 0 ? `${formatTime(left)}` : '0:00 Locked';
    loginTop.textContent = 'Login / Sign Up';
    if (loginMobLib) loginMobLib.textContent = 'Login / Sign Up';
    heroBtn.classList.remove('hidden');
    delBtn.classList.add('hidden');
    if (importGate) importGate.classList.remove('hidden');
    updateDeviceBadgeUi();
  }

  function checkGuestCanPlay(openModalIfBlocked) {
    if (isLifetimeUnlocked()) return true;
    const used = getEffectiveGuestUsedSec();
    if (serverDeviceLocked || used >= GUEST_DAILY_LIMIT_SEC) {
      const audio = $('audioEngine');
      if (audio && !audio.paused) audio.pause();
      if (openModalIfBlocked) {
        openAuthModal(
          `Is device (${deviceType}) par aaj ka 30-minute guest limit poora ho gaya hai! Apni Free Sandify ID banayein ya Login karein aur Lifetime Free Unlimited suniye.`,
          'signup'
        );
      }
      return false;
    }
    return true;
  }

  // Count guest playing seconds & sync to Cloudflare D1 every 15 seconds (Device Lock!)
  setInterval(() => {
    if (isLifetimeUnlocked()) return;
    const audio = $('audioEngine');
    if (!audio || audio.paused || audio.ended || !audio.currentSrc) return;

    const nextLocal = getEffectiveGuestUsedSec() + 1;
    saveLocalGuestSecToday(nextLocal);
    unsyncedDeltaSec += 1;
    updateMemberUi();

    if (unsyncedDeltaSec >= 15 || nextLocal >= GUEST_DAILY_LIMIT_SEC) {
      syncGuestDeviceWithServer();
    }

    if (nextLocal >= GUEST_DAILY_LIMIT_SEC) {
      serverDeviceLocked = true;
      audio.pause();
      openAuthModal(
        `Is device (${deviceType}) par aaj ka 30-minute guest limit poora ho gaya hai! Apni Free Sandify ID banayein ya Login karein aur Lifetime Free Unlimited suniye.`,
        'signup'
      );
    }
  }, 1000);

  function setAuthStatus(msg, type = '') {
    const el = $('authModalStatus');
    el.textContent = Sec.cleanUserInputText(msg, 180);
    el.className = type ? `status-msg ${type}` : 'status-msg';
  }

  function switchAuthTab(tabName) {
    const isLogin = tabName === 'login';
    $('tabSignupBtn').classList.toggle('active', !isLogin);
    $('tabLoginBtn').classList.toggle('active', isLogin);
    $('authTabSignup').classList.toggle('hidden', isLogin);
    $('authTabLogin').classList.toggle('hidden', !isLogin);
    setAuthStatus('');
  }

  function openAuthModal(customSub, defaultTab = 'signup') {
    const member = getMember();
    setAuthStatus('');
    updateDeviceBadgeUi();

    if (member) {
      $('authModalTitle').textContent = 'My Sandify Account';
      $('accountLoggedInBox').classList.remove('hidden');
      $('authGuestContainer').classList.add('hidden');
      $('accountProfileSummary').textContent = `${member.name} (${member.email}) • Lifetime Free Active`;
      $('authModal').classList.remove('hidden');
      return;
    }

    $('authModalTitle').textContent = 'Login / Create Free Sandify ID';
    $('accountLoggedInBox').classList.add('hidden');
    $('authGuestContainer').classList.remove('hidden');
    if (customSub) $('authModalSub').textContent = customSub;
    switchAuthTab(defaultTab);
    $('authModal').classList.remove('hidden');

    if (!inAndroidApk) initGoogleSignInButton();
  }

  function closeAuthModal() { $('authModal').classList.add('hidden'); }

  // Native Direct Sign Up (100% Working in Android APK & Website!)
  async function handleDirectSignup(e) {
    e.preventDefault();
    const name = Sec.cleanUserInputText($('sNameInput').value, 80);
    const mobile = Sec.isValidIndianMobile($('sMobileInput').value);
    const email = Sec.isValidEmail($('sEmailInput').value);
    const password = $('sPasswordInput').value || '';

    if (name.length < 2) { setAuthStatus('Apna poora naam dalein.', 'error'); return; }
    if (!mobile) { setAuthStatus('10-digit valid Indian mobile number dalein (6-9 se start).', 'error'); return; }
    if (!email) { setAuthStatus('Sahi Email ID dalein.', 'error'); return; }
    if (password.length < 6) { setAuthStatus('Kam se kam 6 akshar ka Password / PIN dalein.', 'error'); return; }
    if (!$('sDpdpConsent').checked) { setAuthStatus('Privacy Policy checkbox tick karein.', 'error'); return; }

    await Sec.locks.run('direct-signup', async () => {
      $('btnDirectSignup').disabled = true;
      setAuthStatus('Creating your Lifetime Free Sandify ID...');
      try {
        const res = await fetch(`${API_BASE}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name, mobile, email, password, dpdpConsent: true, deviceId, deviceType
          })
        });
        const data = await res.json();
        if (!res.ok || !data.userToken) throw new Error(data.error || 'Signup failed.');

        completeLocalUnlock(data.user, data.userToken);
        if (Number.isFinite(Number(data.totalUsers))) {
          $('liveUsersCount').textContent = Math.floor(Number(data.totalUsers)).toLocaleString('en-IN');
        }
        $('sPasswordInput').value = '';
        setAuthStatus('Success! Lifetime Free Sandify ID ban gayi hai!', 'success');
        showToast('Welcome! Sandify Lifetime Free & Spotify Import Unlocked!');
        setTimeout(closeAuthModal, 800);
      } catch (err) {
        setAuthStatus(err.message || 'Signup error.', 'error');
      } finally {
        $('btnDirectSignup').disabled = false;
      }
    });
  }

  // Native Direct Login (100% Working in Android APK & Website!)
  async function handleDirectLogin(e) {
    e.preventDefault();
    const identifier = Sec.cleanUserInputText($('lIdentifierInput').value, 160);
    const password = $('lPasswordInput').value || '';
    if (!identifier || password.length < 6) {
      setAuthStatus('Apna registered Mobile/Email aur Password dalein.', 'error');
      return;
    }

    await Sec.locks.run('direct-login', async () => {
      $('btnDirectLogin').disabled = true;
      setAuthStatus('Verifying account...');
      try {
        const res = await fetch(`${API_BASE}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier, password, deviceId, deviceType })
        });
        const data = await res.json();
        if (!res.ok || !data.userToken) throw new Error(data.error || 'Login failed.');

        completeLocalUnlock(data.user, data.userToken);
        $('lPasswordInput').value = '';
        setAuthStatus('Login Successful! Lifetime Free Active.', 'success');
        showToast(`Welcome back, ${data.user.name}!`);
        setTimeout(closeAuthModal, 700);
      } catch (err) {
        setAuthStatus(err.message || 'Login failed.', 'error');
      } finally {
        $('btnDirectLogin').disabled = false;
      }
    });
  }

  // Google 1-Tap (Web Browser Only — hidden in Android APK WebView)
  function initGoogleSignInButton() {
    if (inAndroidApk) return;
    const clientId = publicConfig.googleClientId;
    const host = $('googleBtnContainer');
    const hint = $('googleHintMsg');
    if (!clientId) { hint.textContent = 'Neeche direct form se 10 second mein Free ID banayein.'; return; }
    if (!window.google || !window.google.accounts || !window.google.accounts.id) {
      setTimeout(initGoogleSignInButton, 700);
      return;
    }
    if (!googleInitDone) {
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: handleGoogleCredentialResponse,
        auto_select: false,
        cancel_on_tap_outside: true
      });
      googleInitDone = true;
    }
    host.textContent = '';
    window.google.accounts.id.renderButton(host, {
      theme: 'filled_black', size: 'large', shape: 'pill', text: 'continue_with', width: 290
    });
  }

  async function handleGoogleCredentialResponse(response) {
    if (!response || !response.credential) return;
    await Sec.locks.run('google-preview', async () => {
      setAuthStatus('Verifying your Gmail ID...');
      try {
        const res = await fetch(`${API_BASE}/api/auth/google-check`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: response.credential })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Google verification failed.');

        if (data.alreadyRegistered && data.user && data.userToken) {
          completeLocalUnlock(data.user, data.userToken);
          showToast('Welcome back! Lifetime Free restored.');
          closeAuthModal();
          return;
        }
        pendingGoogleIdToken = response.credential;
        $('gNameInput').value = Sec.cleanUserInputText(data.name || '', 80);
        $('gEmailInput').value = Sec.isValidEmail(data.email || '');
        $('googleVerifiedBadge').textContent = `Verified Gmail: ${data.email}`;
        $('googleStepBox').classList.add('hidden');
        $('directSignupForm').classList.add('hidden');
        $('googleCompleteForm').classList.remove('hidden');
        setAuthStatus('Step 2: Apna 10-digit mobile number daalkar Lifetime Free activate karein.', 'success');
      } catch (err) {
        setAuthStatus(err.message || 'Google verify error.', 'error');
      }
    });
  }

  async function handleGoogleCompleteSubmit(e) {
    e.preventDefault();
    const name = Sec.cleanUserInputText($('gNameInput').value, 80);
    const mobile = Sec.isValidIndianMobile($('gMobileInput').value);
    if (!pendingGoogleIdToken || name.length < 2 || !mobile || !$('gDpdpConsent').checked) {
      setAuthStatus('Enter valid name, 10-digit Indian mobile number, and accept Privacy Policy.', 'error');
      return;
    }
    await Sec.locks.run('google-reg', async () => {
      $('btnGoogleActivate').disabled = true;
      try {
        const res = await fetch(`${API_BASE}/api/auth/google-register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: pendingGoogleIdToken, name, mobile, dpdpConsent: true, deviceType })
        });
        const data = await res.json();
        if (!res.ok || !data.userToken) throw new Error(data.error || 'Registration failed.');
        pendingGoogleIdToken = null;
        completeLocalUnlock(data.user, data.userToken);
        if (Number.isFinite(Number(data.totalUsers))) {
          $('liveUsersCount').textContent = Math.floor(Number(data.totalUsers)).toLocaleString('en-IN');
        }
        showToast('Sandify Lifetime Free Unlocked!');
        closeAuthModal();
      } catch (err) {
        setAuthStatus(err.message || 'Activation failed.', 'error');
      } finally {
        $('btnGoogleActivate').disabled = false;
      }
    });
  }

  function completeLocalUnlock(user, userToken) {
    serverDeviceLocked = false;
    writeLocalJson(LS_MEMBER_PROFILE, {
      name: Sec.cleanUserInputText(user.name || 'Member', 80),
      email: Sec.isValidEmail(user.email || ''),
      plan: 'lifetime_free',
      token: userToken
    });
    updateMemberUi();
  }

  function logoutCurrentAccount() {
    localStorage.removeItem(LS_MEMBER_PROFILE);
    updateMemberUi();
    syncGuestDeviceWithServer(0);
    closeAuthModal();
    showToast('Logged out. Device guest timer active.');
  }

  // --------------------------------------------------------------------------
  // 4. AUDIO PLAYBACK ENGINE (CORS Proxy for 300% Boost + Offline + Taste Queue)
  // --------------------------------------------------------------------------
  async function resolveTrackAudioIfNeeded(track) {
    if (track.audioUrl) return track.audioUrl;
    if (!navigator.onLine) return '';
    const q = `${track.title} ${track.artist}`.trim();
    const res = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(q)}&limit=1`);
    if (!res.ok) return '';
    const data = await res.json();
    const first = Array.isArray(data.tracks) && data.tracks[0] ? sanitizeTrack(data.tracks[0]) : null;
    if (first && first.audioUrl) { track.audioUrl = first.audioUrl; return first.audioUrl; }
    return '';
  }

  async function playFromQueue(tracks, index, isPlaylistMode) {
    if (!tracks[index]) return;
    if (!isLifetimeUnlocked()) {
      await syncGuestDeviceWithServer(0);
      if (!checkGuestCanPlay(true)) return;
    }

    ensureWebAudioBooster();

    isQueuePlaylistMode = Boolean(isPlaylistMode);
    currentQueue = tracks.slice();
    currentIndex = index;
    const track = currentQueue[index];
    currentTrack = track;

    $('playerTitle').textContent = track.title;
    $('playerArtist').textContent = track.artist;
    $('playerCover').src = track.cover;
    $('sheetTitle').textContent = track.title;
    $('sheetArtist').textContent = track.artist;
    $('sheetCover').src = track.cover;
    $('sheetQueueLabel').textContent = isQueuePlaylistMode ? 'Playing from Playlist' : 'Smart Taste Radio • Auto-Play';

    const audio = $('audioEngine');
    if (activeBlobUrl) { URL.revokeObjectURL(activeBlobUrl); activeBlobUrl = null; }

    let playableSrc = '';
    try {
      const offRec = await OffDB.getOfflineTrack(track.id);
      if (offRec && offRec.audioBlob) {
        activeBlobUrl = URL.createObjectURL(offRec.audioBlob);
        playableSrc = activeBlobUrl;
        $('playerArtist').textContent = `${track.artist} • Offline`;
      }
    } catch { /* ignore */ }

    if (!playableSrc) {
      if (!navigator.onLine) {
        $('playerArtist').textContent = `${track.artist} • Not saved offline`;
        showToast('Internet off! Sirf Offline saved gaane chal sakte hain.');
        return;
      }
      let streamUrl = track.audioUrl;
      if (!streamUrl) {
        $('playerArtist').textContent = `${track.artist} • Matching audio...`;
        streamUrl = await resolveTrackAudioIfNeeded(track);
      }
      const verifiedDirect = Sec.safeUrl(streamUrl, ALLOWED_AUDIO_HOSTS);
      if (!verifiedDirect) {
        $('playerArtist').textContent = `${track.artist} • Audio unavailable`;
        return;
      }
      playableSrc = `${API_BASE}/api/audio-proxy?url=${encodeURIComponent(verifiedDirect)}`;
      $('playerArtist').textContent = track.artist;
    }

    audio.src = playableSrc;
    try {
      if (audioCtx && audioCtx.state === 'suspended') await audioCtx.resume();
      await audio.play();
    } catch { /* autoplay wait */ }

    saveToHistory(track);
    recordPlayForTasteAndAutoPlaylist(track);
    updatePlayerButtons();
    updateMediaSession(track);

    if (!isQueuePlaylistMode && currentQueue.length - currentIndex <= 2) refillTasteBasedAutoQueue(track);
    if (currentQueue[currentIndex + 1] && !currentQueue[currentIndex + 1].audioUrl && navigator.onLine) {
      resolveTrackAudioIfNeeded(currentQueue[currentIndex + 1]).catch(() => {});
    }
    if (activeView === 'playlist' && currentDetailState) renderDetailTrackList(currentDetailState.tracks);
  }

  function playStep(delta) {
    if (!currentQueue.length) return;
    if (isRepeat && delta === 1) { playFromQueue(currentQueue, currentIndex, isQueuePlaylistMode); return; }
    let nextIdx;
    if (isShuffle && currentQueue.length > 1) {
      nextIdx = Math.floor(Math.random() * currentQueue.length);
    } else {
      nextIdx = currentIndex + delta;
      if (nextIdx >= currentQueue.length) {
        if (!isQueuePlaylistMode && currentTrack && navigator.onLine) {
          refillTasteBasedAutoQueue(currentTrack).then(() => {
            if (currentIndex + 1 < currentQueue.length) playFromQueue(currentQueue, currentIndex + 1, false);
          });
          return;
        }
        nextIdx = 0;
      }
      if (nextIdx < 0) nextIdx = currentQueue.length - 1;
    }
    playFromQueue(currentQueue, nextIdx, isQueuePlaylistMode);
  }

  function updatePlayerButtons() {
    const audio = $('audioEngine');
    const icon = audio.paused ? '\u25B6' : '\u23F8';
    $('btnPlayPause').textContent = icon;
    $('btnSheetPlayPause').textContent = icon;

    const liked = currentTrack && isLiked(currentTrack.id);
    $('btnPlayerLike').textContent = liked ? '\u2665' : '\u2661';
    $('btnPlayerLike').classList.toggle('active', Boolean(liked));
    $('btnSheetLike').textContent = liked ? '\u2665 Liked' : '\u2661 Like';

    const isOff = currentTrack && offlineIds.has(currentTrack.id);
    $('btnPlayerOffline').textContent = isOff ? '\u2713' : '\u2193';
    $('btnPlayerOffline').classList.toggle('active', Boolean(isOff));
    $('btnSheetOffline').textContent = isOff ? '\u2713 Offline' : '\u2193 Save Offline';
  }

  function updateMediaSession(track) {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        artwork: [{ src: track.cover, sizes: '256x256', type: 'image/png' }]
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => playStep(-1));
      navigator.mediaSession.setActionHandler('nexttrack', () => playStep(1));
    } catch { /* ignore */ }
  }

  // --------------------------------------------------------------------------
  // 5. NAVIGATION & REAL PHOTO HOME FEED RENDERERS
  // --------------------------------------------------------------------------
  function switchView(viewName) {
    activeView = viewName;
    ['Home', 'Search', 'Playlist', 'Library', 'Offline', 'Import'].forEach((v) => {
      const el = $('view' + v);
      if (el) el.classList.toggle('hidden', v.toLowerCase() !== viewName);
    });
    $('btnTopHome').classList.toggle('active', viewName === 'home');
    document.querySelectorAll('.sp-mnav-btn').forEach((b) => b.classList.toggle('active', b.dataset.nav === viewName));
    $('mainScroll').scrollTop = 0;

    if (viewName === 'library') renderLibraryAll();
    if (viewName === 'offline') renderOfflineView();
    if (viewName === 'import') updateMemberUi();
  }

  function getSafeVisualUrl(raw) { return Sec.safeUrl(raw || '', ALLOWED_IMAGE_HOSTS); }

  function renderHomeQuickGrid() {
    const grid = $('homeQuickGrid');
    grid.textContent = '';
    const autoCount = getAutoSandifyTracks().length;
    const likedCount = readLocalJson(LS_LIKED, []).length;
    const offCount = offlineRecords.length;

    const top50Img = getSafeVisualUrl(visualsMap.collections.ch_top50);
    const bollyImg = getSafeVisualUrl(visualsMap.collections.rec_bolly);
    const punjabiImg = getSafeVisualUrl(visualsMap.collections.rec_punjabi);

    const items = [
      { title: `Sandify (${autoCount})`, thumbClass: 'thumb-sandify', glyph: 'S', imgUrl: '', onClick: openAutoSandifyPlaylist },
      { title: `Liked Songs (${likedCount})`, thumbClass: 'thumb-liked', glyph: '\u2665', imgUrl: '', onClick: openLikedPlaylist },
      { title: `Offline (${offCount})`, thumbClass: 'thumb-offline', glyph: '\u2193', imgUrl: '', onClick: () => switchView('offline') },
      { title: 'Top 50 India', thumbClass: 'grad-chart-top50', glyph: '50', imgUrl: top50Img, onClick: () => openDynamicCollection('Top 50 India', 'DAILY CHART', 'Most played tracks in India', 'top 50 india trending hindi 2026', 'grad-chart-top50', false, top50Img) },
      { title: 'Bollywood Central', thumbClass: 'grad-bollywood', glyph: 'B', imgUrl: bollyImg, onClick: () => openDynamicCollection('Bollywood Central', 'PLAYLIST', 'Non-stop Bollywood hits', 'bollywood central romantic hits 2026', 'grad-bollywood', false, bollyImg) },
      { title: 'Punjabi 101', thumbClass: 'grad-punjabi', glyph: 'P', imgUrl: punjabiImg, onClick: () => openDynamicCollection('Punjabi 101', 'PLAYLIST', 'Ultimate Punjabi bangers', 'punjabi hits diljit shubh karan aujla', 'grad-punjabi', false, punjabiImg) }
    ];

    items.forEach((it) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sp-quick-card';
      if (it.imgUrl) {
        const img = document.createElement('img');
        img.className = 'sp-lib-thumb';
        img.src = it.imgUrl;
        img.alt = it.title;
        img.loading = 'lazy';
        btn.appendChild(img);
      } else {
        const th = document.createElement('div');
        th.className = `sp-lib-thumb ${it.thumbClass}`;
        th.textContent = it.glyph;
        btn.appendChild(th);
      }
      const lbl = document.createElement('div');
      lbl.className = 'sp-quick-title';
      lbl.textContent = it.title;
      btn.appendChild(lbl);
      btn.addEventListener('click', it.onClick);
      grid.appendChild(btn);
    });
  }

  function createTrackCarouselCard(track) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'sp-card';
    const artWrap = document.createElement('div');
    artWrap.className = 'sp-card-art-wrap';
    const img = document.createElement('img');
    img.className = 'sp-card-art';
    img.src = track.cover;
    img.alt = track.title;
    img.loading = 'lazy';
    const fab = document.createElement('span');
    fab.className = 'sp-play-fab';
    fab.textContent = '\u25B6';
    artWrap.append(img, fab);
    const title = document.createElement('div');
    title.className = 'sp-card-title';
    title.textContent = track.title;
    const sub = document.createElement('div');
    sub.className = 'sp-card-sub';
    sub.textContent = track.artist;
    card.append(artWrap, title, sub);
    card.addEventListener('click', () => playFromQueue([track], 0, false));
    return card;
  }

  function createVisualCard({ title, sub, badge, grad, dark, isCircle, imageUrl, showOverlayOnPhoto, onClick }) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'sp-card';
    const artWrap = document.createElement('div');
    artWrap.className = isCircle ? 'sp-card-art-wrap circle' : 'sp-card-art-wrap';

    const safePhoto = getSafeVisualUrl(imageUrl);
    if (safePhoto) {
      const photoWrap = document.createElement('div');
      photoWrap.className = 'sp-card-photo-wrap';
      const img = document.createElement('img');
      img.className = 'sp-card-art';
      img.src = safePhoto;
      img.alt = title;
      img.loading = 'lazy';
      photoWrap.appendChild(img);
      if (showOverlayOnPhoto) {
        const ov = document.createElement('div');
        ov.className = 'sp-card-photo-overlay';
        const b = document.createElement('span');
        b.className = 'sp-card-photo-badge';
        b.textContent = badge || 'SANDIFY';
        const h = document.createElement('div');
        h.className = 'sp-card-photo-title';
        h.textContent = title;
        ov.append(b, h);
        photoWrap.appendChild(ov);
      }
      artWrap.appendChild(photoWrap);
    } else {
      const tile = document.createElement('div');
      tile.className = `sp-card-gradient-tile ${grad}${dark ? ' dark-text' : ''}`;
      const b = document.createElement('span');
      b.className = 'sp-tile-badge';
      b.textContent = badge || 'SANDIFY';
      const h = document.createElement('div');
      h.className = 'sp-tile-heading';
      h.textContent = title;
      tile.append(b, h);
      artWrap.appendChild(tile);
    }

    const fab = document.createElement('span');
    fab.className = 'sp-play-fab';
    fab.textContent = '\u25B6';
    artWrap.appendChild(fab);
    const t = document.createElement('div');
    t.className = 'sp-card-title';
    t.textContent = title;
    const s = document.createElement('div');
    s.className = 'sp-card-sub';
    s.textContent = sub;
    card.append(artWrap, t, s);
    card.addEventListener('click', onClick);
    return card;
  }

  function renderCuratedShelves() {
    const recEl = $('shelfRecommended');
    recEl.textContent = '';
    RECOMMENDED_COLLECTIONS.forEach((c) => {
      if (activeHomeFilter !== 'all' && activeHomeFilter !== 'music' && c.tag.toLowerCase() !== activeHomeFilter) return;
      const thumb = visualsMap.collections[c.id] || '';
      recEl.appendChild(createVisualCard({
        title: c.title, sub: c.sub, badge: 'RECOMMENDED', grad: c.grad,
        imageUrl: thumb, showOverlayOnPhoto: true,
        onClick: () => openDynamicCollection(c.title, 'RECOMMENDED PLAYLIST', c.sub, c.query, c.grad, false, thumb)
      }));
    });

    const artEl = $('shelfPopularArtists');
    artEl.textContent = '';
    POPULAR_ARTISTS.forEach((a) => {
      const photo = visualsMap.artists[a.name] || '';
      artEl.appendChild(createVisualCard({
        title: a.name, sub: 'Artist', badge: 'ARTIST', grad: a.grad, dark: a.grad.includes('radio'),
        isCircle: true, imageUrl: photo, showOverlayOnPhoto: false,
        onClick: () => openDynamicCollection(a.name, 'POPULAR ARTIST', `Top hits by ${a.name}`, a.query, a.grad, true, photo)
      }));
    });

    const radEl = $('shelfPopularRadio');
    radEl.textContent = '';
    POPULAR_RADIOS.forEach((r) => {
      const photo = visualsMap.artists[r.artistKey] || '';
      radEl.appendChild(createVisualCard({
        title: r.name, sub: r.sub, badge: 'RADIO', grad: r.grad, dark: r.dark,
        imageUrl: photo, showOverlayOnPhoto: true,
        onClick: () => openDynamicCollection(r.name, 'POPULAR RADIO', r.sub, r.query, r.grad, false, photo)
      }));
    });

    const chEl = $('shelfCharts');
    chEl.textContent = '';
    FEATURED_CHARTS.forEach((ch) => {
      const thumb = visualsMap.collections[ch.id] || '';
      chEl.appendChild(createVisualCard({
        title: ch.title, sub: ch.sub, badge: ch.badge, grad: ch.grad,
        imageUrl: thumb, showOverlayOnPhoto: true,
        onClick: () => openDynamicCollection(ch.title, ch.badge, ch.sub, ch.query, ch.grad, false, thumb)
      }));
    });
  }

  function renderRecentsShelf() {
    const hist = readLocalJson(LS_HISTORY, []);
    const sec = $('sectionRecents');
    const shelf = $('shelfRecents');
    if (!hist.length) { sec.classList.add('hidden'); return; }
    sec.classList.remove('hidden');
    shelf.textContent = '';
    hist.slice(0, 12).forEach((t) => shelf.appendChild(createTrackCarouselCard(t)));
  }

  async function loadHomeVisuals() {
    const cached = readLocalJson(LS_VISUALS_CACHE, null);
    if (cached && cached.artists && cached.collections) {
      visualsMap = cached;
      renderCuratedShelves();
      renderHomeQuickGrid();
    }
    if (!navigator.onLine) return;
    try {
      const res = await fetch(`${API_BASE}/api/home-visuals`);
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.artists && data.collections) {
        visualsMap = data;
        writeLocalJson(LS_VISUALS_CACHE, data);
        renderCuratedShelves();
        renderHomeQuickGrid();
      }
    } catch { /* ignore */ }
  }

  async function loadHomeLiveShelves() {
    if (!navigator.onLine) return;
    try {
      const res = await fetch(`${API_BASE}/api/home`);
      if (!res.ok) throw new Error('fallback');
      const data = await res.json();
      renderTrackCarousel($('shelfPopularAlbums'), (data.popularAlbums || []).map(sanitizeTrack));
      renderTrackCarousel($('shelfNewReleases'), (data.newReleases || []).map(sanitizeTrack));
      renderTrackCarousel($('shelfFocus'), (data.focus || []).map(sanitizeTrack));
    } catch {
      try {
        const r = await fetch(`${API_BASE}/api/trending`);
        const d = await r.json();
        const tracks = (d.tracks || []).map(sanitizeTrack);
        renderTrackCarousel($('shelfPopularAlbums'), tracks.slice(0, 12));
        renderTrackCarousel($('shelfNewReleases'), tracks.slice(12, 24));
      } catch { /* offline */ }
    }
  }

  function renderTrackCarousel(container, tracks) {
    container.textContent = '';
    if (!tracks.length) {
      const p = document.createElement('p');
      p.className = 'status-msg';
      p.textContent = 'Connect to internet to load live daily songs (or open Offline Downloads).';
      container.appendChild(p);
      return;
    }
    tracks.forEach((t) => container.appendChild(createTrackCarouselCard(t)));
  }

  // --------------------------------------------------------------------------
  // 6. PLAYLIST DETAIL, LIBRARY, SEARCH & LOGIN-GATED SPOTIFY IMPORT
  // --------------------------------------------------------------------------
  function openStaticPlaylistView({ id, type, title, desc, gradClass, glyph, isCircle, coverUrl, tracks, canDelete }) {
    currentDetailState = { id, type, title, desc, gradClass, glyph, isCircle, coverUrl, tracks, canDelete };
    switchView('playlist');

    const coverBox = $('detailCoverBox');
    coverBox.className = `sp-detail-cover ${gradClass || 'thumb-sandify'}${isCircle ? ' circle' : ''}`;
    coverBox.textContent = '';
    const safeCover = getSafeVisualUrl(coverUrl);
    if (safeCover) {
      const img = document.createElement('img');
      img.src = safeCover;
      img.alt = title;
      coverBox.appendChild(img);
    } else {
      coverBox.textContent = glyph || title.charAt(0).toUpperCase();
    }

    $('detailType').textContent = type;
    $('detailTitle').textContent = title;
    $('detailDesc').textContent = `${desc} • ${tracks.length} songs`;
    $('detailStatusMsg').textContent = '';
    $('btnDetailDeletePl').classList.toggle('hidden', !canDelete);
    renderDetailTrackList(tracks);
  }

  async function openDynamicCollection(title, type, desc, query, gradClass, isCircle, coverUrl) {
    openStaticPlaylistView({
      id: 'dyn_' + query, type, title, desc, gradClass, glyph: title.charAt(0), isCircle, coverUrl, tracks: [], canDelete: false
    });
    if (!navigator.onLine) { $('detailStatusMsg').textContent = 'You are offline. Open Offline Downloads.'; return; }
    $('detailStatusMsg').textContent = `Loading "${title}"...`;
    try {
      const res = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(query)}&limit=25`);
      const data = await res.json();
      const tracks = (data.tracks || []).map(sanitizeTrack);
      if (currentDetailState && currentDetailState.title === title) {
        currentDetailState.tracks = tracks;
        if (!coverUrl && tracks[0] && tracks[0].cover) {
          const coverBox = $('detailCoverBox');
          coverBox.textContent = '';
          const img = document.createElement('img');
          img.src = tracks[0].cover;
          img.alt = title;
          coverBox.appendChild(img);
        }
        $('detailDesc').textContent = `${desc} • ${tracks.length} songs`;
        $('detailStatusMsg').textContent = tracks.length ? '' : 'No songs found.';
        renderDetailTrackList(tracks);
      }
    } catch {
      $('detailStatusMsg').textContent = 'Failed to load songs.';
    }
  }

  function openAutoSandifyPlaylist() {
    const tracks = getAutoSandifyTracks();
    openStaticPlaylistView({
      id: 'auto_sandify', type: 'AUTO PLAYLIST • UPDATED WEEKLY', title: 'Sandify',
      desc: 'Jo gaane aap week mein 4–5 baar sunte hain woh yahan apne-aap add ho jate hain',
      gradClass: 'thumb-sandify', glyph: 'S', coverUrl: tracks[0] ? tracks[0].cover : '', tracks, canDelete: false
    });
    if (!tracks.length) {
      $('detailStatusMsg').textContent = 'Abhi yeh playlist khali hai — jaise hi aap koi song week mein 4 baar sunenge, woh automatic "Sandify" playlist mein add ho jayega!';
    }
  }

  function openLikedPlaylist() {
    openStaticPlaylistView({
      id: 'liked_songs', type: 'PERSONAL LIBRARY', title: 'Liked Songs',
      desc: 'Saved privately on your device', gradClass: 'thumb-liked', glyph: '\u2665',
      tracks: readLocalJson(LS_LIKED, []), canDelete: false
    });
  }

  function renderTrackRowsInto(container, tracks, isPlaylistMode, isOfflineList) {
    container.textContent = '';
    if (!tracks.length) {
      const p = document.createElement('p');
      p.className = 'status-msg';
      p.textContent = isOfflineList ? 'No songs saved offline yet. Tap ↓ on any song to save it offline!' : 'No songs here yet.';
      container.appendChild(p);
      return;
    }
    const frag = document.createDocumentFragment();
    tracks.slice(0, 250).forEach((track, idx) => {
      const isPlaying = currentTrack && currentTrack.id === track.id;
      const isSavedOff = offlineIds.has(track.id);
      const row = document.createElement('div');
      row.className = isPlaying ? 'sp-track-row playing' : 'sp-track-row';

      const num = document.createElement('div');
      num.className = 'sp-track-num';
      num.textContent = isPlaying ? '\u25B6' : String(idx + 1);

      const img = document.createElement('img');
      img.className = 'sp-track-thumb';
      img.src = track.cover || '/icons/icon-192.png';
      img.alt = track.title;
      img.loading = 'lazy';

      const info = document.createElement('div');
      info.className = 'sp-track-info';
      const title = document.createElement('div');
      title.className = 'sp-track-title';
      title.textContent = track.title;
      const artist = document.createElement('div');
      artist.className = 'sp-track-artist';
      artist.textContent = track.artist;
      info.append(title, artist);
      info.addEventListener('click', () => {
        if (isPlaylistMode) playFromQueue(tracks, idx, true);
        else playFromQueue([track], 0, false);
      });

      const btns = document.createElement('div');
      btns.className = 'sp-track-btns';
      if (isSavedOff) {
        const badge = document.createElement('span');
        badge.className = 'sp-badge-offline';
        badge.textContent = 'Offline';
        btns.appendChild(badge);
      }
      if (isOfflineList) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'sp-act-btn';
        delBtn.textContent = 'Remove';
        delBtn.addEventListener('click', async () => {
          await OffDB.deleteOfflineTrack(track.id);
          await refreshOfflineCacheState();
          showToast('Removed from offline storage.');
        });
        btns.appendChild(delBtn);
      } else {
        const offBtn = document.createElement('button');
        offBtn.type = 'button';
        offBtn.className = isSavedOff ? 'sp-act-btn active' : 'sp-act-btn';
        offBtn.textContent = isSavedOff ? '\u2713' : '\u2193';
        offBtn.title = 'Save for Offline Listening';
        offBtn.addEventListener('click', () => saveTrackForOffline(track));

        const likeBtn = document.createElement('button');
        likeBtn.type = 'button';
        const lk = isLiked(track.id);
        likeBtn.className = lk ? 'sp-act-btn active' : 'sp-act-btn';
        likeBtn.textContent = lk ? '\u2665' : '\u2661';
        likeBtn.addEventListener('click', () => {
          toggleLike(track);
          const nowLk = isLiked(track.id);
          likeBtn.className = nowLk ? 'sp-act-btn active' : 'sp-act-btn';
          likeBtn.textContent = nowLk ? '\u2665' : '\u2661';
        });
        btns.append(offBtn, likeBtn);
      }
      row.append(num, img, info, btns);
      frag.appendChild(row);
    });
    container.appendChild(frag);
  }

  function renderDetailTrackList(tracks) { renderTrackRowsInto($('detailTrackList'), tracks, true, false); }

  function renderOfflineView() {
    const mb = (offlineRecords.reduce((acc, r) => acc + (r.sizeBytes || 0), 0) / (1024 * 1024)).toFixed(1);
    $('offlineSummaryDesc').textContent = `${offlineRecords.length} songs saved on this device (${mb} MB) • Works in Airplane Mode.`;
    renderTrackRowsInto($('offlineTrackList'), offlineRecords.map((r) => ({ id: r.id, title: r.title, artist: r.artist, cover: r.cover || '/icons/icon-192.png', audioUrl: '' })), true, true);
  }

  function renderQueueModal() {
    const upcoming = currentQueue.slice(Math.max(0, currentIndex));
    $('queueTasteHint').textContent = isQueuePlaylistMode
      ? `Playing playlist (${upcoming.length} songs remaining).`
      : `Taste Auto-Play Active (${getTopTasteArtistsString() || 'Discovering your taste'}) — similar songs auto-queued!`;
    renderTrackRowsInto($('queueModalList'), upcoming, isQueuePlaylistMode, false);
  }

  function renderLibraryInto(container) {
    container.textContent = '';
    const autoCount = getAutoSandifyTracks().length;
    const likedCount = readLocalJson(LS_LIKED, []).length;
    const offCount = offlineRecords.length;
    const userPlaylists = readLocalJson(LS_PLAYLISTS, []);

    const makeItem = (name, sub, thumbClass, glyph, onClick) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sp-lib-item';
      const th = document.createElement('div');
      th.className = `sp-lib-thumb ${thumbClass}`;
      th.textContent = glyph;
      const meta = document.createElement('div');
      meta.className = 'sp-lib-meta';
      const n = document.createElement('div');
      n.className = 'sp-lib-name';
      n.textContent = name;
      const s = document.createElement('div');
      s.className = 'sp-lib-sub';
      s.textContent = sub;
      meta.append(n, s);
      btn.append(th, meta);
      btn.addEventListener('click', onClick);
      return btn;
    };

    if (activeLibFilter === 'all' || activeLibFilter === 'playlists') {
      container.appendChild(makeItem('Sandify', `Auto Playlist • ${autoCount} songs (4+/wk)`, 'thumb-sandify', 'S', openAutoSandifyPlaylist));
      container.appendChild(makeItem('Liked Songs', `Playlist • ${likedCount} songs`, 'thumb-liked', '\u2665', openLikedPlaylist));
    }
    if (activeLibFilter === 'all' || activeLibFilter === 'offline') {
      container.appendChild(makeItem('Offline Downloads', `Device Storage • ${offCount} songs`, 'thumb-offline', '\u2193', () => switchView('offline')));
    }
    if (activeLibFilter === 'all' || activeLibFilter === 'playlists') {
      userPlaylists.forEach((pl) => {
        container.appendChild(makeItem(
          pl.name,
          `${pl.source === 'spotify' ? 'Spotify Import' : 'Custom'} • ${pl.tracks.length} songs`,
          pl.source === 'spotify' ? 'thumb-import' : 'thumb-custom',
          pl.name.charAt(0).toUpperCase(),
          () => openStaticPlaylistView({
            id: pl.id,
            type: pl.source === 'spotify' ? 'SPOTIFY IMPORTED PLAYLIST' : 'CUSTOM PLAYLIST',
            title: pl.name,
            desc: `Added on ${pl.importedAt}`,
            gradClass: pl.source === 'spotify' ? 'thumb-import' : 'thumb-custom',
            glyph: pl.name.charAt(0).toUpperCase(),
            coverUrl: pl.tracks[0] ? pl.tracks[0].cover : '',
            tracks: pl.tracks,
            canDelete: true
          })
        ));
      });
    }
  }

  function renderLibraryAll() {
    renderLibraryInto($('sidebarLibraryList'));
    renderLibraryInto($('mobileLibraryList'));
  }

  function createCustomPlaylist(e) {
    e.preventDefault();
    const name = Sec.cleanUserInputText($('newPlNameInput').value, 60);
    if (!name) return;
    const pls = readLocalJson(LS_PLAYLISTS, []);
    pls.unshift({ id: 'pl_' + Date.now(), name, source: 'custom', importedAt: todayKeyIST(), tracks: currentTrack ? [sanitizeTrack(currentTrack)] : [] });
    writeLocalJson(LS_PLAYLISTS, pls.slice(0, 30));
    $('newPlNameInput').value = '';
    $('createPlModal').classList.add('hidden');
    renderLibraryAll();
    showToast(`Playlist "${name}" created!`);
  }

  async function executeSearch(rawQuery) {
    const q = Sec.cleanUserInputText(rawQuery, 100);
    if (!q) return;
    $('desktopSearchInput').value = q;
    $('mobileSearchInput').value = q;
    switchView('search');

    const statusEl = $('searchStatusMsg');
    if (!navigator.onLine) {
      statusEl.textContent = 'You are offline — showing matching Offline Downloads.';
      const filtered = offlineRecords
        .filter((r) => `${r.title} ${r.artist}`.toLowerCase().includes(q.toLowerCase()))
        .map((r) => ({ id: r.id, title: r.title, artist: r.artist, cover: r.cover, audioUrl: '' }));
      renderTrackRowsInto($('searchResultsList'), filtered, false, false);
      return;
    }

    await Sec.locks.run('search-music', async () => {
      statusEl.textContent = `Searching "${q}"...`;
      try {
        const res = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(q)}&limit=25`);
        const data = await res.json();
        const tracks = (data.tracks || []).map(sanitizeTrack);
        renderTrackRowsInto($('searchResultsList'), tracks, false, false);
        statusEl.textContent = tracks.length ? `Found ${tracks.length} songs for "${q}".` : `No songs found for "${q}".`;
      } catch {
        statusEl.textContent = 'Search failed. Check your connection.';
      }
    });
  }

  // LOGIN-GATED DUAL-ENGINE SPOTIFY PLAYLIST IMPORTER
  async function handleSpotifyImport(e) {
    e.preventDefault();
    const statusEl = $('spotifyStatusMsg');
    const member = getMember();

    // STRICT LOGIN REQUIREMENT: If customer has not created an ID yet, show clear error & open Signup!
    if (!member) {
      statusEl.className = 'status-msg error';
      statusEl.textContent = 'Error: Spotify playlist fetch karne ke liye pehle apni Free Sandify ID banayein ya Login karein!';
      showToast('Pehle apni Free Sandify ID banayein!');
      openAuthModal('Spotify playlist import karne ke liye pehle 10 second mein apni Free Sandify ID banayein ya Login karein!', 'signup');
      return;
    }

    const rawText = $('spotifyUrlInput').value.trim();
    const urlExtract = rawText.match(/https?:\/\/[^\s"'<>]+/i);
    const candidateUrl = urlExtract ? urlExtract[0] : rawText;
    const safeSpotify = Sec.safeUrl(candidateUrl, ['open.spotify.com', 'spotify.link', 'spoti.fi', 'spotify.app.link']);
    const cleanName = Sec.cleanUserInputText($('customPlaylistName').value, 60);

    if (!safeSpotify) {
      statusEl.className = 'status-msg error';
      statusEl.textContent = 'Valid public Spotify link paste karein (open.spotify.com/playlist/... ya spotify.link/...).';
      return;
    }

    await Sec.locks.run('spotify-import', async () => {
      $('btnSpotifyImport').disabled = true;
      statusEl.className = 'status-msg';
      statusEl.textContent = 'Fetching all songs from Spotify (supports 1000+ songs)...';
      try {
        const res = await fetch(`${API_BASE}/api/spotify-playlist`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-User-Token': member.token
          },
          body: JSON.stringify({ playlistUrl: safeSpotify })
        });
        const data = await res.json();
        if (res.status === 401 || data.requireLogin) {
          statusEl.className = 'status-msg error';
          statusEl.textContent = data.error || 'Pehle Login / Create Free ID karein!';
          openAuthModal('Spotify playlist fetch karne ke liye apni Free Sandify ID se Login karein!', 'login');
          return;
        }
        if (!res.ok || !Array.isArray(data.tracks) || !data.tracks.length) {
          throw new Error(data.error || 'Playlist fetch nahi ho payi. Ensure playlist Public ho.');
        }

        const sanitized = data.tracks.map((t) => sanitizeTrack({ ...t, source: 'spotify', audioUrl: '' }));
        const plObj = {
          id: 'sp_' + Date.now(),
          name: cleanName || Sec.cleanUserInputText(data.playlistName || 'Spotify Playlist', 60),
          source: 'spotify',
          importedAt: todayKeyIST(),
          tracks: sanitized
        };
        const pls = readLocalJson(LS_PLAYLISTS, []);
        pls.unshift(plObj);
        writeLocalJson(LS_PLAYLISTS, pls.slice(0, 30));

        renderLibraryAll();
        statusEl.className = 'status-msg success';
        statusEl.textContent = `Success! "${plObj.name}" (${sanitized.length} songs) import ho gayi!`;
        showToast(`Imported "${plObj.name}" (${sanitized.length} songs)!`);
        openStaticPlaylistView({
          id: plObj.id, type: 'SPOTIFY IMPORTED PLAYLIST', title: plObj.name,
          desc: `Imported on ${plObj.importedAt}`, gradClass: 'thumb-import',
          glyph: plObj.name.charAt(0).toUpperCase(),
          coverUrl: sanitized[0] ? sanitized[0].cover : '',
          tracks: sanitized, canDelete: true
        });
      } catch (err) {
        statusEl.className = 'status-msg error';
        statusEl.textContent = Sec.cleanUserInputText(err.message || 'Spotify import failed.', 160);
      } finally {
        $('btnSpotifyImport').disabled = false;
      }
    });
  }

  async function handleCsvPlaylistUpload(e) {
    const file = e.target.files && e.target.files[0];
    const statusEl = $('csvImportStatus');
    if (!file) return;
    if (!isLifetimeUnlocked()) {
      statusEl.className = 'status-msg error';
      statusEl.textContent = 'CSV playlist import ke liye pehle apni Free Sandify ID banayein!';
      openAuthModal('Playlist upload karne ke liye pehle apni Free Sandify ID banayein!', 'signup');
      e.target.value = '';
      return;
    }
    if (file.size > 2 * 1024 * 1024 || !file.name.toLowerCase().endsWith('.csv')) {
      statusEl.textContent = 'Only .csv files under 2 MB are allowed.';
      e.target.value = '';
      return;
    }
    try {
      const text = await file.text();
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length < 2) throw new Error('CSV appears empty.');
      const headers = lines[0].toLowerCase().split(',').map((h) => h.replace(/"/g, '').trim());
      const titleIdx = headers.findIndex((h) => h.includes('track name') || h === 'name' || h === 'title');
      const artistIdx = headers.findIndex((h) => h.includes('artist'));
      if (titleIdx === -1) throw new Error('CSV must have a "Track Name" column (Exportify format).');

      const tracks = [];
      for (let i = 1; i < Math.min(lines.length, 1501); i++) {
        const cols = lines[i].match(/(".*?"|[^",\s]+)(?=\s*,|\s*$)/g) || lines[i].split(',');
        const rawTitle = (cols[titleIdx] || '').replace(/^"|"$/g, '');
        const rawArtist = artistIdx >= 0 ? (cols[artistIdx] || '').replace(/^"|"$/g, '') : '';
        const cleanT = Sec.cleanUserInputText(rawTitle, 120);
        if (!cleanT) continue;
        tracks.push(sanitizeTrack({
          id: `csv_${Date.now()}_${i}`, title: cleanT,
          artist: Sec.cleanUserInputText(rawArtist || 'Unknown Artist', 120),
          cover: '/icons/icon-192.png', audioUrl: '', source: 'spotify'
        }));
      }
      if (!tracks.length) throw new Error('No tracks parsed from CSV.');

      const plName = Sec.cleanUserInputText(file.name.replace(/\.csv$/i, ''), 60) || 'CSV Playlist';
      const pls = readLocalJson(LS_PLAYLISTS, []);
      pls.unshift({ id: 'csv_' + Date.now(), name: plName, source: 'spotify', importedAt: todayKeyIST(), tracks });
      writeLocalJson(LS_PLAYLISTS, pls.slice(0, 30));
      renderLibraryAll();
      statusEl.className = 'status-msg success';
      statusEl.textContent = `Imported ${tracks.length} songs from "${plName}"!`;
      showToast(`CSV Imported: ${tracks.length} songs!`);
    } catch (err) {
      statusEl.className = 'status-msg error';
      statusEl.textContent = Sec.cleanUserInputText(err.message || 'Invalid CSV.', 120);
    }
    e.target.value = '';
  }

  function toggleLike(track) {
    const liked = readLocalJson(LS_LIKED, []);
    const idx = liked.findIndex((t) => t.id === track.id);
    if (idx >= 0) liked.splice(idx, 1);
    else liked.unshift(sanitizeTrack(track));
    writeLocalJson(LS_LIKED, liked.slice(0, 500));
    renderLibraryAll();
    renderHomeQuickGrid();
    updatePlayerButtons();
  }

  function isLiked(id) { return readLocalJson(LS_LIKED, []).some((t) => t.id === id); }

  function saveToHistory(track) {
    const hist = readLocalJson(LS_HISTORY, []).filter((t) => t.id !== track.id);
    hist.unshift(sanitizeTrack(track));
    writeLocalJson(LS_HISTORY, hist.slice(0, 100));
    renderRecentsShelf();
  }

  async function loadPublicConfig() {
    if (!navigator.onLine) return;
    try {
      const res = await fetch(`${API_BASE}/api/public-config`, { headers: { Accept: 'application/json' } });
      if (!res.ok) return;
      const data = await res.json();
      publicConfig = {
        totalDownloads: Math.max(0, Math.floor(Number(data.totalDownloads) || 0)),
        totalUsers: Math.max(0, Math.floor(Number(data.totalUsers) || 0)),
        appVersion: Sec.cleanUserInputText(data.appVersion || 'v3.2.0', 20),
        apkSize: Sec.cleanUserInputText(data.apkSize || '12 MB', 20),
        apkDownloadUrl: Sec.safeUrl(data.apkDownloadUrl || ''),
        noticeText: Sec.cleanUserInputText(data.noticeText || 'Sandify Official Android APK & Offline Music Player', 120),
        accentColor: Sec.safeHexColor(data.accentColor, '#1ed760'),
        googleClientId: Sec.cleanUserInputText(data.googleClientId || '', 140)
      };
      document.documentElement.style.setProperty('--accent', publicConfig.accentColor);
      $('liveDownloadsCount').textContent = publicConfig.totalDownloads.toLocaleString('en-IN');
      $('liveUsersCount').textContent = publicConfig.totalUsers.toLocaleString('en-IN');
      $('apkVersionBadge').textContent = publicConfig.appVersion;
      $('apkSizeValue').textContent = publicConfig.apkSize;
      $('appNoticePill').textContent = publicConfig.noticeText;
    } catch { /* offline */ }
  }

  async function handleApkDownload() {
    const statusEl = $('downloadStatusMsg');
    await Sec.locks.run('apk-download', async () => {
      statusEl.textContent = 'Preparing verified Sandify APK download...';
      try {
        const res = await fetch(`${API_BASE}/api/download-apk`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ client: 'web' })
        });
        const data = await res.json();
        const dlUrl = Sec.safeUrl(data.downloadUrl || publicConfig.apkDownloadUrl);
        if (!res.ok || !dlUrl) throw new Error(data.error || 'APK URL not published yet.');
        if (Number.isFinite(Number(data.totalDownloads))) {
          $('liveDownloadsCount').textContent = Math.floor(Number(data.totalDownloads)).toLocaleString('en-IN');
        }
        statusEl.textContent = 'Download started! Install Sandify.apk on your Android phone.';
        window.location.assign(dlUrl);
      } catch (err) {
        const msg = Sec.cleanUserInputText(err.message || 'APK build pending on GitHub Actions.', 120);
        statusEl.textContent = msg;
        showToast(msg);
      }
    });
  }

  async function clearAllLocalData() {
    localStorage.clear();
    sessionStorage.clear();
    try { await OffDB.clearAllOffline(); } catch { /* ignore */ }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    await refreshOfflineCacheState();
    renderRecentsShelf();
    updateMemberUi();
    // Re-sync device timer from server so clearing local data CANNOT reset the 30-min device lock!
    syncGuestDeviceWithServer(0);
    showToast('Local playlists & cache cleared (device limit remains server-synced).');
  }

  async function deleteMyAccount() {
    const m = getMember();
    if (!m) return;
    try { await fetch(`${API_BASE}/api/user/delete`, { method: 'POST', headers: { 'X-User-Token': m.token } }); } catch { /* ignore */ }
    await clearAllLocalData();
    closeAuthModal();
    showToast('Your Sandify account and data have been permanently deleted.');
  }

  function registerSecureServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const isHttps = window.location.protocol === 'https:';
    const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (isHttps || isLocal) navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPwaPrompt = e;
    if (!inAndroidApk) {
      $('btnInstallPwa').classList.remove('hidden');
      $('btnInstallPwaTop').classList.remove('hidden');
    }
  });

  window.addEventListener('online', () => { updateOnlineBadge(); syncGuestDeviceWithServer(0); });
  window.addEventListener('offline', updateOnlineBadge);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && unsyncedDeltaSec > 0) syncGuestDeviceWithServer();
  });

  document.addEventListener('DOMContentLoaded', async () => {
    const audio = $('audioEngine');
    detectDeviceEnvironment();

    // Restore Volume & Bass Boost pref
    const savedBoost = readLocalJson(LS_BOOST_PREF, { pct: 100, bass: false });
    bassBoostEnabled = Boolean(savedBoost && savedBoost.bass);
    setBoostVolume(savedBoost ? savedBoost.pct : 100, false);

    $('volumeBar').addEventListener('input', (e) => setBoostVolume(e.target.value));
    $('sheetVolBar').addEventListener('input', (e) => setBoostVolume(e.target.value));
    $('modalVolBar').addEventListener('input', (e) => setBoostVolume(e.target.value));
    document.querySelectorAll('[data-volpreset]').forEach((btn) => {
      btn.addEventListener('click', () => { setBoostVolume(btn.dataset.volpreset); showToast(`Bluetooth Volume: ${btn.dataset.volpreset}%`); });
    });
    $('btnSheetBassToggle').addEventListener('click', toggleBassBoost);
    $('btnModalBassToggle').addEventListener('click', toggleBassBoost);

    const openBoostModal = () => $('boostModal').classList.remove('hidden');
    $('btnOpenBoostModal').addEventListener('click', openBoostModal);
    $('btnPlayerBoostMob').addEventListener('click', openBoostModal);
    $('btnCloseBoostModal').addEventListener('click', () => $('boostModal').classList.add('hidden'));

    // Navigation
    $('btnBrandHome').addEventListener('click', () => switchView('home'));
    $('btnTopHome').addEventListener('click', () => switchView('home'));
    $('btnOpenImportTop').addEventListener('click', () => switchView('import'));
    $('btnOpenImportSidebar').addEventListener('click', () => switchView('import'));
    $('btnImportPlMob').addEventListener('click', () => switchView('import'));
    $('btnBackFromDetail').addEventListener('click', () => switchView('home'));
    document.querySelectorAll('.sp-mnav-btn').forEach((btn) => btn.addEventListener('click', () => switchView(btn.dataset.nav)));

    document.querySelectorAll('[data-homefilter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        activeHomeFilter = chip.dataset.homefilter;
        document.querySelectorAll('[data-homefilter]').forEach((c) => c.classList.toggle('active', c === chip));
        renderCuratedShelves();
      });
    });
    document.querySelectorAll('[data-libfilter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        activeLibFilter = chip.dataset.libfilter;
        document.querySelectorAll('[data-libfilter]').forEach((c) => c.classList.toggle('active', c === chip));
        renderLibraryAll();
      });
    });
    document.querySelectorAll('.sp-show-all').forEach((btn) => {
      btn.addEventListener('click', () => openDynamicCollection(btn.dataset.opentitle, 'CURATED MIX', 'Daily auto-updated tracks', btn.dataset.openquery, 'grad-bollywood', false, ''));
    });

    $('desktopSearchForm').addEventListener('submit', (e) => { e.preventDefault(); executeSearch($('desktopSearchInput').value); });
    $('mobileSearchForm').addEventListener('submit', (e) => { e.preventDefault(); executeSearch($('mobileSearchInput').value); });
    $('spotifyForm').addEventListener('submit', handleSpotifyImport);
    $('csvPlaylistInput').addEventListener('change', handleCsvPlaylistUpload);

    const openCreateModal = () => $('createPlModal').classList.remove('hidden');
    $('btnOpenCreatePlaylist').addEventListener('click', openCreateModal);
    $('btnCreatePlMob').addEventListener('click', openCreateModal);
    $('btnCloseCreatePl').addEventListener('click', () => $('createPlModal').classList.add('hidden'));
    $('createPlForm').addEventListener('submit', createCustomPlaylist);

    $('btnDetailPlayAll').addEventListener('click', () => { if (currentDetailState && currentDetailState.tracks.length) playFromQueue(currentDetailState.tracks, 0, true); });
    $('btnDetailShuffle').addEventListener('click', () => {
      if (currentDetailState && currentDetailState.tracks.length) {
        isShuffle = true; $('btnShuffle').classList.add('active');
        playFromQueue(currentDetailState.tracks, Math.floor(Math.random() * currentDetailState.tracks.length), true);
      }
    });
    $('btnDetailSaveOffline').addEventListener('click', () => { if (currentDetailState && currentDetailState.tracks.length) savePlaylistForOffline(currentDetailState.tracks); });
    $('btnDetailDeletePl').addEventListener('click', () => {
      if (!currentDetailState || !currentDetailState.canDelete) return;
      writeLocalJson(LS_PLAYLISTS, readLocalJson(LS_PLAYLISTS, []).filter((p) => p.id !== currentDetailState.id));
      renderLibraryAll(); switchView('home'); showToast('Playlist deleted.');
    });

    $('btnPlayAllOffline').addEventListener('click', () => {
      if (!offlineRecords.length) { showToast('No offline songs saved yet.'); return; }
      playFromQueue(offlineRecords.map((r) => ({ id: r.id, title: r.title, artist: r.artist, cover: r.cover, audioUrl: '' })), 0, true);
    });
    $('btnClearOfflineOnly').addEventListener('click', async () => { await OffDB.clearAllOffline(); await refreshOfflineCacheState(); showToast('Offline downloads cleared.'); });

    const togglePlay = () => {
      if (!audio.src) return;
      if (!checkGuestCanPlay(true)) return;
      ensureWebAudioBooster();
      if (audio.paused) audio.play().catch(() => {});
      else audio.pause();
    };
    $('btnPlayPause').addEventListener('click', togglePlay);
    $('btnSheetPlayPause').addEventListener('click', togglePlay);
    $('btnPrevTrack').addEventListener('click', () => playStep(-1));
    $('btnSheetPrev').addEventListener('click', () => playStep(-1));
    $('btnNextTrack').addEventListener('click', () => playStep(1));
    $('btnSheetNext').addEventListener('click', () => playStep(1));

    const toggleShuffle = () => { isShuffle = !isShuffle; $('btnShuffle').classList.toggle('active', isShuffle); $('btnSheetShuffle').classList.toggle('active', isShuffle); };
    $('btnShuffle').addEventListener('click', toggleShuffle);
    $('btnSheetShuffle').addEventListener('click', toggleShuffle);

    const toggleRepeat = () => { isRepeat = !isRepeat; $('btnRepeat').classList.toggle('active', isRepeat); $('btnSheetRepeat').classList.toggle('active', isRepeat); };
    $('btnRepeat').addEventListener('click', toggleRepeat);
    $('btnSheetRepeat').addEventListener('click', toggleRepeat);

    $('btnPlayerLike').addEventListener('click', () => currentTrack && toggleLike(currentTrack));
    $('btnSheetLike').addEventListener('click', () => currentTrack && toggleLike(currentTrack));
    $('btnPlayerOffline').addEventListener('click', () => currentTrack && saveTrackForOffline(currentTrack));
    $('btnSheetOffline').addEventListener('click', () => currentTrack && saveTrackForOffline(currentTrack));

    audio.addEventListener('play', () => { checkGuestCanPlay(true); updatePlayerButtons(); });
    audio.addEventListener('pause', () => { updatePlayerButtons(); if (unsyncedDeltaSec > 0) syncGuestDeviceWithServer(); });
    audio.addEventListener('ended', () => playStep(1));
    audio.addEventListener('timeupdate', () => {
      const dur = audio.duration || 0;
      const cur = audio.currentTime || 0;
      const pct = dur ? Math.floor((cur / dur) * 100) : 0;
      $('seekBar').value = pct; $('sheetSeekBar').value = pct;
      $('timeCurrent').textContent = formatTime(cur); $('sheetTimeCur').textContent = formatTime(cur);
      $('timeTotal').textContent = formatTime(dur); $('sheetTimeTot').textContent = formatTime(dur);
    });

    const handleSeek = (val) => { if (audio.duration) audio.currentTime = (Number(val) / 100) * audio.duration; };
    $('seekBar').addEventListener('input', (e) => handleSeek(e.target.value));
    $('sheetSeekBar').addEventListener('input', (e) => handleSeek(e.target.value));

    const openSheet = () => $('nowPlayingSheet').classList.remove('hidden');
    $('playerMetaTap').addEventListener('click', openSheet);
    $('playerCover').addEventListener('click', openSheet);
    $('btnExpandSheet').addEventListener('click', openSheet);
    $('btnCloseSheet').addEventListener('click', () => $('nowPlayingSheet').classList.add('hidden'));

    const openQueue = () => { renderQueueModal(); $('queueModal').classList.remove('hidden'); };
    $('btnOpenQueue').addEventListener('click', openQueue);
    $('btnSheetQueue').addEventListener('click', openQueue);
    $('btnCloseQueue').addEventListener('click', () => $('queueModal').classList.add('hidden'));

    // Prominent Login / Sign Up triggers across APK & Website
    $('btnTrialChip').addEventListener('click', () => openAuthModal('', 'signup'));
    $('btnLoginSignupTop').addEventListener('click', () => openAuthModal('', 'signup'));
    $('btnLoginMobLib').addEventListener('click', () => openAuthModal('', 'signup'));
    $('btnOpenSignupHero').addEventListener('click', () => openAuthModal('', 'signup'));
    $('btnImportGateLogin').addEventListener('click', () => openAuthModal('Spotify playlist import karne ke liye apni Free Sandify ID banayein ya Login karein!', 'signup'));
    $('btnCloseAuthModal').addEventListener('click', closeAuthModal);

    document.querySelectorAll('[data-authtab]').forEach((btn) => {
      btn.addEventListener('click', () => switchAuthTab(btn.dataset.authtab));
    });

    $('directSignupForm').addEventListener('submit', handleDirectSignup);
    $('directLoginForm').addEventListener('submit', handleDirectLogin);
    $('googleCompleteForm').addEventListener('submit', handleGoogleCompleteSubmit);
    $('btnLogoutAccount').addEventListener('click', logoutCurrentAccount);
    $('btnDeleteAccountModal').addEventListener('click', deleteMyAccount);
    $('btnClearLocalData').addEventListener('click', clearAllLocalData);
    $('btnDeleteMyAccount').addEventListener('click', deleteMyAccount);

    $('btnDownloadApk').addEventListener('click', handleApkDownload);
    $('btnDownloadApkTop').addEventListener('click', handleApkDownload);
    const installPwa = async () => {
      if (!deferredPwaPrompt) return;
      deferredPwaPrompt.prompt();
      await deferredPwaPrompt.userChoice;
      deferredPwaPrompt = null;
      $('btnInstallPwa').classList.add('hidden');
      $('btnInstallPwaTop').classList.add('hidden');
    };
    $('btnInstallPwa').addEventListener('click', installPwa);
    $('btnInstallPwaTop').addEventListener('click', installPwa);

    // Boot sequence: Compute Device Fingerprint -> Sync Server Device Lock -> Load Content
    registerSecureServiceWorker();
    updateOnlineBadge();
    await computeDeviceFingerprint();
    updateMemberUi();
    syncGuestDeviceWithServer(0);
    renderCuratedShelves();
    renderRecentsShelf();
    refreshOfflineCacheState();
    loadPublicConfig();
    loadHomeVisuals();
    loadHomeLiveShelves();
  });
})();
