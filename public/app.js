/* ============================================================================
 * Sandify v4.0 — Auto-Updating APK + Dynamic Taste & Live-Ranked Engine (app.js)
 * Upgrades in v4.0:
 *  - Auto-Updating APK detection (?source=apk + Capacitor + WebView) + auto SW update
 *  - 100% Real Auto-Thumbnail Engine (NEVER leaves blank/gradient-only thumbnails,
 *    works automatically for all current cards & any future card/feature!)
 *  - All 6 Home Shelves Dynamic & Live-Powered via /api/home-feed:
 *      1. Popular albums and singles -> Live daily trending (auto-updates)
 *      2. Recommended for you -> Adapts to customer taste (both Logged-In & Guest!)
 *      3. Popular artists -> Live-ranked from trending + new releases + real HD photos
 *      4. Popular radio -> Auto-ranked from #3 Popular artists + real HD photos
 *      5. New releases for you -> Newest songs FIRST in customer's taste language
 *      6. Featured Charts & Best of 2026 -> 100% real HD thumbnails + taste boosted
 *  - Preserves: Server-Side Device Lock (30-min trial), Native APK Signup/Login,
 *    Login-Gated Dual-Engine Spotify Importer, 300%+ Bluetooth Booster, Offline Mode,
 *    Weekly "Sandify" Auto-Playlist, Pure DOM (ZERO innerHTML), DPDP controls.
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
    'lh3.googleusercontent.com',
    'i.ytimg.com',
    'img.youtube.com',
    'yt3.ggpht.com'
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
  const LS_TASTE = 'sandify_taste_v4';
  const LS_GUEST_USAGE = 'sandify_guest_usage_v2';
  const LS_MEMBER_PROFILE = 'sandify_member_v2';
  const LS_HOME_FEED_CACHE = 'sandify_home_feed_cache_v4';
  const LS_BOOST_PREF = 'sandify_boost_pref_v31';
  const LS_IS_APK = 'sandify_is_apk_v4';
  const LS_EXCLUDED_TASTE = 'sandify_excluded_taste_v43';
  const LS_SPOTIFY_OAUTH = 'sandify_sp_oauth_v43';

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

  // Dynamic Home Feed State (all 6 shelves + fallback cover pool)
  let homeFeed = {
    lang: 'hindi',
    langLabel: 'Hindi',
    popularAlbums: [],
    recommended: [],
    popularArtists: [],
    popularRadios: [],
    newReleases: [],
    charts: [],
    focus: [],
    pinnedSongs: [],
    communitySongs: []
  };
  let spotifyOAuthToken = '';
  let spotifyRefreshToken = '';
  let spotifyTokenExpiresAt = 0;
  let spotifyOAuthPlaylists = [];
  let playingContextLabel = 'Playing from Sandify';
  let playingContextName = 'Taste Radio';
  let menuTargetTrack = null;
  let menuTargetPlaylistId = '';
  let sleepTimerEndMs = 0;
  let sleepStopEndOfTrack = false;
  let sleepTimerInterval = null;
  let lastArtistInfoName = '';
  let playingPlaylistId = '';
  let playlistRemoveMode = false;
  let activeSearchSource = 'all';
  let lastSearchQuery = '';
  let allowRealExit = false;
  let userPausedAudio = true;
  let activeYtDirectTrackId = '';
  let activeYtEmbedPlaying = false;
  let silentKeepAliveUrl = '';
  let lastTasteSignature = '';
  let liveCoverPool = [];
  const autoThumbMemo = new Map();

  // Device Fingerprint & Server-Synced 30-Min Trial State
  let deviceId = '';
  let deviceType = 'Detecting...';
  let serverUsedSec = 0;
  let unsyncedDeltaSec = 0;
  let serverDeviceLocked = false;
  let inAndroidApk = false;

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
    appVersion: 'v4.8.0',
    apkSize: '12 MB',
    apkDownloadUrl: '',
    noticeText: 'Sandify Official Android APK & Offline Music Player',
    accentColor: '#1ed760',
    showApkStrip: false,
    showCommunityShelf: false,
    showSearchChips: false,
    showAddSongInSearch: false,
    showSearchCount: false,
    enableYtBackgroundAudio: true,
    promoBanner: { enabled: false, title: '', subtitle: '', buttonText: 'Open', linkUrl: '', imageUrl: '' },
    sectionOrder: [],
    socialLinks: {},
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

  function getSafeVisualUrl(raw) {
    return Sec.safeUrl(raw || '', ALLOWED_IMAGE_HOSTS);
  }

  function sanitizeTrack(raw) {
    return {
      id: Sec.cleanUserInputText(raw.id || `${raw.title}-${raw.artist}`, 80),
      title: Sec.cleanUserInputText(raw.title || 'Unknown Track', 120),
      artist: Sec.cleanUserInputText(raw.artist || 'Unknown Artist', 120),
      cover: getSafeVisualUrl(raw.cover || '') || '/icons/icon-192.png',
      audioUrl: Sec.safeUrl(raw.audioUrl || '', ALLOWED_AUDIO_HOSTS),
      youtubeId: Sec.cleanUserInputText(raw.youtubeId || '', 20),
      sourcePlatform: Sec.cleanUserInputText(raw.sourcePlatform || '', 30),
      language: Sec.cleanUserInputText(raw.language || '', 24).toLowerCase(),
      year: Number(raw.year) || 0,
      source: ['spotify', 'youtube', 'community'].includes(raw.source) ? raw.source : 'stream'
    };
  }

  // --------------------------------------------------------------------------
  // 0A. AUTO-UPDATING APK DETECTION & DEVICE FINGERPRINTING
  // --------------------------------------------------------------------------
  function detectDeviceEnvironment() {
    const ua = navigator.userAgent || '';
    const params = new URLSearchParams(window.location.search);
    if (params.get('source') === 'apk') {
      try { localStorage.setItem(LS_IS_APK, '1'); } catch { /* ignore */ }
    }
    const storedApkFlag = (() => { try { return localStorage.getItem(LS_IS_APK) === '1'; } catch { return false; } })();

    inAndroidApk = Boolean(
      storedApkFlag ||
      (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) ||
      window.location.protocol === 'capacitor:' ||
      (/Android/i.test(ua) && /; wv\)/i.test(ua)) ||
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
      screen.width, screen.height, screen.colorDepth,
      Math.round((window.devicePixelRatio || 1) * 100),
      tz, navigator.language || '', navigator.platform || '',
      navigator.hardwareConcurrency || 0, navigator.deviceMemory || 0,
      navigator.maxTouchPoints || 0, getWebGlRenderer()
    ].join('|');

    try {
      const buf = new TextEncoder().encode(`sandify-dev-v32:${rawSignals}`);
      const hashBuf = await crypto.subtle.digest('SHA-256', buf);
      deviceId = Array.from(new Uint8Array(hashBuf)).slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      let h = 2166136261;
      for (let i = 0; i < rawSignals.length; i++) { h ^= rawSignals.charCodeAt(i); h = Math.imul(h, 16777619); }
      deviceId = 'dev' + Math.abs(h).toString(16).padStart(12, '0');
    }
    updateDeviceBadgeUi();
  }

  function updateDeviceBadgeUi() {
    const shortId = deviceId ? deviceId.slice(0, 8).toUpperCase() : '...';
    if ($('deviceBadgeType')) $('deviceBadgeType').textContent = `${deviceType} (ID: ${shortId})`;
    if ($('deviceBadgeTime')) {
      if (isLifetimeUnlocked()) $('deviceBadgeTime').textContent = 'Lifetime Free Unlocked';
      else {
        const left = Math.max(0, GUEST_DAILY_LIMIT_SEC - getEffectiveGuestUsedSec());
        $('deviceBadgeTime').textContent = left > 0 ? `Guest: ${formatTime(left)} left` : '30-Min Limit Over';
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
    if ($('btnOpenBoostModal')) {
      $('btnOpenBoostModal').classList.toggle('active', clamped > 100 || bassBoostEnabled);
      $('btnOpenBoostModal').textContent = clamped > 100 ? `BT ${clamped}%` : 'BT Boost';
    }
    if ($('btnPlayerBoostMob')) {
      $('btnPlayerBoostMob').classList.toggle('active', clamped > 100 || bassBoostEnabled);
      $('btnPlayerBoostMob').textContent = clamped > 100 ? `${clamped}%` : '300%';
    }
    if ($('btnSheetDeviceBoost')) {
      $('btnSheetDeviceBoost').classList.toggle('boosted', clamped > 100 || bassBoostEnabled);
    }
    if ($('sheetBoostLabel')) {
      $('sheetBoostLabel').textContent = clamped > 100 ? `BT ${clamped}%` : 'BT 100%';
    }
    document.querySelectorAll('[data-volpreset]').forEach((b) => b.classList.toggle('active', Number(b.dataset.volpreset) === clamped));
    if (savePref) writeLocalJson(LS_BOOST_PREF, { pct: clamped, bass: bassBoostEnabled });
  }

  function toggleBassBoost() {
    ensureWebAudioBooster();
    bassBoostEnabled = !bassBoostEnabled;
    if (bassFilterNode && audioCtx) bassFilterNode.gain.setTargetAtTime(bassBoostEnabled ? 7 : 0, audioCtx.currentTime, 0.03);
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
  // 1. CUSTOMER TASTE ENGINE (Works BOTH Logged-In & Guest!) + "Sandify" Auto-Playlist
  // --------------------------------------------------------------------------
  function getAutoSandifyTracks() {
    const arr = readLocalJson(LS_AUTO_SANDIFY, []);
    return Array.isArray(arr) ? arr : [];
  }

  function getTasteProfile() {
    const t = readLocalJson(LS_TASTE, { artists: {}, langs: {} });
    if (!t.artists) t.artists = {};
    if (!t.langs) t.langs = {};
    return t;
  }

  function inferLanguageFromTrackOrQuery(text, trackLang) {
    const l = String(trackLang || '').toLowerCase().trim();
    if (['hindi', 'punjabi', 'bhojpuri', 'haryanvi', 'tamil', 'telugu', 'english', 'indie'].includes(l)) return l;
    const s = String(text || '').toLowerCase();
    if (/punjabi|diljit|sidhu|moose|karan aujla|shubh|ap dhillon|gurdas|ammy virk|harrdy/.test(s)) return 'punjabi';
    if (/bhojpuri|pawan singh|khesari|neelkamal|shilpi raj|nirahua|ritesh pandey/.test(s)) return 'bhojpuri';
    if (/haryanvi|masoom sharma|sapna|renuka panwar|khasa aala/.test(s)) return 'haryanvi';
    if (/tamil|anirudh|kollywood|vijay|dhanush|yuvan/.test(s)) return 'tamil';
    if (/telugu|tollywood|sid sriram|devi sri|thaman/.test(s)) return 'telugu';
    if (/indie|anuv jain|prateek kuhad|when chai met toast|zaeden/.test(s)) return 'indie';
    if (/english|weeknd|ed sheeran|taylor swift|justin bieber|billie eilish/.test(s)) return 'english';
    return 'hindi';
  }

  function getTopTasteLanguage() {
    const t = getTasteProfile();
    const sorted = Object.entries(t.langs).sort((a, b) => b[1] - a[1]);
    return sorted.length ? sorted[0][0] : 'hindi';
  }

  function getTopTasteArtistsList(limit = 3) {
    const t = getTasteProfile();
    return Object.entries(t.artists).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([n]) => n);
  }

  function boostLanguageTaste(langKey, weight = 1) {
    const valid = ['hindi', 'punjabi', 'bhojpuri', 'haryanvi', 'tamil', 'telugu', 'english', 'indie'];
    if (!valid.includes(langKey)) return;
    const t = getTasteProfile();
    t.langs[langKey] = (t.langs[langKey] || 0) + weight;
    writeLocalJson(LS_TASTE, t);
  }

  function isTrackExcludedFromTaste(trackId) {
    return readLocalJson(LS_EXCLUDED_TASTE, []).includes(trackId);
  }

  function recordPlayForTasteAndAutoPlaylist(track) {
    if (!track || !track.id || isTrackExcludedFromTaste(track.id)) return;

    // 1. Weekly Play Counter -> Auto-Add to "Sandify" Playlist at 4+ plays in 7 days!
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
        const shortT = track.title.length > 34 ? track.title.slice(0, 34) + "..." : track.title;
        showToast(`Added "${shortT}" to Sandify playlist!`);
        renderLibraryAll();
        renderHomeQuickGrid();
      }
    }

    // 2. Update Artist & Language Taste Profile (works BOTH Logged-In & Without Login!)
    const taste = getTasteProfile();
    const primaryArtist = String(track.artist || '').split(',')[0].trim();
    if (primaryArtist && primaryArtist.toLowerCase() !== 'unknown artist') {
      taste.artists[primaryArtist] = (taste.artists[primaryArtist] || 0) + 1;
      taste.artists = Object.fromEntries(Object.entries(taste.artists).sort((a, b) => b[1] - a[1]).slice(0, 25));
    }
    const detectedLang = inferLanguageFromTrackOrQuery(`${track.title} ${track.artist}`, track.language);
    taste.langs[detectedLang] = (taste.langs[detectedLang] || 0) + 2;
    writeLocalJson(LS_TASTE, taste);

    // 3. If customer's dominant taste changed, refresh dynamic Home Shelves automatically!
    const newSig = `${getTopTasteLanguage()}|${getTopTasteArtistsList(2).join(',')}`;
    if (newSig !== lastTasteSignature) {
      loadDynamicHomeFeed();
    }
  }

  async function refillTasteBasedAutoQueue(seedTrack) {
    if (!navigator.onLine) return;
    const primaryArtist = String((seedTrack && seedTrack.artist) || '').split(',')[0].trim();
    const tasteStr = getTopTasteArtistsList(3).join(' ');
    try {
      const res = await fetch(`${API_BASE}/api/recommend?artist=${encodeURIComponent(primaryArtist)}&taste=${encodeURIComponent(tasteStr)}`);
      if (!res.ok) return;
      const data = await res.json();
      const recs = Array.isArray(data.tracks) ? data.tracks.map(sanitizeTrack) : [];
      const existingIds = new Set(currentQueue.map((t) => t.id));
      const fresh = recs.filter((t) => !existingIds.has(t.id) && !isTrackExcludedFromTaste(t.id));
      if (fresh.length) {
        currentQueue = currentQueue.concat(fresh.slice(0, 12));
        renderQueueModal();
      }
    } catch { /* ignore */ }
  }

  // --------------------------------------------------------------------------
  // 2. UNIVERSAL AUTO-THUMBNAIL ENGINE (Guaranteed Real Photo for ANY Card!)
  // --------------------------------------------------------------------------
  async function fetchAutoThumbnailForQuery(query, imgEl, fallbackIdx = 0) {
    const key = String(query || '').trim().toLowerCase();
    if (autoThumbMemo.has(key)) {
      imgEl.src = autoThumbMemo.get(key);
      return;
    }
    // Immediate backup from live cover pool if offline
    if (!navigator.onLine) {
      const poolCover = liveCoverPool[fallbackIdx % Math.max(1, liveCoverPool.length)];
      if (poolCover) imgEl.src = poolCover;
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(query)}&limit=1`);
      if (res.ok) {
        const data = await res.json();
        const cover = data.tracks && data.tracks[0] ? getSafeVisualUrl(data.tracks[0].cover) : '';
        if (cover) {
          autoThumbMemo.set(key, cover);
          imgEl.src = cover;
          return;
        }
      }
    } catch { /* fallback to pool */ }
    const poolCover = liveCoverPool[fallbackIdx % Math.max(1, liveCoverPool.length)];
    if (poolCover) imgEl.src = poolCover;
  }

  function createGuaranteedPhotoElement(imageUrl, altText, fallbackQuery, fallbackIdx = 0) {
    const img = document.createElement('img');
    img.className = 'sp-card-art';
    img.alt = altText;
    img.loading = 'lazy';

    const safe = getSafeVisualUrl(imageUrl);
    if (safe) {
      img.src = safe;
    } else {
      const poolCover = liveCoverPool[fallbackIdx % Math.max(1, liveCoverPool.length)];
      img.src = poolCover || '/icons/icon-512.png';
      if (fallbackQuery) fetchAutoThumbnailForQuery(fallbackQuery, img, fallbackIdx);
    }

    img.addEventListener('error', () => {
      if (img.dataset.retried) return;
      img.dataset.retried = '1';
      const poolCover = liveCoverPool[(fallbackIdx + 1) % Math.max(1, liveCoverPool.length)];
      img.src = poolCover || '/icons/icon-512.png';
    });
    return img;
  }

  // --------------------------------------------------------------------------
  // 3. DYNAMIC HOME FEED LOADER & RENDERERS (All 6 Shelves Live & Ranked!)
  // --------------------------------------------------------------------------
  function rebuildLiveCoverPool() {
    const pool = [];
    const pushIf = (u) => { const s = getSafeVisualUrl(u); if (s && !pool.includes(s)) pool.push(s); };
    (homeFeed.popularAlbums || []).forEach((t) => pushIf(t.cover));
    (homeFeed.newReleases || []).forEach((t) => pushIf(t.cover));
    (homeFeed.popularArtists || []).forEach((a) => pushIf(a.cover));
    (homeFeed.recommended || []).forEach((r) => pushIf(r.cover));
    (homeFeed.charts || []).forEach((c) => pushIf(c.cover));
    liveCoverPool = pool;
  }

  async function loadDynamicHomeFeed() {
    const lang = getTopTasteLanguage();
    const topArtists = getTopTasteArtistsList(3);
    lastTasteSignature = `${lang}|${topArtists.slice(0, 2).join(',')}`;

    // Instant render from local cache while fresh live feed loads
    const cached = readLocalJson(LS_HOME_FEED_CACHE, null);
    if (cached && Array.isArray(cached.popularAlbums) && !homeFeed.popularAlbums.length) {
      homeFeed = cached;
      rebuildLiveCoverPool();
      renderAllHomeShelves();
    }

    if (!navigator.onLine) return;
    try {
      const url = `${API_BASE}/api/home-feed?lang=${encodeURIComponent(lang)}&artists=${encodeURIComponent(topArtists.join(','))}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error('feed failed');
      const data = await res.json();
      homeFeed = {
        lang: data.lang || lang,
        langLabel: data.langLabel || 'Hindi',
        popularAlbums: (data.popularAlbums || []).map(sanitizeTrack),
        recommended: Array.isArray(data.recommended) ? data.recommended : [],
        popularArtists: Array.isArray(data.popularArtists) ? data.popularArtists : [],
        popularRadios: Array.isArray(data.popularRadios) ? data.popularRadios : [],
        newReleases: (data.newReleases || []).map(sanitizeTrack),
        charts: Array.isArray(data.charts) ? data.charts : [],
        focus: (data.focus || []).map(sanitizeTrack),
        pinnedSongs: (data.pinnedSongs || []).map(sanitizeTrack),
        communitySongs: (data.communitySongs || []).map(sanitizeTrack)
      };
      writeLocalJson(LS_HOME_FEED_CACHE, homeFeed);
      rebuildLiveCoverPool();
      renderAllHomeShelves();
    } catch { /* keep cached or fallback */ }
  }

  function renderAllHomeShelves() {
    renderHomeQuickGrid();

    // Update dynamic taste labels
    const topArt = getTopTasteArtistsList(1)[0];
    if ($('tagRecTaste')) {
      $('tagRecTaste').textContent = topArt
        ? `For ${topArt} & ${homeFeed.langLabel} Fans`
        : `${homeFeed.langLabel} Taste Active`;
    }
    if ($('titleNewReleases')) {
      $('titleNewReleases').textContent = `New releases for you (${homeFeed.langLabel})`;
    }

    // 1. Popular albums and singles (Live daily trending!)
    renderTrackCarousel($('shelfPopularAlbums'), homeFeed.popularAlbums);

    // 2. Recommended for you (Taste-based, Guest & Logged-In, 100% Real Thumbnails!)
    const recEl = $('shelfRecommended');
    recEl.textContent = '';
    const recFiltered = (homeFeed.recommended || []).filter((c) => {
      if (activeHomeFilter === 'all' || activeHomeFilter === 'music') return true;
      return String(c.tag || '').toLowerCase() === activeHomeFilter;
    });
    (recFiltered.length ? recFiltered : homeFeed.recommended).forEach((c, idx) => {
      recEl.appendChild(createRichPhotoCard({
        title: c.title,
        sub: c.sub,
        badge: c.badge || 'RECOMMENDED',
        imageUrl: c.cover,
        fallbackQuery: c.query || c.title,
        fallbackIdx: idx,
        isCircle: false,
        showOverlay: true,
        onClick: () => {
          if (c.tag) boostLanguageTaste(c.tag, 2);
          openDynamicCollection(c.title, c.badge || 'RECOMMENDED PLAYLIST', c.sub, c.query, 'grad-bollywood', false, c.cover);
        }
      }));
    });

    // 3. Popular artists (Live-Ranked by Trending + New Songs + Real HD Portraits!)
    const artEl = $('shelfPopularArtists');
    artEl.textContent = '';
    (homeFeed.popularArtists || []).forEach((a, idx) => {
      artEl.appendChild(createRichPhotoCard({
        title: a.name,
        sub: a.sub || `Trending #${idx + 1}`,
        badge: a.badge || `#${idx + 1} TRENDING`,
        imageUrl: a.cover,
        fallbackQuery: a.name,
        fallbackIdx: idx + 2,
        isCircle: true,
        showOverlay: false,
        rankPill: a.badge || `#${idx + 1}`,
        onClick: () => openDynamicCollection(a.name, `POPULAR ARTIST • #${idx + 1}`, a.sub || `Top songs by ${a.name}`, a.query || a.name, 'grad-radio-gold', true, a.cover)
      }));
    });

    // 4. Popular radio (Auto-ranked mirroring #3 Popular artists + Real HD Photos!)
    const radEl = $('shelfPopularRadio');
    radEl.textContent = '';
    (homeFeed.popularRadios || []).forEach((r, idx) => {
      radEl.appendChild(createRichPhotoCard({
        title: r.name,
        sub: r.sub,
        badge: r.badge || 'RADIO',
        imageUrl: r.cover,
        fallbackQuery: r.name.replace(' Radio', ''),
        fallbackIdx: idx + 4,
        isCircle: false,
        showOverlay: true,
        onClick: () => openDynamicCollection(r.name, 'POPULAR RADIO', r.sub, r.query, 'grad-radio-mint', false, r.cover)
      }));
    });

    // 5. New releases for you (Newest song FIRST in customer's taste language!)
    renderTrackCarousel($('shelfNewReleases'), homeFeed.newReleases);

    // 6. Featured Charts & Best of 2026 (100% Real HD Thumbnails!)
    const chEl = $('shelfCharts');
    chEl.textContent = '';
    (homeFeed.charts || []).forEach((ch, idx) => {
      chEl.appendChild(createRichPhotoCard({
        title: ch.title,
        sub: ch.sub,
        badge: ch.badge || 'CHART',
        imageUrl: ch.cover,
        fallbackQuery: ch.query || ch.title,
        fallbackIdx: idx + 6,
        isCircle: false,
        showOverlay: true,
        onClick: () => {
          if (ch.tag) boostLanguageTaste(ch.tag, 2);
          openDynamicCollection(ch.title, ch.badge || 'FEATURED CHART', ch.sub, ch.query, 'grad-chart-top50', false, ch.cover);
        }
      }));
    });

    // 7. Music for concentration
    renderTrackCarousel($('shelfFocus'), homeFeed.focus);

    // 8. Admin Featured / Pinned Songs
    const pinSec = $('sectionPinnedSongs');
    if (pinSec) {
      const pins = homeFeed.pinnedSongs || [];
      pinSec.classList.toggle('hidden', !pins.length || isSectionHiddenByAdmin('pinned_songs'));
      if (pins.length) renderTrackCarousel($('shelfPinnedSongs'), pins);
    }

    // 9. Community Added Songs (Hidden by default; controllable live from Admin Panel!)
    const commSec = $('sectionCommunitySongs');
    if (commSec) {
      const comms = homeFeed.communitySongs || [];
      const showComm = Boolean(publicConfig.showCommunityShelf && !isSectionHiddenByAdmin('community_songs') && comms.length);
      commSec.classList.toggle('hidden', !showComm);
      if (showComm) renderTrackCarousel($('shelfCommunitySongs'), comms);
    }
  }

  function renderHomeQuickGrid() {
    const grid = $('homeQuickGrid');
    grid.textContent = '';
    const autoCount = getAutoSandifyTracks().length;
    const likedCount = readLocalJson(LS_LIKED, []).length;
    const offCount = offlineRecords.length;

    const top50 = (homeFeed.charts || []).find((c) => c.id === 'ch_top50') || homeFeed.charts[0];
    const rec1 = (homeFeed.recommended || [])[0];
    const rec2 = (homeFeed.recommended || [])[1];

    const items = [
      { title: `Sandify (${autoCount})`, thumbClass: 'thumb-sandify', glyph: 'S', imgUrl: getAutoSandifyTracks()[0]?.cover || '', onClick: openAutoSandifyPlaylist },
      { title: `Liked Songs (${likedCount})`, thumbClass: 'thumb-liked', glyph: '\u2665', imgUrl: readLocalJson(LS_LIKED, [])[0]?.cover || '', onClick: openLikedPlaylist },
      { title: `Offline (${offCount})`, thumbClass: 'thumb-offline', glyph: '\u2193', imgUrl: offlineRecords[0]?.cover || '', onClick: () => switchView('offline') },
      {
        title: top50 ? top50.title : 'Top 50 India',
        thumbClass: 'grad-chart-top50', glyph: '50',
        imgUrl: (top50 && top50.cover) || liveCoverPool[0] || '',
        onClick: () => openDynamicCollection(top50 ? top50.title : 'Top 50 India', 'DAILY CHART', 'Most played tracks in India', top50 ? top50.query : 'top hindi trending songs', 'grad-chart-top50', false, top50 ? top50.cover : '')
      },
      {
        title: rec1 ? rec1.title : 'Bollywood Central',
        thumbClass: 'grad-bollywood', glyph: 'B',
        imgUrl: (rec1 && rec1.cover) || liveCoverPool[1] || '',
        onClick: () => openDynamicCollection(rec1 ? rec1.title : 'Bollywood Central', 'FOR YOU', rec1 ? rec1.sub : 'Trending hits', rec1 ? rec1.query : 'Arijit Singh bollywood', 'grad-bollywood', false, rec1 ? rec1.cover : '')
      },
      {
        title: rec2 ? rec2.title : 'Punjabi 101',
        thumbClass: 'grad-punjabi', glyph: 'P',
        imgUrl: (rec2 && rec2.cover) || liveCoverPool[2] || '',
        onClick: () => openDynamicCollection(rec2 ? rec2.title : 'Punjabi 101', 'FOR YOU', rec2 ? rec2.sub : 'Top hits', rec2 ? rec2.query : 'Diljit Dosanjh punjabi', 'grad-punjabi', false, rec2 ? rec2.cover : '')
      }
    ];

    items.forEach((it) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sp-quick-card';
      const safeImg = getSafeVisualUrl(it.imgUrl);
      if (safeImg) {
        const img = document.createElement('img');
        img.className = 'sp-lib-thumb';
        img.src = safeImg;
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

  function createTrackCarouselCard(track, idx = 0) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'sp-card';
    const artWrap = document.createElement('div');
    artWrap.className = 'sp-card-art-wrap';
    const img = createGuaranteedPhotoElement(track.cover, track.title, `${track.title} ${track.artist}`, idx);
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
    card.addEventListener('click', () => playFromQueue([track], 0, false, 'Sandify Home', true));
    return card;
  }

  function createRichPhotoCard({ title, sub, badge, imageUrl, fallbackQuery, fallbackIdx, isCircle, showOverlay, rankPill, onClick }) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'sp-card';

    const artWrap = document.createElement('div');
    artWrap.className = isCircle ? 'sp-card-art-wrap circle' : 'sp-card-art-wrap';

    const photoWrap = document.createElement('div');
    photoWrap.className = 'sp-card-photo-wrap';
    const img = createGuaranteedPhotoElement(imageUrl, title, fallbackQuery || title, fallbackIdx || 0);
    photoWrap.appendChild(img);

    if (showOverlay) {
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

    if (rankPill) {
      const pill = document.createElement('span');
      pill.className = 'sp-rank-pill';
      pill.textContent = rankPill;
      card.appendChild(pill);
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

  function renderTrackCarousel(container, tracks) {
    container.textContent = '';
    if (!tracks || !tracks.length) {
      const p = document.createElement('p');
      p.className = 'status-msg';
      p.textContent = 'Loading fresh songs... (Offline mode? Open Offline Downloads).';
      container.appendChild(p);
      return;
    }
    tracks.forEach((t, idx) => container.appendChild(createTrackCarouselCard(t, idx)));
  }

  function renderRecentsShelf() {
    const hist = readLocalJson(LS_HISTORY, []);
    const sec = $('sectionRecents');
    const shelf = $('shelfRecents');
    if (!hist.length) { sec.classList.add('hidden'); return; }
    sec.classList.remove('hidden');
    shelf.textContent = '';
    hist.slice(0, 12).forEach((t, idx) => shelf.appendChild(createTrackCarouselCard(t, idx)));
  }

  // --------------------------------------------------------------------------
  // 4. OFFLINE STORAGE, AUTHENTICATION & PLAYBACK (Same Solid v3.2 Engine)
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
        let fetchUrl = '';
        if (track.youtubeId && /^[a-zA-Z0-9_-]{11}$/.test(track.youtubeId) && !track.audioUrl) {
          fetchUrl = `${API_BASE}/api/yt-audio?id=${encodeURIComponent(track.youtubeId)}`;
        } else {
          let audioUrl = track.audioUrl;
          if (!audioUrl) audioUrl = await resolveTrackAudioIfNeeded(track);
          if (!audioUrl && track.youtubeId && /^[a-zA-Z0-9_-]{11}$/.test(track.youtubeId)) {
            fetchUrl = `${API_BASE}/api/yt-audio?id=${encodeURIComponent(track.youtubeId)}`;
          } else {
            const safeAudio = Sec.safeUrl(audioUrl, ALLOWED_AUDIO_HOSTS);
            if (!safeAudio) throw new Error('Audio link unavailable.');
            fetchUrl = `${API_BASE}/api/audio-proxy?url=${encodeURIComponent(safeAudio)}`;
          }
        }
        const res = await fetch(fetchUrl);
        if (!res.ok) throw new Error('Offline download failed.');
        const audioBlob = await res.blob();
        if (!audioBlob || audioBlob.size < 1024) throw new Error('Empty audio data.');

        await OffDB.saveTrackOffline(track, audioBlob, null);
        await refreshOfflineCacheState();
        showToast(`Saved Offline! "${track.title}" is now ready for offline playback.`);
      } catch (err) {
        showToast(Sec.cleanUserInputText(err.message || 'Could not save offline.', 100));
      }
    });
  }

  async function savePlaylistForOffline(tracks) {
    if (!Array.isArray(tracks) || !tracks.length) return;
    const toSave = tracks.filter((t) => !offlineIds.has(t.id)).slice(0, 15);
    if (!toSave.length) { showToast('Songs already saved offline!'); return; }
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
          `Your 30-minute daily guest limit on this device (${deviceType}) has ended. Sign in or create a free account for unlimited listening.`,
          'signup'
        );
      }
      return false;
    }
    return true;
  }

  setInterval(() => {
    if (isLifetimeUnlocked()) return;
    const audio = $('audioEngine');
    if (!audio || audio.paused || audio.ended || !audio.currentSrc) return;
    const nextLocal = getEffectiveGuestUsedSec() + 1;
    saveLocalGuestSecToday(nextLocal);
    unsyncedDeltaSec += 1;
    updateMemberUi();
    if (unsyncedDeltaSec >= 15 || nextLocal >= GUEST_DAILY_LIMIT_SEC) syncGuestDeviceWithServer();
    if (nextLocal >= GUEST_DAILY_LIMIT_SEC) {
      serverDeviceLocked = true;
      audio.pause();
      openAuthModal(
        `Your 30-minute daily guest limit on this device (${deviceType}) has ended. Sign in or create a free account for unlimited listening.`,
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

  async function handleDirectSignup(e) {
    e.preventDefault();
    const name = Sec.cleanUserInputText($('sNameInput').value, 80);
    const mobile = Sec.isValidIndianMobile($('sMobileInput').value);
    const email = Sec.isValidEmail($('sEmailInput').value);
    const password = $('sPasswordInput').value || '';

    if (name.length < 2) { setAuthStatus('Please enter your full name.', 'error'); return; }
    if (!mobile) { setAuthStatus('Please enter a valid 10-digit Indian mobile number.', 'error'); return; }
    if (!email) { setAuthStatus('Please enter a valid email address.', 'error'); return; }
    if (password.length < 6) { setAuthStatus('Password must be at least 6 characters.', 'error'); return; }
    if (!$('sDpdpConsent').checked) { setAuthStatus('Please accept the Privacy Policy to continue.', 'error'); return; }

    await Sec.locks.run('direct-signup', async () => {
      $('btnDirectSignup').disabled = true;
      setAuthStatus('Creating your Lifetime Free Sandify ID...');
      try {
        const res = await fetch(`${API_BASE}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, mobile, email, password, dpdpConsent: true, deviceId, deviceType })
        });
        const data = await res.json();
        if (!res.ok || !data.userToken) throw new Error(data.error || 'Signup failed.');
        completeLocalUnlock(data.user, data.userToken);
        if (Number.isFinite(Number(data.totalUsers))) $('liveUsersCount').textContent = Math.floor(Number(data.totalUsers)).toLocaleString('en-IN');
        $('sPasswordInput').value = '';
        setAuthStatus('Account created! Lifetime Free access unlocked.', 'success');
        showToast('Welcome! Sandify Lifetime Free & Spotify Import Unlocked!');
        setTimeout(closeAuthModal, 800);
      } catch (err) {
        setAuthStatus(err.message || 'Signup error.', 'error');
      } finally {
        $('btnDirectSignup').disabled = false;
      }
    });
  }

  async function handleDirectLogin(e) {
    e.preventDefault();
    const identifier = Sec.cleanUserInputText($('lIdentifierInput').value, 160);
    const password = $('lPasswordInput').value || '';
    if (!identifier || password.length < 6) { setAuthStatus('Please enter your registered mobile/email and password.', 'error'); return; }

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

  function initGoogleSignInButton() {
    if (inAndroidApk) return;
    const clientId = publicConfig.googleClientId;
    const host = $('googleBtnContainer');
    const hint = $('googleHintMsg');
    if (!clientId) { hint.textContent = 'Create your free account using the form below.'; return; }
    if (!window.google || !window.google.accounts || !window.google.accounts.id) { setTimeout(initGoogleSignInButton, 700); return; }
    if (!googleInitDone) {
      window.google.accounts.id.initialize({ client_id: clientId, callback: handleGoogleCredentialResponse, auto_select: false, cancel_on_tap_outside: true });
      googleInitDone = true;
    }
    host.textContent = '';
    window.google.accounts.id.renderButton(host, { theme: 'filled_black', size: 'large', shape: 'pill', text: 'continue_with', width: 290 });
  }

  async function handleGoogleCredentialResponse(response) {
    if (!response || !response.credential) return;
    await Sec.locks.run('google-preview', async () => {
      setAuthStatus('Verifying your Gmail ID...');
      try {
        const res = await fetch(`${API_BASE}/api/auth/google-check`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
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
        setAuthStatus('Step 2: Enter your 10-digit mobile number to activate Lifetime Free.', 'success');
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
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: pendingGoogleIdToken, name, mobile, dpdpConsent: true, deviceType })
        });
        const data = await res.json();
        if (!res.ok || !data.userToken) throw new Error(data.error || 'Registration failed.');
        pendingGoogleIdToken = null;
        completeLocalUnlock(data.user, data.userToken);
        if (Number.isFinite(Number(data.totalUsers))) $('liveUsersCount').textContent = Math.floor(Number(data.totalUsers)).toLocaleString('en-IN');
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

  async function resolveTrackAudioIfNeeded(track) {
    // CRITICAL FIX: If this track is a YouTube song (submitted or YouTube search), NEVER swap it with a random JioSaavn song!
    if (track.youtubeId && /^[a-zA-Z0-9_-]{11}$/.test(track.youtubeId)) {
      return '';
    }
    if (track.audioUrl) return track.audioUrl;
    if (!navigator.onLine) return '';
    try {
      const res = await fetch(
        `${API_BASE}/api/resolve-track?title=${encodeURIComponent(track.title)}&artist=${encodeURIComponent(track.artist || '')}`
      );
      if (!res.ok) return '';
      const data = await res.json();
      if (data.audioUrl) {
        const safeAud = Sec.safeUrl(data.audioUrl, ALLOWED_AUDIO_HOSTS);
        if (safeAud) {
          track.audioUrl = safeAud;
          if (!track.language && data.language) track.language = data.language;
          return safeAud;
        }
      }
      if (data.youtubeId && /^[a-zA-Z0-9_-]{11}$/.test(data.youtubeId)) {
        track.youtubeId = data.youtubeId;
        return '';
      }
    } catch { /* ignore */ }
    return '';
  }


  let ytWatchdogTimer = null;
  let playAttemptSeq = 0;

  function clearYtWatchdog() {
    if (ytWatchdogTimer) {
      clearTimeout(ytWatchdogTimer);
      ytWatchdogTimer = null;
    }
  }

  function fetchJsonFast(url, ms = 2800) {
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), ms);
    return fetch(url, { headers: { Accept: 'application/json' }, signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('http'))))
      .finally(() => clearTimeout(tid));
  }

  // v4.8: YouTube Screen-Off Background Audio Resolver (3-Layer Race):
  //   1. Worker /api/yt-audio-info (UA-matched InnerTube/Piped/Invidious + strict exact HD audio)
  //   2. Client-IP Piped/Invidious routed through CORS-safe /api/yt-proxy (NEVER blocked by crossorigin!)
  //   3. If YT video still blocks direct audio, falls back to YT Dock WITH silent WAV keep-alive + postMessage resume!
  async function resolveYouTubeBackgroundAudioUrl(track) {
    const videoId = track && track.youtubeId;
    if (!videoId || !/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return '';
    if (publicConfig.enableYtBackgroundAudio === false) return '';

    const pickAudio = (arr) => {
      if (!Array.isArray(arr) || !arr.length) return '';
      const valid = arr.filter((s) => s && typeof s.url === 'string' && s.url.startsWith('https://') && String(s.mimeType || s.type || '').toLowerCase().startsWith('audio/'));
      if (!valid.length) return '';
      const mp4 = valid.filter((s) => String(s.mimeType || s.type || '').toLowerCase().includes('mp4')).sort((a, b) => (Number(b.bitrate || 0) - Number(a.bitrate || 0)));
      return (mp4[0] || valid[0]).url;
    };

    const probeUrl = `${API_BASE}/api/yt-audio-info?id=${encodeURIComponent(videoId)}&title=${encodeURIComponent(track.title || '')}&artist=${encodeURIComponent(track.artist || '')}`;
    const attempts = [
      // 1. Worker UA-matched stream OR exact HD audio match (<3.2s)
      fetchJsonFast(probeUrl, 3200)
        .then((d) => (d && d.ok && d.proxyUrl ? `${API_BASE}${d.proxyUrl}` : Promise.reject(new Error('no_worker')))),
      // 2. Client-IP Piped -> proxied through /api/yt-proxy so CORS/WebAudio NEVER fails!
      ...['https://api.piped.private.coffee', 'https://pipedapi.kavin.rocks', 'https://pipedapi.adminforge.de'].map((host) =>
        fetchJsonFast(`${host}/streams/${encodeURIComponent(videoId)}`, 3000)
          .then((d) => {
            const u = pickAudio(d && d.audioStreams);
            return u ? `${API_BASE}/api/yt-proxy?url=${encodeURIComponent(u)}` : Promise.reject(new Error('no_piped'));
          })
      ),
      // 3. Client-IP Invidious -> proxied through /api/yt-proxy!
      ...['https://inv.nadeko.net', 'https://invidious.nerdvpn.de'].map((host) =>
        fetchJsonFast(`${host}/api/v1/videos/${encodeURIComponent(videoId)}?fields=adaptiveFormats`, 3000)
          .then((d) => {
            const u = pickAudio(d && d.adaptiveFormats);
            return u ? `${API_BASE}/api/yt-proxy?url=${encodeURIComponent(u)}` : Promise.reject(new Error('no_inv'));
          })
      )
    ];

    try {
      return await Promise.any(attempts);
    } catch {
      return '';
    }
  }

  // Generate an ultra-lightweight 1-second silent PCM WAV Blob in RAM to keep Android WebView
  // audio focus + MediaSession awake when the power button turns the screen off during YT embed playback!
  function getSilentKeepAliveBlobUrl() {
    if (silentKeepAliveUrl) return silentKeepAliveUrl;
    const sampleRate = 8000;
    const numSamples = sampleRate;
    const buf = new ArrayBuffer(44 + numSamples);
    const view = new DataView(buf);
    const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate, true);
    view.setUint16(32, 1, true);
    view.setUint16(34, 8, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples, true);
    new Uint8Array(buf, 44).fill(128); // 8-bit unsigned silence = 0x80
    silentKeepAliveUrl = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
    return silentKeepAliveUrl;
  }

  function startYtSilentKeepAlive(track) {
    const ka = $('ytKeepAliveAudio');
    if (!ka) return;
    try {
      if (!ka.src) ka.src = getSilentKeepAliveBlobUrl();
      ka.volume = 0.01;
      ka.play().catch(() => {});
      if (track) updateMediaSession(track);
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'playing';
      }
    } catch { /* ignore */ }
  }

  function stopYtSilentKeepAlive() {
    const ka = $('ytKeepAliveAudio');
    if (!ka) return;
    try { ka.pause(); } catch { /* ignore */ }
  }

  function sendYtIframeCommand(funcName) {
    const frame = $('ytEmbedFrame');
    if (!frame || !frame.contentWindow) return;
    try {
      frame.contentWindow.postMessage(JSON.stringify({ event: 'command', func: funcName, args: '' }), '*');
    } catch { /* ignore */ }
  }

  function keepYouTubeEmbedAliveOnScreenOff() {
    if (!activeYtEmbedPlaying || userPausedAudio) return;
    const ka = $('ytKeepAliveAudio');
    if (ka && ka.paused) ka.play().catch(() => {});
    // Counteract YouTube embed auto-pause when phone power button turns screen off
    [120, 500, 1200, 2500].forEach((delay) => {
      setTimeout(() => {
        if (activeYtEmbedPlaying && !userPausedAudio) {
          sendYtIframeCommand('playVideo');
        }
      }, delay);
    });
  }

  async function playFromQueue(tracks, index, isPlaylistMode, contextTitle = '', autoOpenSheet = false, sourcePlaylistId = '') {
    if (!tracks[index]) return;
    if (!isLifetimeUnlocked()) {
      await syncGuestDeviceWithServer(0);
      if (!checkGuestCanPlay(true)) return;
    }

    ensureWebAudioBooster();
    isQueuePlaylistMode = Boolean(isPlaylistMode);
    if (sourcePlaylistId) playingPlaylistId = sourcePlaylistId;
    else if (!isQueuePlaylistMode) playingPlaylistId = '';
    currentQueue = tracks.slice();
    currentIndex = index;
    const track = currentQueue[index];
    currentTrack = track;

    $('playerTitle').textContent = track.title;
    $('playerArtist').textContent = track.artist;
    $('playerCover').src = track.cover;
    if (contextTitle) {
      playingContextLabel = isQueuePlaylistMode ? 'Playing from Playlist' : 'Playing from Sandify';
      playingContextName = contextTitle;
    } else if (!isQueuePlaylistMode) {
      playingContextLabel = 'Playing from Smart Radio';
      playingContextName = track.artist || 'Sandify Radio';
    }
    $('sheetTitle').textContent = track.title;
    $('sheetArtist').textContent = track.artist;
    $('sheetCover').src = track.cover;
    if ($('sheetContextLabel')) $('sheetContextLabel').textContent = playingContextLabel;
    $('sheetQueueLabel').textContent = playingContextName;
    applyNowPlayingTheme(track);
    loadAboutArtistCard(track);
    if (autoOpenSheet && (window.innerWidth <= 900 || inAndroidApk)) {
      openNowPlayingSheet();
    }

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
        showToast('You are offline. Only downloaded offline tracks can play.');
        return;
      }
      const isYouTubeTrack = Boolean(
        track.youtubeId && /^[a-zA-Z0-9_-]{11}$/.test(track.youtubeId) &&
        (track.sourcePlatform === 'youtube' || track.sourcePlatform === 'youtube_music' || track.source === 'youtube' || !track.audioUrl)
      );
      let streamUrl = isYouTubeTrack ? '' : track.audioUrl;
      if (!streamUrl && !isYouTubeTrack) {
        $('playerArtist').textContent = `${track.artist} • Matching audio...`;
        streamUrl = await resolveTrackAudioIfNeeded(track);
      }
      clearYtWatchdog();
      const myAttempt = ++playAttemptSeq;
      const verifiedDirect = Sec.safeUrl(streamUrl, ALLOWED_AUDIO_HOSTS);
      if (!verifiedDirect) {
        if (track.youtubeId && /^[a-zA-Z0-9_-]{11}$/.test(track.youtubeId)) {
          $('playerArtist').textContent = `${track.artist} • Loading audio...`;
          if ($('sheetArtist')) $('sheetArtist').textContent = `${track.artist} • Loading background audio...`;
          const bgYtUrl = await resolveYouTubeBackgroundAudioUrl(track);
          // Ignore stale attempt if user switched songs during the <3s probe
          if (myAttempt !== playAttemptSeq) return;
          if (bgYtUrl) {
            playableSrc = bgYtUrl;
            activeYtDirectTrackId = track.id;
            $('playerArtist').textContent = `${track.artist} • Background Audio`;
            if ($('sheetArtist')) $('sheetArtist').textContent = track.artist;
          } else {
            // Instant guaranteed fallback to YouTube Player Dock (NEVER stays stuck at 0:00!)
            activeYtDirectTrackId = '';
            if (!audio.paused) audio.pause();
            audio.removeAttribute('src');
            if ($('sheetArtist')) $('sheetArtist').textContent = `${track.artist} • YouTube Player`;
            openYouTubeAudioDock(track);
            saveToHistory(track);
            recordPlayForTasteAndAutoPlaylist(track);
            updatePlayerButtons();
            return;
          }
        } else {
          $('playerArtist').textContent = `${track.artist} • Audio unavailable`;
          return;
        }
      } else {
        activeYtDirectTrackId = '';
        playableSrc = `${API_BASE}/api/audio-proxy?url=${encodeURIComponent(verifiedDirect)}`;
        $('playerArtist').textContent = track.artist;
      }
    } else {
      clearYtWatchdog();
      ++playAttemptSeq;
      activeYtDirectTrackId = '';
    }

    closeYouTubeAudioDock();
    userPausedAudio = false;
    audio.src = playableSrc;
    // Safety Watchdog for YT direct streams: if audio stalls at 0:00 for 4.5s, auto-switch to YT Player Dock!
    if (activeYtDirectTrackId === track.id && track.youtubeId) {
      const watchId = track.id;
      ytWatchdogTimer = setTimeout(() => {
        if (currentTrack && currentTrack.id === watchId && activeYtDirectTrackId === watchId && audio.currentTime < 0.2 && audio.readyState < 2) {
          activeYtDirectTrackId = '';
          if (!audio.paused) audio.pause();
          audio.removeAttribute('src');
          openYouTubeAudioDock(currentTrack);
          updatePlayerButtons();
        }
      }, 4500);
    }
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
    if (isShuffle && currentQueue.length > 1) nextIdx = Math.floor(Math.random() * currentQueue.length);
    else {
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
    const isPaused = activeYtEmbedPlaying ? userPausedAudio : audio.paused;
    $('btnPlayPause').textContent = isPaused ? '\u25B6' : '\u23F8';

    // Update big white Spotify Play/Pause SVG path
    const playSvg = $('sheetPlaySvg');
    if (playSvg && playSvg.firstChild) {
      playSvg.firstChild.setAttribute('d', isPaused ? 'M8 5v14l11-7z' : 'M6 19h4V5H6v14zm8-14v14h4V5h-4z');
    }

    const liked = Boolean(currentTrack && isLiked(currentTrack.id));
    $('btnPlayerLike').textContent = liked ? '\u2665' : '\u2661';
    $('btnPlayerLike').classList.toggle('active', liked);

    // Update Spotify Green Circle Checkmark / Plus Save icon
    const saveCircle = $('btnSheetLike');
    const likeSvg = $('sheetLikeSvg');
    if (saveCircle) saveCircle.classList.toggle('saved', liked);
    if (likeSvg && likeSvg.firstChild) {
      likeSvg.firstChild.setAttribute('d', liked ? 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z' : 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z');
    }

    const isOff = Boolean(currentTrack && offlineIds.has(currentTrack.id));
    $('btnPlayerOffline').textContent = isOff ? '\u2713' : '\u2193';
    $('btnPlayerOffline').classList.toggle('active', isOff);
    if ($('btnSheetOffline')) {
      $('btnSheetOffline').textContent = isOff ? '\u2713 Saved Offline' : '\u2193 Save Offline';
      $('btnSheetOffline').classList.toggle('active', isOff);
    }
    if ($('btnSheetRepeat')) {
      $('btnSheetRepeat').textContent = isRepeat ? '\u21BB Repeat: ON' : '\u21BB Repeat: OFF';
      $('btnSheetRepeat').classList.toggle('active', isRepeat);
    }
  }

  function updateMediaSession(track) {
    if (!('mediaSession' in navigator)) return;
    const audio = $('audioEngine');
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: playingContextName || 'Sandify Music',
        artwork: [
          { src: track.cover, sizes: '256x256', type: 'image/jpeg' },
          { src: track.cover, sizes: '512x512', type: 'image/jpeg' }
        ]
      });
      navigator.mediaSession.playbackState = (audio && !audio.paused) ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', () => {
        userPausedAudio = false;
        if (activeYtEmbedPlaying) { sendYtIframeCommand('playVideo'); startYtSilentKeepAlive(currentTrack); updatePlayerButtons(); return; }
        if (audio && audio.src) audio.play().catch(() => {});
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        userPausedAudio = true;
        if (activeYtEmbedPlaying) { sendYtIframeCommand('pauseVideo'); stopYtSilentKeepAlive(); updatePlayerButtons(); return; }
        if (audio) audio.pause();
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => playStep(-1));
      navigator.mediaSession.setActionHandler('nexttrack', () => playStep(1));
      navigator.mediaSession.setActionHandler('seekbackward', () => {
        if (audio && Number.isFinite(audio.currentTime)) audio.currentTime = Math.max(0, audio.currentTime - 10);
      });
      navigator.mediaSession.setActionHandler('seekforward', () => {
        if (audio && Number.isFinite(audio.duration)) audio.currentTime = Math.min(audio.duration, audio.currentTime + 10);
      });
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (audio && details && Number.isFinite(details.seekTime)) audio.currentTime = details.seekTime;
      });
    } catch { /* ignore */ }
  }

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

  // --------------------------------------------------------------------------
  // 5. DETAIL VIEW, LIBRARY, SEARCH & SPOTIFY IMPORT
  // --------------------------------------------------------------------------
  function openStaticPlaylistView({ id, type, title, desc, gradClass, glyph, isCircle, coverUrl, tracks, canDelete }) {
    currentDetailState = { id, type, title, desc, gradClass, glyph, isCircle, coverUrl, tracks, canDelete };
    switchView('playlist');

    const coverBox = $('detailCoverBox');
    coverBox.className = `sp-detail-cover ${gradClass || 'thumb-sandify'}${isCircle ? ' circle' : ''}`;
    coverBox.textContent = '';
    const safeCover = getSafeVisualUrl(coverUrl) || (tracks[0] && getSafeVisualUrl(tracks[0].cover));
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
    playlistRemoveMode = false;
    const isEditablePl = isEditablePlaylistId(id);
    if ($('btnDetailRemoveMode')) {
      $('btnDetailRemoveMode').classList.toggle('hidden', !isEditablePl || !tracks.length);
      $('btnDetailRemoveMode').textContent = 'Remove Songs';
      $('btnDetailRemoveMode').classList.remove('btn-danger');
      $('btnDetailRemoveMode').classList.add('btn-secondary');
    }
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
        if (!getSafeVisualUrl(coverUrl) && tracks[0] && tracks[0].cover) {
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
      desc: 'Songs you play 4+ times in a week are automatically added here',
      gradClass: 'thumb-sandify', glyph: 'S', coverUrl: tracks[0] ? tracks[0].cover : '', tracks, canDelete: false
    });
    if (!tracks.length) {
      $('detailStatusMsg').textContent = 'This playlist is empty. Play any song 4+ times in a week and it will automatically appear here.';
    }
  }

  function openLikedPlaylist() {
    const tracks = readLocalJson(LS_LIKED, []);
    openStaticPlaylistView({
      id: 'liked_songs', type: 'PERSONAL LIBRARY', title: 'Liked Songs',
      desc: 'Saved privately on your device', gradClass: 'thumb-liked', glyph: '\u2665',
      coverUrl: tracks[0] ? tracks[0].cover : '', tracks, canDelete: false
    });
  }

  let hydrationRunId = 0;

  // Detect if a playlist has duplicate/missing covers and hydrate real unique song thumbnails in background!
  async function hydrateMissingOrDuplicateCovers(playlistId, tracks, container, isPlaylistMode) {
    if (!navigator.onLine || !Array.isArray(tracks) || !tracks.length) return;
    const myRun = ++hydrationRunId;

    // Count cover frequency to detect playlists where all tracks got the exact same single playlist cover
    const freq = new Map();
    tracks.forEach((t) => {
      if (t.cover) freq.set(t.cover, (freq.get(t.cover) || 0) + 1);
    });

    const needsHydration = tracks.filter((t) => {
      if (!t.cover || t.cover === '/icons/icon-192.png') return true;
      if (t.source === 'spotify' && (freq.get(t.cover) || 0) >= 4) return true;
      return false;
    });

    if (!needsHydration.length) return;

    // Resolve in fast parallel batches of 6 (up to first 120 tracks per view so UI stays snappy)
    const batchSize = 6;
    let updatedAny = false;
    for (let i = 0; i < Math.min(needsHydration.length, 120); i += batchSize) {
      if (hydrationRunId !== myRun || activeView !== 'playlist') break;
      const chunk = needsHydration.slice(i, i + batchSize);
      try {
        const res = await fetch(`${API_BASE}/api/hydrate-tracks`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tracks: chunk.map((t) => ({ id: t.id, title: t.title, artist: t.artist }))
          })
        });
        if (!res.ok) break;
        const data = await res.json();
        const resolved = Array.isArray(data.resolved) ? data.resolved : [];
        resolved.forEach((hit) => {
          const safeCover = getSafeVisualUrl(hit.cover);
          const safeAudio = Sec.safeUrl(hit.audioUrl || '', ALLOWED_AUDIO_HOSTS);
          const target = tracks.find((tr) => tr.id === hit.id);
          if (target) {
            if (safeCover) {
              target.cover = safeCover;
              const imgEl = container.querySelector(`img[data-trackid="${CSS.escape(hit.id)}"]`);
              if (imgEl) imgEl.src = safeCover;
              updatedAny = true;
            }
            if (safeAudio && !target.audioUrl) target.audioUrl = safeAudio;
            if (hit.youtubeId && /^[a-zA-Z0-9_-]{11}$/.test(hit.youtubeId) && !target.youtubeId) target.youtubeId = hit.youtubeId;
          }
        });
      } catch {
        break;
      }
    }

    // Persist hydrated covers back to localStorage so next open is instant!
    if (updatedAny && playlistId) {
      const pls = readLocalJson(LS_PLAYLISTS, []);
      const idx = pls.findIndex((p) => p.id === playlistId);
      if (idx >= 0) {
        pls[idx].tracks = tracks;
        writeLocalJson(LS_PLAYLISTS, pls);
      }
    }
  }

  function renderTrackRowsInto(container, tracks, isPlaylistMode, isOfflineList, maxVisible = 100) {
    container.textContent = '';
    if (!tracks.length) {
      const p = document.createElement('p');
      p.className = 'status-msg';
      p.textContent = isOfflineList
        ? 'No offline songs saved yet. Tap the download icon on any track to save it for offline playback.'
        : 'No tracks available yet.';
      container.appendChild(p);
      return;
    }
    const frag = document.createDocumentFragment();
    const visibleTracks = tracks.slice(0, maxVisible);

    visibleTracks.forEach((track, idx) => {
      const isPlaying = currentTrack && currentTrack.id === track.id;
      const isSavedOff = offlineIds.has(track.id);
      const row = document.createElement('div');
      row.className = isPlaying ? 'sp-track-row playing' : 'sp-track-row';

      const num = document.createElement('div');
      num.className = 'sp-track-num';
      num.textContent = isPlaying ? '\u25B6' : String(idx + 1);

      const img = document.createElement('img');
      img.className = 'sp-track-thumb';
      img.dataset.trackid = track.id;
      img.src = getSafeVisualUrl(track.cover) || '/icons/icon-192.png';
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
        const ctxName = (isPlaylistMode && currentDetailState && currentDetailState.title) ? currentDetailState.title : (isOfflineList ? 'Offline Downloads' : 'Search Results');
        if (isPlaylistMode) playFromQueue(tracks, idx, true, ctxName, true, currentDetailState ? currentDetailState.id : '');
        else playFromQueue([track], 0, false, ctxName, true);
      });

      const btns = document.createElement('div');
      btns.className = 'sp-track-btns';
      const isYtOnly = Boolean(track.youtubeId && !track.audioUrl);
      if (isYtOnly) {
        const ytBadge = document.createElement('span');
        ytBadge.className = 'sp-badge-yt';
        ytBadge.textContent = 'YT';
        btns.appendChild(ytBadge);
      }
      if (isSavedOff) {
        const badge = document.createElement('span');
        badge.className = 'sp-badge-offline';
        badge.textContent = 'Offline';
        btns.appendChild(badge);
      }
      if (isPlaylistMode && playlistRemoveMode && currentDetailState && isEditablePlaylistId(currentDetailState.id)) {
        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'sp-remove-pill';
        rmBtn.textContent = 'Remove';
        rmBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          removeTrackFromActivePlaylist(track, currentDetailState.id);
        });
        btns.appendChild(rmBtn);
      } else if (isOfflineList) {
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
        const dotsBtn = document.createElement('button');
        dotsBtn.type = 'button';
        dotsBtn.className = 'sp-row-dots';
        dotsBtn.textContent = '\u22EE';
        dotsBtn.title = 'More options';
        dotsBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const plId = (isPlaylistMode && currentDetailState) ? currentDetailState.id : '';
          openTrackOptionsMenu(track, plId);
        });
        btns.append(offBtn, likeBtn, dotsBtn);
      }
      row.append(num, img, info, btns);
      frag.appendChild(row);
    });

    // Support viewing ALL 1,000+ imported songs via smooth Load More button!
    if (tracks.length > maxVisible) {
      const wrap = document.createElement('div');
      wrap.className = 'sp-load-more-wrap';
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'btn btn-secondary';
      moreBtn.textContent = `Load More (${tracks.length - maxVisible} more songs)`;
      moreBtn.addEventListener('click', () => {
        renderTrackRowsInto(container, tracks, isPlaylistMode, isOfflineList, maxVisible + 150);
        if (currentDetailState) {
          hydrateMissingOrDuplicateCovers(currentDetailState.id, tracks, container, isPlaylistMode);
        }
      });
      wrap.appendChild(moreBtn);
      frag.appendChild(wrap);
    }

    container.appendChild(frag);
  }

  function renderDetailTrackList(tracks) {
    renderTrackRowsInto($('detailTrackList'), tracks, true, false, 100);
    if (currentDetailState) {
      hydrateMissingOrDuplicateCovers(currentDetailState.id, tracks, $('detailTrackList'), true);
    }
  }

  function renderOfflineView() {
    const mb = (offlineRecords.reduce((acc, r) => acc + (r.sizeBytes || 0), 0) / (1024 * 1024)).toFixed(1);
    $('offlineSummaryDesc').textContent = `${offlineRecords.length} songs saved on this device (${mb} MB) • Works in Airplane Mode.`;
    renderTrackRowsInto($('offlineTrackList'), offlineRecords.map((r) => ({ id: r.id, title: r.title, artist: r.artist, cover: r.cover || '/icons/icon-192.png', audioUrl: '' })), true, true);
  }

  function renderQueueModal() {
    const upcoming = currentQueue.slice(Math.max(0, currentIndex));
    $('queueTasteHint').textContent = isQueuePlaylistMode
      ? `Playing playlist (${upcoming.length} songs remaining).`
      : `Taste Auto-Play Active (${getTopTasteArtistsList(3).join(', ') || homeFeed.langLabel}) — similar songs auto-queued!`;
    renderTrackRowsInto($('queueModalList'), upcoming, isQueuePlaylistMode, false);
  }

  function renderLibraryInto(container) {
    container.textContent = '';
    const autoTracks = getAutoSandifyTracks();
    const likedTracks = readLocalJson(LS_LIKED, []);
    const offCount = offlineRecords.length;
    const userPlaylists = readLocalJson(LS_PLAYLISTS, []);

    const makeItem = (name, sub, thumbClass, glyph, coverUrl, onClick) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sp-lib-item';
      const safe = getSafeVisualUrl(coverUrl);
      if (safe) {
        const img = document.createElement('img');
        img.className = 'sp-lib-thumb';
        img.src = safe;
        img.alt = name;
        img.loading = 'lazy';
        btn.appendChild(img);
      } else {
        const th = document.createElement('div');
        th.className = `sp-lib-thumb ${thumbClass}`;
        th.textContent = glyph;
        btn.appendChild(th);
      }
      const meta = document.createElement('div');
      meta.className = 'sp-lib-meta';
      const n = document.createElement('div');
      n.className = 'sp-lib-name';
      n.textContent = name;
      const s = document.createElement('div');
      s.className = 'sp-lib-sub';
      s.textContent = sub;
      meta.append(n, s);
      btn.append(meta);
      btn.addEventListener('click', onClick);
      return btn;
    };

    if (activeLibFilter === 'all' || activeLibFilter === 'playlists') {
      container.appendChild(makeItem('Sandify', `Auto Playlist • ${autoTracks.length} songs (4+/wk)`, 'thumb-sandify', 'S', autoTracks[0]?.cover || '', openAutoSandifyPlaylist));
      container.appendChild(makeItem('Liked Songs', `Playlist • ${likedTracks.length} songs`, 'thumb-liked', '\u2665', likedTracks[0]?.cover || '', openLikedPlaylist));
    }
    if (activeLibFilter === 'all' || activeLibFilter === 'offline') {
      container.appendChild(makeItem('Offline Downloads', `Device Storage • ${offCount} songs`, 'thumb-offline', '\u2193', offlineRecords[0]?.cover || '', () => switchView('offline')));
    }
    if (activeLibFilter === 'all' || activeLibFilter === 'playlists') {
      userPlaylists.forEach((pl) => {
        container.appendChild(makeItem(
          pl.name,
          `${pl.source === 'spotify' ? 'Spotify Import' : 'Custom'} • ${pl.tracks.length} songs`,
          pl.source === 'spotify' ? 'thumb-import' : 'thumb-custom',
          pl.name.charAt(0).toUpperCase(),
          pl.tracks[0]?.cover || '',
          () => openStaticPlaylistView({
            id: pl.id,
            type: pl.source === 'spotify' ? 'SPOTIFY IMPORTED PLAYLIST' : 'CUSTOM PLAYLIST',
            title: pl.name,
            desc: `Added on ${pl.importedAt}`,
            gradClass: pl.source === 'spotify' ? 'thumb-import' : 'thumb-custom',
            glyph: pl.name.charAt(0).toUpperCase(),
            coverUrl: pl.tracks[0]?.cover || '',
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

    // Learn customer's language taste from searches too!
    const inferredLang = inferLanguageFromTrackOrQuery(q, '');
    if (inferredLang !== 'hindi') boostLanguageTaste(inferredLang, 1);

    const statusEl = $('searchStatusMsg');
    if (!navigator.onLine) {
      statusEl.textContent = 'You are offline — showing matching Offline Downloads.';
      const filtered = offlineRecords
        .filter((r) => `${r.title} ${r.artist}`.toLowerCase().includes(q.toLowerCase()))
        .map((r) => ({ id: r.id, title: r.title, artist: r.artist, cover: r.cover, audioUrl: '' }));
      renderTrackRowsInto($('searchResultsList'), filtered, false, false);
      return;
    }

    lastSearchQuery = q;
    await Sec.locks.run('search-music', async () => {
      statusEl.classList.remove('hidden');
      statusEl.textContent = `Searching "${q}"...`;
      try {
        const srcParam = publicConfig.showSearchChips ? activeSearchSource : 'all';
        const res = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(q)}&limit=25&source=${encodeURIComponent(srcParam)}`);
        const data = await res.json();
        const tracks = (data.tracks || []).map(sanitizeTrack);
        renderTrackRowsInto($('searchResultsList'), tracks, false, false);
        if (tracks.length) {
          statusEl.textContent = `Found ${tracks.length} songs for "${q}".`;
          statusEl.classList.toggle('hidden', !publicConfig.showSearchCount);
        } else {
          statusEl.classList.remove('hidden');
          statusEl.textContent = `No songs found for "${q}". Tap Library -> + Add Song to add it.`;
        }
      } catch {
        statusEl.classList.remove('hidden');
        statusEl.textContent = 'Search failed. Check your connection.';
      }
    });
  }

  async function handleSpotifyImport(e) {
    e.preventDefault();
    const statusEl = $('spotifyStatusMsg');
    const member = getMember();

    if (!member) {
      statusEl.className = 'status-msg error';
      statusEl.textContent = 'Please sign in or create a free Sandify account to import Spotify playlists.';
      showToast('Please sign in to import playlists.');
      openAuthModal('Sign in or create a free Sandify account to import your Spotify playlists.', 'signup');
      return;
    }

    const rawText = $('spotifyUrlInput').value.trim();
    const urlExtract = rawText.match(/https?:\/\/[^\s"'<>]+/i);
    const candidateUrl = urlExtract ? urlExtract[0] : rawText;
    const safeSpotify = Sec.safeUrl(candidateUrl, ['open.spotify.com', 'spotify.link', 'spoti.fi', 'spotify.app.link']);
    const cleanName = Sec.cleanUserInputText($('customPlaylistName').value, 60);

    if (!safeSpotify) {
      statusEl.className = 'status-msg error';
      statusEl.textContent = 'Please paste a valid public Spotify playlist URL.';
      return;
    }

    await Sec.locks.run('spotify-import', async () => {
      $('btnSpotifyImport').disabled = true;
      statusEl.className = 'status-msg';
      statusEl.textContent = 'Fetching all songs from Spotify (supports 1000+ songs)...';
      try {
        await ensureFreshSpotifyOAuthToken();
        const res = await fetch(`${API_BASE}/api/spotify-playlist`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-User-Token': member.token },
          body: JSON.stringify({ playlistUrl: safeSpotify, spotifyUserToken: spotifyOAuthToken })
        });
        const data = await res.json();
        if (res.status === 401 || data.requireLogin) {
          statusEl.className = 'status-msg error';
          statusEl.textContent = data.error || 'Please sign in to continue.';
          openAuthModal('Please sign in to your Sandify account to fetch Spotify playlists.', 'login');
          return;
        }
        if (!res.ok || !Array.isArray(data.tracks) || !data.tracks.length) {
          throw new Error(data.error || 'Unable to fetch playlist. Make sure it is set to Public on Spotify.');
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
        statusEl.textContent = data.partialLimit
          ? `Imported ${sanitized.length} songs (${data.engineUsed || 'embed'}). To load all 150+ / 1,500+ songs, tap "Connect Spotify (150+ Songs)" above (ensure your email is in Spotify Dashboard -> User Management) or upload Exportify CSV below.`
          : `Imported "${plObj.name}" (${sanitized.length} tracks via ${data.engineUsed || 'Spotify API'})!`;
        showToast(`Imported "${plObj.name}" (${sanitized.length} songs)!`);
        openStaticPlaylistView({
          id: plObj.id, type: 'SPOTIFY IMPORTED PLAYLIST', title: plObj.name,
          desc: `Imported on ${plObj.importedAt}`, gradClass: 'thumb-import',
          glyph: plObj.name.charAt(0).toUpperCase(),
          coverUrl: sanitized[0]?.cover || '', tracks: sanitized, canDelete: true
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
      statusEl.textContent = 'Please sign in or create a free account to upload CSV playlists.';
      openAuthModal('Sign in or create a free Sandify account to import playlists.', 'signup');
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
        appVersion: Sec.cleanUserInputText(data.appVersion || 'v4.8.0', 20),
        apkSize: Sec.cleanUserInputText(data.apkSize || '12 MB', 20),
        apkDownloadUrl: Sec.safeUrl(data.apkDownloadUrl || ''),
        noticeText: Sec.cleanUserInputText(data.noticeText || 'Sandify Official Android APK & Offline Music Player', 120),
        accentColor: Sec.safeHexColor(data.accentColor, '#1ed760'),
        showApkStrip: Boolean(data.showApkStrip),
        showCommunityShelf: Boolean(data.showCommunityShelf),
        showSearchChips: Boolean(data.showSearchChips),
        showAddSongInSearch: Boolean(data.showAddSongInSearch),
        showSearchCount: Boolean(data.showSearchCount),
        enableYtBackgroundAudio: data.enableYtBackgroundAudio !== false,
        promoBanner: data.promoBanner || { enabled: false },
        sectionOrder: Array.isArray(data.sectionOrder) ? data.sectionOrder : [],
        socialLinks: data.socialLinks || {},
        googleClientId: Sec.cleanUserInputText(data.googleClientId || '', 140)
      };
      document.documentElement.style.setProperty('--accent', publicConfig.accentColor);
      $('liveDownloadsCount').textContent = publicConfig.totalDownloads.toLocaleString('en-IN');
      $('liveUsersCount').textContent = publicConfig.totalUsers.toLocaleString('en-IN');
      $('apkVersionBadge').textContent = publicConfig.appVersion;
      $('apkSizeValue').textContent = publicConfig.apkSize;
      $('appNoticePill').textContent = publicConfig.noticeText;
      applyAdminLayoutAndBanners();
    } catch { /* offline */ }
  }

  async function handleApkDownload() {
    const statusEl = $('downloadStatusMsg');
    await Sec.locks.run('apk-download', async () => {
      statusEl.textContent = 'Preparing verified Sandify APK download...';
      try {
        const res = await fetch(`${API_BASE}/api/download-apk`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ client: 'web' })
        });
        const data = await res.json();
        const dlUrl = Sec.safeUrl(data.downloadUrl || publicConfig.apkDownloadUrl);
        if (!res.ok || !dlUrl) throw new Error(data.error || 'APK URL not published yet.');
        if (Number.isFinite(Number(data.totalDownloads))) $('liveDownloadsCount').textContent = Math.floor(Number(data.totalDownloads)).toLocaleString('en-IN');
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
    const keepApk = inAndroidApk;
    localStorage.clear();
    sessionStorage.clear();
    if (keepApk) { try { localStorage.setItem(LS_IS_APK, '1'); } catch { /* ignore */ } }
    try { await OffDB.clearAllOffline(); } catch { /* ignore */ }
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    await refreshOfflineCacheState();
    renderRecentsShelf();
    updateMemberUi();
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


  // --------------------------------------------------------------------------
  // 6. v4.2: ADMIN LIVE LAYOUT ENGINE, YOUTUBE DOCK, ADD MISSING SONG & SPOTIFY OAUTH
  // --------------------------------------------------------------------------
  function isSectionHiddenByAdmin(secId) {
    if (!Array.isArray(publicConfig.sectionOrder) || !publicConfig.sectionOrder.length) return false;
    const found = publicConfig.sectionOrder.find((s) => s.id === secId);
    return Boolean(found && found.visible === false);
  }

  function applyAdminLayoutAndBanners() {
    // 1. Show/Hide APK strip & Search/Community Admin Controls
    const apkStrip = $('apkBannerStrip');
    if (apkStrip) {
      const shouldHide = inAndroidApk || !publicConfig.showApkStrip || isSectionHiddenByAdmin('apk_strip');
      apkStrip.classList.toggle('hidden', shouldHide);
    }
    const commSec = $('sectionCommunitySongs');
    if (commSec) {
      const comms = homeFeed.communitySongs || [];
      const showComm = Boolean(publicConfig.showCommunityShelf && !isSectionHiddenByAdmin('community_songs') && comms.length);
      commSec.classList.toggle('hidden', !showComm);
    }
    if ($('searchSourceChips')) {
      $('searchSourceChips').classList.toggle('hidden', !publicConfig.showSearchChips);
    }
    if ($('searchAddSongCta')) {
      $('searchAddSongCta').classList.toggle('hidden', !publicConfig.showAddSongInSearch);
    }
    if ($('searchStatusMsg') && !publicConfig.showSearchCount && $('searchResultsList') && $('searchResultsList').children.length > 0) {
      $('searchStatusMsg').classList.add('hidden');
    }

    // 2. Apply Custom Promo Banner
    const promo = publicConfig.promoBanner || {};
    const promoEl = $('homePromoBanner');
    if (promoEl) {
      const showPromo = Boolean(promo.enabled && promo.title && !isSectionHiddenByAdmin('promo_banner'));
      promoEl.classList.toggle('hidden', !showPromo);
      if (showPromo) {
        $('promoBannerTitle').textContent = Sec.cleanUserInputText(promo.title, 80);
        $('promoBannerSub').textContent = Sec.cleanUserInputText(promo.subtitle || '', 160);
        const pImg = $('promoBannerImg');
        const safeImg = Sec.safeUrl(promo.imageUrl || '');
        if (safeImg) { pImg.src = safeImg; pImg.classList.remove('hidden'); }
        else pImg.classList.add('hidden');
        const pBtn = $('promoBannerBtn');
        const safeLink = Sec.safeUrl(promo.linkUrl || '');
        if (safeLink) {
          pBtn.href = safeLink;
          pBtn.textContent = Sec.cleanUserInputText(promo.buttonText || 'Open', 30);
          pBtn.classList.remove('hidden');
        } else pBtn.classList.add('hidden');
      }
    }

    // 3. Apply Dynamic Home Section Order (Admin Up/Down + Show/Hide)
    const host = $('homeDynamicSections');
    if (host && Array.isArray(publicConfig.sectionOrder) && publicConfig.sectionOrder.length) {
      publicConfig.sectionOrder.forEach((item) => {
        const node = host.querySelector(`[data-secid="${item.id}"]`);
        if (!node) return;
        host.appendChild(node);
        // Respect visibility toggle (dynamic shelves like pinned/community/recents/promo also check data)
        if (item.visible === false) {
          node.classList.add('hidden');
        } else if (!['promo_banner', 'apk_strip', 'pinned_songs', 'community_songs', 'recents'].includes(item.id)) {
          node.classList.remove('hidden');
        }
      });
    }

    // 4. Apply Dynamic Footer & Social Links
    const soc = publicConfig.socialLinks || {};
    const yt = Sec.safeUrl(soc.youtube || '');
    const ig = Sec.safeUrl(soc.instagram || '');
    const wb = Sec.safeUrl(soc.website || '');
    if (yt) {
      if ($('ftrLinkYoutube')) $('ftrLinkYoutube').href = yt;
      if ($('ftrIconYoutube')) $('ftrIconYoutube').href = yt;
    }
    if (ig) {
      if ($('ftrLinkInstagram')) $('ftrLinkInstagram').href = ig;
      if ($('ftrIconInstagram')) $('ftrIconInstagram').href = ig;
    }
    if (wb) {
      if ($('ftrLinkWebsite')) {
        $('ftrLinkWebsite').href = wb;
        if (soc.websiteLabel) $('ftrLinkWebsite').textContent = Sec.cleanUserInputText(soc.websiteLabel, 50);
      }
      if ($('ftrIconWebsite')) $('ftrIconWebsite').href = wb;
    }
  }

  function openYouTubeAudioDock(track) {
    const dock = $('ytPlayerDock');
    const frame = $('ytEmbedFrame');
    if (!dock || !frame || !track.youtubeId) return;
    activeYtEmbedPlaying = true;
    userPausedAudio = false;
    $('ytDockTitle').textContent = `${track.title} — ${track.artist}`;
    dock.classList.remove('minimized');
    if ($('btnToggleYtMin')) $('btnToggleYtMin').textContent = 'Hide Video';
    const originParam = encodeURIComponent(window.location.origin);
    frame.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(track.youtubeId)}?autoplay=1&rel=0&playsinline=1&enablejsapi=1&origin=${originParam}`;
    dock.classList.remove('hidden');
    $('playerArtist').textContent = `${track.artist} • YouTube Audio`;
    startYtSilentKeepAlive(track);
  }

  function closeYouTubeAudioDock() {
    activeYtEmbedPlaying = false;
    stopYtSilentKeepAlive();
    const dock = $('ytPlayerDock');
    const frame = $('ytEmbedFrame');
    if (frame) frame.src = 'about:blank';
    if (dock) dock.classList.add('hidden');
  }

  function openAddSongModal() {
    if (!getMember()) {
      showToast('Please sign in to add missing songs.');
      openAuthModal('Sign in or create a free Sandify account to add missing songs for everyone.', 'signup');
      return;
    }
    $('addSongStatusMsg').textContent = '';
    $('addSongStatusMsg').className = 'status-msg';
    $('addSongModal').classList.remove('hidden');
  }

  async function handleAddMissingSongSubmit(e) {
    e.preventDefault();
    const member = getMember();
    const statusEl = $('addSongStatusMsg');
    if (!member) { openAddSongModal(); return; }

    const rawUrl = $('addSongUrlInput').value.trim();
    const title = Sec.cleanUserInputText($('addSongTitleInput').value, 120);
    const artist = Sec.cleanUserInputText($('addSongArtistInput').value, 100);
    if (!rawUrl.startsWith('https://')) {
      statusEl.className = 'status-msg error';
      statusEl.textContent = 'Please paste a valid https:// YouTube, Spotify, or music URL.';
      return;
    }

    await Sec.locks.run('submit-missing-song', async () => {
      $('btnSubmitMissingSong').disabled = true;
      statusEl.className = 'status-msg';
      statusEl.textContent = 'Fetching song info & publishing live to Website & APK...';
      try {
        const res = await fetch(`${API_BASE}/api/songs/submit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-User-Token': member.token },
          body: JSON.stringify({ url: rawUrl, title, artist })
        });
        const data = await res.json();
        if (res.status === 401 || data.requireLogin) {
          openAuthModal('Sign in to add missing songs.', 'login');
          return;
        }
        if (!res.ok || !data.track) throw new Error(data.error || 'Could not add song.');

        const addedTrack = sanitizeTrack(data.track);
        $('addSongUrlInput').value = '';
        $('addSongTitleInput').value = '';
        $('addSongArtistInput').value = '';
        statusEl.className = 'status-msg success';
        statusEl.textContent = data.alreadyExists
          ? `"${addedTrack.title}" is already live on Sandify! Playing now...`
          : `Published! "${addedTrack.title}" is now live in Search & Home for everyone!`;
        showToast(`Live on Sandify: "${addedTrack.title}"!`);

        // Refresh Home shelves & start playing the newly added track immediately!
        loadDynamicHomeFeed();
        setTimeout(() => {
          $('addSongModal').classList.add('hidden');
          playFromQueue([addedTrack], 0, false);
        }, 700);
      } catch (err) {
        statusEl.className = 'status-msg error';
        statusEl.textContent = Sec.cleanUserInputText(err.message || 'Failed to publish song.', 160);
      } finally {
        $('btnSubmitMissingSong').disabled = false;
      }
    });
  }

  // Spotify 1-Click OAuth Connect (Breaks 100-song cap for 150+ & 1,500+ playlists!)
  async function startSpotifyOAuthConnect() {
    if (!getMember()) {
      openAuthModal('Sign in to Sandify first, then connect Spotify to import 150+ songs.', 'signup');
      return;
    }
    const statusEl = $('spotifyConnectStatus');
    const redirectUri = `${window.location.origin}/`;
    statusEl.textContent = 'Opening Spotify authorization...';
    try {
      const res = await fetch(`${API_BASE}/api/spotify-oauth/url?redirect_uri=${encodeURIComponent(redirectUri)}`);
      const data = await res.json();
      if (!res.ok || !data.authUrl) throw new Error(data.error || 'Spotify OAuth unavailable.');
      sessionStorage.setItem('sandify_sp_oauth_state', data.state || '');
      window.location.assign(data.authUrl);
    } catch (err) {
      statusEl.className = 'status-msg error';
      statusEl.textContent = Sec.cleanUserInputText(err.message || 'Could not start Spotify connect.', 160);
    }
  }

  async function checkSpotifyOAuthCallback() {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state');
    if (!code) return;

    // Clean ?code=... from URL immediately
    const cleanUrl = window.location.pathname + (inAndroidApk ? '?source=apk' : '');
    window.history.replaceState({}, document.title, cleanUrl);
    switchView('import');

    const member = getMember();
    const statusEl = $('spotifyConnectStatus');
    if (!member) {
      statusEl.className = 'status-msg error';
      statusEl.textContent = 'Please sign in to Sandify and reconnect Spotify.';
      return;
    }

    const expectedState = sessionStorage.getItem('sandify_sp_oauth_state') || '';
    if (expectedState && state && state !== expectedState) {
      statusEl.className = 'status-msg error';
      statusEl.textContent = 'Spotify state mismatch. Please click Connect Spotify again.';
      return;
    }

    statusEl.textContent = 'Connecting your Spotify library (unlimited songs)...';
    try {
      const redirectUri = `${window.location.origin}/`;
      const res = await fetch(`${API_BASE}/api/spotify-oauth/exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-User-Token': member.token },
        body: JSON.stringify({ code, redirectUri })
      });
      const data = await res.json();
      if (!res.ok || !data.accessToken) throw new Error(data.error || 'Spotify connect failed.');

      spotifyOAuthToken = data.accessToken;
      spotifyRefreshToken = data.refreshToken || '';
      spotifyTokenExpiresAt = Date.now() + ((Number(data.expiresIn) || 3600) - 90) * 1000;
      spotifyOAuthPlaylists = Array.isArray(data.playlists) ? data.playlists : [];
      saveSpotifyOAuthSession();
      updateSpotifyConnectUi();
      statusEl.className = 'status-msg success';
      statusEl.textContent = `Spotify connected! Tap any playlist below or paste any link to import all 150+ / 1,500+ songs.`;
      renderConnectedSpotifyPlaylists();
    } catch (err) {
      statusEl.className = 'status-msg error';
      statusEl.textContent = Sec.cleanUserInputText(err.message || 'Spotify connect failed.', 180);
    }
  }

  function renderConnectedSpotifyPlaylists() {
    const host = $('spotifyMyPlaylistsList');
    if (!host) return;
    host.textContent = '';
    if (!spotifyOAuthPlaylists.length) { host.classList.add('hidden'); return; }
    host.classList.remove('hidden');
    spotifyOAuthPlaylists.forEach((pl) => {
      const row = document.createElement('div');
      row.className = 'sp-track-row';
      const img = document.createElement('img');
      img.className = 'sp-track-thumb';
      img.src = getSafeVisualUrl(pl.cover) || '/icons/icon-192.png';
      img.alt = pl.name;
      const info = document.createElement('div');
      info.className = 'sp-track-info';
      const t = document.createElement('div');
      t.className = 'sp-track-title';
      t.textContent = pl.name;
      const s = document.createElement('div');
      s.className = 'sp-track-artist';
      s.textContent = `${pl.total} songs`;
      info.append(t, s);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-primary';
      btn.textContent = `Import All (${pl.total})`;
      btn.addEventListener('click', () => {
        $('spotifyUrlInput').value = pl.url;
        $('customPlaylistName').value = pl.name;
        $('spotifyForm').requestSubmit();
      });
      row.append(img, info, btn);
      host.appendChild(row);
    });
  }


  // --------------------------------------------------------------------------
  // 7. v4.3: SPOTIFY FULL-SCREEN PLAYER, 3-DOT OPTIONS SHEET, SLEEP TIMER & BACK NAV
  // --------------------------------------------------------------------------
  const NP_THEMES = ['theme-crimson', 'theme-emerald', 'theme-indigo', 'theme-amber', 'theme-plum', 'theme-teal'];

  function applyNowPlayingTheme(track) {
    const sheet = $('nowPlayingSheet');
    if (!sheet || !track) return;
    NP_THEMES.forEach((cls) => sheet.classList.remove(cls));
    const seed = String(track.title || track.id || 's');
    let hash = 0;
    for (let i = 0; i < seed.length; i++) hash = ((hash << 5) - hash) + seed.charCodeAt(i);
    sheet.classList.add(NP_THEMES[Math.abs(hash) % NP_THEMES.length]);
  }

  function openNowPlayingSheet() {
    const sheet = $('nowPlayingSheet');
    if (!sheet) return;
    sheet.classList.remove('hidden');
    sheet.scrollTop = 0;
    pushRealGestureGuard();
  }

  function closeNowPlayingSheet() {
    const sheet = $('nowPlayingSheet');
    if (sheet) sheet.classList.add('hidden');
  }

  async function loadAboutArtistCard(track) {
    if (!track || !track.artist) return;
    const primaryArtist = String(track.artist).split(',')[0].trim();
    if (!primaryArtist || primaryArtist === lastArtistInfoName) return;
    lastArtistInfoName = primaryArtist;

    if ($('aboutArtistName')) $('aboutArtistName').textContent = primaryArtist;
    if ($('aboutArtistPhoto')) $('aboutArtistPhoto').src = getSafeVisualUrl(track.cover) || '/icons/icon-512.png';
    if ($('aboutArtistSub')) $('aboutArtistSub').textContent = 'Explore top songs & artist radio on Sandify';

    if (!navigator.onLine) return;
    try {
      const res = await fetch(`${API_BASE}/api/artist-info?name=${encodeURIComponent(primaryArtist)}`);
      if (!res.ok) return;
      const data = await res.json();
      if (lastArtistInfoName !== primaryArtist) return;
      const safePhoto = getSafeVisualUrl(data.photo);
      if (safePhoto && $('aboutArtistPhoto')) $('aboutArtistPhoto').src = safePhoto;
      if ($('aboutArtistSub') && Array.isArray(data.topTracks) && data.topTracks.length) {
        $('aboutArtistSub').textContent = `${data.topTracks.length}+ trending hits available • Free streaming`;
      }
    } catch { /* keep track cover */ }
  }

  // Persistent Spotify OAuth Session Helpers (so 150+ songs work even after app reload!)
  function saveSpotifyOAuthSession() {
    writeLocalJson(LS_SPOTIFY_OAUTH, {
      accessToken: spotifyOAuthToken,
      refreshToken: spotifyRefreshToken,
      expiresAt: spotifyTokenExpiresAt,
      playlists: spotifyOAuthPlaylists.slice(0, 50)
    });
  }

  function restoreSpotifyOAuthSession() {
    const saved = readLocalJson(LS_SPOTIFY_OAUTH, null);
    if (!saved || !saved.accessToken) return;
    spotifyOAuthToken = saved.accessToken || '';
    spotifyRefreshToken = saved.refreshToken || '';
    spotifyTokenExpiresAt = Number(saved.expiresAt) || 0;
    spotifyOAuthPlaylists = Array.isArray(saved.playlists) ? saved.playlists : [];
    updateSpotifyConnectUi();
    if (spotifyOAuthPlaylists.length) renderConnectedSpotifyPlaylists();
  }

  function updateSpotifyConnectUi() {
    const connected = Boolean(spotifyOAuthToken);
    if ($('btnConnectSpotifyOAuth')) {
      $('btnConnectSpotifyOAuth').textContent = connected ? 'Spotify Connected (150+ Ready)' : 'Connect Spotify (150+ Songs)';
    }
    if ($('btnDisconnectSpotify')) $('btnDisconnectSpotify').classList.toggle('hidden', !connected);
  }

  async function ensureFreshSpotifyOAuthToken() {
    if (!spotifyOAuthToken) return;
    if (spotifyTokenExpiresAt && Date.now() < spotifyTokenExpiresAt) return;
    if (!spotifyRefreshToken) return;
    const member = getMember();
    if (!member) return;
    try {
      const res = await fetch(`${API_BASE}/api/spotify-oauth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-User-Token': member.token },
        body: JSON.stringify({ refreshToken: spotifyRefreshToken })
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data.accessToken) {
        spotifyOAuthToken = data.accessToken;
        spotifyRefreshToken = data.refreshToken || spotifyRefreshToken;
        spotifyTokenExpiresAt = Date.now() + ((Number(data.expiresIn) || 3600) - 90) * 1000;
        saveSpotifyOAuthSession();
      }
    } catch { /* ignore */ }
  }

  // --------------------------------------------------------------------------
  // 3-DOT SONG OPTIONS BOTTOM SHEET (Exact 2nd Screenshot Functions!)
  // --------------------------------------------------------------------------
  function openTrackOptionsMenu(track, playlistId = '') {
    if (!track) return;
    menuTargetTrack = track;
    menuTargetPlaylistId = playlistId || '';

    $('menuTrackCover').src = getSafeVisualUrl(track.cover) || '/icons/icon-192.png';
    $('menuTrackTitle').textContent = track.title;
    $('menuTrackSub').textContent = `${track.artist} • ${track.title}`;

    if (!menuTargetPlaylistId && playingPlaylistId && isEditablePlaylistId(playingPlaylistId)) {
      menuTargetPlaylistId = playingPlaylistId;
    }
    const canRemove = isEditablePlaylistId(menuTargetPlaylistId);
    $('menuItemRemovePl').classList.toggle('hidden', !canRemove);

    // Sync Offline & Exclude Taste states
    const isOff = offlineIds.has(track.id);
    $('menuOfflineText').textContent = isOff ? 'Saved Offline (Ready)' : 'Save for Offline';
    $('menuItemOffline').classList.toggle('active-opt', isOff);

    const isExcl = isTrackExcludedFromTaste(track.id);
    $('menuExcludeText').textContent = isExcl
      ? 'Include track in your taste profile'
      : 'Exclude track from your taste profile';
    $('menuItemExclude').classList.toggle('active-opt', isExcl);

    updateSleepTimerBadges();
    $('trackMenuSheet').classList.remove('hidden');
    pushRealGestureGuard();
  }

  function closeTrackOptionsMenu() {
    $('trackMenuSheet').classList.add('hidden');
  }

  async function shareTrackLink(track, isJam = false) {
    if (!track) return;
    const shareUrl = `${window.location.origin}/?play=${encodeURIComponent(`${track.title} ${track.artist}`)}`;
    const text = isJam
      ? `Join my Sandify Jam & listen to "${track.title}" by ${track.artist}:`
      : `Listen to "${track.title}" by ${track.artist} free on Sandify:`;
    if (navigator.share) {
      try {
        await navigator.share({ title: track.title, text, url: shareUrl });
        return;
      } catch { /* user cancelled or fallback */ }
    }
    try {
      await navigator.clipboard.writeText(`${text} ${shareUrl}`);
      showToast(isJam ? 'Jam party link copied! Send it to friends.' : 'Song link copied to clipboard!');
    } catch {
      showToast('Share link ready: ' + shareUrl);
    }
  }

  function openAddToPlaylistPicker(track) {
    if (!track) return;
    menuTargetTrack = track;
    const list = $('addToPlPickerList');
    list.textContent = '';

    const pls = readLocalJson(LS_PLAYLISTS, []);
    const addRow = (title, sub, onPick) => {
      const row = document.createElement('div');
      row.className = 'sp-track-row';
      const info = document.createElement('div');
      info.className = 'sp-track-info';
      const t = document.createElement('div');
      t.className = 'sp-track-title';
      t.textContent = title;
      const s = document.createElement('div');
      s.className = 'sp-track-artist';
      s.textContent = sub;
      info.append(t, s);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-secondary';
      btn.textContent = '+ Add';
      btn.addEventListener('click', onPick);
      row.append(info, btn);
      list.appendChild(row);
    };

    addRow('Liked Songs', 'Personal library', () => {
      if (!isLiked(track.id)) toggleLike(track);
      $('addToPlModal').classList.add('hidden');
      showToast(`Added "${track.title}" to Liked Songs!`);
    });

    pls.forEach((pl) => {
      addRow(pl.name, `${pl.tracks.length} songs`, () => {
        if (!pl.tracks.some((t) => t.id === track.id)) {
          pl.tracks.unshift(sanitizeTrack(track));
          writeLocalJson(LS_PLAYLISTS, pls);
          renderLibraryAll();
        }
        $('addToPlModal').classList.add('hidden');
        showToast(`Added "${track.title}" to "${pl.name}"!`);
      });
    });

    $('addToPlModal').classList.remove('hidden');
  }

  function removeTrackFromActivePlaylist(track, plId) {
    if (!track || !plId) return;
    if (plId === 'liked_songs') {
      const next = readLocalJson(LS_LIKED, []).filter((t) => t.id !== track.id);
      writeLocalJson(LS_LIKED, next);
      if (currentDetailState && currentDetailState.id === plId) {
        currentDetailState.tracks = next;
        renderDetailTrackList(next);
      }
    } else if (plId === 'auto_sandify') {
      const next = getAutoSandifyTracks().filter((t) => t.id !== track.id);
      writeLocalJson(LS_AUTO_SANDIFY, next);
      if (currentDetailState && currentDetailState.id === plId) {
        currentDetailState.tracks = next;
        renderDetailTrackList(next);
      }
    } else {
      const pls = readLocalJson(LS_PLAYLISTS, []);
      const pl = pls.find((p) => p.id === plId);
      if (pl) {
        pl.tracks = pl.tracks.filter((t) => t.id !== track.id);
        writeLocalJson(LS_PLAYLISTS, pls);
        if (currentDetailState && currentDetailState.id === plId) {
          currentDetailState.tracks = pl.tracks;
          renderDetailTrackList(pl.tracks);
        }
      }
    }
    renderLibraryAll();
    renderHomeQuickGrid();
    updatePlayerButtons();
    showToast(`Removed "${track.title}" from playlist.`);
  }

  function toggleExcludeTrackFromTaste(track) {
    if (!track) return;
    const list = readLocalJson(LS_EXCLUDED_TASTE, []);
    const idx = list.indexOf(track.id);
    if (idx >= 0) {
      list.splice(idx, 1);
      writeLocalJson(LS_EXCLUDED_TASTE, list);
      showToast(`"${track.title}" included back in your taste profile.`);
    } else {
      list.unshift(track.id);
      writeLocalJson(LS_EXCLUDED_TASTE, list.slice(0, 300));
      showToast(`"${track.title}" excluded from your taste profile.`);
    }
  }

  // Sleep Timer Engine
  function clearSleepTimer() {
    sleepTimerEndMs = 0;
    sleepStopEndOfTrack = false;
    if (sleepTimerInterval) { clearInterval(sleepTimerInterval); sleepTimerInterval = null; }
    updateSleepTimerBadges();
  }

  function updateSleepTimerBadges() {
    const badge = $('sheetTimerBadge');
    const timerBtn = $('btnSheetTimer');
    const menuTag = $('menuSleepTag');
    const statusEl = $('sleepTimerStatusText');

    if (sleepStopEndOfTrack) {
      if (badge) { badge.textContent = '1'; badge.classList.remove('hidden'); }
      if (timerBtn) timerBtn.classList.add('active');
      if (menuTag) { menuTag.textContent = 'End of track'; menuTag.classList.remove('hidden'); }
      if (statusEl) statusEl.textContent = 'Active: Audio will stop at the end of this track.';
      return;
    }
    if (sleepTimerEndMs > Date.now()) {
      const remMin = Math.max(1, Math.ceil((sleepTimerEndMs - Date.now()) / 60000));
      if (badge) { badge.textContent = `${remMin}m`; badge.classList.remove('hidden'); }
      if (timerBtn) timerBtn.classList.add('active');
      if (menuTag) { menuTag.textContent = `${remMin}m`; menuTag.classList.remove('hidden'); }
      if (statusEl) statusEl.textContent = `Active: Audio will stop in ${remMin} minute(s).`;
      return;
    }
    if (badge) badge.classList.add('hidden');
    if (timerBtn) timerBtn.classList.remove('active');
    if (menuTag) menuTag.classList.add('hidden');
    if (statusEl) statusEl.textContent = 'Stop audio automatically after:';
  }

  function setSleepTimer(val) {
    clearSleepTimer();
    if (val === '0' || val === 0) {
      showToast('Sleep timer turned off.');
      $('sleepTimerModal').classList.add('hidden');
      return;
    }
    if (val === 'end') {
      sleepStopEndOfTrack = true;
      updateSleepTimerBadges();
      showToast('Sleep timer set: End of current track.');
      $('sleepTimerModal').classList.add('hidden');
      return;
    }
    const mins = Math.max(1, Math.min(180, Number(val) || 15));
    sleepTimerEndMs = Date.now() + mins * 60 * 1000;
    updateSleepTimerBadges();
    sleepTimerInterval = setInterval(() => {
      if (Date.now() >= sleepTimerEndMs) {
        const audio = $('audioEngine');
        if (audio && !audio.paused) audio.pause();
        closeYouTubeAudioDock();
        clearSleepTimer();
        showToast('Sleep timer finished — music paused.');
      } else {
        updateSleepTimerBadges();
      }
    }, 10000);
    showToast(`Sleep timer set for ${mins} minutes.`);
    $('sleepTimerModal').classList.add('hidden');
  }

  function openSongCreditsModal(track) {
    if (!track) return;
    const body = $('creditsBody');
    body.textContent = '';
    const rows = [
      ['Track Title', track.title],
      ['Performed by', track.artist],
      ['Release Year', track.year ? String(track.year) : 'Latest Release'],
      ['Source', track.sourcePlatform || (track.source === 'spotify' ? 'Spotify Match' : 'Sandify Live HD Stream')],
      ['Audio Quality', track.youtubeId && !track.audioUrl ? 'YouTube Adaptive Audio' : '320kbps / 160kbps AAC + 300% WebAudio Booster']
    ];
    rows.forEach(([k, v]) => {
      const box = document.createElement('div');
      box.className = 'stat-box';
      const lbl = document.createElement('div');
      lbl.className = 'stat-label';
      lbl.textContent = k;
      const val = document.createElement('div');
      val.className = 'sp-track-title';
      val.textContent = Sec.cleanUserInputText(v, 140);
      box.append(lbl, val);
      body.appendChild(box);
    });
    $('creditsModal').classList.remove('hidden');
  }

  function openSandifyCodeModal(track) {
    if (!track) return;
    $('codeModalCover').src = getSafeVisualUrl(track.cover) || '/icons/icon-512.png';
    $('codeModalTitle').textContent = track.title;
    $('codeModalArtist').textContent = track.artist;

    const barsHost = $('codeWaveBars');
    barsHost.textContent = '';
    const seed = `${track.id}:${track.title}`;
    for (let i = 0; i < 24; i++) {
      const bar = document.createElement('span');
      bar.className = 'sp-wave-bar';
      const ch = seed.charCodeAt(i % seed.length) || 40;
      const h = 10 + ((ch * (i + 3)) % 32);
      bar.style.height = `${h}px`;
      barsHost.appendChild(bar);
    }
    $('codeModal').classList.remove('hidden');
  }

  async function handleTrackMenuAction(action) {
    const track = menuTargetTrack || currentTrack;
    const plId = menuTargetPlaylistId;
    closeTrackOptionsMenu();
    if (!track) return;

    if (action === 'share') {
      shareTrackLink(track, false);
    } else if (action === 'add_playlist') {
      openAddToPlaylistPicker(track);
    } else if (action === 'remove_playlist') {
      removeTrackFromActivePlaylist(track, plId);
    } else if (action === 'add_queue') {
      if (currentQueue.length && currentIndex >= 0) {
        currentQueue.splice(currentIndex + 1, 0, sanitizeTrack(track));
      } else {
        currentQueue.push(sanitizeTrack(track));
      }
      renderQueueModal();
      showToast(`Added "${track.title}" to Queue!`);
    } else if (action === 'go_queue') {
      renderQueueModal();
      $('queueModal').classList.remove('hidden');
    } else if (action === 'go_album') {
      closeNowPlayingSheet();
      openDynamicCollection(track.title, 'ALBUM & RELATED', `Songs related to ${track.title}`, `${track.title} ${track.artist}`, 'grad-bollywood', false, track.cover);
    } else if (action === 'go_artist') {
      const primary = String(track.artist || '').split(',')[0].trim() || track.artist;
      closeNowPlayingSheet();
      openDynamicCollection(primary, 'ARTIST', `Top tracks by ${primary}`, `${primary} hits`, 'grad-radio-gold', true, $('aboutArtistPhoto') ? $('aboutArtistPhoto').src : track.cover);
    } else if (action === 'save_offline') {
      saveTrackForOffline(track);
    } else if (action === 'start_jam') {
      shareTrackLink(track, true);
    } else if (action === 'exclude_taste') {
      toggleExcludeTrackFromTaste(track);
    } else if (action === 'sleep_timer') {
      updateSleepTimerBadges();
      $('sleepTimerModal').classList.remove('hidden');
    } else if (action === 'song_radio') {
      showToast(`Starting Song Radio for "${track.title}"...`);
      await playFromQueue([track], 0, false, `${track.title} Radio`, false);
      refillTasteBasedAutoQueue(track);
    } else if (action === 'credits') {
      openSongCreditsModal(track);
    } else if (action === 'sandify_code') {
      openSandifyCodeModal(track);
    }
  }

  async function checkDirectPlayShareParam() {
    const params = new URLSearchParams(window.location.search);
    const playQ = params.get('play');
    if (!playQ || !navigator.onLine) return;
    try {
      const res = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(playQ)}&limit=1`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.tracks && data.tracks[0]) {
        const tr = sanitizeTrack(data.tracks[0]);
        playFromQueue([tr], 0, false, 'Shared Song', true);
      }
    } catch { /* ignore */ }
  }

  function isEditablePlaylistId(plId) {
    if (!plId) return false;
    return (
      plId === 'liked_songs' ||
      plId === 'auto_sandify' ||
      readLocalJson(LS_PLAYLISTS, []).some((p) => p.id === plId)
    );
  }

  // v4.7 Bulletproof Back-Button Guard (Works on Existing APKs + Web + Native MainActivity):
  //  - Builds a deep buffer (up to 12) of GENUINE user-activated #sf=N entries (click/touchend/keydown)
  //  - NEVER overwrites/corrupts real entries by calling pushState inside popstate while buffer > 0!
  //  - Back order: 3-dot menu -> Modal -> Now Playing -> Non-Home Tab ->
  //                Home 1st Back (Toast: "Press Back again to exit Sandify") ->
  //                Home 2nd Back (Yes / No Exit Confirmation Popup!)
  let lastHomeBackTapMs = 0;
  let guardSeq = 0;
  let realGestureDepth = 0;
  let lastGesturePushMs = 0;
  let guardBaseUrl = '';

  function getGuardBaseUrl() {
    if (!guardBaseUrl) {
      guardBaseUrl = window.location.pathname + window.location.search;
    }
    return guardBaseUrl;
  }

  function pushRealGestureGuard() {
    if (allowRealExit) return;
    const now = Date.now();
    // Respect Chromium User Activation v2 so EVERY buffered entry is 100% non-skippable!
    if (navigator.userActivation && !navigator.userActivation.isActive) return;
    if (realGestureDepth >= 12 || now - lastGesturePushMs < 260) return;
    lastGesturePushMs = now;
    try {
      guardSeq += 1;
      window.history.pushState({ sf: guardSeq }, '', `${getGuardBaseUrl()}#sf=${guardSeq}`);
      realGestureDepth += 1;
    } catch { /* ignore */ }
  }

  function armEmergencyGuardOnlyIfEmpty() {
    if (realGestureDepth > 0) return;
    try {
      guardSeq += 1;
      window.history.pushState({ sf: guardSeq, emergency: true }, '', `${getGuardBaseUrl()}#sf=${guardSeq}`);
    } catch { /* ignore */ }
  }

  function handleSmartBackPress(fromPopState = false) {
    if (fromPopState && realGestureDepth > 0) {
      realGestureDepth -= 1;
    }

    // 1. If Exit Confirmation popup is ALREADY open -> keep it open (user MUST tap Yes or No!)
    const exitModal = $('exitConfirmModal');
    if (exitModal && !exitModal.classList.contains('hidden')) {
      armEmergencyGuardOnlyIfEmpty();
      return;
    }

    // 2. Close 3-dot Track Options bottom sheet first
    if ($('trackMenuSheet') && !$('trackMenuSheet').classList.contains('hidden')) {
      lastHomeBackTapMs = 0;
      closeTrackOptionsMenu();
      armEmergencyGuardOnlyIfEmpty();
      return;
    }

    // 3. Close any open modal
    const modals = ['addToPlModal', 'sleepTimerModal', 'creditsModal', 'codeModal', 'boostModal', 'addSongModal', 'queueModal', 'createPlModal', 'authModal'];
    for (const id of modals) {
      if ($(id) && !$(id).classList.contains('hidden')) {
        lastHomeBackTapMs = 0;
        $(id).classList.add('hidden');
        armEmergencyGuardOnlyIfEmpty();
        return;
      }
    }

    // 4. Minimize Full-Screen Now Playing sheet
    if ($('nowPlayingSheet') && !$('nowPlayingSheet').classList.contains('hidden')) {
      lastHomeBackTapMs = 0;
      closeNowPlayingSheet();
      armEmergencyGuardOnlyIfEmpty();
      return;
    }

    // 5. Return to Home tab if currently on Search / Library / Playlist / Offline / Spotify
    if (activeView !== 'home') {
      lastHomeBackTapMs = 0;
      switchView('home');
      armEmergencyGuardOnlyIfEmpty();
      return;
    }

    // 6. Already on Home with nothing open:
    //    - 1st Back press -> NEVER exit! Show toast warning.
    //    - 2nd Back press (within 4s) -> Show "Exit Sandify?" Yes / No confirmation popup!
    const now = Date.now();
    armEmergencyGuardOnlyIfEmpty();
    if (now - lastHomeBackTapMs > 4000) {
      lastHomeBackTapMs = now;
      showToast('Press Back again to exit Sandify');
      return;
    }

    lastHomeBackTapMs = 0;
    if (exitModal) exitModal.classList.remove('hidden');
  }

  function confirmExitApp() {
    allowRealExit = true;
    userPausedAudio = true;
    clearYtWatchdog();
    const audio = $('audioEngine');
    if (audio && !audio.paused) audio.pause();
    closeYouTubeAudioDock();
    if ($('exitConfirmModal')) $('exitConfirmModal').classList.add('hidden');

    if (window.SandifyAndroid && typeof window.SandifyAndroid.exitApp === 'function') {
      window.SandifyAndroid.exitApp();
      return;
    }
    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App && typeof window.Capacitor.Plugins.App.exitApp === 'function') {
      window.Capacitor.Plugins.App.exitApp();
      return;
    }
    try {
      window.close();
      window.history.go(-Math.max(2, guardSeq + 2));
    } catch { /* ignore */ }
  }

  window.sandifyHandleBack = () => handleSmartBackPress(false);

  window.addEventListener('popstate', () => {
    if (allowRealExit) return;
    handleSmartBackPress(true);
  });

  function setupNativeApkBackGuard() {
    try {
      window.history.replaceState({ sf: 0 }, '', `${getGuardBaseUrl()}#sf=0`);
      guardSeq = 1;
      window.history.pushState({ sf: 1 }, '', `${getGuardBaseUrl()}#sf=1`);
    } catch { /* ignore */ }

    // Capture EVERY genuine user activation (touchend + click + keydown) to build deep non-skippable buffer!
    document.addEventListener('touchend', pushRealGestureGuard, { passive: true, capture: true });
    document.addEventListener('click', pushRealGestureGuard, { passive: true, capture: true });
    document.addEventListener('keydown', pushRealGestureGuard, { passive: true, capture: true });
  }

  function registerSecureServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const isHttps = window.location.protocol === 'https:';
    const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (!isHttps && !isLocal) return;
    let swRefreshed = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (swRefreshed) return;
      swRefreshed = true;
      // Only auto-refresh if not actively playing audio so we never interrupt a song
      const audio = $('audioEngine');
      if (!audio || audio.paused) {
        window.location.reload();
      }
    });
    navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .then((reg) => { reg.update().catch(() => {}); })
      .catch(() => {});
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPwaPrompt = e;
    if (!inAndroidApk) {
      $('btnInstallPwa').classList.remove('hidden');
      $('btnInstallPwaTop').classList.remove('hidden');
    }
  });

  window.addEventListener('online', () => { updateOnlineBadge(); syncGuestDeviceWithServer(0); loadDynamicHomeFeed(); });
  window.addEventListener('offline', updateOnlineBadge);
  document.addEventListener('visibilitychange', () => {
    const audio = $('audioEngine');
    if (document.visibilityState === 'hidden') {
      if (unsyncedDeltaSec > 0) syncGuestDeviceWithServer();
      // Keep native audio running smoothly if WebView momentarily dips during screen lock
      if (audio && audio.src && !userPausedAudio && audio.paused && !audio.ended) {
        audio.play().catch(() => {});
      }
      // Keep YouTube embed song running when phone power button turns screen off!
      if (activeYtEmbedPlaying && !userPausedAudio) {
        keepYouTubeEmbedAliveOnScreenOff();
      }
    } else if (document.visibilityState === 'visible') {
      // Silent background auto-update check every time customer re-opens the APK!
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistration().then((reg) => { if (reg) reg.update().catch(() => {}); }).catch(() => {});
      }
      applyAdminLayoutAndBanners();
    loadPublicConfig();
    }
  });
  window.addEventListener('blur', () => {
    if (activeYtEmbedPlaying && !userPausedAudio) keepYouTubeEmbedAliveOnScreenOff();
  });

  document.addEventListener('DOMContentLoaded', async () => {
    const audio = $('audioEngine');
    detectDeviceEnvironment();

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

    // Navigation & Taste-Aware Home Filter Chips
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
        if (['hindi', 'punjabi', 'bhojpuri'].includes(activeHomeFilter)) {
          boostLanguageTaste(activeHomeFilter, 3);
          loadDynamicHomeFeed();
        } else {
          renderAllHomeShelves();
        }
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
      btn.addEventListener('click', () => openDynamicCollection(btn.dataset.opentitle, 'LIVE TRENDING', 'Daily auto-updated tracks', btn.dataset.openquery, 'grad-bollywood', false, liveCoverPool[0] || ''));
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

    $('btnDetailPlayAll').addEventListener('click', () => { if (currentDetailState && currentDetailState.tracks.length) playFromQueue(currentDetailState.tracks, 0, true, currentDetailState.title, true, currentDetailState.id); });
    $('btnDetailShuffle').addEventListener('click', () => {
      if (currentDetailState && currentDetailState.tracks.length) {
        isShuffle = true; $('btnShuffle').classList.add('active');
        playFromQueue(currentDetailState.tracks, Math.floor(Math.random() * currentDetailState.tracks.length), true, currentDetailState.title, true, currentDetailState.id);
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
      playFromQueue(offlineRecords.map((r) => ({ id: r.id, title: r.title, artist: r.artist, cover: r.cover, audioUrl: '' })), 0, true, 'Offline Downloads', true);
    });
    $('btnClearOfflineOnly').addEventListener('click', async () => { await OffDB.clearAllOffline(); await refreshOfflineCacheState(); showToast('Offline downloads cleared.'); });

    const togglePlay = () => {
      if (activeYtEmbedPlaying) {
        if (!checkGuestCanPlay(true)) return;
        if (userPausedAudio) {
          userPausedAudio = false;
          sendYtIframeCommand('playVideo');
          startYtSilentKeepAlive(currentTrack);
        } else {
          userPausedAudio = true;
          sendYtIframeCommand('pauseVideo');
          stopYtSilentKeepAlive();
        }
        updatePlayerButtons();
        return;
      }
      if (!audio.src) return;
      if (!checkGuestCanPlay(true)) return;
      ensureWebAudioBooster();
      if (audio.paused) {
        userPausedAudio = false;
        audio.play().catch(() => {});
      } else {
        userPausedAudio = true;
        audio.pause();
      }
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

    audio.addEventListener('playing', () => { clearYtWatchdog(); });
    audio.addEventListener('play', () => {
      userPausedAudio = false;
      checkGuestCanPlay(true);
      updatePlayerButtons();
      if ('mediaSession' in navigator) {
        try { navigator.mediaSession.playbackState = 'playing'; } catch { /* ignore */ }
      }
    });
    audio.addEventListener('pause', () => {
      updatePlayerButtons();
      if ('mediaSession' in navigator) {
        try { navigator.mediaSession.playbackState = 'paused'; } catch { /* ignore */ }
      }
      if (unsyncedDeltaSec > 0) syncGuestDeviceWithServer();
    });
    audio.addEventListener('error', () => {
      clearYtWatchdog();
      if (currentTrack && activeYtDirectTrackId === currentTrack.id && currentTrack.youtubeId) {
        activeYtDirectTrackId = '';
        openYouTubeAudioDock(currentTrack);
        updatePlayerButtons();
      }
    });
    audio.addEventListener('ended', () => {
      if (sleepStopEndOfTrack) {
        clearSleepTimer();
        showToast('Sleep timer ended — playback stopped.');
        return;
      }
      playStep(1);
    });
    audio.addEventListener('timeupdate', () => {
      const dur = audio.duration || 0;
      const cur = audio.currentTime || 0;
      const pct = dur ? Math.floor((cur / dur) * 100) : 0;
      $('seekBar').value = pct; $('sheetSeekBar').value = pct;
      if ($('miniProgressFill')) $('miniProgressFill').style.width = `${pct}%`;
      $('timeCurrent').textContent = formatTime(cur); $('sheetTimeCur').textContent = formatTime(cur);
      $('timeTotal').textContent = formatTime(dur); $('sheetTimeTot').textContent = formatTime(dur);
    });

    const handleSeek = (val) => { if (audio.duration) audio.currentTime = (Number(val) / 100) * audio.duration; };
    $('seekBar').addEventListener('input', (e) => handleSeek(e.target.value));
    $('sheetSeekBar').addEventListener('input', (e) => handleSeek(e.target.value));

    $('playerMetaTap').addEventListener('click', openNowPlayingSheet);
    $('playerCover').addEventListener('click', openNowPlayingSheet);
    $('btnExpandSheet').addEventListener('click', openNowPlayingSheet);
    $('btnCloseSheet').addEventListener('click', closeNowPlayingSheet);

    const openQueue = () => { renderQueueModal(); $('queueModal').classList.remove('hidden'); };
    $('btnOpenQueue').addEventListener('click', openQueue);
    $('btnSheetQueue').addEventListener('click', openQueue);
    $('btnCloseQueue').addEventListener('click', () => $('queueModal').classList.add('hidden'));

    $('btnTrialChip').addEventListener('click', () => openAuthModal('', 'signup'));
    $('btnLoginSignupTop').addEventListener('click', () => openAuthModal('', 'signup'));
    $('btnLoginMobLib').addEventListener('click', () => openAuthModal('', 'signup'));
    $('btnOpenSignupHero').addEventListener('click', () => openAuthModal('', 'signup'));
    $('btnImportGateLogin').addEventListener('click', () => openAuthModal('Sign in or create a free Sandify account to import your Spotify playlists.', 'signup'));
    $('btnCloseAuthModal').addEventListener('click', closeAuthModal);

    document.querySelectorAll('[data-authtab]').forEach((btn) => btn.addEventListener('click', () => switchAuthTab(btn.dataset.authtab)));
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


    document.querySelectorAll('[data-footeraction]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.footeraction;
        if (act === 'apk') handleApkDownload();
        else if (act === 'import') switchView('import');
        else if (act === 'offline') switchView('offline');
        else if (act === 'boost') $('boostModal').classList.remove('hidden');
        else if (act === 'signup') openAuthModal('', 'signup');
        else if (act === 'sandify') openAutoSandifyPlaylist();
        else if (act === 'liked') openLikedPlaylist();
        else if (act === 'home') switchView('home');
        else if (act === 'addsong') openAddSongModal();
      });
    });


    // v4.2 Bindings: Add Missing Song, YouTube Dock, Spotify OAuth Connect
    if ($('btnOpenAddSongSearch')) $('btnOpenAddSongSearch').addEventListener('click', openAddSongModal);
    if ($('btnOpenAddSongSidebar')) $('btnOpenAddSongSidebar').addEventListener('click', openAddSongModal);
    if ($('btnOpenAddSongHome')) $('btnOpenAddSongHome').addEventListener('click', openAddSongModal);
    if ($('btnAddSongMobLib')) $('btnAddSongMobLib').addEventListener('click', openAddSongModal);
    if ($('btnCloseAddSong')) $('btnCloseAddSong').addEventListener('click', () => $('addSongModal').classList.add('hidden'));
    if ($('addSongForm')) $('addSongForm').addEventListener('submit', handleAddMissingSongSubmit);
    if ($('btnCloseYtDock')) $('btnCloseYtDock').addEventListener('click', closeYouTubeAudioDock);

    if ($('btnConnectSpotifyOAuth')) $('btnConnectSpotifyOAuth').addEventListener('click', startSpotifyOAuthConnect);
    if ($('btnDisconnectSpotify')) $('btnDisconnectSpotify').addEventListener('click', () => {
      spotifyOAuthToken = '';
      spotifyRefreshToken = '';
      spotifyTokenExpiresAt = 0;
      spotifyOAuthPlaylists = [];
      localStorage.removeItem(LS_SPOTIFY_OAUTH);
      $('btnConnectSpotifyOAuth').textContent = 'Connect Spotify (150+ Songs)';
      $('btnDisconnectSpotify').classList.add('hidden');
      $('spotifyMyPlaylistsList').classList.add('hidden');
      $('spotifyConnectStatus').textContent = 'Spotify disconnected.';
    });


    // v4.3 Bindings: Full-Screen Spotify Player, 3-Dot Track Menu, Sleep Timer, Credits, Sandify Code
    if ($('btnSheetMoreMenu')) $('btnSheetMoreMenu').addEventListener('click', () => {
      if (currentTrack) {
        const plId = playingPlaylistId || ((isQueuePlaylistMode && currentDetailState) ? currentDetailState.id : '');
        openTrackOptionsMenu(currentTrack, plId);
      }
    });
    if ($('btnSheetTimer')) $('btnSheetTimer').addEventListener('click', () => { updateSleepTimerBadges(); $('sleepTimerModal').classList.remove('hidden'); });
    if ($('btnSheetDeviceBoost')) $('btnSheetDeviceBoost').addEventListener('click', openBoostModal);
    if ($('btnSheetShare')) $('btnSheetShare').addEventListener('click', () => currentTrack && shareTrackLink(currentTrack, false));
    if ($('btnAboutGoArtist')) $('btnAboutGoArtist').addEventListener('click', () => {
      if (!currentTrack) return;
      menuTargetTrack = currentTrack;
      handleTrackMenuAction('go_artist');
    });

    if ($('btnCloseTrackMenu')) $('btnCloseTrackMenu').addEventListener('click', closeTrackOptionsMenu);
    if ($('trackMenuSheet')) $('trackMenuSheet').addEventListener('click', (e) => {
      if (e.target === $('trackMenuSheet')) closeTrackOptionsMenu();
    });
    document.querySelectorAll('[data-trackact]').forEach((btn) => {
      btn.addEventListener('click', () => handleTrackMenuAction(btn.dataset.trackact));
    });

    if ($('btnCloseAddToPl')) $('btnCloseAddToPl').addEventListener('click', () => $('addToPlModal').classList.add('hidden'));
    if ($('btnAddToPlCreateNew')) $('btnAddToPlCreateNew').addEventListener('click', () => {
      $('addToPlModal').classList.add('hidden');
      $('createPlModal').classList.remove('hidden');
    });

    if ($('btnCloseSleepModal')) $('btnCloseSleepModal').addEventListener('click', () => $('sleepTimerModal').classList.add('hidden'));
    document.querySelectorAll('[data-sleepmin]').forEach((btn) => {
      btn.addEventListener('click', () => setSleepTimer(btn.dataset.sleepmin));
    });

    if ($('btnCloseCredits')) $('btnCloseCredits').addEventListener('click', () => $('creditsModal').classList.add('hidden'));
    if ($('btnCloseCodeModal')) $('btnCloseCodeModal').addEventListener('click', () => $('codeModal').classList.add('hidden'));
    if ($('btnCopyCodeLink')) $('btnCopyCodeLink').addEventListener('click', () => shareTrackLink(menuTargetTrack || currentTrack, false));


    // v4.4 Bindings: Universal Search Source Chips, Playlist Remove Mode, YT Dock Minimize, Exit Yes/No Modal
    document.querySelectorAll('[data-searchsrc]').forEach((chip) => {
      chip.addEventListener('click', () => {
        activeSearchSource = chip.dataset.searchsrc || 'all';
        document.querySelectorAll('[data-searchsrc]').forEach((c) => c.classList.toggle('active', c === chip));
        const q = $('mobileSearchInput').value.trim() || $('desktopSearchInput').value.trim() || lastSearchQuery;
        if (q) executeSearch(q);
      });
    });

    if ($('btnDetailRemoveMode')) {
      $('btnDetailRemoveMode').addEventListener('click', () => {
        if (!currentDetailState || !isEditablePlaylistId(currentDetailState.id)) return;
        playlistRemoveMode = !playlistRemoveMode;
        $('btnDetailRemoveMode').textContent = playlistRemoveMode ? 'Done Removing' : 'Remove Songs';
        $('btnDetailRemoveMode').classList.toggle('btn-danger', playlistRemoveMode);
        $('btnDetailRemoveMode').classList.toggle('btn-secondary', !playlistRemoveMode);
        renderDetailTrackList(currentDetailState.tracks);
      });
    }

    if ($('btnToggleYtMin')) {
      $('btnToggleYtMin').addEventListener('click', () => {
        const dock = $('ytPlayerDock');
        if (!dock) return;
        const isMin = dock.classList.toggle('minimized');
        $('btnToggleYtMin').textContent = isMin ? 'Show Video' : 'Hide Video';
      });
    }

    if ($('btnExitStay')) {
      $('btnExitStay').addEventListener('click', () => {
        lastHomeBackTapMs = 0;
        $('exitConfirmModal').classList.add('hidden');
        pushRealGestureGuard();
      });
    }
    if ($('btnExitYes')) {
      $('btnExitYes').addEventListener('click', confirmExitApp);
    }

    // Boot sequence
    setupNativeApkBackGuard();
    registerSecureServiceWorker();
    updateOnlineBadge();
    await computeDeviceFingerprint();
    updateMemberUi();
    syncGuestDeviceWithServer(0);
    renderRecentsShelf();
    refreshOfflineCacheState();
    applyAdminLayoutAndBanners();
    loadPublicConfig();
    loadDynamicHomeFeed();
    restoreSpotifyOAuthSession();
    checkSpotifyOAuthCallback();
    checkDirectPlayShareParam();
  });
})();
