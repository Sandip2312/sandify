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
 *    Login-Gated Dual-Engine Spotify Importer, Safe Audio Engine, Offline Mode,
 *    Weekly "Sandify" Auto-Playlist, Pure DOM (ZERO innerHTML), DPDP controls.
 * ============================================================================ */
'use strict';

(function () {
  // v6.9.4 Canonical Domain Guard:
  // Redirects web browsers on legacy pages.dev or www.sandify.in cleanly to https://sandify.in
  // while keeping ALL already-installed Android APKs (?source=apk / WebView / SandifyAndroid) 100% safe!
  try {
    const curHost = String(window.location.hostname || '').toLowerCase();
    const isLegacyWebHost = curHost === 'sandify-sandip2312.pages.dev' || curHost === 'www.sandify.in';
    const isApkRuntime = Boolean(window.SandifyAndroid) ||
      Boolean(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) ||
      /[?&]source=apk\b/i.test(window.location.search || '') ||
      /;\s*wv\)/i.test(navigator.userAgent || '');
    if (isLegacyWebHost && !isApkRuntime && window.location.protocol === 'https:') {
      window.location.replace(`https://sandify.in${window.location.pathname}${window.location.search}${window.location.hash}`);
      return;
    }
  } catch { /* ignore */ }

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
    'yt3.ggpht.com',
    'audius.co',
    'usercontent.jamendo.com'
  ];
  const ALLOWED_AUDIO_HOSTS = [
    'saavncdn.com',
    'cdnsrv.jio.com',
    'audius.co',
    'jamendo.com',
    new URL(API_BASE).hostname
  ];
  const AMAZON_SAFE_AUDIO_HOSTS = ['audius.co', 'jamendo.com'];
  const LS_STORE_TARGET = 'sandify_store_target_v1';
  let isAmazonStoreMode = false;

  function getActiveAllowedAudioHosts() {
    return isAmazonStoreMode ? AMAZON_SAFE_AUDIO_HOSTS : ALLOWED_AUDIO_HOSTS;
  }

  // 100% Royalty-Free / Creative Commons Independent Music (Audius Open Discovery API — Zero Commercial Labels!)
  const AUDIUS_DISCOVERY_NODES = [
    'https://discoveryprovider.audius.co',
    'https://discoveryprovider2.audius.co'
  ];
  const audiusCache = new Map();

  async function fetchAudiusIndependentTracks(query = '', limit = 24) {
    if (!navigator.onLine) return [];
    const cleanQ = Sec.cleanUserInputText(String(query || ''), 80).trim();
    const safeLim = Math.max(5, Math.min(40, Number(limit) || 24));
    const ck = `${cleanQ.toLowerCase()}|${safeLim}`;
    const hit = audiusCache.get(ck);
    if (hit && (Date.now() - hit.ts) < 5 * 60 * 1000) return hit.tracks.slice();

    const pathPart = cleanQ
      ? `/v1/tracks/search?query=${encodeURIComponent(cleanQ)}&app_name=Sandify&limit=${safeLim}`
      : `/v1/tracks/trending?app_name=Sandify&limit=${safeLim}`;

    for (const node of AUDIUS_DISCOVERY_NODES) {
      try {
        const res = await fetch(`${node}${pathPart}`, { headers: { Accept: 'application/json' } });
        if (!res.ok) continue;
        const json = await res.json();
        const items = Array.isArray(json && json.data) ? json.data : [];
        const seen = new Set();
        const tracks = [];
        for (const t of items) {
          if (!t || !t.id || t.is_streamable === false) continue;
          const id = `aud_${String(t.id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40)}`;
          if (!id || seen.has(id)) continue;
          seen.add(id);
          const artObj = t.artwork || {};
          const rawCover = artObj['480x480'] || artObj['150x150'] || artObj['1000x1000'] || '';
          const artistName = (t.user && (t.user.name || t.user.handle)) || 'Independent Artist';
          tracks.push(sanitizeTrack({
            id,
            title: t.title || 'Independent Track',
            artist: artistName,
            album: t.genre || 'Independent',
            cover: rawCover,
            audioUrl: `${node}/v1/tracks/${encodeURIComponent(String(t.id))}/stream?app_name=Sandify`,
            youtubeId: '',
            externalUrl: t.permalink ? `https://audius.co${t.permalink}` : 'https://audius.co',
            sourcePlatform: 'audius',
            language: 'english',
            source: 'licensed_direct'
          }));
        }
        if (tracks.length) {
          audiusCache.set(ck, { ts: Date.now(), tracks });
          if (audiusCache.size > 25) audiusCache.delete(audiusCache.keys().next().value);
          return tracks;
        }
      } catch { /* try next Audius discovery node */ }
    }
    return [];
  }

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
  const LS_DAILY_NOTIF_PREF = 'sandify_daily_notif_v63';
  const LS_LAST_PLAYBACK = 'sandify_last_playback_v66';
  const LS_RESUME_PREF = 'sandify_auto_resume_pref_v66';
  const LS_VOICE_LANG = 'sandify_voice_lang_v66';
  const LS_RECENT_SEARCHES = 'sandify_recent_searches_v67';
  const LS_AI_MOOD_PREF = 'sandify_ai_mood_pref_v67';

  // Runtime state
  let currentQueue = [];
  let currentIndex = -1;
  let currentTrack = null;
  let isQueuePlaylistMode = false;
  let isShuffle = false;
  let repeatMode = 'off'; // 'off' | 'all' | 'one' (synced with SandifyPlayerEngine)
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
    communitySongs: [],
    managedCategories: []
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
  let activeYtEmbedPlaying = false;
  let activeNativeMedia3 = false;
  let nativeMedia3Playing = false;
  let nativeMedia3PosSec = 0;
  let nativeMedia3DurSec = 0;
  let pendingRestoreSeekSec = 0;
  let restoredTrackPendingLoad = false;
  let restoredSavedDurationSec = 0;
  let lastPlaybackPersistMs = 0;
  let activeSpeechRecognition = null;
  let voiceListening = false;
  let selectedVoiceLangCode = 'hi-IN';
  let selectedVoiceLangLabel = 'Hindi';
  let apkKeyboardVoiceUntilMs = 0;
  let apkKeyboardVoiceTimer = null;

  function hasNativeMedia3Bridge() {
    return Boolean(
      inAndroidApk &&
      window.SandifyAndroid &&
      typeof window.SandifyAndroid.hasNativeMedia3 === 'function' &&
      window.SandifyAndroid.hasNativeMedia3() === true &&
      typeof window.SandifyAndroid.playNativeTrack === 'function'
    );
  }

  function hasNativeBackBridge() {
    // True for ALL existing installed APKs (v4.5 through v5.9) that intercept Android Back natively
    return Boolean(
      window.SandifyAndroid && (
        (typeof window.SandifyAndroid.hasNativeBackBridge === 'function' && window.SandifyAndroid.hasNativeBackBridge() === true) ||
        typeof window.SandifyAndroid.minimizeApp === 'function' ||
        typeof window.SandifyAndroid.exitApp === 'function'
      )
    );
  }

  async function ensureOfflineBlobNativeUri(trackId, blob) {
    if (!hasNativeMedia3Bridge() || !window.SandifyAndroid || typeof window.SandifyAndroid.getCachedOfflineUri !== 'function') {
      return '';
    }
    try {
      const existing = window.SandifyAndroid.getCachedOfflineUri(trackId);
      if (existing && existing.startsWith('file://')) return existing;
      if (!blob || !blob.size || typeof window.SandifyAndroid.beginOfflineCacheFile !== 'function') return '';
      const arrBuf = await blob.arrayBuffer();
      const bytes = new Uint8Array(arrBuf);
      if (!window.SandifyAndroid.beginOfflineCacheFile(trackId)) return '';
      const CHUNK = 384 * 1024;
      for (let off = 0; off < bytes.length; off += CHUNK) {
        const slice = bytes.subarray(off, Math.min(bytes.length, off + CHUNK));
        let bin = '';
        for (let j = 0; j < slice.length; j++) bin += String.fromCharCode(slice[j]);
        const ok = window.SandifyAndroid.appendOfflineCacheChunk(trackId, btoa(bin));
        if (!ok) return '';
      }
      return window.SandifyAndroid.getCachedOfflineUri(trackId) || '';
    } catch {
      return '';
    }
  }

  window.sandifyOpenPlayerFromNotification = () => {
    if (currentTrack) openNowPlayingSheet();
  };

  window.sandifyOnNativeLocalFilesPicked = (rawJson) => {
    try {
      const list = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
      if (!Array.isArray(list) || !list.length) return;
      const added = list.map((item) => sanitizeTrack({ ...item, source: 'local', sourcePlatform: 'local' }));
      localSessionTracks = added.concat(localSessionTracks);
      renderLocalFilesList();
      showToast(`Loaded ${added.length} local audio file(s) with Sandify Notification!`);
      playFromQueue(localSessionTracks, 0, true, 'Local Device Audio', true);
    } catch { /* ignore */ }
  };

  function stopNativeMedia3IfActive() {
    if (activeNativeMedia3 && window.SandifyAndroid && typeof window.SandifyAndroid.stopNative === 'function') {
      try { window.SandifyAndroid.stopNative(); } catch { /* ignore */ }
    }
    activeNativeMedia3 = false;
    nativeMedia3Playing = false;
    nativeMedia3PosSec = 0;
    nativeMedia3DurSec = 0;
  }

  let activeAiMoodLock = null; // { mood: 'romantic', lang: 'bhojpuri', label: 'Bhojpuri Romantic Mix' }
  let activeDjMode = { enabled: false, crossfadeSec: 0, jumpToHookSec: 0, clipDurationSec: 0, languages: [] };
  let djHookJumpedTrackId = '';
  let djClipTriggerTrackId = '';
  let pendingAiMoodResult = null;
  let aiMoodSelectedMood = 'happy';
  let aiMoodSelectedLang = '';
  let aiMoodVoiceTarget = false;

  function buildNativeQueuePayloadItem(qt, forcedUri = '') {
    if (!qt) return null;
    let qUri = forcedUri || '';
    if (!qUri && qt.source === 'local' && qt.audioUrl && (qt.audioUrl.startsWith('content://') || qt.audioUrl.startsWith('file://'))) {
      qUri = qt.audioUrl;
    } else if (!qUri && qt.audioUrl && Sec.safeUrl(qt.audioUrl, ALLOWED_AUDIO_HOSTS)) {
      qUri = `${API_BASE}/api/audio-proxy?url=${encodeURIComponent(Sec.safeUrl(qt.audioUrl, ALLOWED_AUDIO_HOSTS))}`;
    } else if (!qUri && window.SandifyAndroid && typeof window.SandifyAndroid.getCachedOfflineUri === 'function') {
      const cachedOff = window.SandifyAndroid.getCachedOfflineUri(qt.id);
      if (cachedOff && cachedOff.startsWith('file://')) qUri = cachedOff;
    }
    if (!qUri) return null;
    return {
      id: qt.id,
      url: qUri,
      title: qt.title,
      artist: qt.artist,
      album: qt.album || '',
      artworkUri: qt.artworkUri || '',
      cover: qt.cover || ''
    };
  }

  function appendTracksToLiveNativeQueue(freshTracks) {
    if (!activeNativeMedia3 || !Array.isArray(freshTracks) || !freshTracks.length) return;
    if (!window.SandifyAndroid || typeof window.SandifyAndroid.appendNativeQueue !== 'function') return;
    const items = freshTracks.map((t) => buildNativeQueuePayloadItem(t)).filter(Boolean);
    if (!items.length) return;
    try {
      window.SandifyAndroid.appendNativeQueue(JSON.stringify(items));
    } catch { /* ignore */ }
  }

  window.sandifyOpenOfflineFromSplash = () => {
    dismissWebSplash(true);
    switchView('offline');
  };

  window.sandifyOnNativeVoiceResult = (spokenText) => {
    const raw = Sec.cleanUserInputText(String(spokenText || ''), 160);
    if (!raw) return;
    if (window.SandifyAiAssistant && window.SandifyAiAssistant.isOpen) {
      window.SandifyAiAssistant.handleUserUtterance(raw, true);
      return;
    }
    if (aiMoodVoiceTarget || ($('aiMoodModal') && !$('aiMoodModal').classList.contains('hidden'))) {
      aiMoodVoiceTarget = false;
      if ($('aiMoodTextInput')) $('aiMoodTextInput').value = raw;
      requestAiMoodMix(raw);
      return;
    }
    const cleaned = cleanVoiceSpokenQuery(raw);
    if (cleaned) {
      if ($('desktopSearchInput')) $('desktopSearchInput').value = cleaned;
      if ($('mobileSearchInput')) $('mobileSearchInput').value = cleaned;
      showToast(`Voice Search: "${cleaned}"`);
      executeSearch(cleaned);
    }
  };

  window.sandifyOnNativeVoiceUnavailable = () => {
    aiMoodVoiceTarget = false;
    triggerDirectKeyboardVoiceTyping();
  };

  window.sandifyOnNativePlayerEvent = (rawJson) => {
    try {
      const ev = typeof rawJson === 'string' ? JSON.parse(rawJson) : (rawJson || {});
      if (!ev || !ev.type) return;
      if (ev.type === 'next') { playStep(1, false); return; }
      if (ev.type === 'prev') { playStep(-1, false); return; }
      if (ev.type === 'ended') {
        nativeMedia3Playing = false;
        if (sleepStopEndOfTrack) {
          clearSleepTimer();
          showToast('Sleep timer ended — playback stopped.');
          updatePlayerButtons();
          return;
        }
        playStep(1, true);
        return;
      }
      if (ev.type === 'error') {
        nativeMedia3Playing = false;
        if (consecutiveAutoErrors < 3 && currentQueue.length > 1) {
          consecutiveAutoErrors += 1;
          showToast('Skipping unavailable track...');
          playStep(1, true);
          return;
        }
        showPlaybackError(ev.error || 'Native audio stream interrupted.');
        updatePlayerButtons();
        return;
      }
      if (ev.type === 'track_changed' || ev.type === 'sync') {
        if (ev.mediaId) {
          const matchedIdx = currentQueue.findIndex((t) => t && t.id === ev.mediaId);
          if (matchedIdx >= 0 && matchedIdx !== currentIndex) {
            currentIndex = matchedIdx;
            currentTrack = currentQueue[matchedIdx];
            markTrackPlayedInSession(currentTrack.id);
            updateNowPlayingVisuals(currentTrack);
            saveToHistory(currentTrack);
            recordPlayForTasteAndAutoPlaylist(currentTrack);
            persistLastPlaybackState(true);
            if ((!isQueuePlaylistMode || currentQueue.length <= 2 || repeatMode === 'off') && (currentQueue.length - currentIndex <= 3) && navigator.onLine) {
              refillTasteBasedAutoQueue(currentTrack).catch(() => {});
            }
          }
        }
        nativeMedia3Playing = Boolean(ev.playing);
        nativeMedia3PosSec = Math.max(0, (Number(ev.positionMs) || 0) / 1000);
        nativeMedia3DurSec = Math.max(0, (Number(ev.durationMs) || 0) / 1000);
        const syncPct = nativeMedia3DurSec > 0 ? Math.min(100, Math.floor((nativeMedia3PosSec / nativeMedia3DurSec) * 100)) : 0;
        if ($('seekBar')) $('seekBar').value = syncPct;
        if ($('sheetSeekBar')) $('sheetSeekBar').value = syncPct;
        if ($('miniProgressFill')) $('miniProgressFill').style.width = `${syncPct}%`;
        if ($('timeCurrent')) $('timeCurrent').textContent = formatTime(nativeMedia3PosSec);
        if ($('sheetTimeCur')) $('sheetTimeCur').textContent = formatTime(nativeMedia3PosSec);
        if ($('timeTotal')) $('timeTotal').textContent = formatTime(nativeMedia3DurSec);
        if ($('sheetTimeTot')) $('sheetTimeTot').textContent = formatTime(nativeMedia3DurSec);
        if (ev.playing) clearPlaybackError();
        updatePlayerButtons();
        return;
      }
      if (ev.type === 'play' || ev.type === 'pause' || ev.type === 'progress') {
        if (ev.type === 'play') {
          nativeMedia3Playing = true; userPausedAudio = false; consecutiveAutoErrors = 0; clearPlaybackError();
          if (pendingRestoreSeekSec > 1 && window.SandifyAndroid && typeof window.SandifyAndroid.seekNative === 'function') {
            const seekMs = Math.floor(pendingRestoreSeekSec * 1000);
            pendingRestoreSeekSec = 0;
            try { window.SandifyAndroid.seekNative(seekMs); } catch { /* ignore */ }
          }
          persistLastPlaybackState(true);
        }
        if (ev.type === 'pause') { nativeMedia3Playing = false; persistLastPlaybackState(true); }
        nativeMedia3PosSec = Math.max(0, (Number(ev.positionMs) || 0) / 1000);
        nativeMedia3DurSec = Math.max(0, (Number(ev.durationMs) || 0) / 1000);
        const pct = nativeMedia3DurSec > 0 ? Math.min(100, Math.floor((nativeMedia3PosSec / nativeMedia3DurSec) * 100)) : 0;
        if ($('seekBar')) $('seekBar').value = pct;
        if ($('sheetSeekBar')) $('sheetSeekBar').value = pct;
        if ($('miniProgressFill')) $('miniProgressFill').style.width = `${pct}%`;
        if ($('timeCurrent')) $('timeCurrent').textContent = formatTime(nativeMedia3PosSec);
        if ($('sheetTimeCur')) $('sheetTimeCur').textContent = formatTime(nativeMedia3PosSec);
        if ($('timeTotal')) $('timeTotal').textContent = formatTime(nativeMedia3DurSec);
        if ($('sheetTimeTot')) $('sheetTimeTot').textContent = formatTime(nativeMedia3DurSec);
        updateMiniPlayerTimeChip(nativeMedia3PosSec, nativeMedia3DurSec);
        if (ev.type === 'progress') persistLastPlaybackState(false);
        updatePlayerButtons();
        const eng = getEngine();
        if (eng && currentTrack && nativeMedia3PosSec >= 10 && eng.state.telemetrySentForTrackId !== currentTrack.id) {
          eng.reportTelemetry(currentTrack, isLifetimeUnlocked() ? 'member' : 'guest', nativeMedia3PosSec, 'ok', '');
        }
      }
    } catch { /* ignore */ }
  };
  let localSessionTracks = [];
  let lastTasteSignature = '';
  let liveCoverPool = [];
  let homeFeedState = 'loading'; // 'loading' | 'ready' | 'error'
  const SANDIFY_CATEGORIES = [
    { id: 'marwadi',    label: 'Marwadi',         sub: 'Folk, DJ & Bhajans',    query: 'marwadi hit songs',             cls: 'cat-marwadi' },
    { id: 'rajasthani', label: 'Rajasthani',      sub: 'Folk, Wedding & DJ',    query: 'popular rajasthani songs',      cls: 'cat-rajasthani' },
    { id: 'gujarati',   label: 'Gujarati',        sub: 'Lokgeet, Folk & Pop',   query: 'latest gujarati songs',         cls: 'cat-gujarati' },
    { id: 'garba',      label: 'Gujarati Garba',  sub: 'Garba & Dandiya Raas',  query: 'gujarati garba dandiya songs',  cls: 'cat-garba' },
    { id: 'hindi',      label: 'Hindi',           sub: 'Bollywood & Latest',    query: 'trending hindi songs',          cls: 'cat-hindi' },
    { id: 'punjabi',    label: 'Punjabi',         sub: 'Bhangra & Pop Hits',    query: 'latest punjabi songs 2026',     cls: 'cat-punjabi' },
    { id: 'bhojpuri',   label: 'Bhojpuri',        sub: 'Trending Chartbusters', query: 'latest bhojpuri songs 2026',    cls: 'cat-bhojpuri' },
    { id: 'haryanvi',   label: 'Haryanvi',        sub: 'DJ & Folk Hits',        query: 'latest haryanvi songs 2026',    cls: 'cat-haryanvi' },
    { id: 'marathi',    label: 'Marathi',         sub: 'Lavani, Movie & Hits',  query: 'latest marathi songs',          cls: 'cat-marathi' },
    { id: 'bengali',    label: 'Bengali',         sub: 'Bangla & Rabindra',     query: 'latest bengali songs',          cls: 'cat-bengali' },
    { id: 'tamil',      label: 'Tamil',           sub: 'Kollywood & Melodies',  query: 'latest tamil songs 2026',       cls: 'cat-south' },
    { id: 'telugu',     label: 'Telugu',          sub: 'Tollywood Hits',        query: 'latest telugu songs 2026',      cls: 'cat-south' },
    { id: 'malayalam',  label: 'Malayalam',       sub: 'Mollywood & Folk',      query: 'latest malayalam songs',        cls: 'cat-south' },
    { id: 'kannada',    label: 'Kannada',         sub: 'Sandalwood Hits',       query: 'latest kannada songs',          cls: 'cat-south' },
    { id: 'assamese',   label: 'Assamese',        sub: 'Bihu & Modern Hits',    query: 'latest assamese songs',         cls: 'cat-northeast' },
    { id: 'odia',       label: 'Odia',            sub: 'Sambalpuri & Classics', query: 'latest odia songs',             cls: 'cat-northeast' },
    { id: 'kashmiri',   label: 'Kashmiri',        sub: 'Folk & Sufiana',        query: 'kashmiri folk songs',           cls: 'cat-sufi' },
    { id: 'devotional', label: 'Bhajan & Bhakti', sub: 'Regional & Devotional', query: 'rajasthani gujarati bhajan',    cls: 'cat-devotional' },
    { id: 'folk',       label: 'Indian Folk',     sub: 'Lokgeet & Traditional', query: 'rajasthani gujarati folk songs',cls: 'cat-folk' },
    { id: 'classical',  label: 'Indian Classical',sub: 'Raga, Sitar & Vocal',   query: 'indian classical raga sitar',   cls: 'cat-classical' },
    { id: 'sufi',       label: 'Sufi',            sub: 'Qawwali & Soulful',     query: 'sufi qawwali songs',            cls: 'cat-sufi' },
    { id: 'english',    label: 'English',         sub: 'Global Pop & Hits',     query: 'top english pop hits',          cls: 'cat-english' },
    { id: 'indie',      label: 'Indie Music',     sub: 'Independent Artists',   query: 'indian indie songs 2026',       cls: 'cat-indie' },
    { id: 'romantic',   label: 'Romantic',        sub: 'Love & Melodies',       query: 'hindi romantic love songs',     cls: 'cat-romantic' },
    { id: 'sad',        label: 'Sad',             sub: 'Soulful & Heartbreak',  query: 'hindi sad emotional songs',     cls: 'cat-sad' },
    { id: 'workout',    label: 'Workout',         sub: 'Gym & High Energy',     query: 'gym workout punjabi hindi',     cls: 'cat-workout' },
    { id: 'relaxation', label: 'Relaxation',      sub: 'Calm, Lofi & Study',    query: 'relaxing lofi acoustic chill',  cls: 'cat-relaxation' }
  ];
  const LS_REGIONAL_HOME_CACHE = 'sandify_regional_home_v62';
  let regionalHomeShelvesData = [];
  let activeSearchTab = 'all';
  let lastSearchPayload = null;
  let inFlightSearchKey = '';
  const autoThumbMemo = new Map();
  const searchLruCache = new Map(); // Phase 7: Client-side 5-min LRU cache (30 queries)
  let activeSearchAbortCtrl = null;
  let runtimeErrorReportCount = 0;
  const reportedErrorKeys = new Set();

  function sanitizeCrashStack(rawStack) {
    const lines = String(rawStack || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 4)
      .map((l) => l
        .replace(/https?:\/\/[^\s/)]+/gi, '')
        .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
        .replace(/\b(eyJ[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{16,})\b/g, '[redacted]')
      );
    return Sec.cleanUserInputText(lines.join(' | '), 420);
  }

  function extractCleanFileName(rawUrl) {
    try {
      if (!rawUrl) return '';
      const u = new URL(rawUrl, window.location.origin);
      return Sec.cleanUserInputText((u.pathname || '').replace(/^\/+/, ''), 80);
    } catch {
      return Sec.cleanUserInputText(String(rawUrl || '').split('/').pop() || '', 80);
    }
  }

  function reportFrontendError(code, message, meta = {}) {
    if (runtimeErrorReportCount >= 4) return;
    const cleanMsg = Sec.cleanUserInputText(message || '', 220);
    if (!cleanMsg || cleanMsg === 'Script error.' || /ResizeObserver loop/i.test(cleanMsg)) return;
    const file = extractCleanFileName(meta.file || '');
    const line = Number(meta.line) > 0 ? Math.floor(Number(meta.line)) : 0;
    const col = Number(meta.col) > 0 ? Math.floor(Number(meta.col)) : 0;
    const dedupeKey = `${code}|${file}|${line}|${cleanMsg.slice(0, 80)}`;
    if (reportedErrorKeys.has(dedupeKey)) return;
    reportedErrorKeys.add(dedupeKey);
    runtimeErrorReportCount += 1;
    const screenInfo = (window.screen && window.screen.width) ? `${window.screen.width}x${window.screen.height}` : '';
    const deviceSummary = Sec.cleanUserInputText(
      [deviceType && deviceType !== 'Detecting...' ? deviceType : (inAndroidApk ? 'Android APK' : 'Web Browser'), screenInfo].filter(Boolean).join(' • '),
      90
    );
    const pagePath = Sec.cleanUserInputText(`${window.location.pathname || '/'}${window.location.hash || ''}`, 90);
    const payload = {
      source: inAndroidApk ? 'android_apk' : 'web_app',
      code: String(code || 'js').slice(0, 24),
      message: cleanMsg,
      file,
      line,
      col,
      page: pagePath,
      device: deviceSummary,
      appVersion: 'v7.5.3',
      stack: sanitizeCrashStack(meta.stack || '')
    };
    const errUrl = `${API_BASE}/api/telemetry/error`;
    if (!navigator.onLine) {
      if (Sec.offlineQueue) Sec.offlineQueue.enqueue({ url: errUrl, method: 'POST', body: payload });
      return;
    }
    try {
      fetch(errUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true
      }).catch(() => {
        if (Sec.offlineQueue) Sec.offlineQueue.enqueue({ url: errUrl, method: 'POST', body: payload });
      });
    } catch { /* ignore */ }
  }

  window.addEventListener('error', (ev) => {
    if (ev && ev.message) {
      reportFrontendError('js_error', ev.message, {
        file: ev.filename || '',
        line: ev.lineno || 0,
        col: ev.colno || 0,
        stack: (ev.error && ev.error.stack) ? ev.error.stack : ''
      });
    }
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const r = ev && ev.reason;
    const reason = r ? (r.message || String(r)) : '';
    if (!reason || /AbortError|The user aborted/i.test(reason)) return;
    const stack = (r && r.stack) ? String(r.stack) : '';
    const locMatch = stack.match(/\/([a-zA-Z0-9._-]+\.js):(\d+):(\d+)/);
    reportFrontendError('promise_rej', reason, {
      file: locMatch ? locMatch[1] : '',
      line: locMatch ? Number(locMatch[2]) : 0,
      col: locMatch ? Number(locMatch[3]) : 0,
      stack
    });
  });

  // Device Fingerprint & Server-Synced 30-Min Trial State
  let deviceId = '';
  let deviceType = 'Detecting...';
  let serverUsedSec = 0;
  let unsyncedDeltaSec = 0;
  let serverDeviceLocked = false;
  let inAndroidApk = false;

  // Phase 3: Unified Single PlayerController (5-Band EQ + Crossfade + Audio Safety + Telemetry)
  let playerEngine = null;
  let boostVolumePct = 100;
  let bassBoostEnabled = false;
  let preloadedNextTrackId = '';

  let publicConfig = {
    totalDownloads: 0,
    totalUsers: 0,
    appVersion: 'v6.0.0',
    apkVersionCode: 600,
    apkUpdatePromptEnabled: true,
    apkForceUpdate: false,
    apkSize: '12 MB',
    apkDownloadUrl: '',
    apkReleaseDate: '',
    apkMinAndroid: 'Android 7.0 (API 24)+',
    apkChangelog: '',
    apkSha256: '',
    noticeText: 'Sandify Official Android APK & Offline Music Player',
    accentColor: '#1ed760',
    showApkStrip: false,
    showCommunityShelf: false,
    showSearchChips: false,
    showAddSongInSearch: false,
    showSearchCount: false,
    dailyNotifications: { enabled: true, paused: false, defaultTime: '19:00', templates: [] },
    promoBanner: { enabled: false, title: '', subtitle: '', buttonText: 'Open', linkUrl: '', imageUrl: '' },
    sectionOrder: [],
    visibleHomeCategories: ['hindi', 'punjabi', 'bhojpuri', 'gujarati', 'english', 'devotional'],
    showAllCategoryChip: false,
    filterBrowseGridCategories: true,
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
    if (
      typeof raw === 'string' &&
      raw.startsWith('data:image/jpeg;base64,') &&
      raw.length <= 180000 &&
      /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(raw)
    ) {
      return raw;
    }
    return Sec.safeUrl(raw || '', ALLOWED_IMAGE_HOSTS);
  }

  function decodeBasicEntities(str) {
    return String(str || '')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&');
  }

  function sanitizeTrack(raw) {
    return {
      id: Sec.cleanUserInputText(raw.id || `${raw.title}-${raw.artist}`, 80),
      title: Sec.cleanUserInputText(decodeBasicEntities(raw.title || 'Unknown Track'), 120),
      artist: Sec.cleanUserInputText(decodeBasicEntities(raw.artist || 'Unknown Artist'), 120),
      album: Sec.cleanUserInputText(decodeBasicEntities(raw.album || ''), 120),
      movie: Sec.cleanUserInputText(raw.movie || '', 120),
      label: Sec.cleanUserInputText(raw.label || '', 100),
      trackNumber: Number(raw.trackNumber) || 0,
      metadataOnly: Boolean(raw.metadataOnly),
      isMovieSoundtrackMatch: Boolean(raw.isMovieSoundtrackMatch),
      cover: (raw.source === 'local' && typeof raw.cover === 'string' && raw.cover.startsWith('data:image/jpeg;base64,')) ? raw.cover : (getSafeVisualUrl(raw.cover || '') || '/icons/icon-192.png'),
      artworkUri: (raw.source === 'local' && typeof raw.artworkUri === 'string' && raw.artworkUri.startsWith('file://')) ? raw.artworkUri : '',
      audioUrl: raw.source === 'local' ? String(raw.audioUrl || '') : Sec.safeUrl(raw.audioUrl || '', getActiveAllowedAudioHosts()),
      youtubeId: Sec.cleanUserInputText(raw.youtubeId || '', 20),
      youtubeUrl: Sec.safeUrl(raw.youtubeUrl || '', ['www.youtube.com', 'youtube.com', 'youtu.be']),
      spotifyUrl: Sec.safeUrl(raw.spotifyUrl || '', ['open.spotify.com']),
      externalUrl: Sec.safeUrl(raw.externalUrl || '', ['audius.co', 'www.jamendo.com', 'open.spotify.com', 'www.youtube.com', 'music.apple.com']),
      sourcePlatform: Sec.cleanUserInputText(raw.sourcePlatform || '', 30),
      language: Sec.cleanUserInputText(raw.language || '', 24).toLowerCase(),
      year: Number(raw.year) || 0,
      source: ['spotify', 'youtube', 'community', 'licensed_direct', 'local', 'metadata_only'].includes(raw.source) ? raw.source : 'stream'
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
    const storeParam = (params.get('store') || '').toLowerCase();
    if (storeParam === 'amazon') {
      try { localStorage.setItem(LS_STORE_TARGET, 'amazon'); } catch { /* ignore */ }
    } else if (storeParam === 'direct') {
      try { localStorage.removeItem(LS_STORE_TARGET); } catch { /* ignore */ }
    }
    let nativeStoreTarget = '';
    if (window.SandifyAndroid && typeof window.SandifyAndroid.getAppInfo === 'function') {
      try {
        const info = JSON.parse(window.SandifyAndroid.getAppInfo() || '{}');
        if (info && typeof info.storeTarget === 'string') nativeStoreTarget = info.storeTarget.toLowerCase();
      } catch { /* ignore */ }
    }
    const storedStoreTarget = (() => { try { return localStorage.getItem(LS_STORE_TARGET) || ''; } catch { return ''; } })();
    isAmazonStoreMode = Boolean(storeParam === 'amazon' || nativeStoreTarget === 'amazon' || storedStoreTarget === 'amazon');
    const storedApkFlag = (() => { try { return localStorage.getItem(LS_IS_APK) === '1'; } catch { return false; } })();

    inAndroidApk = Boolean(
      window.SandifyAndroid ||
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
    } else if (window.innerWidth <= 520 && $('btnDownloadApkTop')) {
      $('btnDownloadApkTop').textContent = 'APK';
    }
    if (isAmazonStoreMode) {
      applyAmazonStoreModeUi();
    }
  }

  function applyAmazonStoreModeUi() {
    [
      'btnDownloadApkTop', 'apkBannerStrip', 'homePromoBanner', 'sectionCommunitySongs',
      'sectionPinnedSongs', 'sectionBrowseCategories', 'homeCategoryBar', 'regionalHomeShelves',
      'btnOpenImportTop', 'btnImportPlMob', 'btnOpenAddSongSidebar', 'btnOpenAddSongHome',
      'btnOpenAddSongSearch', 'btnAddSongMobLib', 'searchAddSongCta', 'googleStepBox',
      'btnInstallPwaTop', 'btnInstallPwa'
    ].forEach((id) => { if ($(id)) $(id).classList.add('hidden'); });

    document.querySelectorAll('[data-nav="import"]').forEach((el) => el.classList.add('hidden'));
    ['recommended', 'popular_artists', 'popular_radio', 'charts'].forEach((secId) => {
      const node = document.querySelector(`[data-secid="${secId}"]`);
      if (node) node.classList.add('hidden');
    });

    if ($('heroGreetingSub')) {
      $('heroGreetingSub').textContent = 'Play audio files stored on your device (MP3, M4A, WAV, FLAC) and royalty-free independent music with 5-Band Equalizer, Custom Presets & Sleep Timer.';
    }
    if ($('btnHeroPlayTrending')) $('btnHeroPlayTrending').textContent = '▶ Play Independent Hits';
    if ($('btnHeroLocalMusic')) $('btnHeroLocalMusic').textContent = '+ Play Device Files';
    if ($('desktopSearchInput')) $('desktopSearchInput').placeholder = 'Search device audio or independent music...';
    if ($('mobileSearchInput')) $('mobileSearchInput').placeholder = 'Search device audio or independent music...';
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
  // 0B. UNIFIED SINGLE PLAYER CONTROLLER BRIDGE (EQ, Crossfade, Audio Safety, Error UI)
  // --------------------------------------------------------------------------
  function getEngine() {
    if (!playerEngine && window.SandifyPlayerEngine && $('audioEngine')) {
      playerEngine = window.SandifyPlayerEngine.create({
        audioElement: $('audioEngine'),
        apiBase: API_BASE
      });
      repeatMode = playerEngine.state.repeatMode;
    }
    return playerEngine;
  }

  function ensureWebAudioBooster() {
    const eng = getEngine();
    return eng ? eng.ensureGraph() : false;
  }

  let highVolumeWarnShownThisSession = false;

  function setBoostVolume(pct, savePref = true) {
    const eng = getEngine();
    const clamped = eng ? eng.setVolumePct(pct) : Math.max(0, Math.min(150, Math.round(Number(pct) || 100)));
    boostVolumePct = clamped;
    if (activeNativeMedia3 && window.SandifyAndroid) {
      try {
        if (typeof window.SandifyAndroid.setNativeAudioFx === 'function') {
          window.SandifyAndroid.setNativeAudioFx(clamped, bassBoostEnabled);
        } else if (typeof window.SandifyAndroid.setNativeVolume === 'function') {
          window.SandifyAndroid.setNativeVolume(Math.min(1, clamped / 100));
        }
      } catch { /* ignore */ }
    }

    if ($('volumeBar')) $('volumeBar').value = Math.min(150, clamped);
    if ($('sheetVolBar')) $('sheetVolBar').value = Math.min(150, clamped);
    if ($('modalVolBar')) $('modalVolBar').value = clamped;

    const labelText = `${clamped}%`;
    ['volPctLabel', 'sheetVolPct', 'modalVolPct'].forEach((id) => {
      const el = $(id);
      if (el) { el.textContent = labelText; el.classList.toggle('boosted', clamped > 100); }
    });
    if ($('audioSafetyWarning')) {
      $('audioSafetyWarning').classList.toggle('hidden', clamped <= 100);
    }
    if (clamped > 100 && savePref && !highVolumeWarnShownThisSession) {
      highVolumeWarnShownThisSession = true;
      showToast('High volume notice: listening above 100% may affect hearing or speaker clarity.');
    }
    if ($('btnOpenBoostModal')) {
      $('btnOpenBoostModal').classList.toggle('active', clamped > 100 || bassBoostEnabled || (eng && eng.state.eqPreset !== 'flat'));
      $('btnOpenBoostModal').textContent = clamped > 100 ? `EQ • ${clamped}%` : 'EQ / Audio';
    }
    if ($('btnPlayerBoostMob')) {
      $('btnPlayerBoostMob').classList.toggle('active', clamped > 100 || bassBoostEnabled);
      $('btnPlayerBoostMob').textContent = clamped > 100 ? `${clamped}%` : 'EQ';
    }
    if ($('btnSheetDeviceBoost')) {
      $('btnSheetDeviceBoost').classList.toggle('boosted', clamped > 100 || bassBoostEnabled);
    }
    if ($('sheetBoostLabel')) {
      $('sheetBoostLabel').textContent = clamped > 100 ? `Vol ${clamped}%` : 'Audio 100%';
    }
    document.querySelectorAll('[data-volpreset]').forEach((b) => b.classList.toggle('active', Number(b.dataset.volpreset) === clamped));
    if (savePref) writeLocalJson(LS_BOOST_PREF, { pct: Math.min(100, clamped), bass: bassBoostEnabled });
  }

  function toggleBassBoost() {
    const eng = getEngine();
    bassBoostEnabled = eng ? eng.setBassBoost(!bassBoostEnabled) : !bassBoostEnabled;
    if ($('btnSheetBassToggle')) {
      $('btnSheetBassToggle').textContent = bassBoostEnabled ? 'Bass Boost: ON' : 'Bass Boost: OFF';
      $('btnSheetBassToggle').classList.toggle('active', bassBoostEnabled);
    }
    if ($('btnModalBassToggle')) {
      $('btnModalBassToggle').textContent = bassBoostEnabled ? 'Bass Boost: ON' : 'Bass Boost: OFF';
      $('btnModalBassToggle').classList.toggle('btn-primary', bassBoostEnabled);
      $('btnModalBassToggle').classList.toggle('btn-secondary', !bassBoostEnabled);
    }
    if (activeNativeMedia3 && window.SandifyAndroid && typeof window.SandifyAndroid.setNativeAudioFx === 'function') {
      try { window.SandifyAndroid.setNativeAudioFx(boostVolumePct, bassBoostEnabled); } catch { /* ignore */ }
    }
    writeLocalJson(LS_BOOST_PREF, { pct: boostVolumePct, bass: bassBoostEnabled });
    showToast(bassBoostEnabled ? 'Bluetooth Bass Boost ON (+7dB)' : 'Bluetooth Bass Boost OFF');
  }

  function syncEqAndCrossfadeUi() {
    const eng = getEngine();
    if (!eng) return;
    eng.state.eqGains.forEach((db, idx) => {
      const sl = $(`eqBand${idx}`);
      const vl = $(`eqVal${idx}`);
      if (sl) sl.value = db;
      if (vl) vl.textContent = `${db > 0 ? '+' : ''}${db} dB`;
    });
    document.querySelectorAll('[data-eqpreset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.eqpreset === eng.state.eqPreset);
    });
    const xf = eng.state.crossfadeSec;
    if ($('xfadeValLabel')) $('xfadeValLabel').textContent = xf > 0 ? `${xf}s Fade` : 'Off';
    document.querySelectorAll('[data-xfade]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.xfade) === xf);
    });
    if ($('btnSheetEq')) {
      $('btnSheetEq').classList.toggle('active', eng.state.eqPreset !== 'flat' || xf > 0);
    }
    if (inAndroidApk && window.SandifyAndroid && typeof window.SandifyAndroid.setNativeEqGains === 'function') {
      try { window.SandifyAndroid.setNativeEqGains(JSON.stringify(eng.state.eqGains)); } catch { /* ignore */ }
    }
  }

  function showPlaybackError(msg) {
    const eng = getEngine();
    if (eng) eng.setPlaybackState('error', msg);
    if ($('playerErrorText')) $('playerErrorText').textContent = Sec.cleanUserInputText(msg, 140);
    if ($('playerErrorBar')) $('playerErrorBar').classList.remove('hidden');
  }

  function clearPlaybackError() {
    if ($('playerErrorBar')) $('playerErrorBar').classList.add('hidden');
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
    const allKeys = ['hindi', 'marwadi', 'rajasthani', 'gujarati', 'garba', 'punjabi', 'bhojpuri', 'haryanvi', 'marathi', 'bengali', 'tamil', 'telugu', 'malayalam', 'kannada', 'assamese', 'odia', 'kashmiri', 'english', 'classical', 'sufi', 'devotional', 'folk', 'indie', 'romantic', 'sad', 'workout', 'relaxation'];
    if (allKeys.includes(l)) return l;
    const s = String(text || '').toLowerCase();
    if (/marwadi|marwari|marvadi|marwdi|prakash mali|kalu ram|geeta goswami|twinkle vaishnav/.test(s)) return 'marwadi';
    if (/rajasthani|rajsthani|rajstani|rajastani|mame khan|seema mishra|ghoomar|kesariya balam|chotu singh|gajendra ajmera/.test(s)) return 'rajasthani';
    if (/gujarati|gujrati|gujraati|gujju|garba|dandiya|lokgeet|dakla|aalap|sikotar|meldi|kinjal dave|geeta rabari|aditya gadhvi|jignesh kaviraj|kirtidan|sachin meldi/.test(s)) return 'gujarati';
    if (/marathi|lavani|ajay atul/.test(s)) return 'marathi';
    if (/bengali|bangla|rabindra|anupam roy/.test(s)) return 'bengali';
    if (/malayalam|mollywood/.test(s)) return 'malayalam';
    if (/kannada|sandalwood/.test(s)) return 'kannada';
    if (/assamese|bihu|zubeen garg/.test(s)) return 'assamese';
    if (/odia|oriya|sambalpuri/.test(s)) return 'odia';
    if (/kashmiri|sufiana/.test(s)) return 'kashmiri';
    if (/classical|hindustani|carnatic|raga|sitar/.test(s)) return 'classical';
    if (/sufi|qawwali/.test(s)) return 'sufi';
    if (/bhajan|aarti|bhakti|devotional|hanuman|krishna|shiv|ram|mata/.test(s)) return 'devotional';
    if (/workout|gym|fitness|pump/.test(s)) return 'workout';
    if (/lofi|relax|calm|meditation|sleep|study/.test(s)) return 'relaxation';
    if (/punjabi|panjabi|pajabi|diljit|sidhu|moose|karan aujla|shubh|ap dhillon|gurdas|ammy virk|harrdy/.test(s)) return 'punjabi';
    if (/bhojpuri|bojpuri|bhojpri|bojpri|bhojpuria|bhojpuriya|pawan singh|khesari|neelkamal|shilpi raj|nirahua|dinesh lal|ritesh pandey|ankush raja|pramod premi|arvind akela|kallu|samar singh|gunjan singh|antra singh|akshara singh|amrapali|manoj tiwari|kalpana patowary|indu sonali|bharat sharma|golu gold|tuntun yadav|raushan rohi|tohar|hamar|balamua|kamariya|lahanga|saiya|devar|choliya|mummy kasam/.test(s)) return 'bhojpuri';
    if (/haryanvi|haryanwi|hariyanvi|masoom sharma|sapna|renuka panwar|khasa aala/.test(s)) return 'haryanvi';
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
    const valid = ['hindi', 'marwadi', 'rajasthani', 'gujarati', 'garba', 'punjabi', 'bhojpuri', 'haryanvi', 'marathi', 'bengali', 'tamil', 'telugu', 'malayalam', 'kannada', 'assamese', 'odia', 'kashmiri', 'english', 'classical', 'sufi', 'devotional', 'folk', 'indie', 'romantic', 'sad', 'workout', 'relaxation'];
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

  const sessionPlayedIds = [];
  let refillInFlightPromise = null;

  function markTrackPlayedInSession(trackId) {
    if (!trackId) return;
    const idx = sessionPlayedIds.indexOf(trackId);
    if (idx >= 0) sessionPlayedIds.splice(idx, 1);
    sessionPlayedIds.push(trackId);
    if (sessionPlayedIds.length > 100) sessionPlayedIds.shift();
  }

  async function refillTasteBasedAutoQueue(seedTrack) {
    if (!navigator.onLine || !seedTrack) return 0;
    if (refillInFlightPromise) return refillInFlightPromise;

    refillInFlightPromise = (async () => {
      const primaryArtist = String((seedTrack && seedTrack.artist) || '').split(',')[0].trim();
      const seedTitle = String((seedTrack && seedTrack.title) || '').trim();
      const seedContext = `${seedTitle} ${seedTrack.artist || ''} ${seedTrack.album || ''}`;
      const lockedLang = (activeAiMoodLock && activeAiMoodLock.lang) ? activeAiMoodLock.lang : '';
      const lockedMood = (activeAiMoodLock && activeAiMoodLock.mood) ? activeAiMoodLock.mood : '';
      const seedLang = lockedLang || inferLanguageFromTrackOrQuery(seedContext, seedTrack.language || '');
      // Only include general taste when playing Hindi/unspecified; NEVER let Hindi history hijack Bhojpuri/Gujarati/Punjabi autoplay!
      const tasteStr = (!lockedMood && seedLang === 'hindi') ? getTopTasteArtistsList(3).join(' ') : '';
      const excludeList = Array.from(new Set([
        ...sessionPlayedIds.slice(-40),
        ...currentQueue.slice(-30).map((t) => t && t.id).filter(Boolean)
      ])).slice(0, 60);

      const existingIds = new Set(currentQueue.map((t) => t && t.id).filter(Boolean));
      const playedSet = new Set(sessionPlayedIds);
      const sortDirectFirst = (arr) => arr.slice().sort((a, b) => (b.audioUrl ? 1 : 0) - (a.audioUrl ? 1 : 0));

      if (isAmazonStoreMode) {
        const indiePool = [
          ...localSessionTracks,
          ...(homeFeed.popularAlbums || []),
          ...(homeFeed.newReleases || []),
          ...(homeFeed.focus || [])
        ];
        let fresh = indiePool.filter((t) => t && t.id && !existingIds.has(t.id) && t.id !== seedTrack.id);
        if (fresh.length < 4) {
          const extra = await fetchAudiusIndependentTracks('', 18);
          fresh = fresh.concat(extra.filter((t) => t && t.id && !existingIds.has(t.id) && t.id !== seedTrack.id));
        }
        if (fresh.length) {
          const batch = fresh.slice(0, 12);
          currentQueue = currentQueue.concat(batch);
          appendTracksToLiveNativeQueue(batch);
          renderQueueModal();
          return batch.length;
        }
        return 0;
      }

      try {
        const qs = new URLSearchParams({
          artist: lockedMood ? '' : primaryArtist,
          title: seedTitle.slice(0, 80),
          lang: seedLang,
          mood: lockedMood,
          taste: tasteStr,
          exclude: excludeList.join(',')
        });
        const res = await fetch(`${API_BASE}/api/recommend?${qs.toString()}`);
        if (res.ok) {
          const data = await res.json();
          const recs = sortDirectFirst(Array.isArray(data.tracks) ? data.tracks.map(sanitizeTrack) : []);
          let fresh = recs.filter((t) => t.id && !existingIds.has(t.id) && !playedSet.has(t.id) && !isTrackExcludedFromTaste(t.id));
          if (!fresh.length) {
            fresh = recs.filter((t) => t.id && !existingIds.has(t.id) && t.id !== seedTrack.id && !isTrackExcludedFromTaste(t.id));
          }
          if (fresh.length) {
            const addedBatch = fresh.slice(0, 15);
            currentQueue = currentQueue.concat(addedBatch);
            appendTracksToLiveNativeQueue(addedBatch);
            renderQueueModal();
            return addedBatch.length;
          }
        }
      } catch { /* continue to fallback search */ }

      // Fallback 2: Direct-audio search in the same artist/language (plays seamlessly in background!)
      try {
        const cleanArtist = primaryArtist && primaryArtist !== 'Device Audio' && primaryArtist !== 'Unknown Artist' ? primaryArtist : '';
        const fbQ = seedLang !== 'hindi'
          ? (cleanArtist ? `${cleanArtist} ${seedLang}` : `${seedLang} hits`)
          : (cleanArtist || 'arijit singh hits');
        const fbPage = ((Math.floor(sessionPlayedIds.length / 10)) % 8) + 1;
        const fbRes = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(fbQ)}&limit=20&page=${fbPage}&source=licensed`);
        if (fbRes.ok) {
          const fbData = await fbRes.json();
          const fbTracks = sortDirectFirst((fbData.tracks || []).map(sanitizeTrack));
          const fbFresh = fbTracks.filter((t) => t.id && !existingIds.has(t.id) && t.id !== seedTrack.id && !isTrackExcludedFromTaste(t.id));
          if (fbFresh.length) {
            const addedFb = fbFresh.slice(0, 15);
            currentQueue = currentQueue.concat(addedFb);
            appendTracksToLiveNativeQueue(addedFb);
            renderQueueModal();
            return addedFb.length;
          }
        }
      } catch { /* continue to guaranteed local homeFeed fallback */ }

      // Fallback 3: Guaranteed continuous playback from loaded Home Feed / Recents (prevents stopping after last Recent song!)
      const localPool = sortDirectFirst([
        ...(homeFeed.popularAlbums || []),
        ...(homeFeed.newReleases || []),
        ...(homeFeed.focus || []),
        ...readLocalJson(LS_HISTORY, []).map(sanitizeTrack)
      ]);
      const seenLocal = new Set();
      const localFresh = localPool.filter((t) => {
        if (!t || !t.id || t.id === seedTrack.id || existingIds.has(t.id) || seenLocal.has(t.id)) return false;
        seenLocal.add(t.id);
        return true;
      });
      if (localFresh.length) {
        const addedLocal = localFresh.slice(0, 12);
        currentQueue = currentQueue.concat(addedLocal);
        appendTracksToLiveNativeQueue(addedLocal);
        renderQueueModal();
        return addedLocal.length;
      }
      return 0;
    })();

    try {
      return await refillInFlightPromise;
    } finally {
      refillInFlightPromise = null;
    }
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
    img.decoding = 'async';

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

  async function loadRegionalHomeShelves() {
    if (isAmazonStoreMode) {
      regionalHomeShelvesData = [];
      if ($('regionalHomeShelves')) { $('regionalHomeShelves').textContent = ''; $('regionalHomeShelves').classList.add('hidden'); }
      return;
    }
    const cached = readLocalJson(LS_REGIONAL_HOME_CACHE, null);
    if (cached && Array.isArray(cached.shelves) && cached.shelves.length && !regionalHomeShelvesData.length) {
      regionalHomeShelvesData = cached.shelves;
      renderRegionalHomeShelves();
    }
    if (!navigator.onLine) return;
    try {
      const res = await fetch(`${API_BASE}/api/regional-home`);
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.shelves)) {
        regionalHomeShelvesData = data.shelves.map((sh) => ({
          ...sh,
          tracks: Array.isArray(sh.tracks) ? sh.tracks.map(sanitizeTrack) : []
        }));
        writeLocalJson(LS_REGIONAL_HOME_CACHE, { shelves: regionalHomeShelvesData });
        renderRegionalHomeShelves();
      }
    } catch { /* ignore */ }
  }

  function renderRegionalHomeShelves() {
    const host = $('regionalHomeShelves');
    if (!host) return;
    host.classList.toggle('hidden', isSectionHiddenByAdmin('regional_shelves'));
    host.textContent = '';
    // Only show shelves that have genuine verified tracks (NEVER fake cards!)
    const populated = (regionalHomeShelvesData || []).filter((sh) => Array.isArray(sh.tracks) && sh.tracks.length > 0);
    if (!populated.length) return;
    const frag = document.createDocumentFragment();
    populated.forEach((shelf) => {
      const sec = document.createElement('div');
      sec.className = 'sp-section';
      const head = document.createElement('div');
      head.className = 'sp-section-head';
      const h2 = document.createElement('h2');
      h2.textContent = shelf.title;
      const btnAll = document.createElement('button');
      btnAll.type = 'button';
      btnAll.className = 'sp-show-all';
      btnAll.textContent = 'Show all';
      btnAll.addEventListener('click', () => {
        openDynamicCollection(shelf.title, `${shelf.region || 'REGIONAL'} MUSIC`, `Verified ${shelf.title} on Sandify`, shelf.query || shelf.title, 'grad-bollywood', false, shelf.tracks[0]?.cover || '');
      });
      head.append(h2, btnAll);
      const carousel = document.createElement('div');
      carousel.className = 'sp-carousel';
      shelf.tracks.forEach((tr, idx) => carousel.appendChild(createTrackCarouselCard(tr, idx)));
      sec.append(head, carousel);
      frag.appendChild(sec);
    });
    host.appendChild(frag);
  }

  async function loadDynamicHomeFeed(explicitCategory = '') {
    if (isAmazonStoreMode) {
      homeFeedState = 'loading';
      renderCarouselSkeletons($('shelfPopularAlbums'), 6);
      renderCarouselSkeletons($('shelfNewReleases'), 6);
      try {
        const [indieTop, indieChill, indieFocus] = await Promise.all([
          fetchAudiusIndependentTracks('', 18),
          fetchAudiusIndependentTracks('acoustic chill', 14),
          fetchAudiusIndependentTracks('lofi ambient instrumental', 14)
        ]);
        homeFeed = {
          lang: 'independent',
          langLabel: 'Independent',
          popularAlbums: indieTop,
          recommended: [],
          popularArtists: [],
          popularRadios: [],
          newReleases: indieChill,
          charts: [],
          focus: indieFocus,
          pinnedSongs: [],
          communitySongs: [],
          managedCategories: []
        };
        homeFeedState = 'ready';
      } catch {
        homeFeedState = 'error';
      }
      rebuildLiveCoverPool();
      renderAllHomeShelves();
      applyAmazonStoreModeUi();
      return;
    }
    const lang = explicitCategory || getTopTasteLanguage();
    const topArtists = getTopTasteArtistsList(3);
    lastTasteSignature = `${lang}|${topArtists.slice(0, 2).join(',')}`;

    // Instant render from local cache while fresh live feed loads, OR show clean skeleton loaders
    const cached = readLocalJson(LS_HOME_FEED_CACHE, null);
    if (!explicitCategory && cached && Array.isArray(cached.popularAlbums) && !homeFeed.popularAlbums.length) {
      homeFeed = cached;
      homeFeedState = 'ready';
      rebuildLiveCoverPool();
      renderAllHomeShelves();
    } else if (!homeFeed.popularAlbums.length || explicitCategory) {
      homeFeedState = 'loading';
      renderCarouselSkeletons($('shelfPopularAlbums'), 6);
      renderCarouselSkeletons($('shelfNewReleases'), 6);
    }

    if (!navigator.onLine) {
      homeFeedState = 'error';
      if (!homeFeed.popularAlbums.length) renderAllHomeShelves();
      return;
    }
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
        communitySongs: (data.communitySongs || []).map(sanitizeTrack),
        managedCategories: Array.isArray(data.managedCategories) ? data.managedCategories : []
      };
      homeFeedState = 'ready';
      if (!explicitCategory) writeLocalJson(LS_HOME_FEED_CACHE, homeFeed);
      rebuildLiveCoverPool();
      renderAllHomeShelves();
    } catch {
      homeFeedState = homeFeed.popularAlbums.length ? 'ready' : 'error';
      renderAllHomeShelves();
    }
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
        onClick: () => openDynamicCollection(a.name, `POPULAR ARTIST • #${idx + 1}`, a.sub || `Top songs by ${a.name}`, a.name, 'grad-radio-gold', true, a.cover, { mode: 'artist', artistName: a.name })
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

    const items = isAmazonStoreMode ? [
      { title: `Sandify (${autoCount})`, thumbClass: 'thumb-sandify', glyph: 'S', imgUrl: getAutoSandifyTracks()[0]?.cover || '', onClick: openAutoSandifyPlaylist },
      { title: `Liked Songs (${likedCount})`, thumbClass: 'thumb-liked', glyph: '\u2665', imgUrl: readLocalJson(LS_LIKED, [])[0]?.cover || '', onClick: openLikedPlaylist },
      { title: `Downloads (${offCount})`, thumbClass: 'thumb-offline', glyph: '\u2193', imgUrl: offlineRecords[0]?.cover || '', onClick: () => switchView('offline') },
      { title: 'Independent Top Hits', thumbClass: 'grad-chart-top50', glyph: '♫', imgUrl: liveCoverPool[0] || '', onClick: () => openDynamicCollection('Independent Top Hits', 'INDEPENDENT', 'Royalty-free trending tracks from independent creators', '', 'grad-chart-top50', false, liveCoverPool[0] || '') },
      { title: 'Lo-Fi & Chill Beats', thumbClass: 'grad-bollywood', glyph: '♪', imgUrl: liveCoverPool[1] || '', onClick: () => openDynamicCollection('Lo-Fi & Chill Beats', 'INDEPENDENT', 'Relaxing independent lo-fi & study beats', 'lofi chill', 'grad-bollywood', false, liveCoverPool[1] || '') },
      { title: 'Acoustic & Instrumental', thumbClass: 'grad-punjabi', glyph: '♬', imgUrl: liveCoverPool[2] || '', onClick: () => openDynamicCollection('Acoustic & Instrumental', 'INDEPENDENT', 'Independent acoustic & instrumental tracks', 'acoustic instrumental', 'grad-punjabi', false, liveCoverPool[2] || '') }
    ] : [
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
    img.decoding = 'async';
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

  function createTrackCarouselCard(track, idx = 0, shelfTracks = null, shelfLabel = 'Sandify Home') {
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
    card.addEventListener('click', () => {
      if (Array.isArray(shelfTracks) && shelfTracks.length > 1) {
        const startPos = Math.max(0, Math.min(shelfTracks.length - 1, idx));
        playFromQueue(shelfTracks, startPos, false, shelfLabel, true);
      } else {
        playFromQueue([track], 0, false, shelfLabel, true);
      }
    });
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

  function renderCarouselSkeletons(container, count = 6) {
    if (!container) return;
    container.textContent = '';
    const frag = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const card = document.createElement('div');
      card.className = 'sp-skel-card';
      card.setAttribute('aria-hidden', 'true');
      const art = document.createElement('div');
      art.className = 'sp-skel-bone sp-skel-art';
      const l1 = document.createElement('div');
      l1.className = 'sp-skel-bone sp-skel-line';
      const l2 = document.createElement('div');
      l2.className = 'sp-skel-bone sp-skel-line short';
      card.append(art, l1, l2);
      frag.appendChild(card);
    }
    container.appendChild(frag);
  }

  function renderRowSkeletons(container, count = 6) {
    if (!container) return;
    container.textContent = '';
    const frag = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const row = document.createElement('div');
      row.className = 'sp-skel-row';
      row.setAttribute('aria-hidden', 'true');
      const th = document.createElement('div');
      th.className = 'sp-skel-bone sp-skel-thumb';
      const meta = document.createElement('div');
      meta.className = 'sp-skel-meta';
      const l1 = document.createElement('div');
      l1.className = 'sp-skel-bone sp-skel-line';
      const l2 = document.createElement('div');
      l2.className = 'sp-skel-bone sp-skel-line short';
      meta.append(l1, l2);
      row.append(th, meta);
      frag.appendChild(row);
    }
    container.appendChild(frag);
  }

  function createEmptyStateCard(title, sub, btnLabel, onAction) {
    const box = document.createElement('div');
    box.className = 'sp-empty-state';
    const t = document.createElement('div');
    t.className = 'sp-empty-title';
    t.textContent = title;
    const s = document.createElement('div');
    s.className = 'sp-empty-sub';
    s.textContent = sub;
    box.append(t, s);
    if (btnLabel && typeof onAction === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-secondary';
      btn.textContent = btnLabel;
      btn.addEventListener('click', onAction);
      box.appendChild(btn);
    }
    return box;
  }

  function updateHeroGreeting() {
    const hr = new Date().getHours();
    const greet = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
    const member = getMember();
    const firstName = member ? Sec.cleanUserInputText(member.name || '', 24).split(' ')[0] : '';
    if ($('heroGreetingTitle')) {
      $('heroGreetingTitle').textContent = firstName ? `${greet}, ${firstName}` : `${greet} — Your Music, Your Wave`;
    }
    if ($('heroGreetingBadge')) {
      $('heroGreetingBadge').textContent = isAmazonStoreMode
        ? 'SANDIFY • INDEPENDENT & DEVICE AUDIO PLAYER'
        : (member ? 'SANDIFY MEMBER • FREE UNLIMITED' : 'SANDIFY MUSIC PLATFORM');
    }
  }

  function updateProfileStatsUi() {
    if ($('profLikedCount')) $('profLikedCount').textContent = String(readLocalJson(LS_LIKED, []).length);
    if ($('profPlCount')) $('profPlCount').textContent = String(readLocalJson(LS_PLAYLISTS, []).length);
    if ($('profOffCount')) $('profOffCount').textContent = String(offlineRecords.length);
    if ($('profHistCount')) $('profHistCount').textContent = String(readLocalJson(LS_HISTORY, []).length);
  }

  function getVisibleHomeCategoriesList() {
    const raw = Array.isArray(publicConfig.visibleHomeCategories) && publicConfig.visibleHomeCategories.length
      ? publicConfig.visibleHomeCategories
      : ['hindi', 'punjabi', 'bhojpuri', 'gujarati', 'english', 'devotional'];
    const map = new Map(SANDIFY_CATEGORIES.map((c) => [c.id, c]));
    const ordered = [];
    raw.forEach((id) => {
      if (map.has(id)) ordered.push(map.get(id));
    });
    return ordered.length ? ordered : SANDIFY_CATEGORIES.slice(0, 6);
  }

  function applyHomeCategoryVisibility() {
    const bar = $('homeCategoryBar');
    const visList = getVisibleHomeCategoriesList();
    const visSet = new Set(visList.map((c) => c.id));
    const showAllChip = publicConfig.showAllCategoryChip === true;
    if (bar) {
      const allBtn = bar.querySelector('[data-homefilter="all"]');
      if (allBtn) {
        allBtn.classList.toggle('hidden', !showAllChip);
        bar.prepend(allBtn);
      }
      visList.forEach((cat) => {
        const btn = bar.querySelector(`[data-homefilter="${cat.id}"]`);
        if (btn) {
          btn.classList.remove('hidden');
          bar.appendChild(btn);
        }
      });
      bar.querySelectorAll('[data-homefilter]').forEach((btn) => {
        const key = btn.dataset.homefilter;
        if (key === 'all') return;
        btn.classList.toggle('hidden', !visSet.has(key));
      });
    }
    renderBrowseCategoriesGrid();
  }

  function renderBrowseCategoriesGrid() {
    const grid = $('browseCategoriesGrid');
    const quick = $('searchQuickChips');
    const filterGrid = publicConfig.filterBrowseGridCategories !== false;
    const baseCats = filterGrid ? getVisibleHomeCategoriesList() : SANDIFY_CATEGORIES;
    if ($('activeCategoryPill') && activeHomeFilter === 'all') {
      $('activeCategoryPill').textContent = filterGrid ? `${baseCats.length} Main Categories` : 'All Categories';
    }
    if (grid) {
      grid.textContent = '';
      const customCats = (homeFeed.managedCategories || []).map((mc) => ({
        id: mc.id, label: mc.label, sub: mc.sub || 'Curated Category', query: mc.query || mc.label, cls: 'cat-hindi', isCustom: true
      }));
      [...baseCats, ...customCats].forEach((cat) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `sp-cat-tile ${cat.cls}${activeHomeFilter === cat.id ? ' active' : ''}`;
        const n = document.createElement('div');
        n.className = 'sp-cat-name';
        n.textContent = cat.label;
        const s = document.createElement('div');
        s.className = 'sp-cat-sub';
        s.textContent = cat.sub;
        btn.append(n, s);
        btn.addEventListener('click', () => {
          selectHomeCategory(cat.id);
          openDynamicCollection(cat.label, 'CATEGORY', `${cat.sub} on Sandify`, cat.query, 'grad-bollywood', false, '', { mode: 'category', catId: cat.id });
        });
        grid.appendChild(btn);
      });
    }
    if (quick && !quick.children.length) {
      SANDIFY_CATEGORIES.forEach((cat) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'sp-preset-btn';
        chip.textContent = cat.label;
        chip.addEventListener('click', () => executeSearch(cat.query));
        quick.appendChild(chip);
      });
    }
  }

  function selectHomeCategory(catId) {
    const nextFilter = (catId && catId !== 'all' && activeHomeFilter === catId) ? 'all' : (catId || 'all');
    activeHomeFilter = nextFilter;
    document.querySelectorAll('[data-homefilter]').forEach((c) => {
      const isAct = c.dataset.homefilter === activeHomeFilter;
      c.classList.toggle('active', isAct);
      c.setAttribute('aria-selected', isAct ? 'true' : 'false');
    });
    const catMeta = SANDIFY_CATEGORIES.find((c) => c.id === activeHomeFilter);
    if ($('activeCategoryPill')) {
      const filterGrid = publicConfig.filterBrowseGridCategories !== false;
      $('activeCategoryPill').textContent = catMeta
        ? `${catMeta.label} Selected`
        : (filterGrid ? `${getVisibleHomeCategoriesList().length} Main Categories` : 'All Categories');
    }
    renderBrowseCategoriesGrid();
    if (catMeta) {
      boostLanguageTaste(catMeta.id, 3);
      loadDynamicHomeFeed(catMeta.id);
    } else {
      renderAllHomeShelves();
    }
  }

  const GITHUB_RELEASES_API = 'https://api.github.com/repos/Sandip2312/sandify/releases?per_page=8';
  let githubReleasesState = { loaded: false, loading: false, error: '', latest: null, history: [] };

  async function fetchVerifiedGithubReleases(force = false) {
    if (githubReleasesState.loading) return githubReleasesState;
    if (githubReleasesState.loaded && !force) return githubReleasesState;
    if (!navigator.onLine) {
      githubReleasesState.error = 'You are offline. Connect to the internet to verify the latest GitHub release.';
      return githubReleasesState;
    }
    githubReleasesState.loading = true;
    githubReleasesState.error = '';
    try {
      const fetcher = (Sec && typeof Sec.resilientFetch === 'function') ? Sec.resilientFetch : fetch;
      const res = await fetcher(GITHUB_RELEASES_API, {
        headers: { Accept: 'application/vnd.github+json' }
      }, { retries: 1, timeoutMs: 10000 });
      if (!res.ok) throw new Error(`GitHub Releases API returned HTTP ${res.status}`);
      const rawList = await res.json();
      const parsed = (Array.isArray(rawList) ? rawList : [])
        .map((r) => (Sec && typeof Sec.parseGithubReleaseMeta === 'function' ? Sec.parseGithubReleaseMeta(r) : null))
        .filter((r) => r && r.tag);

      const withApk = parsed.filter((r) => r.downloadUrl);
      githubReleasesState.latest = withApk[0] || parsed[0] || null;
      githubReleasesState.history = parsed.slice(0, 6);
      githubReleasesState.loaded = true;

      if (githubReleasesState.latest) {
        const lat = githubReleasesState.latest;
        if ($('apkVersionBadge') && lat.tag) $('apkVersionBadge').textContent = lat.tag;
        if ($('apkSizeValue') && lat.sizeLabel) $('apkSizeValue').textContent = lat.sizeLabel;
      }
    } catch (err) {
      githubReleasesState.error = Sec.cleanUserInputText(err && err.message ? err.message : 'Unable to fetch GitHub release data right now.', 140);
    } finally {
      githubReleasesState.loading = false;
    }
    return githubReleasesState;
  }

  function renderApkReleaseModalData() {
    const lat = githubReleasesState.latest;
    const noticeEl = $('relSourceNotice');
    if (noticeEl) {
      if (lat) {
        noticeEl.textContent = `Verified directly from GitHub Releases (${lat.assetName || 'APK'} • ${lat.tag}).`;
      } else if (githubReleasesState.error) {
        noticeEl.textContent = `Could not reach GitHub Releases (${githubReleasesState.error}). Showing verified server metadata where available.`;
      } else {
        noticeEl.textContent = 'Checking verified release details from GitHub Releases...';
      }
    }

    const ver = (lat && lat.tag) || (publicConfig.appVersion && publicConfig.appVersion !== 'v6.0.0' ? publicConfig.appVersion : 'Not available');
    const rDate = (lat && lat.releaseDate) || publicConfig.apkReleaseDate || 'Not published';
    const rSize = (lat && lat.sizeLabel) || (publicConfig.apkSize && publicConfig.apkSize !== '12 MB' ? publicConfig.apkSize : 'Unavailable');
    const rMin = publicConfig.apkMinAndroid || 'Android 7.0 (API 24)+';

    if ($('relVersionVal')) $('relVersionVal').textContent = ver;
    if ($('relDateVal')) $('relDateVal').textContent = rDate;
    if ($('relSizeVal')) $('relSizeVal').textContent = rSize;
    if ($('relMinAndroidVal')) $('relMinAndroidVal').textContent = rMin;
    if ($('btnApkRelGithubLink') && lat && lat.htmlUrl) $('btnApkRelGithubLink').href = lat.htmlUrl;

    const chEl = $('relChangelogVal');
    if (chEl) {
      chEl.textContent = '';
      if (lat && lat.whatsNew && lat.whatsNew.length) {
        const ul = document.createElement('ul');
        ul.className = 'sp-upd-list';
        lat.whatsNew.forEach((line) => {
          const li = document.createElement('li');
          li.textContent = line;
          ul.appendChild(li);
        });
        chEl.appendChild(ul);
      } else if (publicConfig.apkChangelog) {
        chEl.textContent = publicConfig.apkChangelog;
      } else {
        chEl.textContent = 'Release notes not published for this build yet.';
      }
    }

    let verifiedSha = '';
    let shaBadgeText = 'Not Published';
    if (lat && lat.sha256) {
      verifiedSha = lat.sha256;
      shaBadgeText = lat.shaSource === 'github_digest' ? 'Verified GitHub Digest' : 'Published in Release';
    } else if (publicConfig.apkSha256 && (!lat || !lat.tag || publicConfig.appVersion === lat.tag)) {
      verifiedSha = publicConfig.apkSha256;
      shaBadgeText = 'Admin Published';
    }
    if ($('relShaStatusBadge')) $('relShaStatusBadge').textContent = shaBadgeText;
    if ($('relSha256Val')) {
      $('relSha256Val').textContent = verifiedSha || 'SHA-256 checksum not published for this release.';
    }

    const histEl = $('relHistoryList');
    if (histEl) {
      histEl.textContent = '';
      if (githubReleasesState.history.length) {
        githubReleasesState.history.forEach((item) => {
          const row = document.createElement('div');
          row.className = 'sp-rel-hist-row';
          const top = document.createElement('div');
          top.className = 'sp-rel-hist-top';
          const tagSpan = document.createElement('strong');
          tagSpan.textContent = item.tag || item.title;
          const metaSpan = document.createElement('span');
          metaSpan.className = 'sp-rel-hist-meta';
          metaSpan.textContent = [item.releaseDate || 'Date N/A', item.sizeLabel || 'Size N/A', item.sha256 ? 'SHA-256 Verified' : 'No SHA-256'].join(' • ');
          top.append(tagSpan, metaSpan);
          row.appendChild(top);
          if (item.whatsNew && item.whatsNew[0]) {
            const note = document.createElement('div');
            note.className = 'sp-rel-hist-note';
            note.textContent = item.whatsNew[0];
            row.appendChild(note);
          }
          histEl.appendChild(row);
        });
      } else {
        histEl.textContent = githubReleasesState.error
          ? 'Release history unavailable while offline or GitHub API is unreachable.'
          : 'No published releases found yet.';
      }
    }
  }

  function openApkReleaseModal() {
    if ($('relDownloadProgress')) $('relDownloadProgress').classList.add('hidden');
    if ($('apkReleaseModal')) {
      $('apkReleaseModal').classList.remove('hidden');
      pushBrowserNavEntry('modal-apkrel');
      syncNativeBackAvailability();
    }
    renderApkReleaseModalData();
    fetchVerifiedGithubReleases(false).then(() => renderApkReleaseModalData());
  }

  function renderTrackCarousel(container, tracks) {
    if (!container) return;
    container.textContent = '';
    if (!tracks || !tracks.length) {
      if (homeFeedState === 'loading') {
        renderCarouselSkeletons(container, 5);
        return;
      }
      if (!navigator.onLine) {
        container.appendChild(createEmptyStateCard(
          'You are offline',
          'Connect to the internet to load fresh songs, or listen to your saved offline & local tracks.',
          'Open Downloads',
          () => switchView('offline')
        ));
        return;
      }
      container.appendChild(createEmptyStateCard(
        homeFeedState === 'error' ? 'Unable to load tracks right now' : 'No songs available in this section yet',
        'Please check your connection or retry loading the catalog.',
        'Retry',
        () => loadDynamicHomeFeed()
      ));
      return;
    }
    tracks.forEach((t, idx) => container.appendChild(createTrackCarouselCard(t, idx, tracks, 'Sandify Home')));
  }

  function renderRecentsShelf() {
    const hist = readLocalJson(LS_HISTORY, []);
    const sec = $('sectionRecents');
    const shelf = $('shelfRecents');
    if (!hist.length) { sec.classList.add('hidden'); return; }
    sec.classList.remove('hidden');
    shelf.textContent = '';
    const recentBatch = hist.slice(0, 12).map(sanitizeTrack);
    recentBatch.forEach((t, idx) => shelf.appendChild(createTrackCarouselCard(t, idx, recentBatch, 'Recents')));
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
        if (track.source === 'local') {
          showToast('Local device files are already stored on your device!');
          return;
        }
        if (track.youtubeId || track.source === 'youtube') {
          showToast('YouTube videos cannot be downloaded offline per YouTube Terms.');
          return;
        }
        if (track.source === 'spotify' && !track.audioUrl) {
          showToast('Spotify tracks cannot be downloaded. Use Open in Spotify or save permitted audio tracks.');
          return;
        }
        const safeAudio = Sec.safeUrl(track.audioUrl || '', ALLOWED_AUDIO_HOSTS);
        if (!safeAudio) throw new Error('Offline download is only supported for permitted direct audio tracks.');
        const fetchUrl = `${API_BASE}/api/audio-proxy?url=${encodeURIComponent(safeAudio)}`;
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

    const isCompactMob = window.innerWidth <= 520;
    if (member) {
      const first = Sec.cleanUserInputText(member.name || 'Member', 16).split(' ')[0];
      chip.textContent = isCompactMob ? first : `${first} • Free`;
      chip.classList.add('unlocked');
      loginTop.textContent = 'Account';
      if (loginMobLib) loginMobLib.textContent = `${first} (Free)`;
      heroBtn.classList.add('hidden');
      delBtn.classList.remove('hidden');
      if ($('dpdpPrivacyBar')) $('dpdpPrivacyBar').classList.add('hidden');
      if (importGate) importGate.classList.add('hidden');
      updateDeviceBadgeUi();
      updateHeroGreeting();
      updateProfileStatsUi();
      return;
    }

    const left = Math.max(0, GUEST_DAILY_LIMIT_SEC - getEffectiveGuestUsedSec());
    chip.classList.remove('unlocked');
    chip.textContent = left > 0 ? `${formatTime(left)}` : (isCompactMob ? 'Locked' : '0:00 Locked');
    loginTop.textContent = isCompactMob ? 'Login' : 'Login / Sign Up';
    if (loginMobLib) loginMobLib.textContent = 'Login / Sign Up';
    heroBtn.classList.remove('hidden');
    delBtn.classList.add('hidden');
    if ($('dpdpPrivacyBar')) $('dpdpPrivacyBar').classList.remove('hidden');
    if (importGate) importGate.classList.remove('hidden');
    updateDeviceBadgeUi();
    updateHeroGreeting();
    updateProfileStatsUi();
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
    const playingDirect = Boolean((audio && !audio.paused && !audio.ended && audio.currentSrc) || (activeNativeMedia3 && nativeMedia3Playing));
    const playingYt = Boolean(activeYtEmbedPlaying && !userPausedAudio && document.visibilityState === 'visible');
    if (!playingDirect && !playingYt) return;
    const nextLocal = getEffectiveGuestUsedSec() + 1;
    saveLocalGuestSecToday(nextLocal);
    unsyncedDeltaSec += 1;
    updateMemberUi();
    if (unsyncedDeltaSec >= 15 || nextLocal >= GUEST_DAILY_LIMIT_SEC) syncGuestDeviceWithServer();
    if (nextLocal >= GUEST_DAILY_LIMIT_SEC) {
      serverDeviceLocked = true;
      if (audio) audio.pause();
      stopNativeMedia3IfActive();
      closeYouTubeAudioDock();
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

  let pendingSignupChallengeId = '';
  let pendingSignupPayload = null;
  let pendingLoginChallengeId = '';
  let pendingLoginEmail = '';

  function resetSignupOtpUi() {
    pendingSignupChallengeId = '';
    pendingSignupPayload = null;
    $('signupOtpForm').classList.add('hidden');
    $('directSignupForm').classList.remove('hidden');
    if (!inAndroidApk && $('googleCompleteForm').classList.contains('hidden')) {
      $('googleStepBox').classList.remove('hidden');
    }
    $('sOtpInput').value = '';
  }

  function resetLoginOtpUi(mode = 'password') {
    if (mode !== 'verify') pendingLoginChallengeId = '';
    $('directLoginForm').classList.toggle('hidden', mode !== 'password');
    $('emailOtpLoginForm').classList.toggle('hidden', mode !== 'email');
    $('emailOtpVerifyForm').classList.toggle('hidden', mode !== 'verify');
    if (mode !== 'verify') $('lOtpCodeInput').value = '';
  }

  function switchAuthTab(tabName) {
    const isLogin = tabName === 'login';
    $('tabSignupBtn').classList.toggle('active', !isLogin);
    $('tabLoginBtn').classList.toggle('active', isLogin);
    $('authTabSignup').classList.toggle('hidden', isLogin);
    $('authTabLogin').classList.toggle('hidden', !isLogin);
    resetSignupOtpUi();
    resetLoginOtpUi('password');
    setAuthStatus('');
  }

  function openAuthModal(customSub, defaultTab = 'signup') {
    const member = getMember();
    setAuthStatus('');
    updateDeviceBadgeUi();
    updateProfileStatsUi();
    if (member) {
      $('authModalTitle').textContent = 'My Sandify Account';
      $('accountLoggedInBox').classList.remove('hidden');
      $('authGuestContainer').classList.add('hidden');
      $('accountProfileSummary').textContent = `${member.name} (${member.email}) • Lifetime Free Active`;
      $('authModal').classList.remove('hidden'); pushBrowserNavEntry('modal-auth'); syncNativeBackAvailability();
      return;
    }
    $('authModalTitle').textContent = 'Login / Create Free Sandify ID';
    $('accountLoggedInBox').classList.add('hidden');
    $('authGuestContainer').classList.remove('hidden');
    if (customSub) $('authModalSub').textContent = customSub;
    switchAuthTab(defaultTab);
    $('authModal').classList.remove('hidden'); pushBrowserNavEntry('modal-auth'); syncNativeBackAvailability();
    if (!inAndroidApk) initGoogleSignInButton();
  }

  function closeAuthModal() {
    resetSignupOtpUi();
    resetLoginOtpUi('password');
    $('authModal').classList.add('hidden');
  }

  async function sendSignupOtpRequest(payload) {
    $('btnDirectSignup').disabled = true;
    $('btnResendSignupOtp').disabled = true;
    setAuthStatus('Sending 6-digit verification OTP to your email...');
    try {
      const res = await fetch(`${API_BASE}/api/auth/request-signup-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok || !data.challengeId) throw new Error(data.error || 'Could not send OTP.');
      pendingSignupChallengeId = data.challengeId;
      pendingSignupPayload = payload;
      $('googleStepBox').classList.add('hidden');
      $('directSignupForm').classList.add('hidden');
      $('signupOtpForm').classList.remove('hidden');
      $('signupOtpBadge').textContent = `6-digit OTP sent to ${data.email} (valid 10 min)`;
      $('sOtpInput').value = '';
      $('sOtpInput').focus();
      setAuthStatus('Check your Email inbox (or Spam folder) and enter the 6-digit OTP.', 'success');
    } catch (err) {
      setAuthStatus(err.message || 'Could not send verification OTP.', 'error');
    } finally {
      $('btnDirectSignup').disabled = false;
      $('btnResendSignupOtp').disabled = false;
    }
  }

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
      await sendSignupOtpRequest({ name, mobile, email, password, dpdpConsent: true, deviceId, deviceType });
    });
  }

  async function handleVerifySignupOtp(e) {
    e.preventDefault();
    const otp = Sec.cleanUserInputText($('sOtpInput').value, 6).replace(/\D/g, '');
    if (!pendingSignupChallengeId || !/^[0-9]{6}$/.test(otp)) {
      setAuthStatus('Please enter the 6-digit OTP sent to your email.', 'error');
      return;
    }
    await Sec.locks.run('verify-signup-otp', async () => {
      $('btnVerifySignupOtp').disabled = true;
      setAuthStatus('Verifying Email OTP...');
      try {
        const res = await fetch(`${API_BASE}/api/auth/verify-signup-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ challengeId: pendingSignupChallengeId, otp })
        });
        const data = await res.json();
        if (!res.ok || !data.userToken) throw new Error(data.error || 'OTP verification failed.');
        completeLocalUnlock(data.user, data.userToken);
        if (Number.isFinite(Number(data.totalUsers))) $('liveUsersCount').textContent = Math.floor(Number(data.totalUsers)).toLocaleString('en-IN');
        $('sPasswordInput').value = '';
        resetSignupOtpUi();
        setAuthStatus('Email Verified! Lifetime Free access unlocked.', 'success');
        showToast('Email Verified — Sandify Lifetime Free & Spotify Import Unlocked!');
        setTimeout(closeAuthModal, 800);
      } catch (err) {
        setAuthStatus(err.message || 'OTP verification failed.', 'error');
      } finally {
        $('btnVerifySignupOtp').disabled = false;
      }
    });
  }

  async function handleResendSignupOtp() {
    if (!pendingSignupPayload) { resetSignupOtpUi(); return; }
    await Sec.locks.run('resend-signup-otp', async () => {
      await sendSignupOtpRequest(pendingSignupPayload);
    });
  }

  async function sendLoginOtpRequest(email) {
    $('btnSendLoginOtp').disabled = true;
    $('btnResendLoginOtp').disabled = true;
    setAuthStatus('Sending 6-digit login OTP to your email...');
    try {
      const res = await fetch(`${API_BASE}/api/auth/request-login-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, deviceId, deviceType })
      });
      const data = await res.json();
      if (!res.ok || !data.challengeId) throw new Error(data.error || 'Could not send login OTP.');
      pendingLoginChallengeId = data.challengeId;
      pendingLoginEmail = data.email;
      resetLoginOtpUi('verify');
      $('loginOtpBadge').textContent = `6-digit login OTP sent to ${data.email} (valid 10 min)`;
      $('lOtpCodeInput').value = '';
      $('lOtpCodeInput').focus();
      setAuthStatus('Check your Email inbox (or Spam folder) and enter the 6-digit OTP.', 'success');
    } catch (err) {
      setAuthStatus(err.message || 'Could not send login OTP.', 'error');
    } finally {
      $('btnSendLoginOtp').disabled = false;
      $('btnResendLoginOtp').disabled = false;
    }
  }

  async function handleRequestLoginOtp(e) {
    e.preventDefault();
    const email = Sec.isValidEmail($('lOtpEmailInput').value);
    if (!email) { setAuthStatus('Please enter a valid registered email address.', 'error'); return; }
    await Sec.locks.run('request-login-otp', async () => {
      await sendLoginOtpRequest(email);
    });
  }

  async function handleVerifyLoginOtp(e) {
    e.preventDefault();
    const otp = Sec.cleanUserInputText($('lOtpCodeInput').value, 6).replace(/\D/g, '');
    if (!pendingLoginChallengeId || !/^[0-9]{6}$/.test(otp)) {
      setAuthStatus('Please enter the 6-digit OTP sent to your email.', 'error');
      return;
    }
    await Sec.locks.run('verify-login-otp', async () => {
      $('btnVerifyLoginOtp').disabled = true;
      setAuthStatus('Verifying Login OTP...');
      try {
        const res = await fetch(`${API_BASE}/api/auth/verify-login-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ challengeId: pendingLoginChallengeId, otp })
        });
        const data = await res.json();
        if (!res.ok || !data.userToken) throw new Error(data.error || 'OTP login failed.');
        completeLocalUnlock(data.user, data.userToken);
        resetLoginOtpUi('password');
        setAuthStatus('Login Successful! Lifetime Free Active.', 'success');
        showToast(`Welcome back, ${data.user.name}!`);
        setTimeout(closeAuthModal, 700);
      } catch (err) {
        setAuthStatus(err.message || 'OTP login failed.', 'error');
      } finally {
        $('btnVerifyLoginOtp').disabled = false;
      }
    });
  }

  async function handleResendLoginOtp() {
    if (!pendingLoginEmail) { resetLoginOtpUi('email'); return; }
    await Sec.locks.run('resend-login-otp', async () => {
      await sendLoginOtpRequest(pendingLoginEmail);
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


  // Compliant YouTube IFrame command helper (foreground user controls only)
  function sendYtIframeCommand(funcName) {
    const frame = $('ytEmbedFrame');
    if (!frame || !frame.contentWindow) return;
    try {
      frame.contentWindow.postMessage(JSON.stringify({ event: 'command', func: funcName, args: '' }), '*');
    } catch { /* ignore */ }
  }

  // Local Device Audio Player (100% legal background playback, EQ, offline & lock-screen ready!)
  function handleLocalFilesSelected(e) {
    const files = Array.from((e.target && e.target.files) || []);
    if (!files.length) return;
    const added = [];
    files.forEach((file, idx) => {
      if (!file.type.startsWith('audio/') && !/\.(mp3|m4a|wav|ogg|aac|flac)$/i.test(file.name)) return;
      const objUrl = URL.createObjectURL(file);
      const cleanName = Sec.cleanUserInputText(file.name.replace(/\.[^.]+$/, ''), 110) || `Device Track ${idx + 1}`;
      const extMatch = String(file.name || '').match(/\.([a-zA-Z0-9]{2,6})$/);
      const actualFormat = extMatch ? extMatch[1].toUpperCase() : '';
      added.push({
        id: `local_${Date.now()}_${idx}`,
        title: cleanName,
        artist: 'Device Audio',
        cover: '/icons/icon-192.png',
        audioUrl: objUrl,
        youtubeId: '',
        audioFormat: actualFormat,
        mimeType: file.type || '',
        sourcePlatform: 'local',
        source: 'local'
      });
    });
    if (!added.length) {
      showToast('Please select valid audio files (.mp3, .m4a, .wav, .ogg, .flac).');
      e.target.value = '';
      return;
    }
    localSessionTracks = added.concat(localSessionTracks);
    renderLocalFilesList();
    showToast(`Loaded ${added.length} local audio file(s) for background playback!`);
    playFromQueue(localSessionTracks, 0, true, 'Local Device Audio', true);
    e.target.value = '';
  }

  function renderLocalFilesList() {
    const sec = $('localFilesSection');
    const host = $('localFilesTrackList');
    if (!sec || !host) return;
    sec.classList.toggle('hidden', !localSessionTracks.length);
    if (localSessionTracks.length) {
      renderTrackRowsInto(host, localSessionTracks, true, false, 100);
    }
  }

  let playRequestSeq = 0;
  let consecutiveAutoErrors = 0;
  let lastAutoAdvanceMs = 0;

  function setSafeCoverImg(imgEl, rawUrl, fallbackUrl = '/icons/icon-512.png') {
    if (!imgEl) return;
    imgEl.dataset.fallbackStep = '0';
    imgEl.src = getSafeVisualUrl(rawUrl) || fallbackUrl;
  }

  function attachCoverErrorFallback(imgEl, fallbackUrl = '/icons/icon-512.png') {
    if (!imgEl || imgEl.dataset.errWired) return;
    imgEl.dataset.errWired = '1';
    imgEl.addEventListener('error', () => {
      const step = Number(imgEl.dataset.fallbackStep || 0);
      if (step === 0 && imgEl.src && imgEl.src.includes('500x500')) {
        imgEl.dataset.fallbackStep = '1';
        imgEl.src = imgEl.src.replace('500x500', '150x150');
        return;
      }
      if (step < 2) {
        imgEl.dataset.fallbackStep = '2';
        imgEl.src = fallbackUrl;
      }
    });
  }

  function updateNowPlayingVisuals(track) {
    if (!track) return;
    $('playerTitle').textContent = track.title;
    $('playerArtist').textContent = track.artist;
    setSafeCoverImg($('playerCover'), track.cover, '/icons/icon-192.png');
    $('sheetTitle').textContent = track.title;
    $('sheetArtist').textContent = track.artist;
    setSafeCoverImg($('sheetCover'), track.cover, '/icons/icon-512.png');
    if ($('sheetContextLabel')) $('sheetContextLabel').textContent = playingContextLabel;
    $('sheetQueueLabel').textContent = playingContextName;
    applyNowPlayingTheme(track);
    loadAboutArtistCard(track);
    updateAudioQualityBadge(track);
    persistQueueSnapshot();
    try { window.dispatchEvent(new CustomEvent('sandify:nowplaying', { detail: { track, contextName: playingContextName } })); } catch { /* ignore */ }
  }

  function updateAudioQualityBadge(track) {
    const box = $('sheetAudioQualityBox');
    const txt = $('sheetAudioQualityText');
    if (!box || !txt) return;
    const eng = getEngine();
    const qInfo = (eng && typeof eng.getActualAudioQuality === 'function') ? eng.getActualAudioQuality(track) : null;
    if (qInfo && qInfo.summary) {
      txt.textContent = qInfo.summary;
      box.classList.remove('hidden');
    } else {
      txt.textContent = '';
      box.classList.add('hidden');
    }
  }

  const SS_QUEUE_SNAPSHOT = 'sandify_queue_state_v1';
  function persistQueueSnapshot() {
    try {
      if (!Array.isArray(currentQueue) || !currentQueue.length) { sessionStorage.removeItem(SS_QUEUE_SNAPSHOT); return; }
      const compact = currentQueue.slice(0, 80).map((t) => sanitizeTrack(t));
      sessionStorage.setItem(SS_QUEUE_SNAPSHOT, JSON.stringify({
        queue: compact,
        currentIndex: Math.max(0, Math.min(compact.length - 1, currentIndex)),
        isPlaylistMode: Boolean(isQueuePlaylistMode),
        contextName: String(playingContextName || '').slice(0, 80)
      }));
    } catch { /* ignore */ }
  }

  async function playFromQueue(tracks, index, isPlaylistMode, contextTitle = '', autoOpenSheet = false, sourcePlaylistId = '', fromAutoAdvance = false, startAtSec = 0) {
    const mySeq = ++playRequestSeq;
    if (!tracks[index]) return { ok: false, track: null, reason: 'Track not found in queue.' };
    if (!isLifetimeUnlocked()) {
      await syncGuestDeviceWithServer(0);
      if (!checkGuestCanPlay(true)) return { ok: false, track: null, reason: 'Daily 30-minute guest limit reached.' };
    }

    ensureWebAudioBooster();
    isQueuePlaylistMode = Boolean(isPlaylistMode);
    if (sourcePlaylistId) playingPlaylistId = sourcePlaylistId;
    else if (!isQueuePlaylistMode) playingPlaylistId = '';
    currentQueue = tracks.slice();
    currentIndex = index;
    const track = currentQueue[index];
    currentTrack = track;
    markTrackPlayedInSession(track.id);
    restoredTrackPendingLoad = false;
    pendingRestoreSeekSec = Math.max(0, Number(startAtSec) || 0);

    if (contextTitle && !String(contextTitle).startsWith('AI Mood DJ') && contextTitle !== 'Related Songs') {
      activeAiMoodLock = null;
      if (activeDjMode.enabled) {
        activeDjMode = { enabled: false, crossfadeSec: 0, jumpToHookSec: 0, clipDurationSec: 0, languages: [] };
      }
    }
    djHookJumpedTrackId = '';
    djClipTriggerTrackId = '';
    if (contextTitle) {
      playingContextLabel = String(contextTitle).startsWith('AI Mood DJ')
        ? 'Playing from AI Mood DJ'
        : (isQueuePlaylistMode ? 'Playing from Playlist' : 'Playing from Sandify');
      playingContextName = contextTitle;
    } else if (!isQueuePlaylistMode) {
      playingContextLabel = 'Playing from Smart Radio';
      playingContextName = track.artist || 'Sandify Radio';
    }
    updateNowPlayingVisuals(track);
    if (autoOpenSheet && (window.innerWidth <= 900 || inAndroidApk)) {
      openNowPlayingSheet();
    }

    const audio = $('audioEngine');
    if (activeBlobUrl) { URL.revokeObjectURL(activeBlobUrl); activeBlobUrl = null; }

    let playableSrc = '';
    let nativePlayableUri = '';

    // 1. User Local Device Audio (content:// or blob:) — works 100% even in Airplane Mode!
    if (track.source === 'local') {
      if (track.audioUrl && (track.audioUrl.startsWith('content://') || track.audioUrl.startsWith('file://'))) {
        nativePlayableUri = track.audioUrl;
        playableSrc = track.audioUrl;
        $('playerArtist').textContent = `${track.artist} • Local File`;
      } else if (track.audioUrl && track.audioUrl.startsWith('blob:')) {
        playableSrc = track.audioUrl;
        $('playerArtist').textContent = `${track.artist} • Local File`;
      } else {
        showToast('Please re-select this device file from Downloads after restart.');
        switchView('offline');
        return;
      }
    }

    // 2. Permitted Offline Downloaded Track (IndexedDB -> Native file:// cache for Media3 Notification!)
    if (!playableSrc) {
      try {
        const offRec = await OffDB.getOfflineTrack(track.id);
        if (offRec && offRec.audioBlob) {
          if (hasNativeMedia3Bridge()) {
            const cachedFileUri = await ensureOfflineBlobNativeUri(track.id, offRec.audioBlob);
            if (cachedFileUri) nativePlayableUri = cachedFileUri;
          }
          activeBlobUrl = URL.createObjectURL(offRec.audioBlob);
          playableSrc = nativePlayableUri || activeBlobUrl;
          $('playerArtist').textContent = `${track.artist} • Offline`;
        }
      } catch { /* ignore */ }
    }

    // 3. Online Licensed Direct Stream or Official Visible YouTube Player
    if (!playableSrc) {
      if (!navigator.onLine) {
        $('playerArtist').textContent = `${track.artist} • Not saved offline`;
        showToast('You are offline. Play Offline Downloads or Local Files.');
        return { ok: false, track, reason: 'You are currently offline.' };
      }
      const isYouTubeTrack = !isAmazonStoreMode && Boolean(
        track.youtubeId && /^[a-zA-Z0-9_-]{11}$/.test(track.youtubeId) &&
        (track.sourcePlatform === 'youtube' || track.sourcePlatform === 'youtube_music' || track.source === 'youtube' || !track.audioUrl)
      );
      let streamUrl = isYouTubeTrack ? '' : track.audioUrl;
      if (!streamUrl && !isYouTubeTrack && !isAmazonStoreMode) {
        $('playerArtist').textContent = `${track.artist} • Matching audio...`;
        streamUrl = await resolveTrackAudioIfNeeded(track);
      }
      const verifiedDirect = Sec.safeUrl(streamUrl, getActiveAllowedAudioHosts());
      if (!verifiedDirect) {
        if (!isAmazonStoreMode && track.youtubeId && /^[a-zA-Z0-9_-]{11}$/.test(track.youtubeId)) {
          // Compliant official visible YouTube IFrame Player (foreground playback, branding & controls preserved)
          stopNativeMedia3IfActive();
          if (!audio.paused) audio.pause();
          audio.removeAttribute('src');
          if ($('sheetArtist')) $('sheetArtist').textContent = track.artist;
          openYouTubeAudioDock(track);
          saveToHistory(track);
          recordPlayForTasteAndAutoPlaylist(track);
          updatePlayerButtons();
          if ((!isQueuePlaylistMode || currentQueue.length <= 2) && currentQueue.length - currentIndex <= 2) refillTasteBasedAutoQueue(track);
          return { ok: true, track, source: 'youtube' };
        }
        $('playerArtist').textContent = track.spotifyUrl ? `${track.artist} • Open in Spotify` : `${track.artist} • Stream unavailable`;
        showToast(track.spotifyUrl ? 'Tap "Spotify" badge to open this track directly in Spotify.' : 'Playable audio unavailable for this track.');
        return { ok: false, track, reason: 'Playable audio stream unavailable for this track.' };
      }
      playableSrc = (isAmazonStoreMode && verifiedDirect.includes('audius.co')) ? verifiedDirect : `${API_BASE}/api/audio-proxy?url=${encodeURIComponent(verifiedDirect)}`;
      nativePlayableUri = playableSrc;
      $('playerArtist').textContent = track.artist;
    }

    closeYouTubeAudioDock();
    clearPlaybackError();
    userPausedAudio = false;
    preloadedNextTrackId = '';
    const eng = getEngine();
    if (eng) eng.resetTrackEnvelope(track.id);

    // Phase 9 Unified Native Android Media3 Background Service & SANDIFY Notification Player!
    // Handles: Licensed Direct HTTPS + Local content:// Audio + Offline file:// Audio!
    const isNativeSupportedUri = Boolean(
      nativePlayableUri && (
        nativePlayableUri.startsWith('https://') ||
        nativePlayableUri.startsWith('content://') ||
        nativePlayableUri.startsWith('file://')
      )
    );
    const canUseNativeMedia3 = Boolean(
      hasNativeMedia3Bridge() &&
      isNativeSupportedUri
    );

    if (canUseNativeMedia3) {
      if (!audio.paused) audio.pause();
      audio.removeAttribute('src');
      activeNativeMedia3 = true;
      nativeMedia3Playing = true;
      nativeMedia3PosSec = 0;
      nativeMedia3DurSec = 0;
      try {
        if (typeof window.SandifyAndroid.setNativeAudioFx === 'function') {
          window.SandifyAndroid.setNativeAudioFx(boostVolumePct, bassBoostEnabled);
        } else {
          window.SandifyAndroid.setNativeVolume(Math.max(0, Math.min(1, boostVolumePct / 100)));
        }
        if (typeof window.SandifyAndroid.playNativeQueue === 'function') {
          const nativeQueueItems = [];
          let nativeStartIdx = 0;
          const maxAhead = Math.min(currentQueue.length, currentIndex + 25);
          for (let qi = Math.max(0, currentIndex - 5); qi < maxAhead; qi++) {
            const qt = currentQueue[qi];
            if (!qt) continue;
            let qUri = '';
            if (qt.id === track.id) {
              qUri = nativePlayableUri;
            } else if (qt.source === 'local' && qt.audioUrl && (qt.audioUrl.startsWith('content://') || qt.audioUrl.startsWith('file://'))) {
              qUri = qt.audioUrl;
            } else if (qt.audioUrl && Sec.safeUrl(qt.audioUrl, ALLOWED_AUDIO_HOSTS)) {
              qUri = `${API_BASE}/api/audio-proxy?url=${encodeURIComponent(Sec.safeUrl(qt.audioUrl, ALLOWED_AUDIO_HOSTS))}`;
            } else if (typeof window.SandifyAndroid.getCachedOfflineUri === 'function') {
              const cachedOff = window.SandifyAndroid.getCachedOfflineUri(qt.id);
              if (cachedOff && cachedOff.startsWith('file://')) qUri = cachedOff;
            }
            if (!qUri) continue;
            if (qi === currentIndex) nativeStartIdx = nativeQueueItems.length;
            nativeQueueItems.push({
              id: qt.id,
              url: qUri,
              title: qt.title,
              artist: qt.artist,
              album: qt.album || '',
              artworkUri: qt.artworkUri || '',
              cover: qt.cover || ''
            });
          }
          const safeNativeRepeat = (nativeQueueItems.length <= 1 && repeatMode === 'all') ? 'off' : repeatMode;
          const resumeMs = Math.max(0, Math.floor((pendingRestoreSeekSec || 0) * 1000));
          pendingRestoreSeekSec = 0;
          if (typeof window.SandifyAndroid.playNativeQueueAt === 'function') {
            window.SandifyAndroid.playNativeQueueAt(JSON.stringify(nativeQueueItems), nativeStartIdx, safeNativeRepeat, isShuffle, resumeMs);
          } else {
            window.SandifyAndroid.playNativeQueue(JSON.stringify(nativeQueueItems), nativeStartIdx, safeNativeRepeat, isShuffle);
          }
          if (eng && typeof window.SandifyAndroid.setNativeEqGains === 'function') {
            try { window.SandifyAndroid.setNativeEqGains(JSON.stringify(eng.state.eqGains)); } catch { /* ignore */ }
          }
          setTimeout(() => {
            if (activeNativeMedia3 && window.SandifyAndroid && typeof window.SandifyAndroid.setNativeAudioFx === 'function') {
              try { window.SandifyAndroid.setNativeAudioFx(boostVolumePct, bassBoostEnabled); } catch { /* ignore */ }
            }
          }, 450);
        } else {
          window.SandifyAndroid.playNativeTrack(nativePlayableUri, track.title, track.artist, track.artworkUri || track.cover);
        }
      } catch {
        activeNativeMedia3 = false;
        nativeMedia3Playing = false;
      }
      if (activeNativeMedia3) {
        saveToHistory(track);
        recordPlayForTasteAndAutoPlaylist(track);
        persistLastPlaybackState(true);
        updatePlayerButtons();
        if ((!isQueuePlaylistMode || currentQueue.length <= 2) && currentQueue.length - currentIndex <= 2) refillTasteBasedAutoQueue(track);
        if (activeView === 'playlist' && currentDetailState) renderDetailTrackList(currentDetailState.tracks);
        return { ok: true, track, source: 'native_media3' };
      }
    }

    if (mySeq !== playRequestSeq) return;
    stopNativeMedia3IfActive();
    const resumeSeekTarget = pendingRestoreSeekSec;
    audio.src = playableSrc;
    audio.load();
    if (resumeSeekTarget > 1) {
      const applyExactSeek = () => {
        if (pendingRestoreSeekSec > 1 && Number.isFinite(audio.duration) && audio.duration > 2) {
          audio.currentTime = Math.min(pendingRestoreSeekSec, Math.max(0, audio.duration - 1.5));
          pendingRestoreSeekSec = 0;
        }
      };
      audio.addEventListener('loadedmetadata', applyExactSeek, { once: true });
      audio.addEventListener('canplay', applyExactSeek, { once: true });
    }
    try {
      if (eng) await eng.resumeContextIfNeeded();
      await audio.play();
      if (pendingRestoreSeekSec > 1 && Number.isFinite(audio.duration) && audio.duration > 2) {
        audio.currentTime = Math.min(pendingRestoreSeekSec, Math.max(0, audio.duration - 1.5));
        pendingRestoreSeekSec = 0;
      }
      if (mySeq !== playRequestSeq) return;
      consecutiveAutoErrors = 0;
      if (eng) {
        eng.triggerFadeInIfEnabled();
        eng.setPlaybackState('playing');
      }
    } catch (playErr) {
      if (mySeq !== playRequestSeq) return;
      if (playErr && playErr.name === 'AbortError') return;
      // Attempt 1 automatic recovery with a freshly resolved direct stream URL (handles expired CDN links)
      let recovered = false;
      if (navigator.onLine && track.source !== 'local' && !activeBlobUrl) {
        try {
          track.audioUrl = '';
          const freshUrl = await resolveTrackAudioIfNeeded(track);
          const safeFresh = Sec.safeUrl(freshUrl, ALLOWED_AUDIO_HOSTS);
          if (mySeq === playRequestSeq && safeFresh) {
            audio.src = `${API_BASE}/api/audio-proxy?url=${encodeURIComponent(safeFresh)}`;
            audio.load();
            if (eng) await eng.resumeContextIfNeeded();
            await audio.play();
            recovered = true;
            consecutiveAutoErrors = 0;
            clearPlaybackError();
          }
        } catch { /* fall through */ }
      }
      if (!recovered && mySeq === playRequestSeq) {
        if (fromAutoAdvance && consecutiveAutoErrors < 3 && currentQueue.length > 1) {
          consecutiveAutoErrors += 1;
          showToast('Skipping unavailable track...');
          setTimeout(() => playStep(1, true), 450);
          return;
        }
        const msg = playErr && playErr.name === 'NotAllowedError'
          ? 'Tap Play to start audio (browser autoplay paused).'
          : 'Audio playback interrupted. Tap Retry or skip to next track.';
        showPlaybackError(msg);
        saveToHistory(track);
        updatePlayerButtons();
        return { ok: false, track, reason: msg };
      }
    }

    saveToHistory(track);
    recordPlayForTasteAndAutoPlaylist(track);
    persistLastPlaybackState(true);
    updatePlayerButtons();
    updateMediaSession(track);

    if ((!isQueuePlaylistMode || currentQueue.length <= 2) && currentQueue.length - currentIndex <= 2) refillTasteBasedAutoQueue(track);
    if (currentQueue[currentIndex + 1] && !currentQueue[currentIndex + 1].audioUrl && navigator.onLine) {
      resolveTrackAudioIfNeeded(currentQueue[currentIndex + 1]).catch(() => {});
    }
    if (activeView === 'playlist' && currentDetailState) renderDetailTrackList(currentDetailState.tracks);
    return { ok: true, track, source: 'html5_audio' };
  }

  function playStep(delta, fromAutoEnd = false) {
    if (!currentQueue.length) return;
    // Debounce double-advance if crossfade timeout & native audio ended fire back-to-back
    if (fromAutoEnd) {
      const nowMs = Date.now();
      if (nowMs - lastAutoAdvanceMs < 900) return;
      lastAutoAdvanceMs = nowMs;
    }
    const audio = $('audioEngine');
    // Repeat ONE on natural track end
    if (fromAutoEnd && repeatMode === 'one') {
      if (activeYtEmbedPlaying) {
        sendYtIframeCommand('playVideo');
      } else if (activeNativeMedia3 && window.SandifyAndroid) {
        window.SandifyAndroid.seekNative(0);
        window.SandifyAndroid.resumeNative();
      } else if (audio && audio.src) {
        audio.currentTime = 0;
        audio.play().catch(() => {});
      }
      return;
    }

    // Endless Smart Related Auto-Next:
    // Whenever at the end of queue (whether single search song, 1-song movie soundtrack, or playlist end when Repeat:ALL is off),
    // fetch fresh same-language / same-artist related tracks so Next (⏭) and song-end ALWAYS play a new related track!
    const shouldAutoContinueRelated = Boolean(
      delta > 0 &&
      currentIndex + 1 >= currentQueue.length &&
      currentTrack &&
      navigator.onLine &&
      (!isQueuePlaylistMode || currentQueue.length <= 1 || repeatMode === 'off')
    );

    if (shouldAutoContinueRelated) {
      if (!fromAutoEnd) showToast('Loading related next song...');
      const seedId = currentTrack.id;
      refillTasteBasedAutoQueue(currentTrack).then(() => {
        let targetIdx = currentIndex + 1;
        while (targetIdx < currentQueue.length && currentQueue[targetIdx] && currentQueue[targetIdx].id === seedId) {
          targetIdx++;
        }
        if (targetIdx < currentQueue.length) {
          playFromQueue(currentQueue, targetIdx, false, 'Related Songs', false, '', fromAutoEnd);
        } else if (repeatMode === 'all' && currentQueue.length > 1) {
          playFromQueue(currentQueue, 0, isQueuePlaylistMode, '', false, '', fromAutoEnd);
        } else if (fromAutoEnd && currentQueue.length > 1) {
          playFromQueue(currentQueue, 0, isQueuePlaylistMode, '', false, '', true);
        } else if (fromAutoEnd) {
          showToast('End of queue reached.');
          updatePlayerButtons();
        } else {
          showToast('No new related song available right now.');
        }
      });
      return;
    }

    let nextIdx;
    if (isShuffle && currentQueue.length > 1) {
      let tries = 0;
      do { nextIdx = Math.floor(Math.random() * currentQueue.length); tries++; }
      while (nextIdx === currentIndex && tries < 6);
    } else {
      nextIdx = currentIndex + delta;
      if (nextIdx >= currentQueue.length) {
        if (repeatMode === 'all') {
          nextIdx = 0;
        } else if (fromAutoEnd) {
          showToast('End of queue reached.');
          updatePlayerButtons();
          return;
        } else {
          nextIdx = 0;
        }
      }
      if (nextIdx < 0) nextIdx = currentQueue.length - 1;
    }
    playFromQueue(currentQueue, nextIdx, isQueuePlaylistMode, '', false, '', fromAutoEnd);
  }

  function updatePlayerButtons() {
    const audio = $('audioEngine');
    const isPaused = activeYtEmbedPlaying ? userPausedAudio : (activeNativeMedia3 ? !nativeMedia3Playing : audio.paused);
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
    const canDownloadOffline = Boolean(
      currentTrack &&
      currentTrack.source !== 'local' &&
      currentTrack.source !== 'youtube' &&
      !currentTrack.youtubeId &&
      !(currentTrack.source === 'spotify' && !currentTrack.audioUrl)
    );
    $('btnPlayerOffline').classList.toggle('hidden', !canDownloadOffline && !isOff);
    $('btnPlayerOffline').textContent = isOff ? '\u2713' : '\u2193';
    $('btnPlayerOffline').classList.toggle('active', isOff);
    if ($('btnSheetOffline')) {
      $('btnSheetOffline').classList.toggle('hidden', !canDownloadOffline && !isOff);
      $('btnSheetOffline').textContent = isOff ? '\u2713 Saved Offline' : '\u2193 Save Offline';
      $('btnSheetOffline').classList.toggle('active', isOff);
    }
    if ($('btnRepeat')) {
      $('btnRepeat').textContent = repeatMode === 'one' ? '\u21BB1' : '\u21BB';
      $('btnRepeat').title = repeatMode === 'one' ? 'Repeat One' : repeatMode === 'all' ? 'Repeat All' : 'Repeat Off';
      $('btnRepeat').classList.toggle('active', repeatMode !== 'off');
    }
    if ($('btnSheetRepeat')) {
      $('btnSheetRepeat').textContent = repeatMode === 'one' ? '\u21BB Repeat: ONE' : repeatMode === 'all' ? '\u21BB Repeat: ALL' : '\u21BB Repeat: OFF';
      $('btnSheetRepeat').classList.toggle('active', repeatMode !== 'off');
    }
    try { window.dispatchEvent(new CustomEvent('sandify:nowplaying')); } catch { /* ignore */ }
  }

  function resolveAbsoluteArtworkUrl(rawCover) {
    const safe = getSafeVisualUrl(rawCover);
    if (safe && safe.startsWith('https://')) return safe;
    const base = window.location.origin && window.location.origin.startsWith('https://')
      ? window.location.origin
      : 'https://sandify.in';
    if (safe && safe.startsWith('/')) return `${base}${safe}`;
    return `${base}/icons/icon-512.png`;
  }

  function updateMediaSession(track) {
    if (!('mediaSession' in navigator) || !track) return;
    const audio = $('audioEngine');
    try {
      const absArt = resolveAbsoluteArtworkUrl(track.cover);
      const artType = absArt.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title || 'Sandify',
        artist: track.artist || 'Sandify Music',
        album: track.album || playingContextName || 'Sandify',
        artwork: [
          { src: absArt, sizes: '256x256', type: artType },
          { src: absArt, sizes: '512x512', type: artType }
        ]
      });
      navigator.mediaSession.playbackState = (audio && !audio.paused) ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', () => {
        userPausedAudio = false;
        if (activeYtEmbedPlaying) { sendYtIframeCommand('playVideo'); updatePlayerButtons(); return; }
        if (audio && audio.src) audio.play().catch(() => {});
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        userPausedAudio = true;
        if (activeYtEmbedPlaying) { sendYtIframeCommand('pauseVideo'); updatePlayerButtons(); return; }
        if (audio) audio.pause();
      });
      navigator.mediaSession.setActionHandler('stop', () => {
        userPausedAudio = true;
        if (audio) { audio.pause(); audio.currentTime = 0; }
        updatePlayerButtons();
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
      if (audio && Number.isFinite(audio.duration) && audio.duration > 0) {
        updateMediaSessionPosition(audio.currentTime || 0, audio.duration);
      }
    } catch { /* ignore */ }
  }

  function updateMediaSessionPosition(cur, dur) {
    if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
    if (!Number.isFinite(dur) || dur <= 0 || !Number.isFinite(cur) || cur < 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: dur,
        playbackRate: 1.0,
        position: Math.min(cur, dur)
      });
    } catch { /* ignore */ }
  }

  // ==========================================================================
  // UNIFIED MULTI-LEVEL SPA NAVIGATION STACK (Synchronized with History & Android)
  // ==========================================================================
  const navStack = [{ view: 'home', detailState: null, scrollTop: 0, key: 'home' }];
  let suppressHistoryPush = false;

  function syncNativeBackAvailability() {
    if (window.SandifyAndroid && typeof window.SandifyAndroid.setCanGoBack === 'function') {
      const hasOverlay = Boolean(
        ($('trackMenuSheet') && !$('trackMenuSheet').classList.contains('hidden')) ||
        ($('nowPlayingSheet') && !$('nowPlayingSheet').classList.contains('hidden')) ||
        ['sandifyAiOverlay', 'aiMoodModal', 'voiceSearchModal', 'apkUpdatePopupModal', 'dailyNotifModal', 'drivingModeOverlay', 'confirmActionModal', 'renamePresetModal', 'statsModal', 'sharePlaylistModal', 'artistHubModal', 'apkReleaseModal', 'addToPlModal', 'sleepTimerModal', 'creditsModal', 'codeModal', 'boostModal', 'addSongModal', 'queueModal', 'createPlModal', 'authModal'].some((id) => $(id) && !$(id).classList.contains('hidden'))
      );
      try { window.SandifyAndroid.setCanGoBack(hasOverlay || navStack.length > 1); } catch { /* ignore */ }
    }
  }

  function pushBrowserNavEntry(tag) {
    // When Native Android Back Bridge (MainActivity OnBackPressedDispatcher) is active,
    // navStack + MainActivity is the single source of truth — do NOT push duplicate #sf history entries!
    if (suppressHistoryPush || allowRealExit || hasNativeBackBridge()) return;
    try {
      guardSeq += 1;
      window.history.pushState({ sf: guardSeq, navTag: tag }, '', `${getGuardBaseUrl()}#sf=${guardSeq}`);
    } catch { /* ignore */ }
  }

  function applyViewVisibility(viewName, restoreScrollTop = 0) {
    activeView = viewName;
    ['Home', 'Search', 'Playlist', 'Library', 'Offline', 'Import'].forEach((v) => {
      const el = $('view' + v);
      if (el) el.classList.toggle('hidden', v.toLowerCase() !== viewName);
    });
    $('btnTopHome').classList.toggle('active', viewName === 'home');
    document.querySelectorAll('.sp-mnav-btn').forEach((b) => b.classList.toggle('active', b.dataset.nav === viewName));
    $('mainScroll').scrollTop = restoreScrollTop;
    if (viewName === 'library') renderLibraryAll();
    if (viewName === 'offline') { renderOfflineView(); renderLocalFilesList(); }
    if (viewName === 'import') updateMemberUi();
    if (viewName === 'search' && lastSearchQuery) {
      if ($('mobileSearchInput') && !$('mobileSearchInput').value) $('mobileSearchInput').value = lastSearchQuery;
      if ($('desktopSearchInput') && !$('desktopSearchInput').value) $('desktopSearchInput').value = lastSearchQuery;
      if ($('searchDiscoverBox') && $('searchResultsList') && $('searchResultsList').children.length > 0) {
        $('searchDiscoverBox').classList.add('hidden');
      }
    }
    syncNativeBackAvailability();
  }

  function switchView(viewName, opts = {}) {
    const targetKey = viewName === 'playlist' && opts.detailKey ? `playlist:${opts.detailKey}` : viewName;
    if (!opts.skipHistory) {
      const curTop = navStack[navStack.length - 1];
      if (curTop) curTop.scrollTop = $('mainScroll') ? $('mainScroll').scrollTop : 0;

      if (viewName === 'home') {
        // Navigating directly to Home resets stack cleanly to root (no duplicate Home entries!)
        navStack.length = 0;
        navStack.push({ view: 'home', detailState: null, scrollTop: 0, key: 'home' });
      } else if (!curTop || curTop.key !== targetKey) {
        navStack.push({
          view: viewName,
          detailState: viewName === 'playlist' && currentDetailState ? { ...currentDetailState } : null,
          scrollTop: 0,
          key: targetKey
        });
        if (navStack.length > 30) navStack.splice(1, navStack.length - 30);
        pushBrowserNavEntry(targetKey);
      }
    }
    applyViewVisibility(viewName, opts.restoreScrollTop || 0);
  }

  // --------------------------------------------------------------------------
  // 5. DETAIL VIEW, LIBRARY, SEARCH & SPOTIFY IMPORT
  // --------------------------------------------------------------------------
  function openStaticPlaylistView(spec, navOpts = {}) {
    const {
      id, type, title, desc, gradClass, glyph, isCircle, coverUrl, tracks, canDelete, playlistUrl = '',
      isDynamic = false, dynQuery = '', dynMode = 'search', dynCatId = '', dynArtistName = '',
      dynPage = 1, dynHasMore = false, dynLoading = false, dynAutoRanked = false
    } = spec;
    currentDetailState = {
      id, type, title, desc, gradClass, glyph, isCircle, coverUrl, tracks, canDelete, playlistUrl,
      isDynamic: Boolean(isDynamic), dynQuery, dynMode, dynCatId, dynArtistName,
      dynPage: Number(dynPage) || 1, dynHasMore: Boolean(dynHasMore), dynLoading: Boolean(dynLoading),
      dynAutoRanked: Boolean(dynAutoRanked)
    };
    switchView('playlist', { skipHistory: Boolean(navOpts.skipHistory), detailKey: id || title, restoreScrollTop: navOpts.restoreScrollTop || 0 });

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
    if (multiSelectActive && multiSelectScope === 'playlist') multiSelectAvailableTracks = tracks.slice();
    if ($('btnDetailArtistRadio')) $('btnDetailArtistRadio').classList.toggle('hidden', type !== 'ARTIST' && !dynArtistName);
    if ($('btnDetailSharePl')) $('btnDetailSharePl').classList.toggle('hidden', !canDelete && id !== 'liked_songs');
    const isEditablePl = isEditablePlaylistId(id);
    if ($('btnDetailRemoveMode')) {
      $('btnDetailRemoveMode').classList.toggle('hidden', !isEditablePl || !tracks.length);
      $('btnDetailRemoveMode').textContent = 'Remove Songs';
      $('btnDetailRemoveMode').classList.remove('btn-danger');
      $('btnDetailRemoveMode').classList.add('btn-secondary');
    }
    if ($('btnDetailOpenSpotify')) {
      const safeSpPl = Sec.safeUrl(currentDetailState.playlistUrl || '', ['open.spotify.com']);
      $('btnDetailOpenSpotify').classList.toggle('hidden', !safeSpPl);
      if (safeSpPl) $('btnDetailOpenSpotify').href = safeSpPl;
    }
    $('btnDetailDeletePl').classList.toggle('hidden', !canDelete);
    renderDetailTrackList(tracks);
  }

  let activeInfiniteObserver = null;
  let searchPageNum = 1;
  let searchHasMorePages = false;
  let searchLoadingMorePages = false;

  let activeInfiniteScrollEl = null;
  let activeInfiniteScrollFn = null;
  let activeWindowScrollFn = null;

  function disconnectInfiniteObserver() {
    if (activeInfiniteObserver) {
      try { activeInfiniteObserver.disconnect(); } catch { /* ignore */ }
      activeInfiniteObserver = null;
    }
    if (activeInfiniteScrollEl && activeInfiniteScrollFn) {
      try { activeInfiniteScrollEl.removeEventListener('scroll', activeInfiniteScrollFn); } catch { /* ignore */ }
      activeInfiniteScrollEl = null;
      activeInfiniteScrollFn = null;
    }
    if (activeWindowScrollFn) {
      try { window.removeEventListener('scroll', activeWindowScrollFn); } catch { /* ignore */ }
      activeWindowScrollFn = null;
    }
  }

  function appendInfiniteLoadMoreFooter(container, onLoadMore, labelText = 'Load More Songs') {
    disconnectInfiniteObserver();
    const wrap = document.createElement('div');
    wrap.className = 'sp-load-more-wrap';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-secondary';
    btn.textContent = labelText;
    const trigger = () => {
      if (btn.disabled || !wrap.isConnected) return;
      btn.disabled = true;
      btn.textContent = 'Loading more songs...';
      onLoadMore(btn, wrap);
    };
    btn.addEventListener('click', trigger);
    wrap.appendChild(btn);
    container.appendChild(wrap);

    const scrollRoot = $('mainScroll') || null;
    const mainIsScrollable = Boolean(scrollRoot && scrollRoot.scrollHeight > scrollRoot.clientHeight + 20);
    if ('IntersectionObserver' in window) {
      activeInfiniteObserver = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          trigger();
        }
      }, { root: mainIsScrollable ? scrollRoot : null, rootMargin: '900px 0px' });
      activeInfiniteObserver.observe(wrap);
    }
    // Dual-layer scroll fallback for Desktop + Mobile + Android WebView reliability
    if (scrollRoot) {
      activeInfiniteScrollEl = scrollRoot;
      activeInfiniteScrollFn = () => {
        if (btn.disabled || !wrap.isConnected) return;
        const remaining = scrollRoot.scrollHeight - (scrollRoot.scrollTop + scrollRoot.clientHeight);
        if (remaining < 900) trigger();
      };
      scrollRoot.addEventListener('scroll', activeInfiniteScrollFn, { passive: true });
    }
    activeWindowScrollFn = () => {
      if (btn.disabled || !wrap.isConnected) return;
      const rect = wrap.getBoundingClientRect();
      if (rect.top <= (window.innerHeight || 900) + 900) trigger();
    };
    window.addEventListener('scroll', activeWindowScrollFn, { passive: true });
  }

  async function fetchCollectionPageWithFallback(state, pageNum, limit = 50) {
    const qs = new URLSearchParams({
      mode: state.dynMode || 'search',
      id: state.dynCatId || '',
      name: state.dynArtistName || '',
      q: state.dynQuery || state.title || '',
      page: String(pageNum),
      limit: String(limit)
    });
    const res = await fetch(`${API_BASE}/api/collection?${qs.toString()}`);
    if (res.ok) {
      const data = await res.json();
      if (data && Array.isArray(data.tracks)) return data;
    }
    // Safe fallback to /api/search if worker hasn't been updated to v7.1.0 yet
    const fbRes = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(state.dynQuery || state.title)}&limit=${limit}&page=${pageNum}`);
    if (!fbRes.ok) throw new Error('HTTP error');
    return fbRes.json();
  }

  function formatCollectionDesc(state) {
    const count = state.tracks.length;
    const suffix = state.dynAutoRanked ? ' • Auto-ranked 4.5h' : '';
    return `${state.desc} • ${count}${state.dynHasMore ? '+' : ''} songs${suffix}`;
  }

  async function loadMoreDynamicCollectionTracks(btn, wrap, skipStreak = 0) {
    if (!currentDetailState || !currentDetailState.isDynamic || !currentDetailState.dynHasMore || currentDetailState.dynLoading || !navigator.onLine) {
      if (wrap) wrap.remove();
      return;
    }
    const targetId = currentDetailState.id;
    const nextPage = (currentDetailState.dynPage || 1) + 1;
    currentDetailState.dynLoading = true;
    try {
      const data = await fetchCollectionPageWithFallback(currentDetailState, nextPage, 50);
      if (!currentDetailState || currentDetailState.id !== targetId) return;

      const incoming = (data.tracks || []).map(sanitizeTrack);
      const existingIds = new Set(currentDetailState.tracks.map((t) => t.id));
      const existingFp = new Set(currentDetailState.tracks.map((t) => `${String(t.title || '').toLowerCase().trim()}|${String(t.artist || '').toLowerCase().split(',')[0].trim()}`));
      const fresh = incoming.filter((t) => {
        if (!t.id || existingIds.has(t.id)) return false;
        const fp = `${String(t.title || '').toLowerCase().trim()}|${String(t.artist || '').toLowerCase().split(',')[0].trim()}`;
        if (fp.length > 4 && existingFp.has(fp)) return false;
        existingIds.add(t.id);
        existingFp.add(fp);
        return true;
      });
      currentDetailState.dynPage = nextPage;
      currentDetailState.dynHasMore = Boolean(data.hasMore !== false && nextPage < 500 && incoming.length > 0);
      if (data.autoRankHours) currentDetailState.dynAutoRanked = true;

      if (fresh.length) {
        const startIdx = currentDetailState.tracks.length;
        currentDetailState.tracks = currentDetailState.tracks.concat(fresh);
        // Extend active queue seamlessly if user is currently playing this collection
        if (isQueuePlaylistMode && playingPlaylistId === currentDetailState.id) {
          const qIds = new Set(currentQueue.map((t) => t && t.id));
          const qAdd = fresh.filter((t) => t.id && !qIds.has(t.id));
          if (qAdd.length) {
            currentQueue = currentQueue.concat(qAdd);
            appendTracksToLiveNativeQueue(qAdd);
          }
        }
        $('detailDesc').textContent = formatCollectionDesc(currentDetailState);
        const listEl = $('detailTrackList');
        if (wrap && wrap.parentNode) wrap.remove();
        appendTrackRowsInto(listEl, fresh, startIdx, currentDetailState.tracks, true, false);
        if (currentDetailState.dynHasMore && navigator.onLine) {
          appendInfiniteLoadMoreFooter(listEl, loadMoreDynamicCollectionTracks, 'Load More Songs');
        }
      } else if (currentDetailState.dynHasMore && skipStreak < 6) {
        currentDetailState.dynLoading = false;
        loadMoreDynamicCollectionTracks(btn, wrap, skipStreak + 1);
        return;
      } else {
        currentDetailState.dynHasMore = false;
        $('detailDesc').textContent = formatCollectionDesc(currentDetailState);
        if (wrap) wrap.remove();
      }
    } catch {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Tap to Load More Songs';
      }
    } finally {
      if (currentDetailState && currentDetailState.id === targetId) {
        currentDetailState.dynLoading = false;
      }
    }
  }

  async function openDynamicCollection(title, type, desc, query, gradClass, isCircle, coverUrl, meta = {}) {
    disconnectInfiniteObserver();
    const inferredMode = meta.mode
      || ((String(type || '').toUpperCase().includes('ARTIST') || isCircle) ? 'artist'
      : (String(type || '').toUpperCase().includes('CATEGORY')) ? 'category'
      : 'search');
    const inferredCatId = meta.catId || (inferredMode === 'category'
      ? ((SANDIFY_CATEGORIES.find((c) => c.label.toLowerCase() === String(title || '').toLowerCase()) || {}).id || String(title || '').toLowerCase())
      : '');
    const inferredArtistName = meta.artistName || (inferredMode === 'artist' ? title : '');
    const colId = `dyn_${inferredMode}_${inferredCatId || inferredArtistName || query}`;
    if (isAmazonStoreMode) {
      openDetailView({ id: colId, type: type || 'INDEPENDENT', title, desc, gradClass, isCircle, coverUrl, tracks: [], canDelete: false, isDynamic: false });
      $('detailStatusMsg').textContent = 'Loading royalty-free independent tracks...';
      const tracks = await fetchAudiusIndependentTracks(query || '', 28);
      if (currentDetailState && currentDetailState.id === colId) {
        currentDetailState.tracks = tracks;
        $('detailDesc').textContent = `${desc} • ${tracks.length} songs`;
        $('detailStatusMsg').textContent = tracks.length ? '' : 'No independent tracks available right now. You can also play your own device audio files in Downloads.';
        renderDetailTrackList(tracks);
      }
      return;
    }

    openStaticPlaylistView({
      id: colId,
      type,
      title,
      desc,
      gradClass,
      glyph: title.charAt(0),
      isCircle,
      coverUrl,
      tracks: [],
      canDelete: false,
      isDynamic: true,
      dynQuery: query,
      dynMode: inferredMode,
      dynCatId: inferredCatId,
      dynArtistName: inferredArtistName,
      dynPage: 1,
      dynHasMore: true,
      dynLoading: false,
      dynAutoRanked: true
    });
    if (!navigator.onLine) { $('detailStatusMsg').textContent = 'You are offline. Open Offline Downloads.'; return; }
    $('detailStatusMsg').textContent = `Loading "${title}"...`;
    try {
      const data = await fetchCollectionPageWithFallback(currentDetailState, 1, 50);
      const tracks = (data.tracks || []).map(sanitizeTrack);
      if (currentDetailState && currentDetailState.id === colId) {
        currentDetailState.tracks = tracks;
        currentDetailState.dynPage = 1;
        currentDetailState.dynHasMore = Boolean(data.hasMore !== false && tracks.length > 0);
        currentDetailState.dynAutoRanked = Boolean(data.autoRankHours);
        const bestCover = getSafeVisualUrl(coverUrl) || getSafeVisualUrl(data.coverHint || '') || (tracks[0] && getSafeVisualUrl(tracks[0].cover)) || '';
        const topEntry = navStack[navStack.length - 1];
        if (topEntry && topEntry.view === 'playlist' && topEntry.detailState && topEntry.detailState.id === colId) {
          topEntry.detailState.tracks = tracks;
          topEntry.detailState.dynHasMore = currentDetailState.dynHasMore;
          topEntry.detailState.dynAutoRanked = currentDetailState.dynAutoRanked;
          if (!getSafeVisualUrl(coverUrl) && bestCover) topEntry.detailState.coverUrl = bestCover;
        }
        if (!getSafeVisualUrl(coverUrl) && bestCover) {
          const coverBox = $('detailCoverBox');
          coverBox.textContent = '';
          const img = document.createElement('img');
          img.src = bestCover;
          img.alt = title;
          coverBox.appendChild(img);
        }
        $('detailDesc').textContent = formatCollectionDesc(currentDetailState);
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

  function createTrackRowElement(track, idx, tracksRef, isPlaylistMode, isOfflineList) {
    const isPlaying = currentTrack && currentTrack.id === track.id;
    const isSavedOff = offlineIds.has(track.id);
    const isSelected = multiSelectActive && selectedTracksMap.has(track.id);
    const row = document.createElement('div');
    row.className = (isPlaying ? 'sp-track-row playing' : 'sp-track-row') + (isSelected ? ' is-selected' : '');

    let num;
    if (multiSelectActive && !isOfflineList) {
      num = document.createElement('input');
      num.type = 'checkbox';
      num.className = 'sp-ms-check';
      num.checked = isSelected;
      num.setAttribute('aria-label', `Select ${track.title}`);
      num.addEventListener('click', (ev) => ev.stopPropagation());
      num.addEventListener('change', () => toggleTrackMultiSelect(track, row, num.checked));
    } else {
      num = document.createElement('div');
      num.className = 'sp-track-num';
      num.textContent = isPlaying ? '\u25B6' : String(idx + 1);
    }

    const img = document.createElement('img');
    img.className = 'sp-track-thumb';
    img.dataset.trackid = track.id;
    img.src = getSafeVisualUrl(track.cover) || '/icons/icon-192.png';
    img.alt = track.title;
    img.loading = 'lazy';
    img.decoding = 'async';

    const info = document.createElement('div');
    info.className = 'sp-track-info';
    const title = document.createElement('div');
    title.className = 'sp-track-title';
    title.textContent = track.title;
    const artist = document.createElement('div');
    artist.className = 'sp-track-artist';
    const baseArtistSub = (track.album && track.album.toLowerCase() !== track.title.toLowerCase()) ? `${track.artist} • ${track.album}` : track.artist;
    artist.textContent = baseArtistSub;
    info.append(title, artist);
    info.addEventListener('click', () => {
      if (multiSelectActive && !isOfflineList) {
        const nextChecked = !selectedTracksMap.has(track.id);
        toggleTrackMultiSelect(track, row, nextChecked);
        const cb = row.querySelector('.sp-ms-check');
        if (cb) cb.checked = nextChecked;
        return;
      }
      const ctxName = (isPlaylistMode && currentDetailState && currentDetailState.title) ? currentDetailState.title : (isOfflineList ? 'Offline Downloads' : 'Search Results');
      if (!isPlaylistMode && !isOfflineList && lastSearchQuery && navigator.onLine) {
        fetch(`${API_BASE}/api/telemetry/search-click`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: lastSearchQuery }),
          keepalive: true
        }).catch(() => {});
      }
      const liveList = (isPlaylistMode && currentDetailState && Array.isArray(currentDetailState.tracks) && currentDetailState.tracks.length >= tracksRef.length)
        ? currentDetailState.tracks
        : tracksRef;
      if (isPlaylistMode) {
        playFromQueue(liveList, idx, true, ctxName, true, currentDetailState ? currentDetailState.id : '');
      } else if (Array.isArray(tracksRef) && tracksRef.length > 1) {
        playFromQueue(tracksRef, idx, false, ctxName, true);
      } else {
        playFromQueue([track], 0, false, ctxName, true);
      }
    });

    const btns = document.createElement('div');
    btns.className = 'sp-track-btns';
    if (track.spotifyUrl) {
      const spLink = document.createElement('a');
      spLink.className = 'sp-badge-sp';
      spLink.href = track.spotifyUrl;
      spLink.target = '_blank';
      spLink.rel = 'noopener noreferrer';
      spLink.textContent = 'Spotify ↗';
      spLink.title = 'Open in Spotify';
      spLink.addEventListener('click', (ev) => ev.stopPropagation());
      btns.appendChild(spLink);
    }
    if (isPlaylistMode && playlistRemoveMode && currentDetailState && isEditablePlaylistId(currentDetailState.id)) {
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'sp-remove-pill';
      rmBtn.textContent = 'Remove';
      rmBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const plId = currentDetailState.id;
        openConfirmDialog({
          title: 'Remove Song',
          message: `Remove "${track.title}" from this playlist?`,
          confirmLabel: 'Remove Song',
          onConfirm: () => removeTrackFromActivePlaylist(track, plId)
        });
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
    return row;
  }

  function appendTrackRowsInto(container, newTracks, startIndex, fullTracksRef, isPlaylistMode, isOfflineList) {
    if (!container || !Array.isArray(newTracks) || !newTracks.length) return;
    const frag = document.createDocumentFragment();
    newTracks.forEach((tr, offset) => {
      frag.appendChild(createTrackRowElement(tr, startIndex + offset, fullTracksRef, isPlaylistMode, isOfflineList));
    });
    container.appendChild(frag);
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
      frag.appendChild(createTrackRowElement(track, idx, tracks, isPlaylistMode, isOfflineList));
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
    const isDyn = Boolean(currentDetailState && currentDetailState.isDynamic);
    const maxVis = isDyn ? Math.max(100, tracks.length) : 100;
    renderTrackRowsInto($('detailTrackList'), tracks, true, false, maxVis);
    if (isDyn && currentDetailState.dynHasMore && navigator.onLine) {
      appendInfiniteLoadMoreFooter($('detailTrackList'), loadMoreDynamicCollectionTracks, 'Load More Songs');
    }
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
    const nowBox = $('queueNowPlayingBox');
    const upBox = $('queueModalList');
    const eng = getEngine();
    if (!nowBox || !upBox) return;

    nowBox.textContent = '';
    upBox.textContent = '';

    const cur = (currentIndex >= 0 && currentQueue[currentIndex]) ? currentQueue[currentIndex] : currentTrack;
    const upcomingCount = Math.max(0, currentQueue.length - Math.max(0, currentIndex) - 1);

    $('queueTasteHint').textContent = isQueuePlaylistMode
      ? `Playlist Queue • ${upcomingCount} upcoming track(s). Reorder or remove anytime.`
      : `Smart Queue (${getTopTasteArtistsList(3).join(', ') || homeFeed.langLabel}) • ${upcomingCount} upcoming track(s).`;

    if (cur) {
      renderTrackRowsInto(nowBox, [cur], false, false, 1);
    } else {
      const p = document.createElement('p');
      p.className = 'status-msg';
      p.textContent = 'No song playing right now.';
      nowBox.appendChild(p);
    }

    if (upcomingCount <= 0) {
      const p = document.createElement('p');
      p.className = 'status-msg';
      p.textContent = 'Queue is empty. Tap the 3-dot menu on any track -> Add to Queue.';
      upBox.appendChild(p);
      return;
    }

    const startIdx = Math.max(0, currentIndex) + 1;
    let draggedQIdx = -1;
    let touchDragFromIdx = -1;
    let touchDragOverIdx = -1;

    const commitQueueMove = (fromIdx, toIdx) => {
      if (!eng || fromIdx < startIdx || toIdx < startIdx || fromIdx === toIdx) return;
      if (fromIdx >= currentQueue.length || toIdx >= currentQueue.length) return;
      const res = eng.moveQueueItem(currentQueue, currentIndex, fromIdx, toIdx);
      currentQueue = res.queue;
      currentIndex = res.currentIndex;
      persistQueueSnapshot();
      renderQueueModal();
    };

    const frag = document.createDocumentFragment();
    for (let qIdx = startIdx; qIdx < currentQueue.length; qIdx++) {
      const tr = currentQueue[qIdx];
      const row = document.createElement('div');
      row.className = 'sp-track-row sp-q-draggable';
      row.draggable = true;
      row.dataset.qidx = String(qIdx);

      row.addEventListener('dragstart', (ev) => {
        draggedQIdx = qIdx;
        row.classList.add('is-dragging');
        if (ev.dataTransfer) { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', String(qIdx)); }
      });
      row.addEventListener('dragover', (ev) => {
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
        row.classList.add('is-drag-over');
      });
      row.addEventListener('dragleave', () => row.classList.remove('is-drag-over'));
      row.addEventListener('drop', (ev) => {
        ev.preventDefault();
        row.classList.remove('is-drag-over');
        const from = draggedQIdx >= startIdx ? draggedQIdx : Number(ev.dataTransfer && ev.dataTransfer.getData('text/plain'));
        draggedQIdx = -1;
        commitQueueMove(from, qIdx);
      });
      row.addEventListener('dragend', () => {
        draggedQIdx = -1;
        row.classList.remove('is-dragging');
        upBox.querySelectorAll('.is-drag-over').forEach((el) => el.classList.remove('is-drag-over'));
      });

      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = 'sp-drag-handle';
      handle.textContent = '⋮⋮';
      handle.title = 'Drag to reorder';
      handle.setAttribute('aria-label', `Drag ${tr.title} to reorder`);

      handle.addEventListener('touchstart', (ev) => {
        if (!ev.touches || ev.touches.length !== 1) return;
        touchDragFromIdx = qIdx;
        touchDragOverIdx = qIdx;
        row.classList.add('is-dragging');
      }, { passive: true });
      handle.addEventListener('touchmove', (ev) => {
        if (touchDragFromIdx < startIdx || !ev.touches || !ev.touches.length) return;
        ev.preventDefault();
        const pt = ev.touches[0];
        const el = document.elementFromPoint(pt.clientX, pt.clientY);
        const targetRow = el && el.closest ? el.closest('.sp-q-draggable') : null;
        upBox.querySelectorAll('.is-drag-over').forEach((n) => n.classList.remove('is-drag-over'));
        if (targetRow && targetRow.dataset.qidx) {
          const targetIdx = Number(targetRow.dataset.qidx);
          if (Number.isInteger(targetIdx) && targetIdx >= startIdx) {
            touchDragOverIdx = targetIdx;
            if (targetIdx !== touchDragFromIdx) targetRow.classList.add('is-drag-over');
          }
        }
      }, { passive: false });
      handle.addEventListener('touchend', () => {
        row.classList.remove('is-dragging');
        upBox.querySelectorAll('.is-drag-over').forEach((n) => n.classList.remove('is-drag-over'));
        const from = touchDragFromIdx;
        const to = touchDragOverIdx;
        touchDragFromIdx = -1;
        touchDragOverIdx = -1;
        commitQueueMove(from, to);
      });

      const num = document.createElement('div');
      num.className = 'sp-track-num';
      num.textContent = String(qIdx - startIdx + 1);

      const img = document.createElement('img');
      img.className = 'sp-track-thumb';
      img.src = getSafeVisualUrl(tr.cover) || '/icons/icon-192.png';
      img.alt = tr.title;
      img.loading = 'lazy';
      img.decoding = 'async';

      const info = document.createElement('div');
      info.className = 'sp-track-info';
      const t = document.createElement('div');
      t.className = 'sp-track-title';
      t.textContent = tr.title;
      const a = document.createElement('div');
      a.className = 'sp-track-artist';
      a.textContent = tr.artist;
      info.append(t, a);
      info.addEventListener('click', () => {
        playFromQueue(currentQueue, qIdx, isQueuePlaylistMode, playingContextName, false);
        renderQueueModal();
      });

      const ctrls = document.createElement('div');
      ctrls.className = 'sp-track-btns';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'sp-q-ctrl';
      upBtn.textContent = '↑';
      upBtn.title = 'Move Up';
      upBtn.setAttribute('aria-label', `Move ${tr.title} up`);
      upBtn.disabled = qIdx <= startIdx;
      upBtn.addEventListener('click', () => commitQueueMove(qIdx, qIdx - 1));

      const dnBtn = document.createElement('button');
      dnBtn.type = 'button';
      dnBtn.className = 'sp-q-ctrl';
      dnBtn.textContent = '↓';
      dnBtn.title = 'Move Down';
      dnBtn.setAttribute('aria-label', `Move ${tr.title} down`);
      dnBtn.disabled = qIdx >= currentQueue.length - 1;
      dnBtn.addEventListener('click', () => commitQueueMove(qIdx, qIdx + 1));

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'sp-q-ctrl del';
      rmBtn.textContent = '✕';
      rmBtn.title = 'Remove from Queue';
      rmBtn.setAttribute('aria-label', `Remove ${tr.title} from queue`);
      rmBtn.addEventListener('click', () => {
        if (!eng) return;
        const res = eng.removeQueueItem(currentQueue, currentIndex, qIdx);
        currentQueue = res.queue;
        currentIndex = res.currentIndex;
        persistQueueSnapshot();
        renderQueueModal();
      });

      ctrls.append(upBtn, dnBtn, rmBtn);
      row.append(handle, num, img, info, ctrls);
      frag.appendChild(row);
    }
    upBox.appendChild(frag);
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
    img.decoding = 'async';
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
      container.appendChild(makeItem('Local Files', `Device Music • ${localSessionTracks.length} loaded`, 'thumb-offline', '\u266B', localSessionTracks[0]?.cover || '', () => switchView('offline')));
      container.appendChild(makeItem('Offline Downloads', `Saved Offline • ${offCount} songs`, 'thumb-offline', '\u2193', offlineRecords[0]?.cover || '', () => switchView('offline')));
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
            canDelete: true,
            playlistUrl: pl.playlistUrl || ''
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
    if (!name) { showToast('Please enter a valid playlist name.'); return; }
    const pls = readLocalJson(LS_PLAYLISTS, []);
    const seen = new Set();
    const initialTracks = [];
    const seedList = pendingBulkAddTracks.length ? pendingBulkAddTracks : (currentTrack ? [sanitizeTrack(currentTrack)] : []);
    seedList.forEach((tr) => { if (tr && tr.id && !seen.has(tr.id)) { seen.add(tr.id); initialTracks.push(sanitizeTrack(tr)); } });
    pls.unshift({ id: 'pl_' + Date.now(), name, source: 'custom', importedAt: todayKeyIST(), tracks: initialTracks });
    writeLocalJson(LS_PLAYLISTS, pls.slice(0, 30));
    pendingBulkAddTracks = [];
    if (multiSelectActive) exitMultiSelectMode(true);
    $('newPlNameInput').value = '';
    $('createPlModal').classList.add('hidden');
    renderLibraryAll();
    showToast(initialTracks.length > 1 ? `Playlist "${name}" created with ${initialTracks.length} songs!` : `Playlist "${name}" created!`);
  }

  function renderCategorizedSearchView(payload, tabKey) {
    const host = $('searchResultsList');
    const noticeEl = $('searchRegionalNotice');
    const tabsEl = $('searchCategoryTabs');
    if (!host) return;
    host.textContent = '';

    const cats = (payload && payload.categories) || {
      songs: (payload && payload.tracks) || [],
      artists: [], albums: [], movies: [], regional: [], playlists: []
    };

    const searchSongs = (cats && Array.isArray(cats.songs)) ? cats.songs : [];
    if ($('searchMultiToolbar')) $('searchMultiToolbar').classList.toggle('hidden', !searchSongs.length);
    if (multiSelectActive && multiSelectScope === 'search') multiSelectAvailableTracks = searchSongs.slice();
    if (tabsEl) {
      tabsEl.classList.remove('hidden');
      tabsEl.querySelectorAll('[data-srchtab]').forEach((b) => {
        b.classList.toggle('active', b.dataset.srchtab === tabKey);
      });
    }
    if (noticeEl) {
      const nMsg = (payload && payload.notice) || '';
      const langBadge = (payload && payload.detectedLanguage) ? `Detected: ${payload.detectedLanguage.toUpperCase()}${payload.detectedRegion ? ` (${payload.detectedRegion})` : ''}` : '';
      if (nMsg) {
        noticeEl.textContent = nMsg;
        noticeEl.classList.remove('hidden');
      } else if (payload && payload.relatedFallback && langBadge) {
        noticeEl.textContent = `${langBadge} — Showing verified related results.`;
        noticeEl.classList.remove('hidden');
      } else {
        noticeEl.classList.add('hidden');
      }
    }

    const renderEntityCards = (items, typeLabel, isCircle) => {
      if (!items || !items.length) {
        host.appendChild(createEmptyStateCard(
          `No ${typeLabel.toLowerCase()} found for "${lastSearchQuery}"`,
          'Try switching tabs or searching with artist name or language.',
          'Show All Results',
          () => { activeSearchTab = 'all'; renderCategorizedSearchView(payload, 'all'); }
        ));
        return;
      }
      const grid = document.createElement('div');
      grid.className = 'sp-entity-grid';
      items.forEach((it, idx) => {
        grid.appendChild(createRichPhotoCard({
          title: it.name || it.title || 'Unknown',
          sub: it.role || it.artist || it.sub || typeLabel,
          badge: typeLabel.toUpperCase(),
          imageUrl: it.cover || '',
          fallbackQuery: it.query || it.name || it.title,
          fallbackIdx: idx,
          isCircle,
          showOverlay: !isCircle,
          onClick: () => openDynamicCollection(
            it.name || it.title,
            typeLabel.toUpperCase(),
            it.role || it.artist || it.sub || `Verified ${typeLabel}`,
            it.query || it.name || it.title,
            'grad-bollywood',
            isCircle,
            it.cover || ''
          )
        }));
      });
      host.appendChild(grid);
    };

    if (tabKey === 'artists') {
      renderEntityCards(cats.artists, 'Artist', true);
      return;
    }
    if (tabKey === 'albums') {
      renderEntityCards(cats.albums, 'Album', false);
      return;
    }
    if (tabKey === 'playlists') {
      renderEntityCards(cats.playlists, 'Playlist', false);
      return;
    }
    const renderMovieSoundtrackSection = (ost) => {
      if (!ost || !ost.detected) return false;
      const ostTracks = Array.isArray(ost.tracks) ? ost.tracks.map(sanitizeTrack) : [];
      const unavailTracks = Array.isArray(ost.unavailableTracks) ? ost.unavailableTracks.map(sanitizeTrack) : [];
      const card = document.createElement('div');
      card.className = 'sp-ost-card';

      const head = document.createElement('div');
      head.className = 'sp-ost-head';
      const cover = document.createElement('img');
      cover.className = 'sp-ost-cover';
      cover.src = getSafeVisualUrl(ost.cover || '') || (ostTracks[0] && ostTracks[0].cover) || '/icons/icon-192.png';
      cover.alt = ost.movieName || 'Movie Soundtrack';

      const meta = document.createElement('div');
      meta.className = 'sp-ost-meta';
      const ey = document.createElement('div');
      ey.className = 'sp-ost-eyebrow';
      ey.textContent = ostTracks.length
        ? `VERIFIED MOVIE SOUNDTRACK • ${ostTracks.length} SONG${ostTracks.length === 1 ? '' : 'S'}`
        : 'MOVIE SOUNDTRACK DISCOVERY';
      const ttl = document.createElement('div');
      ttl.className = 'sp-ost-title';
      ttl.textContent = `Movie Soundtrack – ${ost.movieName || lastSearchQuery}`;

      const subParts = [];
      if (ost.albumName && ost.albumName.toLowerCase() !== String(ost.movieName || '').toLowerCase()) subParts.push(`Album: ${ost.albumName}`);
      if (ost.releaseYear) subParts.push(String(ost.releaseYear));
      if (ost.language) subParts.push(String(ost.language).toUpperCase());
      if (ost.musicLabel) subParts.push(ost.musicLabel);
      const sub = document.createElement('div');
      sub.className = 'sp-ost-sub';
      sub.textContent = subParts.join(' • ') || 'Official Movie Soundtrack';

      meta.append(ey, ttl, sub);
      if (ost.metadataAttribution) {
        const attr = document.createElement('div');
        attr.className = 'sp-ost-attr';
        attr.textContent = `Verified via: ${ost.metadataAttribution}`;
        meta.appendChild(attr);
      }
      head.append(cover, meta);

      if (ostTracks.length) {
        const playAllBtn = document.createElement('button');
        playAllBtn.type = 'button';
        playAllBtn.className = 'btn btn-primary';
        playAllBtn.textContent = `▶ Play All (${ostTracks.length})`;
        playAllBtn.addEventListener('click', () => {
          playFromQueue(ostTracks, 0, true, `Movie Soundtrack – ${ost.movieName || lastSearchQuery}`, true);
        });
        head.appendChild(playAllBtn);
      }
      card.appendChild(head);

      if (ost.statusMessage) {
        const stBox = document.createElement('div');
        stBox.className = 'sp-ost-status';
        stBox.textContent = ost.statusMessage;
        card.appendChild(stBox);
      }

      if (ostTracks.length) {
        const ostList = document.createElement('div');
        ostList.className = 'sp-track-table';
        renderTrackRowsInto(ostList, ostTracks, true, false, 50);
        card.appendChild(ostList);
      }

      if (unavailTracks.length) {
        const mBox = document.createElement('div');
        mBox.className = 'sp-ost-metaonly-box';
        const mLbl = document.createElement('div');
        mLbl.className = 'sp-queue-section-label';
        mLbl.textContent = `Additional Soundtrack Tracks (${unavailTracks.length} — Metadata Only)`;
        mBox.appendChild(mLbl);
        unavailTracks.forEach((ut, idx) => {
          const row = document.createElement('div');
          row.className = 'sp-ost-metaonly-row';
          const left = document.createElement('div');
          const t = document.createElement('div');
          t.className = 'sp-track-title';
          t.textContent = `${ostTracks.length + idx + 1}. ${ut.title}`;
          const a = document.createElement('div');
          a.className = 'sp-track-artist';
          a.textContent = ut.artist;
          left.append(t, a);
          const badge = document.createElement('span');
          badge.className = 'sp-badge-metaonly';
          badge.textContent = 'Streaming Rights Unavailable';
          row.append(left, badge);
          mBox.appendChild(row);
        });
        card.appendChild(mBox);
      }

      host.appendChild(card);
      return true;
    };

    if (tabKey === 'movies') {
      const ost = payload && payload.movieSoundtrack;
      if (ost && ost.detected) {
        renderMovieSoundtrackSection(ost);
        return;
      }
      const mov = cats.movies || [];
      if (mov.length && mov[0].audioUrl !== undefined) {
        renderTrackRowsInto(host, mov.map(sanitizeTrack), true, false, 50);
      } else {
        renderEntityCards(mov, 'Movie Soundtrack', false);
      }
      return;
    }
    if (tabKey === 'regional') {
      const reg = (cats.regional || []).map(sanitizeTrack);
      if (reg.length) renderTrackRowsInto(host, reg, false, false);
      else {
        host.appendChild(createEmptyStateCard(
          `No verified regional tracks matched "${lastSearchQuery}"`,
          'This search has been logged so our catalogue team can verify and add official links.',
          'Browse All Results',
          () => { activeSearchTab = 'all'; renderCategorizedSearchView(payload, 'all'); }
        ));
      }
      return;
    }

    // 'all' or 'songs'
    const ost = payload && payload.movieSoundtrack;
    const hasOstSection = (tabKey === 'all') && ost && ost.detected && renderMovieSoundtrackSection(ost);
    const tracks = (tabKey === 'songs' ? (cats.songs || []) : ((payload && payload.tracks) || [])).map(sanitizeTrack);
    const relatedOnly = hasOstSection
      ? ((payload && Array.isArray(payload.relatedTracks)) ? payload.relatedTracks.map(sanitizeTrack) : [])
      : tracks;

    if (tabKey === 'all' && cats.artists && cats.artists.length) {
      const artHead = document.createElement('div');
      artHead.className = 'sp-queue-section-label';
      artHead.textContent = 'Matching Artists';
      host.appendChild(artHead);
      const artCarousel = document.createElement('div');
      artCarousel.className = 'sp-carousel';
      cats.artists.slice(0, 5).forEach((a, idx) => {
        artCarousel.appendChild(createRichPhotoCard({
          title: a.name,
          sub: a.role || 'Artist',
          badge: 'ARTIST',
          imageUrl: a.cover || '',
          fallbackQuery: a.name,
          fallbackIdx: idx,
          isCircle: true,
          showOverlay: false,
          onClick: () => openDynamicCollection(a.name, 'ARTIST', a.role || `Songs by ${a.name}`, a.name, 'grad-radio-gold', true, a.cover || '', { mode: 'artist', artistName: a.name })
        }));
      });
      host.appendChild(artCarousel);
    }

    if (relatedOnly.length) {
      if (hasOstSection) {
        const relHead = document.createElement('div');
        relHead.className = 'sp-related-head';
        relHead.textContent = 'Related Results';
        host.appendChild(relHead);
      }
      const songBox = document.createElement('div');
      songBox.className = 'sp-track-table';
      songBox.dataset.searchSongsBox = '1';
      renderTrackRowsInto(songBox, relatedOnly, false, false, Math.max(60, relatedOnly.length));
      host.appendChild(songBox);
      if (searchHasMorePages && navigator.onLine && (tabKey === 'all' || tabKey === 'songs')) {
        appendInfiniteLoadMoreFooter(host, loadMoreSearchResults, 'Load More Songs');
      }
    } else if (!hasOstSection) {
      host.appendChild(createEmptyStateCard(
        `No songs found for "${lastSearchQuery}"`,
        (payload && payload.notice) || 'Try another spelling, artist name, or regional language — or add a missing song.',
        '+ Add Missing Song',
        () => openAddSongModal()
      ));
    }
  }

  async function loadMoreSearchResults(btn, wrap, skipStreak = 0) {
    if (!lastSearchQuery || !lastSearchPayload || !searchHasMorePages || searchLoadingMorePages || !navigator.onLine) {
      if (wrap) wrap.remove();
      return;
    }
    const qSnapshot = lastSearchQuery;
    const srcParam = publicConfig.showSearchChips ? activeSearchSource : 'all';
    const nextPage = searchPageNum + 1;
    searchLoadingMorePages = true;
    try {
      const res = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(qSnapshot)}&limit=30&page=${nextPage}&source=${encodeURIComponent(srcParam)}`);
      if (!res.ok) throw new Error('HTTP error');
      const data = await res.json();
      if (lastSearchQuery !== qSnapshot || !lastSearchPayload) return;

      const incoming = (data.tracks || []).map(sanitizeTrack);
      const existingIds = new Set((lastSearchPayload.tracks || []).map((t) => t.id));
      const fresh = incoming.filter((t) => t.id && !existingIds.has(t.id));
      searchPageNum = nextPage;
      searchHasMorePages = Boolean(data.hasMore && nextPage < 100 && incoming.length > 0);
      lastSearchPayload.loadedPages = searchPageNum;
      lastSearchPayload.hasMore = searchHasMorePages;

      if (fresh.length) {
        const host = $('searchResultsList');
        const songBox = host ? host.querySelector('[data-search-songs-box="1"]') : null;
        const startIdx = songBox ? songBox.querySelectorAll('.sp-track-row').length : (lastSearchPayload.tracks || []).length;

        lastSearchPayload.tracks = (lastSearchPayload.tracks || []).concat(fresh);
        if (lastSearchPayload.categories && Array.isArray(lastSearchPayload.categories.songs)) {
          lastSearchPayload.categories.songs = lastSearchPayload.categories.songs.concat(fresh);
        }
        if (Array.isArray(lastSearchPayload.relatedTracks)) {
          lastSearchPayload.relatedTracks = lastSearchPayload.relatedTracks.concat(fresh);
        }
        const statusEl = $('searchStatusMsg');
        if (statusEl) statusEl.textContent = `Showing ${lastSearchPayload.tracks.length} songs for "${qSnapshot}".`;

        if (songBox && host) {
          if (wrap && wrap.parentNode) wrap.remove();
          appendTrackRowsInto(songBox, fresh, startIdx, lastSearchPayload.tracks, false, false);
          if (searchHasMorePages && navigator.onLine) {
            appendInfiniteLoadMoreFooter(host, loadMoreSearchResults, 'Load More Songs');
          }
        } else {
          renderCategorizedSearchView(lastSearchPayload, activeSearchTab);
        }
      } else if (searchHasMorePages && skipStreak < 4) {
        searchLoadingMorePages = false;
        loadMoreSearchResults(btn, wrap, skipStreak + 1);
        return;
      } else {
        searchHasMorePages = false;
        if (wrap) wrap.remove();
      }
    } catch {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Tap to Load More Songs';
      }
    } finally {
      if (lastSearchQuery === qSnapshot) searchLoadingMorePages = false;
    }
  }

  const suggestLruCache = new Map();
  let suggestDebounceTimer = null;

  function getRecentSearches() {
    const arr = readLocalJson(LS_RECENT_SEARCHES, []);
    return Array.isArray(arr) ? arr.slice(0, 8) : [];
  }

  function saveRecentSearch(q) {
    const clean = Sec.cleanUserInputText(String(q || ''), 80);
    if (clean.length < 2) return;
    const prev = getRecentSearches().filter((x) => String(x).toLowerCase() !== clean.toLowerCase());
    prev.unshift(clean);
    writeLocalJson(LS_RECENT_SEARCHES, prev.slice(0, 8));
  }

  function hideAllSearchSuggestions() {
    if ($('desktopSearchSuggest')) $('desktopSearchSuggest').classList.add('hidden');
    if ($('mobileSearchSuggest')) $('mobileSearchSuggest').classList.add('hidden');
  }

  function renderSearchSuggestBox(boxEl, data, queryText) {
    if (!boxEl) return;
    boxEl.textContent = '';
    const q = String(queryText || '').trim();
    const frag = document.createDocumentFragment();

    if (q.length < 2) {
      const recents = getRecentSearches();
      if (!recents.length) { boxEl.classList.add('hidden'); return; }
      const lbl = document.createElement('div');
      lbl.className = 'sp-sug-sec-lbl';
      lbl.textContent = 'Recent Searches';
      frag.appendChild(lbl);
      recents.forEach((rq) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'sp-sug-row';
        const ic = document.createElement('span');
        ic.className = 'sp-sug-icon';
        ic.textContent = '\u23F3';
        const meta = document.createElement('div');
        meta.className = 'sp-sug-meta';
        const t = document.createElement('div');
        t.className = 'sp-sug-title';
        t.textContent = rq;
        meta.appendChild(t);
        row.append(ic, meta);
        row.addEventListener('click', () => { hideAllSearchSuggestions(); executeSearch(rq); });
        frag.appendChild(row);
      });
      boxEl.appendChild(frag);
      boxEl.classList.remove('hidden');
      return;
    }

    const queries = Array.isArray(data && data.queries) ? data.queries : [];
    const artists = Array.isArray(data && data.artists) ? data.artists : [];
    const tracks = Array.isArray(data && data.tracks) ? data.tracks.map(sanitizeTrack) : [];

    if (!queries.length && !artists.length && !tracks.length) {
      boxEl.classList.add('hidden');
      return;
    }

    if (queries.length) {
      const lbl = document.createElement('div');
      lbl.className = 'sp-sug-sec-lbl';
      lbl.textContent = 'Suggestions';
      frag.appendChild(lbl);
      queries.slice(0, 4).forEach((sq) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'sp-sug-row';
        const ic = document.createElement('span');
        ic.className = 'sp-sug-icon';
        ic.textContent = '\u2315';
        const meta = document.createElement('div');
        meta.className = 'sp-sug-meta';
        const t = document.createElement('div');
        t.className = 'sp-sug-title';
        t.textContent = sq;
        meta.appendChild(t);
        row.append(ic, meta);
        row.addEventListener('click', () => { hideAllSearchSuggestions(); executeSearch(sq); });
        frag.appendChild(row);
      });
    }

    if (artists.length) {
      const lbl = document.createElement('div');
      lbl.className = 'sp-sug-sec-lbl';
      lbl.textContent = 'Singers & Artists';
      frag.appendChild(lbl);
      const pillRow = document.createElement('div');
      pillRow.className = 'sp-sug-pill-row';
      artists.slice(0, 4).forEach((art) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'sp-sug-artist-chip';
        const img = document.createElement('img');
        img.src = getSafeVisualUrl(art.cover) || '/icons/icon-192.png';
        img.alt = art.name || 'Artist';
        const sp = document.createElement('span');
        sp.textContent = art.name || 'Artist';
        chip.append(img, sp);
        chip.addEventListener('click', () => {
          hideAllSearchSuggestions();
          openDynamicCollection(art.name, 'ARTIST', art.role || `Top songs by ${art.name}`, art.name, 'grad-radio-gold', true, art.cover || '', { mode: 'artist', artistName: art.name });
        });
        pillRow.appendChild(chip);
      });
      frag.appendChild(pillRow);
    }

    if (tracks.length) {
      const lbl = document.createElement('div');
      lbl.className = 'sp-sug-sec-lbl';
      lbl.textContent = 'Instant Play Songs';
      frag.appendChild(lbl);
      tracks.slice(0, 4).forEach((tr) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'sp-sug-row';
        const img = document.createElement('img');
        img.className = 'sp-sug-thumb';
        img.src = getSafeVisualUrl(tr.cover) || '/icons/icon-192.png';
        img.alt = tr.title;
        const meta = document.createElement('div');
        meta.className = 'sp-sug-meta';
        const t = document.createElement('div');
        t.className = 'sp-sug-title';
        t.textContent = tr.title;
        const s = document.createElement('div');
        s.className = 'sp-sug-sub';
        s.textContent = tr.artist;
        meta.append(t, s);
        row.append(img, meta);
        row.addEventListener('click', () => {
          hideAllSearchSuggestions();
          saveRecentSearch(tr.title);
          playFromQueue([tr], 0, false, 'Search Suggestion', true);
        });
        frag.appendChild(row);
      });
    }

    boxEl.appendChild(frag);
    boxEl.classList.remove('hidden');
  }

  async function triggerLiveSearchSuggest(rawVal, boxEl) {
    const q = Sec.cleanUserInputText(String(rawVal || ''), 80);
    if (q.length < 2) {
      renderSearchSuggestBox(boxEl, null, '');
      return;
    }
    if (!navigator.onLine) {
      boxEl.classList.add('hidden');
      return;
    }
    const cacheKey = q.toLowerCase();
    const hit = suggestLruCache.get(cacheKey);
    if (hit && (Date.now() - hit.ts) < 300000) {
      renderSearchSuggestBox(boxEl, hit.data, q);
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/api/suggest?q=${encodeURIComponent(q)}`);
      if (!res.ok) return;
      const data = await res.json();
      if (suggestLruCache.size >= 50) {
        const firstK = suggestLruCache.keys().next().value;
        if (firstK) suggestLruCache.delete(firstK);
      }
      suggestLruCache.set(cacheKey, { ts: Date.now(), data });
      // Only show if user hasn't cleared the input
      const curVal = boxEl && boxEl.id === 'desktopSearchSuggest'
        ? ($('desktopSearchInput') ? $('desktopSearchInput').value.trim() : '')
        : ($('mobileSearchInput') ? $('mobileSearchInput').value.trim() : '');
      if (curVal.toLowerCase() === cacheKey) {
        renderSearchSuggestBox(boxEl, data, q);
      }
    } catch { /* ignore */ }
  }

  async function executeSearch(rawQuery) {
    if (apkKeyboardVoiceTimer) { clearTimeout(apkKeyboardVoiceTimer); apkKeyboardVoiceTimer = null; }
    apkKeyboardVoiceUntilMs = 0;
    const q = cleanVoiceSpokenQuery(Sec.cleanUserInputText(rawQuery, 100));
    if (!q) return;
    $('desktopSearchInput').value = q;
    $('mobileSearchInput').value = q;
    hideAllSearchSuggestions();
    saveRecentSearch(q);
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
    activeSearchTab = 'all';
    if (isAmazonStoreMode) {
      if ($('searchDiscoverBox')) $('searchDiscoverBox').classList.add('hidden');
      if ($('searchCategoryTabs')) $('searchCategoryTabs').classList.add('hidden');
      statusEl.classList.remove('hidden');
      statusEl.textContent = `Searching device files & independent music for "${q}"...`;
      renderRowSkeletons($('searchResultsList'), 5);
      const qLow = q.toLowerCase();
      const localMatches = localSessionTracks.filter((t) => `${t.title} ${t.artist}`.toLowerCase().includes(qLow));
      const offlineMatches = offlineRecords
        .filter((r) => `${r.title} ${r.artist}`.toLowerCase().includes(qLow))
        .map((r) => sanitizeTrack({ id: r.id, title: r.title, artist: r.artist, cover: r.cover, audioUrl: '' }));
      const indieMatches = await fetchAudiusIndependentTracks(q, 24);
      const seen = new Set();
      const combined = [];
      for (const tr of [...localMatches, ...offlineMatches, ...indieMatches]) {
        if (tr && tr.id && !seen.has(tr.id)) { seen.add(tr.id); combined.push(tr); }
      }
      lastSearchPayload = { tracks: combined, categories: { songs: combined, artists: [], albums: [], movies: [], regional: [], playlists: [] } };
      renderTrackRowsInto($('searchResultsList'), combined, false, false, 50);
      statusEl.textContent = combined.length
        ? `Found ${combined.length} track(s) for "${q}".`
        : `No independent or device tracks matched "${q}". Try searching Electronic, Lo-Fi, Acoustic, or load files from Downloads.`;
      return;
    }
    const srcParam = publicConfig.showSearchChips ? activeSearchSource : 'all';
    const lruKey = `${srcParam}|${q.toLowerCase()}`;
    if (inFlightSearchKey === lruKey) return; // Duplicate query prevention while request is in flight

    const cachedHit = searchLruCache.get(lruKey);
    if (cachedHit && (Date.now() - cachedHit.ts) < 300000) {
      if ($('searchDiscoverBox')) $('searchDiscoverBox').classList.add('hidden');
      lastSearchPayload = cachedHit.payload;
      searchPageNum = Number(cachedHit.payload.loadedPages) || 1;
      searchHasMorePages = Boolean(cachedHit.payload.hasMore !== false && (cachedHit.payload.tracks || []).length > 0 && srcParam !== 'youtube');
      renderCategorizedSearchView(cachedHit.payload, 'all');
      statusEl.textContent = `Found ${(cachedHit.payload.tracks || []).length} songs for "${q}".`;
      statusEl.classList.toggle('hidden', !publicConfig.showSearchCount);
      return;
    }

    if (activeSearchAbortCtrl) {
      try { activeSearchAbortCtrl.abort(); } catch { /* ignore */ }
    }
    const ctrl = new AbortController();
    activeSearchAbortCtrl = ctrl;
    inFlightSearchKey = lruKey;

    if ($('searchDiscoverBox')) $('searchDiscoverBox').classList.add('hidden');
    if ($('searchCategoryTabs')) $('searchCategoryTabs').classList.add('hidden');
    if ($('searchRegionalNotice')) $('searchRegionalNotice').classList.add('hidden');
    statusEl.classList.remove('hidden');
    statusEl.textContent = `Searching "${q}"...`;
    renderRowSkeletons($('searchResultsList'), 6);
    try {
      disconnectInfiniteObserver();
      searchPageNum = 1;
      searchHasMorePages = false;
      searchLoadingMorePages = false;
      const res = await fetch(
        `${API_BASE}/api/search?q=${encodeURIComponent(q)}&limit=30&page=1&source=${encodeURIComponent(srcParam)}`,
        { signal: ctrl.signal }
      );
      if (!res.ok) throw new Error('Search HTTP error');
      const data = await res.json();
      if (activeSearchAbortCtrl !== ctrl) return;
      const tracks = (data.tracks || []).map(sanitizeTrack);
      searchPageNum = 1;
      searchHasMorePages = Boolean(data.hasMore !== false && tracks.length > 0 && srcParam !== 'youtube');
      const payload = {
        ...data,
        tracks,
        movieSoundtrack: data.movieSoundtrack || null,
        relatedTracks: Array.isArray(data.relatedTracks) ? data.relatedTracks.map(sanitizeTrack) : [],
        categories: data.categories || { songs: tracks, artists: [], albums: [], movies: [], regional: [], playlists: [] }
      };
      lastSearchPayload = payload;
      if (tracks.length || (payload.movieSoundtrack && payload.movieSoundtrack.detected)) {
        if (searchLruCache.size >= 40) {
          const oldestKey = searchLruCache.keys().next().value;
          if (oldestKey) searchLruCache.delete(oldestKey);
        }
        searchLruCache.set(lruKey, { ts: Date.now(), payload });
      }
      renderCategorizedSearchView(payload, 'all');
      statusEl.textContent = `Found ${tracks.length} songs for "${q}".`;
      statusEl.classList.toggle('hidden', !publicConfig.showSearchCount || !tracks.length);
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      $('searchResultsList').textContent = '';
      $('searchResultsList').appendChild(createEmptyStateCard(
        'Search could not complete',
        'Please check your internet connection and try again.',
        'Retry Search',
        () => executeSearch(q)
      ));
      statusEl.classList.add('hidden');
    } finally {
      if (inFlightSearchKey === lruKey) inFlightSearchKey = '';
    }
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
      statusEl.textContent = 'Fetching playlist metadata via Official Spotify Web API...';
      try {
        await ensureFreshSpotifyOAuthToken();
        const res = await fetch(`${API_BASE}/api/spotify-playlist`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-User-Token': member.token },
          body: JSON.stringify({ playlistUrl: safeSpotify, spotifyUserToken: spotifyOAuthToken })
        });
        const data = await res.json();
        if (data.spotifyExpired) {
          spotifyOAuthToken = '';
          localStorage.removeItem(LS_SPOTIFY_OAUTH);
          updateSpotifyConnectUi();
          statusEl.className = 'status-msg error';
          statusEl.textContent = data.error || 'Spotify session expired. Please click Connect Spotify Account again.';
          return;
        }
        if (res.status === 401 || data.requireLogin) {
          statusEl.className = 'status-msg error';
          statusEl.textContent = data.error || 'Please sign in to continue.';
          openAuthModal('Please sign in to your Sandify account to import Spotify playlists.', 'login');
          return;
        }
        if (!res.ok || !Array.isArray(data.tracks) || !data.tracks.length) {
          throw new Error(data.error || 'Unable to fetch playlist via Spotify API.');
        }

        const sanitized = data.tracks.map((t) => sanitizeTrack({ ...t, source: 'spotify', audioUrl: '' }));
        const plObj = {
          id: 'sp_' + Date.now(),
          name: cleanName || Sec.cleanUserInputText(data.playlistName || 'Spotify Playlist', 60),
          source: 'spotify',
          playlistUrl: Sec.safeUrl(data.playlistUrl || safeSpotify, ['open.spotify.com']),
          importedAt: todayKeyIST(),
          tracks: sanitized
        };
        const pls = readLocalJson(LS_PLAYLISTS, []);
        pls.unshift(plObj);
        writeLocalJson(LS_PLAYLISTS, pls.slice(0, 30));

        renderLibraryAll();
        statusEl.className = 'status-msg success';
        statusEl.textContent = data.partialLimit
          ? `Imported ${sanitized.length} of ${data.totalTracks} tracks via Official Spotify Web API. For larger playlists, you can also import a CSV file below.`
          : `Imported "${plObj.name}" (${sanitized.length} tracks via Official Spotify Web API).`;
        showToast(`Imported "${plObj.name}" (${sanitized.length} tracks)!`);
        openStaticPlaylistView({
          id: plObj.id, type: 'IMPORTED FROM SPOTIFY', title: plObj.name,
          desc: `Imported on ${plObj.importedAt} • Attribution: Spotify`, gradClass: 'thumb-import',
          glyph: plObj.name.charAt(0).toUpperCase(),
          coverUrl: sanitized[0]?.cover || '', tracks: sanitized, canDelete: true,
          playlistUrl: plObj.playlistUrl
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
        appVersion: Sec.cleanUserInputText(data.appVersion || '', 20),
        apkVersionCode: Math.max(600, Math.floor(Number(data.apkVersionCode) || 600)),
        apkUpdatePromptEnabled: data.apkUpdatePromptEnabled !== false,
        apkForceUpdate: Boolean(data.apkForceUpdate),
        apkSize: Sec.cleanUserInputText(data.apkSize || '', 20),
        apkDownloadUrl: Sec.safeUrl(data.apkDownloadUrl || ''),
        apkReleaseDate: Sec.cleanUserInputText(data.apkReleaseDate || '', 32),
        apkMinAndroid: Sec.cleanUserInputText(data.apkMinAndroid || 'Android 7.0 (API 24)+', 40),
        apkChangelog: Sec.cleanUserInputText(data.apkChangelog || '', 300),
        apkSha256: /^[a-fA-F0-9]{64}$/.test(String(data.apkSha256 || '').trim()) ? String(data.apkSha256).trim().toLowerCase() : '',
        noticeText: Sec.cleanUserInputText(data.noticeText || 'Sandify Official Android APK & Offline Music Player', 120),
        accentColor: Sec.safeHexColor(data.accentColor, '#1ed760'),
        showApkStrip: Boolean(data.showApkStrip),
        showCommunityShelf: Boolean(data.showCommunityShelf),
        showSearchChips: Boolean(data.showSearchChips),
        showAddSongInSearch: Boolean(data.showAddSongInSearch),
        showSearchCount: Boolean(data.showSearchCount),
        dailyNotifications: (data.dailyNotifications && typeof data.dailyNotifications === 'object') ? data.dailyNotifications : { enabled: true, paused: false, defaultTime: '19:00', templates: [] },
        promoBanner: data.promoBanner || { enabled: false },
        sectionOrder: Array.isArray(data.sectionOrder) ? data.sectionOrder : [],
        visibleHomeCategories: Array.isArray(data.visibleHomeCategories) && data.visibleHomeCategories.length
          ? data.visibleHomeCategories
          : ['hindi', 'punjabi', 'bhojpuri', 'gujarati', 'english', 'devotional'],
        showAllCategoryChip: data.showAllCategoryChip === true,
        filterBrowseGridCategories: data.filterBrowseGridCategories !== false,
        socialLinks: data.socialLinks || {},
        googleClientId: Sec.cleanUserInputText(data.googleClientId || '', 140)
      };
      document.documentElement.style.setProperty('--accent', publicConfig.accentColor);
      if ($('apkStatsRow')) $('apkStatsRow').classList.remove('hidden');
      $('liveDownloadsCount').textContent = publicConfig.totalDownloads.toLocaleString('en-IN');
      $('liveUsersCount').textContent = publicConfig.totalUsers.toLocaleString('en-IN');
      if (!githubReleasesState.latest) {
        if ($('apkVersionBadge')) $('apkVersionBadge').textContent = publicConfig.appVersion || 'Checking...';
        if ($('apkSizeValue')) $('apkSizeValue').textContent = publicConfig.apkSize || 'Checking...';
      }
      $('appNoticePill').textContent = publicConfig.noticeText;
      applyAdminLayoutAndBanners();
      fetchVerifiedGithubReleases(false);
      checkAndPromptApkUpdateIfNeeded();
      refreshDailyNotificationSchedule(false);
    } catch { /* offline */ }
  }

  const LS_APK_UPD_DISMISSED = 'sandify_apk_upd_snooze_v60';
  let apkUpdatePromptShown = false;

  function getInstalledApkVersionCode() {
    if (!inAndroidApk) return 999999;
    if (window.SandifyAndroid && typeof window.SandifyAndroid.getAppInfo === 'function') {
      try {
        const info = JSON.parse(window.SandifyAndroid.getAppInfo() || '{}');
        const vc = Number(info && info.versionCode);
        if (Number.isFinite(vc) && vc > 0) return vc;
      } catch { /* ignore */ }
    }
    return 0;
  }

  function hasRequiredNativeCapabilities() {
    return Boolean(
      window.SandifyAndroid &&
      typeof window.SandifyAndroid.hasNativeMedia3 === 'function' &&
      window.SandifyAndroid.hasNativeMedia3() === true &&
      typeof window.SandifyAndroid.hasNativeBackBridge === 'function' &&
      window.SandifyAndroid.hasNativeBackBridge() === true &&
      typeof window.SandifyAndroid.hasNativeSelfUpdater === 'function' &&
      window.SandifyAndroid.hasNativeSelfUpdater() === true
    );
  }

  function checkAndPromptApkUpdateIfNeeded(forceOpen = false) {
    if (!inAndroidApk) return;
    if (!forceOpen && (!publicConfig.apkUpdatePromptEnabled || apkUpdatePromptShown)) return;

    const latestCode = Math.max(600, Number(publicConfig.apkVersionCode) || 600);
    const installedCode = getInstalledApkVersionCode();
    const hasNativeUpdater = Boolean(
      window.SandifyAndroid &&
      typeof window.SandifyAndroid.hasNativeSelfUpdater === 'function' &&
      window.SandifyAndroid.hasNativeSelfUpdater() === true
    );

    // CRITICAL: Old debug-signed APKs (without Native Self-Updater) CANNOT overwrite with release-signed APK
    // (Android throws "package conflicts with an existing package"). Never auto-prompt them unless Admin
    // explicitly enables Force Mandatory Update with clear uninstall-first guidance!
    if (!hasNativeUpdater && !forceOpen && !publicConfig.apkForceUpdate) {
      return;
    }

    const needsNativeUpgrade = installedCode < latestCode || !hasRequiredNativeCapabilities();
    if (!needsNativeUpgrade) return;

    if (!forceOpen && !publicConfig.apkForceUpdate) {
      const snoozeUntil = Number(readLocalJson(LS_APK_UPD_DISMISSED, 0)) || 0;
      if (Date.now() < snoozeUntil) return;
    }

    apkUpdatePromptShown = true;
    const modal = $('apkUpdatePopupModal');
    if (!modal) return;
    if ($('apkUpdVersionTag')) $('apkUpdVersionTag').textContent = `${publicConfig.appVersion || 'v6.0.0'} (${publicConfig.apkSize || '12 MB'})`;
    if ($('apkUpdSubtitle')) {
      $('apkUpdSubtitle').textContent = hasNativeUpdater
        ? `Update Sandify to ${publicConfig.appVersion || 'v6.0.0'} right inside the app in 1 tap (your playlists & data stay safe):`
        : `One-time upgrade to signed ${publicConfig.appVersion || 'v6.0.0'}: First tap Download, then uninstall old Sandify once and install the new file (all future updates will be 1-tap automatic):`;
    }
    if ($('btnApkUpdLater')) $('btnApkUpdLater').classList.toggle('hidden', Boolean(publicConfig.apkForceUpdate));
    if ($('apkUpdateProgressWrap')) $('apkUpdateProgressWrap').classList.add('hidden');
    if ($('apkUpdateStatusMsg')) $('apkUpdateStatusMsg').textContent = '';
    if ($('btnApkUpdNow')) {
      $('btnApkUpdNow').disabled = false;
      $('btnApkUpdNow').textContent = 'Update Now';
    }
    modal.classList.remove('hidden');
    pushBrowserNavEntry('modal-apkupdate');
    syncNativeBackAvailability();
  }

  window.sandifyOnApkUpdateProgress = (rawJson) => {
    try {
      const ev = typeof rawJson === 'string' ? JSON.parse(rawJson) : (rawJson || {});
      const wrap = $('apkUpdateProgressWrap');
      const fill = $('apkUpdateProgressFill');
      const txt = $('apkUpdateProgressText');
      const btn = $('btnApkUpdNow');
      if (wrap) wrap.classList.remove('hidden');
      const pct = Math.max(0, Math.min(100, Number(ev.percent) || 0));
      if (fill) fill.style.width = `${pct}%`;
      if (txt) txt.textContent = Sec.cleanUserInputText(ev.message || 'Updating...', 140);
      if (ev.state === 'error') {
        if (btn) { btn.disabled = false; btn.textContent = 'Retry Update'; }
      } else if (ev.state === 'installing' || ev.state === 'permission') {
        if (btn) { btn.disabled = false; btn.textContent = 'Install Update'; }
      }
    } catch { /* ignore */ }
  };

  async function triggerInAppApkUpdate() {
    const btn = $('btnApkUpdNow');
    const st = $('apkUpdateStatusMsg');
    if (btn) { btn.disabled = true; btn.textContent = 'Starting...'; }
    if (st) st.textContent = 'Fetching latest verified Sandify APK...';

    let dlUrl = Sec.safeUrl(publicConfig.apkDownloadUrl || '');
    try {
      const res = await fetch(`${API_BASE}/api/download-apk`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client: 'android_inapp_update' })
      });
      if (res.ok) {
        const data = await res.json();
        const serverUrl = Sec.safeUrl(data.downloadUrl || '');
        if (serverUrl) dlUrl = serverUrl;
      }
    } catch { /* fallback to publicConfig URL */ }

    if (!dlUrl) {
      if (st) st.textContent = 'APK download URL not published yet.';
      if (btn) { btn.disabled = false; btn.textContent = 'Retry Update'; }
      return;
    }

    // Modern APK (v6.0.0+): Native in-app download + SHA-256 verify + direct Android Installer launch!
    if (window.SandifyAndroid && typeof window.SandifyAndroid.downloadAndInstallUpdate === 'function') {
      if ($('apkUpdateProgressWrap')) $('apkUpdateProgressWrap').classList.remove('hidden');
      if ($('apkUpdateProgressText')) $('apkUpdateProgressText').textContent = 'Downloading Sandify APK...';
      if (st) st.textContent = '';
      window.SandifyAndroid.downloadAndInstallUpdate(dlUrl, publicConfig.apkSha256 || '');
      return;
    }

    // Existing installed APKs (v4.0 - v5.8): Open direct APK download in 1 tap!
    if (st) st.textContent = 'Downloading Sandify.apk — open the downloaded file and tap Update (your playlists stay safe).';
    if (btn) { btn.disabled = false; btn.textContent = 'Download Again'; }
    try {
      const a = document.createElement('a');
      a.href = dlUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {
      window.location.assign(dlUrl);
    }
  }

  async function handleApkDownload() {
    const statusEl = $('downloadStatusMsg');
    const relProgWrap = $('relDownloadProgress');
    const relProgFill = $('relDownloadProgressFill');
    const relProgMsg = $('relDownloadStatusMsg');
    const setDlProgress = (pct, msg) => {
      if (statusEl) statusEl.textContent = msg;
      if (relProgWrap) relProgWrap.classList.remove('hidden');
      if (relProgFill) relProgFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
      if (relProgMsg) relProgMsg.textContent = msg;
    };

    await Sec.locks.run('apk-download', async () => {
      if (!navigator.onLine) {
        const offMsg = 'You are offline. Connect to the internet and retry downloading Sandify APK.';
        setDlProgress(0, offMsg);
        showToast(offMsg);
        return;
      }
      setDlProgress(25, 'Checking latest verified GitHub release...');
      try {
        const gh = await fetchVerifiedGithubReleases(false);
        let dlUrl = (gh && gh.latest && gh.latest.downloadUrl) ? gh.latest.downloadUrl : '';
        const verLabel = (gh && gh.latest && gh.latest.tag) ? `${gh.latest.tag}${gh.latest.sizeLabel ? ' (' + gh.latest.sizeLabel + ')' : ''}` : 'latest release';
        setDlProgress(65, `Verified ${verLabel}. Preparing download...`);

        try {
          const res = await fetch(`${API_BASE}/api/download-apk`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ client: 'web' })
          });
          if (res.ok) {
            const data = await res.json();
            if (Number.isFinite(Number(data.totalDownloads)) && $('liveDownloadsCount')) {
              $('liveDownloadsCount').textContent = Math.floor(Number(data.totalDownloads)).toLocaleString('en-IN');
            }
            if (!dlUrl) dlUrl = Sec.safeUrl(data.downloadUrl || publicConfig.apkDownloadUrl);
          }
        } catch { /* keep verified GitHub URL */ }

        if (!dlUrl) dlUrl = Sec.safeUrl(publicConfig.apkDownloadUrl || '');
        if (!dlUrl) throw new Error('No verified APK release is available to download right now. Please try again shortly.');

        setDlProgress(100, `Download started (${verLabel})! Open the downloaded APK on Android to install.`);
        window.location.assign(dlUrl);
      } catch (err) {
        const msg = Sec.cleanUserInputText(err && err.message ? err.message : 'Download failed. Please check your connection and retry.', 140);
        setDlProgress(0, msg);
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
      $('searchSourceChips').classList.add('hidden');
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

    // 3. Apply Dynamic Home Section Order (Admin Up/Down + Show/Hide — Safe Merge for New Sections)
    const host = $('homeDynamicSections');
    if (host && Array.isArray(publicConfig.sectionOrder) && publicConfig.sectionOrder.length) {
      const effectiveOrder = publicConfig.sectionOrder
        .filter((s) => s && s.id && s.id !== 'discover_weekly')
        .map((s) => ({ id: s.id, visible: s.visible !== false }));

      // Guarantee top core blocks stay above if absent from an older Worker config
      const existingIds = new Set(effectiveOrder.map((s) => s.id));
      const topDefaults = ['hero_banner', 'quick_grid', 'category_chips', 'categories_grid'];
      const missingTop = topDefaults.filter((id) => !existingIds.has(id)).map((id) => ({ id, visible: true }));
      if (missingTop.length) {
        effectiveOrder.unshift(...missingTop);
        missingTop.forEach((s) => existingIds.add(s.id));
      }

      // Auto-place Smart Listening Modes -> Sandify Smart DJ -> Trending Top 50 right after Browse by Language & Mood
      // if they have not yet been saved into Admin sectionOrder
      const newSections = ['listening_modes', 'smart_dj', 'trending_top50'].filter((id) => !existingIds.has(id));
      if (newSections.length) {
        const browseIdx = effectiveOrder.findIndex((s) => s.id === 'categories_grid');
        const insertAt = browseIdx >= 0 ? browseIdx + 1 : Math.min(4, effectiveOrder.length);
        effectiveOrder.splice(insertAt, 0, ...newSections.map((id) => ({ id, visible: true })));
      }

      effectiveOrder.forEach((item) => {
        const node = host.querySelector(`[data-secid="${item.id}"]`);
        if (!node) return;
        host.appendChild(node);
        if (item.id === 'hero_banner' && $('dailyPickBanner')) {
          host.appendChild($('dailyPickBanner'));
        }
        if (item.visible === false) {
          node.classList.add('hidden');
        } else if (!['promo_banner', 'apk_strip', 'pinned_songs', 'community_songs', 'recents'].includes(item.id)) {
          node.classList.remove('hidden');
        }
      });
    }

    // 3b. Apply Main Language Filter Chips & Browse Categories Visibility
    applyHomeCategoryVisibility();
    if (isAmazonStoreMode) applyAmazonStoreModeUi();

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
    const ytUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(track.youtubeId)}`;
    if ($('ytWatchLink')) $('ytWatchLink').href = ytUrl;
    const originParam = encodeURIComponent(window.location.origin);
    frame.src = `https://www.youtube.com/embed/${encodeURIComponent(track.youtubeId)}?autoplay=1&rel=0&playsinline=1&enablejsapi=1&origin=${originParam}`;
    frame.onload = () => {
      try {
        frame.contentWindow.postMessage(JSON.stringify({ event: 'listening', id: 1 }), '*');
        frame.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'] }), '*');
        frame.contentWindow.postMessage(JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onError'] }), '*');
      } catch { /* ignore */ }
    };
    dock.classList.remove('hidden');
    $('playerArtist').textContent = track.artist;
  }

  function closeYouTubeAudioDock() {
    activeYtEmbedPlaying = false;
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
    $('addSongModal').classList.remove('hidden'); pushBrowserNavEntry('modal-addsong'); syncNativeBackAvailability();
  }

  async function handleAddMissingSongSubmit(e) {
    e.preventDefault();
    const member = getMember();
    const statusEl = $('addSongStatusMsg');
    if (!member) { openAddSongModal(); return; }

    const rawUrl = $('addSongUrlInput').value.trim();
    const title = Sec.cleanUserInputText($('addSongTitleInput').value, 120);
    const artist = Sec.cleanUserInputText($('addSongArtistInput').value, 100);
    const ownershipConfirmed = Boolean($('addSongOwnershipCheck') && $('addSongOwnershipCheck').checked);
    if (!rawUrl.startsWith('https://')) {
      statusEl.className = 'status-msg error';
      statusEl.textContent = 'Please paste a valid https:// music link.';
      return;
    }

    await Sec.locks.run('submit-missing-song', async () => {
      $('btnSubmitMissingSong').disabled = true;
      statusEl.className = 'status-msg';
      statusEl.textContent = 'Submitting to Sandify moderation queue...';
      try {
        const res = await fetch(`${API_BASE}/api/songs/submit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-User-Token': member.token },
          body: JSON.stringify({ url: rawUrl, title, artist, ownershipConfirmed })
        });
        const data = await res.json();
        if (res.status === 401 || data.requireLogin) {
          openAuthModal('Sign in to submit music.', 'login');
          return;
        }
        if (!res.ok || !data.ok) throw new Error(data.error || 'Could not submit song.');

        $('addSongUrlInput').value = '';
        $('addSongTitleInput').value = '';
        $('addSongArtistInput').value = '';
        if ($('addSongOwnershipCheck')) $('addSongOwnershipCheck').checked = false;
        statusEl.className = 'status-msg success';

        if (data.moderationStatus === 'pending') {
          statusEl.textContent = data.message || 'Submitted for moderation review! It will appear publicly once approved by Admin.';
          showToast('Submitted for Admin moderation review!');
        } else if (data.track) {
          const addedTrack = sanitizeTrack(data.track);
          statusEl.textContent = `"${addedTrack.title}" is already approved on Sandify!`;
          setTimeout(() => {
            $('addSongModal').classList.add('hidden');
            playFromQueue([addedTrack], 0, false);
          }, 700);
        }
      } catch (err) {
        statusEl.className = 'status-msg error';
        statusEl.textContent = Sec.cleanUserInputText(err.message || 'Failed to publish song.', 160);
      } finally {
        $('btnSubmitMissingSong').disabled = false;
      }
    });
  }

  // Official Spotify OAuth Connect (Compliant Web API metadata import)
  async function startSpotifyOAuthConnect() {
    if (!getMember()) {
      openAuthModal('Sign in to Sandify first, then connect Spotify to import your playlists.', 'signup');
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

    statusEl.textContent = 'Connecting your Spotify account...';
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
      statusEl.textContent = `Spotify connected! Select any playlist below or paste a Spotify playlist link to import.`;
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

  // Persistent Spotify OAuth Session Helpers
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
      $('btnConnectSpotifyOAuth').textContent = connected ? 'Spotify Connected' : 'Connect Spotify Account';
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
    if (window.SandifyAndroid && typeof window.SandifyAndroid.shareText === 'function') {
      try {
        window.SandifyAndroid.shareText(track.title, `${text} ${shareUrl}`);
        return;
      } catch { /* fallback */ }
    }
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


  // Phase 3: Accessible Confirm Dialog, Multi-Song Selection & Custom EQ Presets
  let pendingConfirmCallback = null;
  let pendingRenamePresetId = '';

  function openConfirmDialog({ title, message, confirmLabel = 'Confirm', onConfirm }) {
    pendingConfirmCallback = typeof onConfirm === 'function' ? onConfirm : null;
    if ($('confirmActionTitle')) $('confirmActionTitle').textContent = title || 'Confirm Action';
    if ($('confirmActionMsg')) $('confirmActionMsg').textContent = message || 'Are you sure you want to continue?';
    if ($('btnConfirmYes')) $('btnConfirmYes').textContent = confirmLabel;
    if ($('confirmActionModal')) {
      $('confirmActionModal').classList.remove('hidden');
      pushBrowserNavEntry('modal-confirm');
      syncNativeBackAvailability();
    }
  }
  function closeConfirmDialog() {
    pendingConfirmCallback = null;
    if ($('confirmActionModal')) $('confirmActionModal').classList.add('hidden');
    syncNativeBackAvailability();
  }
  function openRenamePresetDialog(presetId, currentName) {
    pendingRenamePresetId = presetId;
    if ($('renamePresetInput')) $('renamePresetInput').value = currentName || '';
    if ($('renamePresetStatus')) $('renamePresetStatus').textContent = '';
    if ($('renamePresetModal')) {
      $('renamePresetModal').classList.remove('hidden');
      pushBrowserNavEntry('modal-renameeq');
      syncNativeBackAvailability();
      setTimeout(() => { if ($('renamePresetInput')) $('renamePresetInput').focus(); }, 60);
    }
  }
  function closeRenamePresetDialog() {
    pendingRenamePresetId = '';
    if ($('renamePresetModal')) $('renamePresetModal').classList.add('hidden');
    syncNativeBackAvailability();
  }

  let multiSelectActive = false;
  let multiSelectScope = '';
  let multiSelectAvailableTracks = [];
  const selectedTracksMap = new Map();
  let pendingBulkAddTracks = [];

  function updateMultiSelectBarUi() {
    const bar = $('multiSelectBar');
    if (bar) bar.classList.toggle('hidden', !multiSelectActive);
    const cnt = selectedTracksMap.size;
    if ($('multiSelectCountLabel')) $('multiSelectCountLabel').textContent = `${cnt} selected`;
    if ($('btnMsAddToPlaylist')) $('btnMsAddToPlaylist').disabled = cnt === 0;
    if ($('btnDetailSelectMode')) {
      const isDet = multiSelectActive && multiSelectScope === 'playlist';
      $('btnDetailSelectMode').textContent = isDet ? 'Done Selecting' : 'Select Songs';
      $('btnDetailSelectMode').classList.toggle('btn-primary', isDet);
      $('btnDetailSelectMode').classList.toggle('btn-secondary', !isDet);
    }
    if ($('btnSearchSelectMode')) {
      const isSrch = multiSelectActive && multiSelectScope === 'search';
      $('btnSearchSelectMode').textContent = isSrch ? 'Done Selecting' : 'Select Songs';
      $('btnSearchSelectMode').classList.toggle('btn-primary', isSrch);
      $('btnSearchSelectMode').classList.toggle('btn-secondary', !isSrch);
    }
  }
  function toggleTrackMultiSelect(track, rowEl, isChecked) {
    if (!track || !track.id) return;
    if (isChecked) selectedTracksMap.set(track.id, sanitizeTrack(track));
    else selectedTracksMap.delete(track.id);
    if (rowEl) rowEl.classList.toggle('is-selected', isChecked);
    updateMultiSelectBarUi();
  }
  function rerenderActiveMultiSelectScope() {
    if (multiSelectScope === 'playlist' && currentDetailState) renderDetailTrackList(currentDetailState.tracks || []);
    else if (multiSelectScope === 'search' && lastSearchPayload) renderCategorizedSearchView(lastSearchPayload, activeSearchTab);
  }
  function enterMultiSelectMode(scope, tracks) {
    if (!Array.isArray(tracks) || !tracks.length) { showToast('No songs available to select.'); return; }
    if (multiSelectActive && multiSelectScope === scope) { exitMultiSelectMode(true); return; }
    multiSelectActive = true;
    multiSelectScope = scope;
    multiSelectAvailableTracks = tracks.slice();
    selectedTracksMap.clear();
    updateMultiSelectBarUi();
    rerenderActiveMultiSelectScope();
  }
  function exitMultiSelectMode(shouldRerender = true) {
    const prevScope = multiSelectScope;
    multiSelectActive = false;
    multiSelectScope = '';
    multiSelectAvailableTracks = [];
    selectedTracksMap.clear();
    updateMultiSelectBarUi();
    if (shouldRerender) {
      if (prevScope === 'playlist' && currentDetailState) renderDetailTrackList(currentDetailState.tracks || []);
      else if (prevScope === 'search' && lastSearchPayload) renderCategorizedSearchView(lastSearchPayload, activeSearchTab);
    }
  }
  function selectAllVisibleMultiTracks() {
    if (!multiSelectActive) return;
    multiSelectAvailableTracks.forEach((tr) => { if (tr && tr.id) selectedTracksMap.set(tr.id, sanitizeTrack(tr)); });
    updateMultiSelectBarUi();
    rerenderActiveMultiSelectScope();
  }
  function deselectAllMultiTracks() {
    if (!multiSelectActive) return;
    selectedTracksMap.clear();
    updateMultiSelectBarUi();
    rerenderActiveMultiSelectScope();
  }

  function renderCustomEqPresetsList() {
    const host = $('customEqList');
    const badge = $('customEqCountBadge');
    const eng = getEngine();
    if (!host || !eng || typeof eng.getCustomPresets !== 'function') return;
    const list = eng.getCustomPresets();
    if (badge) badge.textContent = `${list.length} saved`;
    host.textContent = '';
    if (!list.length) {
      const p = document.createElement('p');
      p.className = 'status-msg';
      p.textContent = 'No custom presets yet. Adjust the 5 sliders above, enter a name, and tap Save Preset.';
      host.appendChild(p);
      return;
    }
    const frag = document.createDocumentFragment();
    list.forEach((preset) => {
      const isActive = eng.state.eqPreset === `custom:${preset.id}`;
      const row = document.createElement('div');
      row.className = isActive ? 'sp-ceq-row active' : 'sp-ceq-row';

      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = isActive ? 'sp-ceq-load active' : 'sp-ceq-load';
      loadBtn.textContent = preset.name;
      loadBtn.setAttribute('aria-label', `Load custom preset ${preset.name}`);
      loadBtn.addEventListener('click', () => {
        const res = eng.applyCustomPreset(preset.id);
        if (res.ok) { syncEqAndCrossfadeUi(); renderCustomEqPresetsList(); showToast(`Custom Equalizer: ${res.label}`); }
        else showToast(res.error || 'Could not load preset.');
      });

      const actions = document.createElement('div');
      actions.className = 'sp-ceq-actions';
      const renBtn = document.createElement('button');
      renBtn.type = 'button';
      renBtn.className = 'sp-act-btn';
      renBtn.textContent = 'Rename';
      renBtn.addEventListener('click', () => openRenamePresetDialog(preset.id, preset.name));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'sp-act-btn sp-act-danger';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', () => {
        openConfirmDialog({
          title: 'Delete Custom Preset',
          message: `Permanently delete custom preset "${preset.name}"?`,
          confirmLabel: 'Delete Preset',
          onConfirm: () => {
            const res = eng.deleteCustomPreset(preset.id);
            if (res.ok) { syncEqAndCrossfadeUi(); renderCustomEqPresetsList(); showToast(`Deleted "${preset.name}".`); }
            else showToast(res.error || 'Could not delete preset.');
          }
        });
      });
      actions.append(renBtn, delBtn);
      row.append(loadBtn, actions);
      frag.appendChild(row);
    });
    host.appendChild(frag);
  }

  function openAddToPlaylistPicker(trackOrTracks) {
    const batch = Array.isArray(trackOrTracks)
      ? trackOrTracks.filter((t) => t && t.id).map((t) => sanitizeTrack(t))
      : (trackOrTracks && trackOrTracks.id ? [sanitizeTrack(trackOrTracks)] : []);
    if (!batch.length) { showToast('Please select at least one song first.'); return; }
    pendingBulkAddTracks = batch;
    menuTargetTrack = batch[0];
    const list = $('addToPlPickerList');
    list.textContent = '';

    const summaryBox = $('addToPlSelectedSummary');
    if (summaryBox) {
      summaryBox.textContent = '';
      if (batch.length > 1) {
        const hdr = document.createElement('div');
        hdr.className = 'sp-ms-preview-head';
        hdr.textContent = `Selected (${batch.length} songs):`;
        const ul = document.createElement('ul');
        ul.className = 'sp-ms-preview-list';
        batch.slice(0, 8).forEach((tr) => {
          const li = document.createElement('li');
          li.textContent = `${tr.title} — ${tr.artist}`;
          ul.appendChild(li);
        });
        if (batch.length > 8) {
          const more = document.createElement('li');
          more.textContent = `+ ${batch.length - 8} more song(s)`;
          ul.appendChild(more);
        }
        summaryBox.append(hdr, ul);
        summaryBox.classList.remove('hidden');
      } else {
        summaryBox.classList.add('hidden');
      }
    }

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
      btn.textContent = batch.length > 1 ? `+ Add (${batch.length})` : '+ Add';
      btn.addEventListener('click', onPick);
      row.append(info, btn);
      list.appendChild(row);
    };

    addRow('Liked Songs', 'Personal library', () => {
      let addedCount = 0; let dupCount = 0;
      batch.forEach((tr) => { if (!isLiked(tr.id)) { toggleLike(tr); addedCount++; } else dupCount++; });
      $('addToPlModal').classList.add('hidden');
      pendingBulkAddTracks = [];
      if (multiSelectActive) exitMultiSelectMode(true);
      if (addedCount === 0) showToast('Selected song(s) are already in Liked Songs.');
      else if (batch.length === 1) showToast(`Added "${batch[0].title}" to Liked Songs!`);
      else showToast(`Added ${addedCount} song(s) to Liked Songs${dupCount ? ` (${dupCount} duplicate skipped)` : ''}.`);
    });

    pls.forEach((pl) => {
      addRow(pl.name, `${pl.tracks.length} songs`, () => {
        const existingIds = new Set(pl.tracks.map((t) => t.id));
        const toInsert = []; let dupCount = 0;
        batch.forEach((tr) => { if (existingIds.has(tr.id)) dupCount++; else { existingIds.add(tr.id); toInsert.push(tr); } });
        if (toInsert.length) {
          pl.tracks = toInsert.concat(pl.tracks);
          writeLocalJson(LS_PLAYLISTS, pls);
          renderLibraryAll();
        }
        $('addToPlModal').classList.add('hidden');
        pendingBulkAddTracks = [];
        if (multiSelectActive) exitMultiSelectMode(true);
        if (toInsert.length === 0) showToast(`All selected songs are already in "${pl.name}".`);
        else if (batch.length === 1) showToast(`Added "${batch[0].title}" to "${pl.name}"!`);
        else showToast(`Added ${toInsert.length} song(s) to "${pl.name}"${dupCount ? ` (${dupCount} duplicate skipped)` : ''}.`);
      });
    });

    $('addToPlModal').classList.remove('hidden'); pushBrowserNavEntry('modal-addtopl'); syncNativeBackAvailability();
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
        if (activeNativeMedia3 && window.SandifyAndroid) window.SandifyAndroid.pauseNative();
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
      ['Release Year', track.year ? String(track.year) : 'Not listed']
    ];
    if (track.quality || track.bitrate) {
      rows.push(['Audio Quality', String(track.quality || track.bitrate)]);
    }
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
    $('creditsModal').classList.remove('hidden'); pushBrowserNavEntry('modal-credits'); syncNativeBackAvailability();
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
    $('codeModal').classList.remove('hidden'); pushBrowserNavEntry('modal-code'); syncNativeBackAvailability();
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
      openDynamicCollection(primary, 'ARTIST', `Top tracks by ${primary}`, primary, 'grad-radio-gold', true, $('aboutArtistPhoto') ? $('aboutArtistPhoto').src : track.cover, { mode: 'artist', artistName: primary });
    } else if (action === 'save_offline') {
      saveTrackForOffline(track);
    } else if (action === 'start_jam') {
      shareTrackLink(track, true);
    } else if (action === 'exclude_taste') {
      toggleExcludeTrackFromTaste(track);
    } else if (action === 'sleep_timer') {
      updateSleepTimerBadges();
      $('sleepTimerModal').classList.remove('hidden'); pushBrowserNavEntry('modal-sleep'); syncNativeBackAvailability();
    } else if (action === 'song_radio') {
      showToast(`Starting Song Radio for "${track.title}"...`);
      await playFromQueue([track], 0, false, `${track.title} Radio`, false);
      refillTasteBasedAutoQueue(track);
    } else if (action === 'credits') {
      openSongCreditsModal(track);
    } else if (action === 'sandify_code') {
      openSandifyCodeModal(track);
    } else if (action === 'report_song') {
      const reportTitle = `${track.title || ''} - ${track.artist || ''}`.trim();
      const reportUrl = track.youtubeId
        ? `https://www.youtube.com/watch?v=${encodeURIComponent(track.youtubeId)}`
        : (track.spotifyUrl || `${window.location.origin}/?play=${encodeURIComponent(track.title || '')}`);
      const dest = `/dmca.html?title=${encodeURIComponent(reportTitle)}&url=${encodeURIComponent(reportUrl)}`;
      window.open(dest, '_blank', 'noopener,noreferrer');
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
  let guardBaseUrl = '';

  function getGuardBaseUrl() {
    if (!guardBaseUrl) {
      guardBaseUrl = window.location.pathname + window.location.search;
    }
    return guardBaseUrl;
  }

  function pushRealGestureGuard() {
    pushBrowserNavEntry('overlay');
    syncNativeBackAvailability();
  }

  function isPermittedAudioPlayingNow() {
    const audio = $('audioEngine');
    return Boolean((audio && !audio.paused && !audio.ended && audio.currentSrc) || (activeNativeMedia3 && nativeMedia3Playing));
  }

  function isAnyAudioPlaying() {
    if (isPermittedAudioPlayingNow()) return true;
    return Boolean(activeYtEmbedPlaying && !userPausedAudio);
  }

  function handleSmartBackPress(fromPopState = false) {
    // 1. If Exit Confirmation popup is open -> close it cleanly (never trap user)
    const exitModal = $('exitConfirmModal');
    if (exitModal && !exitModal.classList.contains('hidden')) {
      exitModal.classList.add('hidden');
      syncNativeBackAvailability();
      return 'CONSUMED';
    }

    // 2. Close 3-dot Track Options bottom sheet first (music keeps playing!)
    if ($('trackMenuSheet') && !$('trackMenuSheet').classList.contains('hidden')) {
      lastHomeBackTapMs = 0;
      closeTrackOptionsMenu();
      syncNativeBackAvailability();
      return 'CONSUMED';
    }

    // 3. Close any open modal (Settings, Account, Queue, Equalizer, Sleep Timer, etc.)
    if ($('apkUpdatePopupModal') && !$('apkUpdatePopupModal').classList.contains('hidden')) {
      if (!publicConfig.apkForceUpdate) {
        $('apkUpdatePopupModal').classList.add('hidden');
        syncNativeBackAvailability();
      }
      return 'CONSUMED';
    }
    if ($('sandifyAiOverlay') && !$('sandifyAiOverlay').classList.contains('hidden')) {
      lastHomeBackTapMs = 0;
      if (window.SandifyAiAssistant && typeof window.SandifyAiAssistant.close === 'function') {
        window.SandifyAiAssistant.close();
      } else {
        $('sandifyAiOverlay').classList.add('hidden');
      }
      syncNativeBackAvailability();
      return 'CONSUMED';
    }
    const modals = ['aiMoodModal', 'voiceSearchModal', 'dailyNotifModal', 'drivingModeOverlay', 'confirmActionModal', 'renamePresetModal', 'statsModal', 'sharePlaylistModal', 'artistHubModal', 'apkReleaseModal', 'addToPlModal', 'sleepTimerModal', 'creditsModal', 'codeModal', 'boostModal', 'addSongModal', 'queueModal', 'createPlModal', 'authModal'];
    for (const id of modals) {
      if ($(id) && !$(id).classList.contains('hidden')) {
        lastHomeBackTapMs = 0;
        $(id).classList.add('hidden');
        syncNativeBackAvailability();
        return 'CONSUMED';
      }
    }

    // 4. Minimize Full-Screen Now Playing sheet -> return to previous screen with mini-player & music continuing!
    if ($('nowPlayingSheet') && !$('nowPlayingSheet').classList.contains('hidden')) {
      lastHomeBackTapMs = 0;
      closeNowPlayingSheet();
      syncNativeBackAvailability();
      return 'CONSUMED';
    }

    // 5. Pop ONE level back in the internal multi-level SPA Navigation Stack (Album -> Artist -> Search -> Home, Library -> Playlist -> Library -> Home, etc.)
    if (navStack.length > 1) {
      lastHomeBackTapMs = 0;
      navStack.pop();
      const prev = navStack[navStack.length - 1];
      suppressHistoryPush = true;
      try {
        if (prev.view === 'playlist' && prev.detailState) {
          openStaticPlaylistView(prev.detailState, { skipHistory: true, restoreScrollTop: prev.scrollTop || 0 });
        } else {
          applyViewVisibility(prev.view || 'home', prev.scrollTop || 0);
        }
      } finally {
        suppressHistoryPush = false;
      }
      return 'CONSUMED';
    }

    // Fallback safety if activeView somehow drifted without navStack
    if (activeView !== 'home') {
      lastHomeBackTapMs = 0;
      applyViewVisibility('home', 0);
      return 'CONSUMED';
    }

    // 6. Genuinely on Root Home screen with zero internal screens/overlays remaining:
    //    - 1st Back press: show clear warning toast (protects accidental exit)
    //    - 2nd Back press (within 3.5s):
    //        * If permitted music is playing -> MINIMIZE_BG (app moves to background, music keeps playing!)
    //        * If idle -> EXIT_SYSTEM (clean native Android back exit, NO System.exit!)
    const now = Date.now();
    if (now - lastHomeBackTapMs > 3500) {
      lastHomeBackTapMs = now;
      if (fromPopState) pushBrowserNavEntry('root-guard');
      showToast(isPermittedAudioPlayingNow()
        ? 'Press Back again to minimize (music keeps playing)'
        : 'Press Back again to exit Sandify');
      return 'CONSUMED';
    }

    lastHomeBackTapMs = 0;
    const hasModernNativeBack = Boolean(window.SandifyAndroid && typeof window.SandifyAndroid.minimizeApp === 'function');
    if (isPermittedAudioPlayingNow()) {
      if (hasModernNativeBack) {
        if (fromPopState) window.SandifyAndroid.minimizeApp();
        return 'MINIMIZE_BG';
      }
      // Existing installed APKs (v4.6 - v5.6): show Yes/No modal so user doesn't accidentally kill music!
      if (exitModal) {
        exitModal.classList.remove('hidden');
        pushBrowserNavEntry('modal-exit');
      }
      return 'CONSUMED';
    }
    // Existing installed APKs (v4.6 - v5.6) ignore JS return string — trigger clean exit directly!
    if (!hasModernNativeBack && window.SandifyAndroid && typeof window.SandifyAndroid.exitApp === 'function') {
      confirmExitApp();
      return 'EXIT_SYSTEM';
    }
    return 'EXIT_SYSTEM';
  }

  function confirmExitApp() {
    allowRealExit = true;
    if ($('exitConfirmModal')) $('exitConfirmModal').classList.add('hidden');
    if (isPermittedAudioPlayingNow() && window.SandifyAndroid && typeof window.SandifyAndroid.minimizeApp === 'function') {
      window.SandifyAndroid.minimizeApp();
      return;
    }
    closeYouTubeAudioDock();
    if (window.SandifyAndroid && typeof window.SandifyAndroid.exitApp === 'function') {
      window.SandifyAndroid.exitApp();
      return;
    }
    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App && typeof window.Capacitor.Plugins.App.exitApp === 'function') {
      window.Capacitor.Plugins.App.exitApp();
      return;
    }
    try { window.close(); } catch { /* ignore */ }
  }

  window.sandifyHandleBack = () => handleSmartBackPress(false);
  window.sandifySyncBackBridge = () => syncNativeBackAvailability();

  // Phase 6 Native Android Hook: Pause automatically when headphones / Bluetooth disconnect
  window.sandifyOnAudioBecomingNoisy = () => {
    const audio = $('audioEngine');
    if (activeYtEmbedPlaying && !userPausedAudio) {
      userPausedAudio = true;
      sendYtIframeCommand('pauseVideo');
      updatePlayerButtons();
      showToast('Audio device disconnected — playback paused.');
      return;
    }
    if (activeNativeMedia3 && nativeMedia3Playing && window.SandifyAndroid) {
      userPausedAudio = true;
      nativeMedia3Playing = false;
      window.SandifyAndroid.pauseNative();
      updatePlayerButtons();
      showToast('Audio device disconnected — playback paused.');
      return;
    }
    if (audio && !audio.paused) {
      userPausedAudio = true;
      audio.pause();
      updatePlayerButtons();
      showToast('Audio device disconnected — playback paused.');
    }
  };

  // Phase 6 Native Android Hook: Instant ConnectivityManager network status callback
  window.sandifyOnNativeNetworkChange = (isOnline) => {
    const badge = $('offlineStatusBadge');
    if (isOnline) {
      if (badge) badge.classList.add('hidden');
      syncGuestDeviceWithServer(0);
      if (!homeFeed.popularAlbums.length) loadDynamicHomeFeed();
      showToast('Back online!');
    } else {
      if (badge) badge.classList.remove('hidden');
      showToast('Offline Mode — Saved offline & local audio remain available.');
    }
  };

  function enrichDeviceLabelFromNativeBridge() {
    if (window.SandifyAndroid && typeof window.SandifyAndroid.getAppInfo === 'function') {
      try {
        const info = JSON.parse(window.SandifyAndroid.getAppInfo() || '{}');
        if (info && info.versionName) {
          deviceType = `Android APK v${Sec.cleanUserInputText(String(info.versionName), 16)}`;
          updateDeviceBadgeUi();
        }
      } catch { /* ignore */ }
    }
  }

  window.addEventListener('popstate', () => {
    if (allowRealExit || hasNativeBackBridge()) return;
    handleSmartBackPress(true);
  });

  let rootUserGestureArmed = false;

  function setupNativeApkBackGuard() {
    if (!hasNativeBackBridge()) {
      try {
        window.history.replaceState({ sf: 0, navTag: 'home' }, '', `${getGuardBaseUrl()}#sf=0`);
        guardSeq = 1;
        window.history.pushState({ sf: 1, navTag: 'root-guard' }, '', `${getGuardBaseUrl()}#sf=1`);
      } catch { /* ignore */ }
    }

    // Arm ONE genuine user-activated history entry on first tap for older APKs without native Back bridge
    const armOnceOnGesture = () => {
      if (rootUserGestureArmed || allowRealExit) return;
      if (window.SandifyAndroid && typeof window.SandifyAndroid.exitApp === 'function') {
        rootUserGestureArmed = true;
        return;
      }
      rootUserGestureArmed = true;
      pushBrowserNavEntry('root-gesture');
    };
    document.addEventListener('pointerdown', armOnceOnGesture, { passive: true, once: true, capture: true });

    // YouTube IFrame postMessage state listener for automatic next song when YT video ends (state === 0)
    window.addEventListener('message', (ev) => {
      if (!activeYtEmbedPlaying) return;
      if (ev.origin !== 'https://www.youtube.com' && ev.origin !== 'https://www.youtube-nocookie.com') return;
      try {
        const msg = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
        const st = (msg && msg.event === 'onStateChange') ? msg.info
          : (msg && msg.event === 'infoDelivery' && msg.info && typeof msg.info.playerState === 'number') ? msg.info.playerState
          : null;
        if (msg && msg.event === 'onError') {
          userPausedAudio = true;
          updatePlayerButtons();
          showPlaybackError('This YouTube video cannot be embedded here. Tap "Watch on YouTube" or skip to Next.');
          return;
        }
        if (st === 0) {
          if (sleepStopEndOfTrack) {
            clearSleepTimer();
            showToast('Sleep timer ended — playback stopped.');
            return;
          }
          playStep(1, true);
        }
      } catch { /* ignore non-JSON */ }
    });
  }

  // ==========================================================================
  // PHASE 11: FREE DAILY AUTOMATIC MUSIC NOTIFICATION ENGINE (100% Free)
  //  - Taste, Mood, Funny & Professional 7-Day Non-Repeating Rotation
  //  - Consent-first (never auto-enables existing users without explicit opt-in)
  //  - Quiet-hours guard (blocks 10:00 PM - 06:59 AM), max 1/day
  //  - Native Android AlarmManager/BootReceiver on v6.3+ APK + Auto-Update OTA
  //    In-App & Browser/PWA Notification fallback on existing older APKs & Web!
  // ==========================================================================
  const FALLBACK_DAILY_TEMPLATES = [
    { id: 'nt_discovery',  category: 'discovery',  tone: 'funny',        enabled: true, title: 'SANDIFY – Mood Upgrade Time',        body: 'Kaam aur tension ko thoda mute karo — aaj {lang} & {artist} vibes play karo!', target: 'home' },
    { id: 'nt_hindi',      category: 'hindi',      tone: 'professional', enabled: true, title: 'SANDIFY – Today\'s Hindi Pick',      body: 'Explore today\'s fresh Hindi music collection curated for your evening.',       target: 'category:hindi' },
    { id: 'nt_punjabi',    category: 'punjabi',    tone: 'funny',        enabled: true, title: 'SANDIFY – Punjabi Beat Alert',       body: 'Volume thoda upar karo! Punjabi beats ka full mood ready hai SANDIFY par.',    target: 'category:punjabi' },
    { id: 'nt_gujarati',   category: 'gujarati',   tone: 'mood',         enabled: true, title: 'SANDIFY – Gujarati & Garba Vibes',   body: 'Garba, Lokgeet ya Gujarati hits sunne ka mood hai? Tap karke shuru karein!',   target: 'category:gujarati' },
    { id: 'nt_bhojpuri',   category: 'bhojpuri',   tone: 'funny',        enabled: true, title: 'SANDIFY – Full Energy Regional Mix', body: 'Bhojpuri & Marwadi dhamaka ready hai — boring shaam ko superhit banao!',       target: 'category:bhojpuri' },
    { id: 'nt_marwadi',    category: 'marwadi',    tone: 'mood',         enabled: true, title: 'SANDIFY – Marwadi & Rajasthani Hits',body: 'Apne favourite Marwadi & Rajasthani folk aur DJ songs ab SANDIFY par sunein.', target: 'category:marwadi' },
    { id: 'nt_trending',   category: 'trending',   tone: 'professional', enabled: true, title: 'SANDIFY – Trending Right Now',       body: 'Your daily music pick is ready! Discover what India is streaming today.',      target: 'trending' },
    { id: 'nt_playlists',  category: 'playlists',  tone: 'professional', enabled: true, title: 'SANDIFY – Curated Playlists',        body: 'Handpicked playlists for work, drive & chill — open SANDIFY and press play.',  target: 'home' },
    { id: 'nt_favourites', category: 'favourites', tone: 'funny',        enabled: true, title: 'SANDIFY – Your Favourites Miss You', body: 'Aapki Liked Songs playlist wait kar rahi hai — aaj "{song}" fir se play ho jaye?', target: 'liked' },
    { id: 'nt_recent',     category: 'recent',     tone: 'mood',         enabled: true, title: 'SANDIFY – Pick Up Where You Left',   body: '{artist} ke vibes abhi bhi fresh hain — apni recently played queue continue karein.', target: 'recents' },
    { id: 'nt_newmusic',   category: 'new_music',  tone: 'professional', enabled: true, title: 'SANDIFY – Fresh Releases Ready',     body: 'Naye {lang} gaane catalogue mein aa gaye hain — sabse pehle SANDIFY par sunein!', target: 'new_releases' }
  ];

  const NOTIF_SLOT_TIMES = { morning: '09:00', afternoon: '14:00', evening: '19:00' };
  let activeDailyPickTarget = 'home';

  function hasNativeDailyNotifications() {
    return Boolean(
      inAndroidApk &&
      window.SandifyAndroid &&
      typeof window.SandifyAndroid.hasNativeDailyNotifications === 'function' &&
      window.SandifyAndroid.hasNativeDailyNotifications() === true
    );
  }

  function getDailyNotifPref() {
    const def = { enabled: false, consented: false, explicitOff: false, slot: 'evening', customTime: '19:00', lastShownDate: '', dismissedDate: '' };
    const saved = readLocalJson(LS_DAILY_NOTIF_PREF, null);
    if (!saved || typeof saved !== 'object') return def;
    return {
      enabled: Boolean(saved.enabled),
      consented: Boolean(saved.consented),
      explicitOff: Boolean(saved.explicitOff),
      slot: ['morning', 'afternoon', 'evening', 'custom'].includes(saved.slot) ? saved.slot : 'evening',
      customTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(saved.customTime || '')) ? String(saved.customTime) : '19:00',
      lastShownDate: String(saved.lastShownDate || ''),
      dismissedDate: String(saved.dismissedDate || '')
    };
  }

  function saveDailyNotifPref(pref) {
    writeLocalJson(LS_DAILY_NOTIF_PREF, pref);
    updateNotifBellUi();
  }

  function getEffectiveNotifHHMM(pref) {
    if (pref.slot === 'custom') return pref.customTime || '19:00';
    return NOTIF_SLOT_TIMES[pref.slot] || '19:00';
  }

  function formatHHMM12h(hhmm) {
    const parts = String(hhmm || '19:00').split(':');
    const h = Number(parts[0]) || 19;
    const m = Number(parts[1]) || 0;
    const ampm = h >= 12 ? 'PM' : 'AM';
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
  }

  function isQuietHoursTime(hhmm) {
    const h = Number(String(hhmm || '19:00').split(':')[0]);
    return !Number.isFinite(h) || h < 7 || h >= 22;
  }

  function build7DayNotificationPlan(pref) {
    const adminNotif = publicConfig.dailyNotifications || {};
    const poolRaw = (Array.isArray(adminNotif.templates) && adminNotif.templates.length)
      ? adminNotif.templates
      : FALLBACK_DAILY_TEMPLATES;

    const liked = readLocalJson(LS_LIKED, []);
    const hist = readLocalJson(LS_HISTORY, []);
    const hasNewReleases = Array.isArray(homeFeed.newReleases) && homeFeed.newReleases.length > 0;
    const topLangKey = getTopTasteLanguage();
    const topLangCat = SANDIFY_CATEGORIES.find((c) => c.id === topLangKey);
    const topLangLabel = (topLangCat && topLangCat.label) || (homeFeed.langLabel || 'Hindi');
    const topArtist = getTopTasteArtistsList(1)[0] || (hist[0] && hist[0].artist) || 'your favourite artist';
    const favSong = (liked[0] && liked[0].title) || (hist[0] && hist[0].title) || 'your top track';

    // Filter strictly to valid, enabled templates backed by real user/catalogue data!
    const eligible = poolRaw.filter((t) => {
      if (!t || t.enabled === false || !t.title || !t.body) return false;
      if (t.category === 'favourites' && !liked.length) return false;
      if (t.category === 'recent' && !hist.length) return false;
      if (t.category === 'new_music' && !hasNewReleases) return false;
      return true;
    });

    const usable = eligible.length ? eligible : FALLBACK_DAILY_TEMPLATES.filter((t) => !['favourites', 'recent', 'new_music'].includes(t.category));

    // Prioritize customer's actual top language & mood without repeating consecutive categories!
    const prioritized = usable.slice().sort((a, b) => {
      const score = (item) => {
        if (item.category === topLangKey) return 5;
        if (item.category === 'favourites' && liked.length >= 2) return 4;
        if (item.category === 'recent' && hist.length >= 2) return 3;
        if (item.category === 'discovery') return 2;
        return 1;
      };
      return score(b) - score(a);
    });

    // Deterministic day-of-year rotation so messages vary cleanly day by day & never duplicate back-to-back
    const now = new Date();
    const daySeed = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000);
    const hhmm = getEffectiveNotifHHMM(pref);
    const [hh, mm] = hhmm.split(':').map((n) => Number(n) || 0);

    const plan = [];
    let lastCategory = '';
    const usedIds = new Set();

    for (let d = 0; d < 7; d++) {
      const targetDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d, hh, mm, 0, 0);
      if (targetDate.getTime() <= Date.now() + 30000) {
        targetDate.setDate(targetDate.getDate() + 7);
      }

      // Pick next template that hasn't been used in this 7-day window and differs from previous day's category
      let pick = null;
      for (let step = 0; step < prioritized.length; step++) {
        const cand = prioritized[(daySeed + d + step) % prioritized.length];
        if (!usedIds.has(cand.id) && cand.category !== lastCategory) {
          pick = cand;
          break;
        }
      }
      if (!pick) pick = prioritized[(daySeed + d) % prioritized.length];
      usedIds.add(pick.id);
      lastCategory = pick.category;

      const fillTokens = (str) => String(str || '')
        .replace(/\{artist\}/gi, Sec.cleanUserInputText(topArtist, 32))
        .replace(/\{lang\}/gi, Sec.cleanUserInputText(topLangLabel, 24))
        .replace(/\{song\}/gi, Sec.cleanUserInputText(favSong, 36));

      let target = pick.target || 'home';
      if (pick.category === 'discovery' && topLangKey && topLangKey !== 'hindi') {
        target = `category:${topLangKey}`;
      }

      plan.push({
        dayOffset: d,
        dayLabel: targetDate.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }),
        timeLabel: formatHHMM12h(hhmm),
        triggerAtMs: targetDate.getTime(),
        category: pick.category,
        tone: pick.tone || 'mood',
        title: fillTokens(pick.title),
        body: fillTokens(pick.body),
        target
      });
    }

    plan.sort((a, b) => a.triggerAtMs - b.triggerAtMs);
    return plan;
  }

  async function syncDailyNotifPrefToServer(pref) {
    if (!navigator.onLine || !deviceId) return;
    const mode = hasNativeDailyNotifications() ? 'native_apk' : (inAndroidApk ? 'legacy_apk' : 'web');
    try {
      await fetch(`${API_BASE}/api/notifications/prefs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId,
          enabled: Boolean(pref.enabled),
          timeSlot: pref.enabled ? pref.slot : 'off',
          customTime: getEffectiveNotifHHMM(pref),
          topLang: getTopTasteLanguage(),
          clientMode: mode
        })
      });
    } catch { /* non-blocking */ }
  }

  function updateNotifBellUi() {
    const pref = getDailyNotifPref();
    const adminNotif = publicConfig.dailyNotifications || {};
    const active = Boolean(pref.enabled && adminNotif.enabled !== false && !adminNotif.paused);
    if ($('btnOpenNotifSettings')) {
      $('btnOpenNotifSettings').classList.toggle('active', active);
      $('btnOpenNotifSettings').title = active ? `Daily Music Alerts ON (${formatHHMM12h(getEffectiveNotifHHMM(pref))})` : 'Daily Music Notifications (OFF)';
    }
  }

  function maybeShowInAppDailyPick(pref, plan) {
    const banner = $('dailyPickBanner');
    if (!banner || !pref.enabled || !plan.length) {
      if (banner) banner.classList.add('hidden');
      return;
    }
    const today = todayKeyIST();
    if (pref.dismissedDate === today) {
      banner.classList.add('hidden');
      return;
    }
    // Pick today's unique message (max 1/day)
    const todayPick = plan[0];
    activeDailyPickTarget = todayPick.target || 'home';
    if ($('dailyPickTag')) $('dailyPickTag').textContent = `DAILY MUSIC PICK • ${String(todayPick.tone || 'MOOD').toUpperCase()}`;
    if ($('dailyPickTitle')) $('dailyPickTitle').textContent = todayPick.title;
    if ($('dailyPickBody')) $('dailyPickBody').textContent = todayPick.body;
    banner.classList.remove('hidden');

    // On Web / Chrome PWA (where Notification permission is already granted), also deliver 1 daily browser notification at/after chosen time!
    if (!hasNativeDailyNotifications() && pref.lastShownDate !== today && 'Notification' in window && Notification.permission === 'granted') {
      const hhmm = getEffectiveNotifHHMM(pref);
      const [h, m] = hhmm.split(':').map((n) => Number(n) || 0);
      const now = new Date();
      if (now.getHours() > h || (now.getHours() === h && now.getMinutes() >= m)) {
        pref.lastShownDate = today;
        saveDailyNotifPref(pref);
        fireWebLocalNotification(todayPick.title, todayPick.body, todayPick.target);
      }
    }
  }

  async function fireWebLocalNotification(title, body, target) {
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg && typeof reg.showNotification === 'function') {
          await reg.showNotification(title, {
            body,
            icon: '/icons/icon-192.png',
            badge: '/icons/favicon.png',
            tag: 'sandify-daily-music',
            renotify: true,
            data: { target: target || 'home' }
          });
          return true;
        }
      }
      if ('Notification' in window && Notification.permission === 'granted') {
        const n = new Notification(title, { body, icon: '/icons/icon-192.png', tag: 'sandify-daily-music' });
        n.onclick = () => { window.focus(); handleNotifDeepLinkTarget(target || 'home'); };
        return true;
      }
    } catch { /* fallback */ }
    return false;
  }

  function refreshDailyNotificationSchedule(syncServer = false) {
    const pref = getDailyNotifPref();
    const adminNotif = publicConfig.dailyNotifications || {};
    if (hasNativeDailyNotifications() && !pref.enabled && !pref.explicitOff && adminNotif.enabled !== false && !adminNotif.paused) {
      const hasPerm = (typeof window.SandifyAndroid.hasNotificationPermission !== 'function') || window.SandifyAndroid.hasNotificationPermission();
      if (hasPerm) {
        pref.enabled = true;
        pref.consented = true;
        saveDailyNotifPref(pref);
      }
    }
    updateNotifBellUi();

    // Respect Admin Pause / Global Disable or User Opt-Out immediately!
    if (!pref.enabled || adminNotif.enabled === false || adminNotif.paused) {
      if (hasNativeDailyNotifications()) {
        try { window.SandifyAndroid.cancelDailyNotifications(); } catch { /* ignore */ }
      }
      if ($('dailyPickBanner')) $('dailyPickBanner').classList.add('hidden');
      if (syncServer) syncDailyNotifPrefToServer(pref);
      return [];
    }

    const plan = build7DayNotificationPlan(pref);
    if (hasNativeDailyNotifications()) {
      try {
        window.SandifyAndroid.scheduleDailyNotifications(JSON.stringify(plan));
      } catch { /* ignore */ }
    }
    maybeShowInAppDailyPick(pref, plan);
    if (syncServer) syncDailyNotifPrefToServer(pref);
    return plan;
  }

  function renderDailyNotifModalUi() {
    const pref = getDailyNotifPref();
    const adminNotif = publicConfig.dailyNotifications || {};
    const hhmm = getEffectiveNotifHHMM(pref);
    const plan = build7DayNotificationPlan(pref);

    if ($('notifCapabilityNote')) {
      if (adminNotif.enabled === false || adminNotif.paused) {
        $('notifCapabilityNote').textContent = 'Daily notification campaigns are currently paused by the SANDIFY Administrator.';
      } else if (hasNativeDailyNotifications()) {
        $('notifCapabilityNote').textContent = 'Native Android On-Device Scheduler Active: Upcoming 7 days of notifications are scheduled locally on your phone (works even when app is closed & recovers after restart).';
      } else if (inAndroidApk) {
        $('notifCapabilityNote').textContent = 'Auto-Update Mode (Existing APK): Personalized daily music picks & reminders activate immediately when you open SANDIFY. For background notifications while the app is completely closed, an optional APK update is required.';
      } else {
        $('notifCapabilityNote').textContent = 'Web / PWA Mode: Allow browser notifications to receive daily personalized music alerts & reminders (max 1/day, never during quiet hours 10 PM – 7 AM).';
      }
    }

    if ($('notifStateBadge')) {
      $('notifStateBadge').textContent = (adminNotif.paused || adminNotif.enabled === false)
        ? 'PAUSED BY ADMIN'
        : (pref.enabled ? `ON • ${formatHHMM12h(hhmm)}` : 'OFF');
    }
    if ($('btnNotifEnable')) $('btnNotifEnable').textContent = pref.enabled ? 'Refresh 7-Day Schedule' : 'Enable Daily Notifications';
    if ($('btnNotifDisable')) $('btnNotifDisable').classList.toggle('hidden', !pref.enabled);
    if ($('btnNotifOsSettings')) $('btnNotifOsSettings').classList.toggle('hidden', !(inAndroidApk && window.SandifyAndroid && typeof window.SandifyAndroid.openNotificationSettings === 'function'));
    if ($('notifSelectedTimeLbl')) $('notifSelectedTimeLbl').textContent = formatHHMM12h(hhmm);
    if ($('notifCustomTimeRow')) $('notifCustomTimeRow').classList.toggle('hidden', pref.slot !== 'custom');
    if ($('notifCustomTimeInput')) $('notifCustomTimeInput').value = pref.customTime || '19:00';
    document.querySelectorAll('[data-notifslot]').forEach((b) => {
      b.classList.toggle('active', b.dataset.notifslot === pref.slot);
    });

    const topLang = getTopTasteLanguage();
    const topArt = getTopTasteArtistsList(1)[0];
    if ($('notifTasteSummary')) {
      $('notifTasteSummary').textContent = topArt ? `Taste: ${topLang.toUpperCase()} • ${topArt}` : `Taste: ${topLang.toUpperCase()}`;
    }

    const list = $('notifPreviewList');
    if (list) {
      list.textContent = '';
      plan.forEach((item, idx) => {
        const row = document.createElement('div');
        row.className = 'sp-notif-day-row';
        const head = document.createElement('div');
        head.className = 'sp-notif-day-head';
        const left = document.createElement('span');
        left.textContent = `Day ${idx + 1} (${item.dayLabel}) • ${item.timeLabel}`;
        const right = document.createElement('span');
        right.textContent = `${item.category.toUpperCase()} • ${item.tone.toUpperCase()}`;
        head.append(left, right);
        const t = document.createElement('div');
        t.className = 'sp-notif-day-title';
        t.textContent = item.title;
        const b = document.createElement('div');
        b.className = 'sp-notif-day-body';
        b.textContent = item.body;
        row.append(head, t, b);
        list.appendChild(row);
      });
    }
  }

  function openDailyNotifModal() {
    if ($('notifSettingsStatus')) $('notifSettingsStatus').textContent = '';
    renderDailyNotifModalUi();
    if ($('dailyNotifModal')) {
      $('dailyNotifModal').classList.remove('hidden');
      pushBrowserNavEntry('modal-dailynotif');
      syncNativeBackAvailability();
    }
  }

  async function enableDailyNotificationsWithConsent() {
    const st = $('notifSettingsStatus');
    const pref = getDailyNotifPref();

    // Android 13+ Native Permission Flow (Consent-First, Non-Forced!)
    if (hasNativeDailyNotifications()) {
      if (typeof window.SandifyAndroid.hasNotificationPermission === 'function' && !window.SandifyAndroid.hasNotificationPermission()) {
        if (st) st.textContent = 'Allow SANDIFY notifications in the Android permission prompt to receive daily music recommendations.';
        window.SandifyAndroid.requestNotificationPermission();
        return;
      }
      pref.enabled = true;
      pref.consented = true;
      saveDailyNotifPref(pref);
      const plan = refreshDailyNotificationSchedule(true);
      renderDailyNotifModalUi();
      if (st) st.textContent = `Scheduled ${plan.length} unique daily notifications (at ${formatHHMM12h(getEffectiveNotifHHMM(pref))}).`;
      showToast('Daily Music Notifications Enabled!');
      return;
    }

    // Web / PWA / Existing Old APK Flow (Auto-Update OTA Safe!)
    if ('Notification' in window && Notification.permission === 'default') {
      try {
        const perm = await Notification.requestPermission();
        if (perm === 'denied') {
          pref.enabled = true;
          pref.consented = true;
          saveDailyNotifPref(pref);
          refreshDailyNotificationSchedule(true);
          renderDailyNotifModalUi();
          if (st) st.textContent = 'Browser notifications were denied — app continues working normally with In-App Daily Music Picks!';
          return;
        }
      } catch { /* continue gracefully */ }
    }
    pref.enabled = true;
    pref.consented = true;
    saveDailyNotifPref(pref);
    refreshDailyNotificationSchedule(true);
    renderDailyNotifModalUi();
    if (st) st.textContent = `Daily Music Recommendations active (${formatHHMM12h(getEffectiveNotifHHMM(pref))})!`;
    showToast('Daily Music Recommendations Enabled!');
  }

  window.sandifyOnNotifPermissionResult = (granted) => {
    const st = $('notifSettingsStatus');
    if (granted) {
      const pref = getDailyNotifPref();
      pref.enabled = true;
      pref.consented = true;
      saveDailyNotifPref(pref);
      const plan = refreshDailyNotificationSchedule(true);
      renderDailyNotifModalUi();
      if (st) st.textContent = `Permission granted! Scheduled ${plan.length} daily notifications.`;
      showToast('Daily Music Notifications Enabled!');
    } else {
      if (st) st.textContent = 'Notification permission denied — SANDIFY continues working normally. You can enable it anytime in Settings.';
    }
  };

  function disableDailyNotifications() {
    const pref = getDailyNotifPref();
    pref.enabled = false;
    pref.explicitOff = true;
    saveDailyNotifPref(pref);
    refreshDailyNotificationSchedule(true);
    renderDailyNotifModalUi();
    if ($('notifSettingsStatus')) $('notifSettingsStatus').textContent = 'Daily notifications turned off. All scheduled alerts cancelled.';
    showToast('Daily notifications turned off.');
  }

  async function sendTestDailyNotificationNow() {
    const pref = getDailyNotifPref();
    const plan = build7DayNotificationPlan(pref);
    const sample = plan[0] || FALLBACK_DAILY_TEMPLATES[0];
    const st = $('notifSettingsStatus');

    if (hasNativeDailyNotifications() && typeof window.SandifyAndroid.sendTestDailyNotification === 'function') {
      if (typeof window.SandifyAndroid.hasNotificationPermission === 'function' && !window.SandifyAndroid.hasNotificationPermission()) {
        if (st) st.textContent = 'Please allow notification permission first to preview a native Android notification.';
        window.SandifyAndroid.requestNotificationPermission();
        return;
      }
      window.SandifyAndroid.sendTestDailyNotification(sample.title, sample.body, sample.target);
      if (st) st.textContent = 'Native Android test notification sent! Check your notification shade.';
      showToast('Test notification sent!');
      return;
    }

    if ('Notification' in window) {
      if (Notification.permission === 'default') {
        try { await Notification.requestPermission(); } catch { /* ignore */ }
      }
      if (Notification.permission === 'granted') {
        const ok = await fireWebLocalNotification(sample.title, sample.body, sample.target);
        if (ok) {
          if (st) st.textContent = 'Browser test notification sent!';
          showToast('Test notification sent!');
          return;
        }
      }
    }
    // Honest fallback preview inside app for older WebViews where Notification API is unavailable
    if ($('dailyPickBanner')) {
      activeDailyPickTarget = sample.target || 'home';
      if ($('dailyPickTitle')) $('dailyPickTitle').textContent = sample.title;
      if ($('dailyPickBody')) $('dailyPickBody').textContent = sample.body;
      $('dailyPickBanner').classList.remove('hidden');
    }
    if (st) st.textContent = `Preview shown on Home (${sample.title}). System status-bar test requires browser notification permission or v6.3 APK.`;
    showToast(sample.title);
  }

  function handleNotifDeepLinkTarget(rawTarget) {
    const target = Sec.cleanUserInputText(String(rawTarget || 'home'), 80);
    if (!target || target === 'home') { switchView('home'); return; }
    if (target === 'liked') { openLikedPlaylist(); return; }
    if (target === 'recents') {
      switchView('home');
      const sec = $('sectionRecents');
      if (sec && !sec.classList.contains('hidden')) sec.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    if (target === 'trending') {
      openDynamicCollection('Trending on SANDIFY', 'DAILY PICK', 'Most played tracks today', 'trending hindi songs', 'grad-bollywood', false, '');
      return;
    }
    if (target === 'new_releases') {
      const lang = getTopTasteLanguage();
      openDynamicCollection('Fresh Releases for You', 'NEW MUSIC', 'Latest verified releases', `latest ${lang} songs`, 'grad-bollywood', false, '');
      return;
    }
    if (target.startsWith('category:')) {
      const catId = target.slice('category:'.length).toLowerCase();
      const meta = SANDIFY_CATEGORIES.find((c) => c.id === catId);
      if (meta) {
        selectHomeCategory(meta.id);
        openDynamicCollection(meta.label, 'DAILY MUSIC PICK', `${meta.sub} on SANDIFY`, meta.query, 'grad-bollywood', false, '', { mode: 'category', catId: meta.id });
        return;
      }
    }
    if (target.startsWith('play:')) {
      executeSearch(target.slice('play:'.length));
      return;
    }
    switchView('home');
  }

  window.sandifyHandleNotifTarget = (target) => handleNotifDeepLinkTarget(target);

  function checkNotifQueryParamOnBoot() {
    const params = new URLSearchParams(window.location.search);
    const notifTarget = params.get('notif');
    if (notifTarget) {
      const cleanUrl = window.location.pathname + (inAndroidApk ? '?source=apk' : '');
      window.history.replaceState({}, document.title, cleanUrl);
      setTimeout(() => handleNotifDeepLinkTarget(notifTarget), 400);
    }
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', (ev) => {
        if (ev.data && ev.data.type === 'SANDIFY_NOTIF_CLICK' && ev.data.target) {
          handleNotifDeepLinkTarget(ev.data.target);
        }
      });
    }
  }


  // ==========================================================================
  // PHASE 14 (v6.6.0): ZERO-REINSTALL OTA IMPROVEMENTS
  //  1. Branded Web Splash Screen (Smooth Dismiss + Offline Recovery)
  //  2. Multi-Language Free Voice Search (Web Speech API + Android Keyboard Fallback)
  //  3. Last Played Song Automatic Restore & Exact Position Resume
  // ==========================================================================
  let webSplashDismissed = false;

  function dismissWebSplash(forceNow = false) {
    const el = $('sandifyWebSplash');
    if (!el || webSplashDismissed) return;
    if (!forceNow && !navigator.onLine && !homeFeed.popularAlbums.length && !offlineRecords.length && !currentTrack) {
      if ($('webSplashLoader')) $('webSplashLoader').classList.add('hidden');
      if ($('webSplashOfflineBox')) $('webSplashOfflineBox').classList.remove('hidden');
      return;
    }
    webSplashDismissed = true;
    el.classList.add('fade-out');
    setTimeout(() => { el.classList.add('hidden'); }, 300);
  }

  function updateMiniPlayerTimeChip(curSec, durSec) {
    try {
      window.dispatchEvent(new CustomEvent('sandify:progress', {
        detail: { curSec: Number(curSec) || 0, durSec: Number(durSec) || 0 }
      }));
    } catch { /* ignore */ }
    const el = $('playerTimeCompact');
    if (!el) return;
    const c = Math.max(0, Math.floor(Number(curSec) || 0));
    const d = Math.max(0, Math.floor(Number(durSec) || 0));
    if (!currentTrack || (c === 0 && d === 0)) {
      el.classList.add('hidden');
      return;
    }
    el.textContent = d > 0 ? `${formatTime(c)} / ${formatTime(d)}` : formatTime(c);
    el.classList.remove('hidden');
  }

  function sanitizeTrackForPersistentStorage(rawTrack) {
    const clean = sanitizeTrack(rawTrack || {});
    // SECURITY & RELIABILITY: Never permanently store expiring online CDN audio URLs!
    // Keep content:// URIs for persisted Android local files; clear online audioUrl & temporary blob: URLs
    const keepAudioUrl = (clean.source === 'local' && (clean.audioUrl.startsWith('content://') || clean.audioUrl.startsWith('file://')))
      ? clean.audioUrl
      : '';
    return {
      id: clean.id,
      title: clean.title,
      artist: clean.artist,
      album: clean.album,
      movie: clean.movie,
      cover: clean.cover,
      artworkUri: clean.artworkUri,
      audioUrl: keepAudioUrl,
      youtubeId: clean.youtubeId,
      youtubeUrl: clean.youtubeUrl,
      spotifyUrl: clean.spotifyUrl,
      externalUrl: clean.externalUrl,
      sourcePlatform: clean.sourcePlatform,
      language: clean.language,
      year: clean.year,
      source: clean.source
    };
  }

  function persistLastPlaybackState(force = false) {
    if (!currentTrack || !currentTrack.id) return;
    const now = Date.now();
    if (!force && (now - lastPlaybackPersistMs) < 10000) return;
    lastPlaybackPersistMs = now;

    const audio = $('audioEngine');
    let posSec = 0;
    let durSec = restoredSavedDurationSec || 0;
    let isActivelyPlaying = false;

    if (activeNativeMedia3) {
      posSec = Math.max(0, nativeMedia3PosSec || 0);
      durSec = Math.max(durSec, nativeMedia3DurSec || 0);
      isActivelyPlaying = Boolean(nativeMedia3Playing);
    } else if (restoredTrackPendingLoad) {
      posSec = Math.max(0, pendingRestoreSeekSec || 0);
      durSec = Math.max(0, restoredSavedDurationSec || 0);
      isActivelyPlaying = false;
    } else if (audio && audio.currentSrc) {
      posSec = Number.isFinite(audio.currentTime) ? Math.max(0, audio.currentTime) : 0;
      durSec = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : durSec;
      isActivelyPlaying = Boolean(!audio.paused && !audio.ended);
    } else if (activeYtEmbedPlaying) {
      isActivelyPlaying = !userPausedAudio;
    }

    const compactQueue = (Array.isArray(currentQueue) && currentQueue.length ? currentQueue : [currentTrack])
      .slice(0, 40)
      .map(sanitizeTrackForPersistentStorage);
    const safeIdx = Math.max(0, Math.min(compactQueue.length - 1, currentIndex >= 0 ? currentIndex : 0));

    writeLocalJson(LS_LAST_PLAYBACK, {
      track: sanitizeTrackForPersistentStorage(currentTrack),
      positionSec: Math.floor(posSec),
      durationSec: Math.floor(durSec),
      queue: compactQueue,
      queueIndex: safeIdx,
      isQueuePlaylistMode: Boolean(isQueuePlaylistMode),
      playingContextLabel: Sec.cleanUserInputText(playingContextLabel || 'Playing from Sandify', 60),
      playingContextName: Sec.cleanUserInputText(playingContextName || 'Last Played', 80),
      playingPlaylistId: Sec.cleanUserInputText(playingPlaylistId || '', 80),
      isShuffle: Boolean(isShuffle),
      repeatMode: repeatMode || 'off',
      wasPlaying: isActivelyPlaying,
      savedAt: new Date().toISOString()
    });
  }

  function isAutoResumeEnabled() {
    const val = readLocalJson(LS_RESUME_PREF, { enabled: false });
    return Boolean(val && val.enabled === true);
  }

  function clearLastPlayedState() {
    localStorage.removeItem(LS_LAST_PLAYBACK);
    const audio = $('audioEngine');
    if (audio && !audio.paused) audio.pause();
    if (audio) audio.removeAttribute('src');
    stopNativeMedia3IfActive();
    closeYouTubeAudioDock();
    currentTrack = null;
    currentQueue = [];
    currentIndex = -1;
    pendingRestoreSeekSec = 0;
    restoredTrackPendingLoad = false;
    restoredSavedDurationSec = 0;
    $('playerTitle').textContent = 'Select a song to play';
    $('playerArtist').textContent = 'Sandify Smart Audio Engine';
    setSafeCoverImg($('playerCover'), '/icons/icon-192.png', '/icons/icon-192.png');
    $('sheetTitle').textContent = 'Select a song';
    $('sheetArtist').textContent = 'Sandify';
    setSafeCoverImg($('sheetCover'), '/icons/icon-512.png', '/icons/icon-512.png');
    $('seekBar').value = 0;
    $('sheetSeekBar').value = 0;
    if ($('miniProgressFill')) $('miniProgressFill').style.width = '0%';
    $('timeCurrent').textContent = '0:00';
    $('sheetTimeCur').textContent = '0:00';
    $('timeTotal').textContent = '0:00';
    $('sheetTimeTot').textContent = '0:00';
    updateMiniPlayerTimeChip(0, 0);
    updatePlayerButtons();
    showToast('Cleared last played song.');
  }

  function restoreLastPlayedState() {
    const saved = readLocalJson(LS_LAST_PLAYBACK, null);
    let trackToRestore = (saved && saved.track && saved.track.id) ? sanitizeTrack(saved.track) : null;

    // Fallback for existing users upgrading to v6.6.0: pull latest track from listening history
    if (!trackToRestore) {
      const hist = readLocalJson(LS_HISTORY, []);
      if (Array.isArray(hist) && hist[0] && hist[0].id) {
        trackToRestore = sanitizeTrack(hist[0]);
      }
    }
    if (!trackToRestore) return;

    const restoredQueue = (saved && Array.isArray(saved.queue) && saved.queue.length)
      ? saved.queue.map(sanitizeTrack)
      : [trackToRestore];
    const restoredIdx = (saved && Number.isFinite(Number(saved.queueIndex)))
      ? Math.max(0, Math.min(restoredQueue.length - 1, Math.floor(Number(saved.queueIndex))))
      : 0;

    currentQueue = restoredQueue;
    currentIndex = restoredIdx;
    currentTrack = currentQueue[currentIndex] || trackToRestore;
    isQueuePlaylistMode = Boolean(saved && saved.isQueuePlaylistMode);
    playingContextLabel = (saved && saved.playingContextLabel) || 'Last Played on Sandify';
    playingContextName = (saved && saved.playingContextName) || (currentTrack.album || currentTrack.artist || 'Sandify');
    playingPlaylistId = (saved && saved.playingPlaylistId) || '';

    isShuffle = Boolean(saved && saved.isShuffle);
    if ($('btnShuffle')) $('btnShuffle').classList.toggle('active', isShuffle);
    if ($('btnSheetShuffle')) $('btnSheetShuffle').classList.toggle('active', isShuffle);
    if (saved && ['off', 'all', 'one'].includes(saved.repeatMode)) {
      repeatMode = saved.repeatMode;
    }

    const posSec = Math.max(0, Math.floor(Number(saved && saved.positionSec) || 0));
    const durSec = Math.max(0, Math.floor(Number(saved && saved.durationSec) || 0));
    pendingRestoreSeekSec = posSec;
    restoredSavedDurationSec = durSec;
    restoredTrackPendingLoad = true;
    userPausedAudio = true;

    updateNowPlayingVisuals(currentTrack);
    const pct = durSec > 0 ? Math.min(100, Math.floor((posSec / durSec) * 100)) : 0;
    if ($('seekBar')) $('seekBar').value = pct;
    if ($('sheetSeekBar')) $('sheetSeekBar').value = pct;
    if ($('miniProgressFill')) $('miniProgressFill').style.width = `${pct}%`;
    if ($('timeCurrent')) $('timeCurrent').textContent = formatTime(posSec);
    if ($('sheetTimeCur')) $('sheetTimeCur').textContent = formatTime(posSec);
    if ($('timeTotal')) $('timeTotal').textContent = formatTime(durSec);
    if ($('sheetTimeTot')) $('sheetTimeTot').textContent = formatTime(durSec);
    updateMiniPlayerTimeChip(posSec, durSec);
    updatePlayerButtons();

    // Auto-resume ONLY if user opted into Resume Playback AND closed while playing AND source is permitted (NEVER YouTube/Spotify!)
    const permittedForAutoResume = Boolean(
      currentTrack.source !== 'youtube' &&
      !currentTrack.youtubeId &&
      currentTrack.source !== 'spotify'
    );
    if (saved && saved.wasPlaying && isAutoResumeEnabled() && permittedForAutoResume) {
      setTimeout(() => {
        if (restoredTrackPendingLoad && currentTrack) {
          playFromQueue(currentQueue, currentIndex, isQueuePlaylistMode, playingContextName, false, playingPlaylistId, false, pendingRestoreSeekSec);
        }
      }, 450);
    }
  }

  // Free Multi-Language Voice Search Engine (Zero Paid APIs)
  function cleanVoiceSpokenQuery(rawText) {
    let s = Sec.cleanUserInputText(String(rawText || ''), 120).replace(/[.!?]+$/g, '').trim();
    if (!s) return '';
    s = s
      .replace(/^(please\s+|hey\s+sandify\s+|ok\s+sandify\s+|sandify\s+)/i, '')
      .replace(/^(play\s+me\s+|play\s+|search\s+for\s+|search\s+|find\s+me\s+|find\s+|listen\s+to\s+|i\s+want\s+to\s+listen\s+to\s+|i\s+want\s+to\s+hear\s+)/i, '')
      .replace(/^(mujhe\s+|muze\s+|mujko\s+|humko\s+|hume\s+|mere\s+liye\s+|mare\s+|mane\s+)/i, '')
      .replace(/\s+(sunna\s+hai|sunna\s+hain|suna\s+do|sunao|bajao|baja\s+do|chalao|chala\s+do|lagao|laga\s+do|play\s+karo|play\s+kr\s+do|play\s+kar\s+do|sambhalvu\s+che|sambhalva\s+che|vagado|chalavo|on\s+sandify|please)$/i, '')
      .replace(/\b(ke\s+latest\s+songs?|ke\s+new\s+songs?|ke\s+hit\s+songs?|ke\s+all\s+songs?|ke\s+sabhi\s+gaane|ke\s+gaane|ke\s+gane|ka\s+gana|ka\s+song|ki\s+songs?|na\s+geet|na\s+songs?)\b/gi, ' songs ')
      .replace(/\s+/g, ' ')
      .trim();
    return s.length >= 2 ? s : Sec.cleanUserInputText(String(rawText || ''), 120);
  }

  function setVoiceListeningUi(isListening) {
    voiceListening = Boolean(isListening);
    ['btnVoiceSearchDesktop', 'btnVoiceSearchMobile', 'btnVoiceOrbToggle'].forEach((id) => {
      if ($(id)) $(id).classList.toggle('listening', voiceListening);
    });
  }

  function hasNativeHeadlessStt() {
    return Boolean(
      window.SandifyAndroid &&
      typeof window.SandifyAndroid.hasNativeSpeechRecognizer === 'function' &&
      window.SandifyAndroid.hasNativeSpeechRecognizer() === true &&
      typeof window.SandifyAndroid.startNativeSpeechRecognizer === 'function'
    );
  }

  function stopVoiceRecognition() {
    setVoiceListeningUi(false);
    if (activeSpeechRecognition) {
      try { activeSpeechRecognition.abort(); } catch { /* ignore */ }
      activeSpeechRecognition = null;
    }
    if (inAndroidApk && window.SandifyAndroid && typeof window.SandifyAndroid.stopNativeSpeechRecognizer === 'function') {
      if (!window.SandifyAiAssistant || !window.SandifyAiAssistant.isOpen) {
        try { window.SandifyAndroid.stopNativeSpeechRecognizer(); } catch { /* ignore */ }
      }
    }
  }

  function closeVoiceSearchModal() {
    stopVoiceRecognition();
    if ($('voiceSearchModal')) $('voiceSearchModal').classList.add('hidden');
  }

  function startBrowserVoiceRecognition() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      if ($('voiceStatusText')) $('voiceStatusText').textContent = 'Direct browser speech API is unavailable on this WebView.';
      if ($('voiceApkFallbackBox')) $('voiceApkFallbackBox').classList.remove('hidden');
      return;
    }
    if (!navigator.onLine) {
      if ($('voiceStatusText')) $('voiceStatusText').textContent = 'Internet connection required for speech recognition.';
      showToast('Connect to the internet to use voice search.');
      return;
    }

    stopVoiceRecognition();
    try {
      const rec = new SpeechRec();
      activeSpeechRecognition = rec;
      rec.lang = selectedVoiceLangCode || 'hi-IN';
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.continuous = false;

      if ($('voiceApkFallbackBox')) $('voiceApkFallbackBox').classList.add('hidden');
      if ($('voiceTranscriptText')) $('voiceTranscriptText').textContent = '';
      if ($('voiceStatusText')) $('voiceStatusText').textContent = `Listening (${selectedVoiceLangLabel})... Speak song, artist, or movie name`;
      setVoiceListeningUi(true);

      let finalSpoken = '';
      rec.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const t = event.results[i][0] ? event.results[i][0].transcript : '';
          if (event.results[i].isFinal) finalSpoken += ' ' + t;
          else interim += t;
        }
        const liveText = (finalSpoken || interim).trim();
        if ($('voiceTranscriptText')) $('voiceTranscriptText').textContent = liveText;
        if (finalSpoken.trim()) {
          const cleaned = cleanVoiceSpokenQuery(finalSpoken.trim());
          stopVoiceRecognition();
          closeVoiceSearchModal();
          if (cleaned) {
            if ($('desktopSearchInput')) $('desktopSearchInput').value = cleaned;
            if ($('mobileSearchInput')) $('mobileSearchInput').value = cleaned;
            showToast(`Voice Search: "${cleaned}"`);
            executeSearch(cleaned);
          }
        }
      };

      rec.onerror = (ev) => {
        const code = (ev && ev.error) || 'unknown';
        setVoiceListeningUi(false);
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          if ($('voiceStatusText')) $('voiceStatusText').textContent = inAndroidApk
            ? 'Microphone permission is not enabled in this installed APK.'
            : 'Microphone permission was denied. Allow mic access in browser settings or use keyboard voice typing.';
          if ($('voiceApkFallbackBox')) $('voiceApkFallbackBox').classList.remove('hidden');
        } else if (code === 'language-not-supported') {
          if ($('voiceStatusText')) $('voiceStatusText').textContent = `${selectedVoiceLangLabel} is not supported by your device voice engine — try Hindi or English.`;
        } else if (code === 'network') {
          if ($('voiceStatusText')) $('voiceStatusText').textContent = 'Voice recognition needs an active internet connection.';
        } else if (code === 'no-speech') {
          if ($('voiceStatusText')) $('voiceStatusText').textContent = 'No voice detected. Tap the microphone orb and speak clearly.';
        } else {
          if ($('voiceStatusText')) $('voiceStatusText').textContent = 'Could not capture voice. Tap the mic orb to retry or use keyboard voice typing.';
          if (inAndroidApk && $('voiceApkFallbackBox')) $('voiceApkFallbackBox').classList.remove('hidden');
        }
      };

      rec.onend = () => {
        setVoiceListeningUi(false);
      };

      rec.start();
    } catch {
      setVoiceListeningUi(false);
      if ($('voiceStatusText')) $('voiceStatusText').textContent = 'Voice engine unavailable here — use Android Keyboard Voice Typing below.';
      if ($('voiceApkFallbackBox')) $('voiceApkFallbackBox').classList.remove('hidden');
    }
  }

  function triggerDirectKeyboardVoiceTyping() {
    switchView('search');
    const isMob = window.innerWidth <= 900 || inAndroidApk;
    const inp = isMob ? $('mobileSearchInput') : $('desktopSearchInput');
    apkKeyboardVoiceUntilMs = Date.now() + 20000;
    if (inp) {
      inp.value = '';
      inp.placeholder = 'Tap Keyboard Mic & speak song, artist, or movie...';
      inp.focus();
      try { inp.click(); } catch { /* ignore */ }
    }
    showToast('Tap the Mic icon on your keyboard to speak in Hindi, Gujarati, Punjabi & more!');
  }

  function hasNativeVoiceBridge() {
    return Boolean(
      window.SandifyAndroid &&
      typeof window.SandifyAndroid.hasNativeVoiceSearch === 'function' &&
      window.SandifyAndroid.hasNativeVoiceSearch() === true
    );
  }

  function startInAppVoiceSearch() {
    if (inAndroidApk && hasNativeHeadlessStt()) {
      if (!navigator.onLine) {
        if ($('voiceStatusText')) $('voiceStatusText').textContent = 'Internet connection required for speech recognition.';
        showToast('Connect to the internet to use voice search.');
        return;
      }
      if (window.SandifyAiAssistant && window.SandifyAiAssistant.isOpen) {
        window.SandifyAiAssistant.stopListeningOnly();
      }
      if ($('voiceApkFallbackBox')) $('voiceApkFallbackBox').classList.add('hidden');
      if ($('voiceTranscriptText')) $('voiceTranscriptText').textContent = '';
      if ($('voiceStatusText')) $('voiceStatusText').textContent = `Sandify is Listening (${selectedVoiceLangLabel})...`;
      setVoiceListeningUi(true);
      const hasPerm = typeof window.SandifyAndroid.hasMicPermission === 'function'
        ? window.SandifyAndroid.hasMicPermission() === true : true;
      if (!hasPerm && typeof window.SandifyAndroid.requestMicPermission === 'function') {
        window.SandifyAndroid.requestMicPermission(true, selectedVoiceLangCode || 'hi-IN');
      } else {
        window.SandifyAndroid.startNativeSpeechRecognizer(selectedVoiceLangCode || 'hi-IN');
      }
      return;
    }
    startBrowserVoiceRecognition();
  }

  window.sandifyHandleAppVoiceSttEvent = (ev) => {
    if (!ev || !ev.type) return;
    const modalOpen = Boolean($('voiceSearchModal') && !$('voiceSearchModal').classList.contains('hidden'));
    if (!modalOpen && !aiMoodVoiceTarget) {
      if (typeof window.sandifyOnWakeNativeSttEvent === 'function') {
        window.sandifyOnWakeNativeSttEvent(ev);
      }
      return;
    }
    if (ev.type === 'ready' || ev.type === 'speech_start') {
      setVoiceListeningUi(true);
      if (modalOpen && $('voiceStatusText')) $('voiceStatusText').textContent = `Sandify is Listening (${selectedVoiceLangLabel})...`;
      if (aiMoodVoiceTarget && $('aiMoodStatusMsg')) $('aiMoodStatusMsg').textContent = 'Sandify is Listening... Speak your mood!';
    } else if (ev.type === 'partial' && ev.text) {
      if (modalOpen && $('voiceTranscriptText')) $('voiceTranscriptText').textContent = Sec.cleanUserInputText(ev.text, 160);
    } else if (ev.type === 'result' && ev.text) {
      setVoiceListeningUi(false);
      if (modalOpen) closeVoiceSearchModal();
      window.sandifyOnNativeVoiceResult(ev.text);
    } else if (ev.type === 'error') {
      setVoiceListeningUi(false);
      aiMoodVoiceTarget = false;
      const errMsg = Sec.cleanUserInputText(ev.text || 'Could not hear clearly. Tap mic to retry.', 140);
      if (modalOpen && $('voiceStatusText')) $('voiceStatusText').textContent = errMsg;
      if ($('aiMoodStatusMsg') && $('aiMoodModal') && !$('aiMoodModal').classList.contains('hidden')) {
        $('aiMoodStatusMsg').textContent = errMsg;
      }
    }
  };

  window.sandifyHandleAppVoiceRms = (level) => {
    const orb = $('btnVoiceOrbToggle');
    if (orb && voiceListening) {
      orb.style.setProperty('--mic-level', Math.max(0, Math.min(1, Number(level) || 0)).toFixed(3));
    }
  };

  function openVoiceSearchModal() {
    const savedV = readLocalJson(LS_VOICE_LANG, { code: 'hi-IN', label: 'Hindi' });
    selectedVoiceLangCode = (savedV && savedV.code) || 'hi-IN';
    selectedVoiceLangLabel = (savedV && savedV.label) || 'Hindi';
    aiMoodVoiceTarget = false;

    const canInAppNative = inAndroidApk && hasNativeHeadlessStt();
    const hasSpeechApi = !inAndroidApk && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
    if (!canInAppNative && !hasSpeechApi) {
      triggerDirectKeyboardVoiceTyping();
      return;
    }

    document.querySelectorAll('#voiceLangChips [data-vlang]').forEach((b) => {
      b.classList.toggle('active', b.dataset.vlabel === selectedVoiceLangLabel);
    });
    if ($('voiceTranscriptText')) $('voiceTranscriptText').textContent = '';
    if ($('voiceSearchModal')) {
      $('voiceSearchModal').classList.remove('hidden');
      pushBrowserNavEntry('modal-voice');
      syncNativeBackAvailability();
    }
    startInAppVoiceSearch();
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
    window.addEventListener('online', () => {
      if (Sec.offlineQueue) Sec.offlineQueue.flush().catch(() => {});
    });
    if (navigator.onLine && Sec.offlineQueue && Sec.offlineQueue.size() > 0) {
      setTimeout(() => { Sec.offlineQueue.flush().catch(() => {}); }, 3500);
    }
  document.addEventListener('visibilitychange', () => {
    const audio = $('audioEngine');
    if (document.visibilityState === 'hidden') {
      persistLastPlaybackState(true);
      if (unsyncedDeltaSec > 0) syncGuestDeviceWithServer();
      // Keep native audio running smoothly if WebView momentarily dips during screen lock
      if (audio && audio.src && !userPausedAudio && audio.paused && !audio.ended) {
        audio.play().catch(() => {});
      }
      // Per YouTube Terms, explicitly pause embedded YouTube player when backgrounded / screen locked
      if (activeYtEmbedPlaying && !userPausedAudio) {
        userPausedAudio = true;
        sendYtIframeCommand('pauseVideo');
        updatePlayerButtons();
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


  document.addEventListener('DOMContentLoaded', async () => {
    const audio = $('audioEngine');
    detectDeviceEnvironment();
    enrichDeviceLabelFromNativeBridge();
    attachCoverErrorFallback($('playerCover'), '/icons/icon-192.png');
    attachCoverErrorFallback($('sheetCover'), '/icons/icon-512.png');
    attachCoverErrorFallback($('aboutArtistPhoto'), '/icons/icon-512.png');

    const savedBoost = readLocalJson(LS_BOOST_PREF, { pct: 100, bass: false });
    bassBoostEnabled = Boolean(savedBoost && savedBoost.bass);
    const safeStartPct = Math.max(0, Math.min(100, Number(savedBoost && savedBoost.pct) || 100));
    setBoostVolume(safeStartPct, false);
    if ($('btnResetSafeVol')) $('btnResetSafeVol').addEventListener('click', () => { setBoostVolume(100, true); showToast('Volume reset to safe 100% default.'); });

    $('volumeBar').addEventListener('input', (e) => setBoostVolume(e.target.value));
    $('sheetVolBar').addEventListener('input', (e) => setBoostVolume(e.target.value));
    $('modalVolBar').addEventListener('input', (e) => setBoostVolume(e.target.value));
    document.querySelectorAll('[data-volpreset]').forEach((btn) => {
      btn.addEventListener('click', () => { setBoostVolume(btn.dataset.volpreset); showToast(`Volume: ${btn.dataset.volpreset}%`); });
    });
    $('btnSheetBassToggle').addEventListener('click', toggleBassBoost);
    $('btnModalBassToggle').addEventListener('click', toggleBassBoost);

    const openBoostModal = () => { $('boostModal').classList.remove('hidden'); pushBrowserNavEntry('modal-boost'); syncNativeBackAvailability(); };
    $('btnOpenBoostModal').addEventListener('click', openBoostModal);
    $('btnPlayerBoostMob').addEventListener('click', openBoostModal);
    $('btnCloseBoostModal').addEventListener('click', () => $('boostModal').classList.add('hidden'));

    // Navigation & Taste-Aware Home Filter Chips
    $('btnBrandHome').addEventListener('click', () => switchView('home'));
    $('btnTopHome').addEventListener('click', () => switchView('home'));
    $('btnOpenImportTop').addEventListener('click', () => switchView('import'));
    $('btnOpenImportSidebar').addEventListener('click', () => switchView('import'));
    $('btnImportPlMob').addEventListener('click', () => switchView('import'));
    $('btnBackFromDetail').addEventListener('click', () => handleSmartBackPress(false));
    if ($('btnBackFromOffline')) $('btnBackFromOffline').addEventListener('click', () => handleSmartBackPress(false));
    if ($('btnBackFromSearch')) $('btnBackFromSearch').addEventListener('click', () => handleSmartBackPress(false));
    if ($('btnBackFromLibrary')) $('btnBackFromLibrary').addEventListener('click', () => handleSmartBackPress(false));
    if ($('btnBackFromImport')) $('btnBackFromImport').addEventListener('click', () => handleSmartBackPress(false));
    document.querySelectorAll('.sp-mnav-btn').forEach((btn) => btn.addEventListener('click', () => switchView(btn.dataset.nav)));

    document.querySelectorAll('[data-homefilter]').forEach((chip) => {
      chip.addEventListener('click', () => selectHomeCategory(chip.dataset.homefilter));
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
    if ($('localAudioFileInput')) {
      $('localAudioFileInput').addEventListener('change', handleLocalFilesSelected);
      const localLbl = document.querySelector('label[for="localAudioFileInput"]');
      if (localLbl) {
        localLbl.addEventListener('click', (ev) => {
          if (inAndroidApk && window.SandifyAndroid && typeof window.SandifyAndroid.hasNativeLocalPicker === 'function' && window.SandifyAndroid.hasNativeLocalPicker()) {
            ev.preventDefault();
            window.SandifyAndroid.pickLocalAudioFiles();
          }
        });
      }
    }

    const openCreateModal = () => { $('createPlModal').classList.remove('hidden'); pushBrowserNavEntry('modal-createpl'); syncNativeBackAvailability(); };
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
      const delId = currentDetailState.id;
      const delTitle = currentDetailState.title || 'this playlist';
      openConfirmDialog({
        title: 'Delete Playlist',
        message: `Permanently delete "${delTitle}"? This cannot be undone.`,
        confirmLabel: 'Delete Playlist',
        onConfirm: () => {
          writeLocalJson(LS_PLAYLISTS, readLocalJson(LS_PLAYLISTS, []).filter((p) => p.id !== delId));
          renderLibraryAll(); switchView('home'); showToast(`Deleted "${delTitle}".`);
        }
      });
    });

    $('btnPlayAllOffline').addEventListener('click', () => {
      if (!offlineRecords.length) { showToast('No offline songs saved yet.'); return; }
      playFromQueue(offlineRecords.map((r) => ({ id: r.id, title: r.title, artist: r.artist, cover: r.cover, audioUrl: '' })), 0, true, 'Offline Downloads', true);
    });
    $('btnClearOfflineOnly').addEventListener('click', () => {
      openConfirmDialog({
        title: 'Clear Offline Downloads',
        message: 'Remove all downloaded tracks from this device? Your playlists and liked songs stay safe.',
        confirmLabel: 'Clear Cache',
        onConfirm: async () => {
          await OffDB.clearAllOffline();
          if (window.SandifyAndroid && typeof window.SandifyAndroid.clearOfflineAudioCache === 'function') window.SandifyAndroid.clearOfflineAudioCache();
          await refreshOfflineCacheState();
          showToast('Offline downloads cleared.');
        }
      });
    });

    const togglePlay = () => {
      if (activeYtEmbedPlaying) {
        if (!checkGuestCanPlay(true)) return;
        if (userPausedAudio) {
          userPausedAudio = false;
          sendYtIframeCommand('playVideo');
        } else {
          userPausedAudio = true;
          sendYtIframeCommand('pauseVideo');
        }
        updatePlayerButtons();
        return;
      }
      if (activeNativeMedia3 && window.SandifyAndroid) {
        if (!checkGuestCanPlay(true)) return;
        if (nativeMedia3Playing) {
          userPausedAudio = true;
          nativeMedia3Playing = false;
          window.SandifyAndroid.pauseNative();
        } else {
          userPausedAudio = false;
          nativeMedia3Playing = true;
          window.SandifyAndroid.resumeNative();
        }
        updatePlayerButtons();
        return;
      }
      if (restoredTrackPendingLoad && currentTrack) {
        if (!checkGuestCanPlay(true)) return;
        playFromQueue(currentQueue, currentIndex, isQueuePlaylistMode, playingContextName, false, playingPlaylistId, false, pendingRestoreSeekSec);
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

    const toggleShuffle = () => { isShuffle = !isShuffle; $('btnShuffle').classList.toggle('active', isShuffle); $('btnSheetShuffle').classList.toggle('active', isShuffle); if (window.SandifyAndroid && typeof window.SandifyAndroid.setNativeRepeatShuffle === 'function') window.SandifyAndroid.setNativeRepeatShuffle(repeatMode, isShuffle); };
    $('btnShuffle').addEventListener('click', toggleShuffle);
    $('btnSheetShuffle').addEventListener('click', toggleShuffle);

    const toggleRepeat = () => {
      const eng = getEngine();
      repeatMode = eng ? eng.cycleRepeatMode() : (repeatMode === 'off' ? 'all' : repeatMode === 'all' ? 'one' : 'off');
      if (window.SandifyAndroid && typeof window.SandifyAndroid.setNativeRepeatShuffle === 'function') window.SandifyAndroid.setNativeRepeatShuffle(repeatMode, isShuffle);
      updatePlayerButtons();
      showToast(repeatMode === 'one' ? 'Repeat One Active' : repeatMode === 'all' ? 'Repeat All Active' : 'Repeat Off');
    };
    $('btnRepeat').addEventListener('click', toggleRepeat);
    $('btnSheetRepeat').addEventListener('click', toggleRepeat);

    $('btnPlayerLike').addEventListener('click', () => currentTrack && toggleLike(currentTrack));
    $('btnSheetLike').addEventListener('click', () => currentTrack && toggleLike(currentTrack));
    $('btnPlayerOffline').addEventListener('click', () => currentTrack && saveTrackForOffline(currentTrack));
    $('btnSheetOffline').addEventListener('click', () => currentTrack && saveTrackForOffline(currentTrack));

    audio.addEventListener('play', () => {
      userPausedAudio = false;
      checkGuestCanPlay(true);
      updatePlayerButtons();
      if (currentTrack) updateMediaSession(currentTrack);
    });
    audio.addEventListener('loadedmetadata', () => {
      if (currentTrack && Number.isFinite(audio.duration) && audio.duration > 0) {
        updateMediaSession(currentTrack);
      }
    });
    audio.addEventListener('pause', () => {
      updatePlayerButtons();
      persistLastPlaybackState(true);
      if ('mediaSession' in navigator) {
        try { navigator.mediaSession.playbackState = 'paused'; } catch { /* ignore */ }
      }
      if (unsyncedDeltaSec > 0) syncGuestDeviceWithServer();
    });
    audio.addEventListener('error', () => {
      if (currentTrack && !activeYtEmbedPlaying) {
        const mediaErr = audio.error;
        const reason = mediaErr && mediaErr.code === 2
          ? 'Network interrupted while streaming audio.'
          : mediaErr && mediaErr.code === 3
          ? 'Audio decode error on this track.'
          : 'Audio stream failed to load.';
        $('playerArtist').textContent = `${currentTrack.artist} • Playback error`;
        if (consecutiveAutoErrors < 3 && currentQueue.length > 1 && (audio.currentTime || 0) < 2) {
          consecutiveAutoErrors += 1;
          showToast('Track stream error — playing next song...');
          setTimeout(() => playStep(1, true), 500);
        } else {
          showPlaybackError(reason);
          showToast(reason);
        }
        const eng = getEngine();
        if (eng) eng.reportTelemetry(currentTrack, isLifetimeUnlocked() ? 'member' : 'guest', audio.currentTime || 0, 'error', reason);
      }
    });
    audio.addEventListener('ended', () => {
      if (sleepStopEndOfTrack) {
        clearSleepTimer();
        showToast('Sleep timer ended — playback stopped.');
        return;
      }
      playStep(1, true);
    });
    audio.addEventListener('timeupdate', () => {
      const dur = audio.duration || 0;
      const cur = audio.currentTime || 0;
      const pct = dur ? Math.floor((cur / dur) * 100) : 0;
      $('seekBar').value = pct; $('sheetSeekBar').value = pct;
      if ($('miniProgressFill')) $('miniProgressFill').style.width = `${pct}%`;
      $('timeCurrent').textContent = formatTime(cur); $('sheetTimeCur').textContent = formatTime(cur);
      $('timeTotal').textContent = formatTime(dur); $('sheetTimeTot').textContent = formatTime(dur);
      updateMiniPlayerTimeChip(cur, dur);
      if (dur > 0 && !audio.paused) persistLastPlaybackState(false);
      if (dur > 0 && Math.floor(cur) % 5 === 0) updateMediaSessionPosition(cur, dur);

      const eng = getEngine();
      if (eng && currentTrack && !activeYtEmbedPlaying) {
        // Real playback telemetry once user listens >= 10 seconds (no PII)
        if (cur >= 10 && eng.state.telemetrySentForTrackId !== currentTrack.id) {
          eng.reportTelemetry(currentTrack, isLifetimeUnlocked() ? 'member' : 'guest', cur, 'ok', '');
        }
        // Proactive related-queue refill at 60% so song-end transitions instantaneously with zero pause
        if (pct >= 60 && currentIndex + 1 >= currentQueue.length && currentTrack && navigator.onLine && (!isQueuePlaylistMode || currentQueue.length <= 1 || repeatMode === 'off')) {
          refillTasteBasedAutoQueue(currentTrack).catch(() => {});
        }
        // Gapless next-track pre-resolve at 60% progress
        if (pct >= 60 && currentQueue[currentIndex + 1] && preloadedNextTrackId !== currentQueue[currentIndex + 1].id && navigator.onLine) {
          preloadedNextTrackId = currentQueue[currentIndex + 1].id;
          if (!currentQueue[currentIndex + 1].audioUrl) {
            resolveTrackAudioIfNeeded(currentQueue[currentIndex + 1]).catch(() => {});
          }
        }
        // Live DJ Nonstop Mode: jump to energetic hook/main part & seamless crossfade with ZERO pause!
        if (activeDjMode.enabled && dur > 80 && !audio.paused) {
          if (activeDjMode.jumpToHookSec > 0 && djHookJumpedTrackId !== currentTrack.id && cur < 4) {
            djHookJumpedTrackId = currentTrack.id;
            const targetStart = Math.min(activeDjMode.jumpToHookSec, Math.floor(dur * 0.25));
            if (targetStart >= 15) {
              try { audio.currentTime = targetStart; } catch { /* ignore */ }
            }
          }
          if (activeDjMode.clipDurationSec > 20 && djClipTriggerTrackId !== currentTrack.id) {
            const clipEnd = (activeDjMode.jumpToHookSec > 0 ? Math.min(activeDjMode.jumpToHookSec, Math.floor(dur * 0.25)) : 0) + activeDjMode.clipDurationSec;
            if (cur >= Math.min(clipEnd, dur - 8)) {
              djClipTriggerTrackId = currentTrack.id;
              playStep(1, true);
            }
          }
        }
        // Smooth Crossfade transition near end of track
        if (dur > 0 && !audio.paused) {
          eng.checkCrossfadeOut(currentTrack.id, cur, dur, () => playStep(1, true));
        }
      }
    });

    const handleSeek = (val) => {
      if (restoredTrackPendingLoad && restoredSavedDurationSec > 0) {
        pendingRestoreSeekSec = Math.floor((Number(val) / 100) * restoredSavedDurationSec);
        if ($('timeCurrent')) $('timeCurrent').textContent = formatTime(pendingRestoreSeekSec);
        if ($('sheetTimeCur')) $('sheetTimeCur').textContent = formatTime(pendingRestoreSeekSec);
        if ($('miniProgressFill')) $('miniProgressFill').style.width = `${Number(val)}%`;
        updateMiniPlayerTimeChip(pendingRestoreSeekSec, restoredSavedDurationSec);
        persistLastPlaybackState(true);
        return;
      }
      if (activeNativeMedia3 && nativeMedia3DurSec > 0 && window.SandifyAndroid) {
        window.SandifyAndroid.seekNative(Math.floor((Number(val) / 100) * nativeMedia3DurSec * 1000));
        return;
      }
      if (audio.duration) {
        audio.currentTime = (Number(val) / 100) * audio.duration;
        persistLastPlaybackState(true);
      }
    };
    $('seekBar').addEventListener('input', (e) => handleSeek(e.target.value));
    $('sheetSeekBar').addEventListener('input', (e) => handleSeek(e.target.value));

    $('playerMetaTap').addEventListener('click', openNowPlayingSheet);
    $('playerCover').addEventListener('click', openNowPlayingSheet);
    $('btnExpandSheet').addEventListener('click', openNowPlayingSheet);
    $('btnCloseSheet').addEventListener('click', closeNowPlayingSheet);

    const openQueue = () => { renderQueueModal(); $('queueModal').classList.remove('hidden'); pushBrowserNavEntry('modal-queue'); syncNativeBackAvailability(); };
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
    $('signupOtpForm').addEventListener('submit', handleVerifySignupOtp);
    $('btnResendSignupOtp').addEventListener('click', handleResendSignupOtp);
    $('btnBackSignupForm').addEventListener('click', () => { resetSignupOtpUi(); setAuthStatus(''); });
    $('directLoginForm').addEventListener('submit', handleDirectLogin);
    $('btnSwitchLoginOtp').addEventListener('click', () => { resetLoginOtpUi('email'); setAuthStatus(''); $('lOtpEmailInput').focus(); });
    $('btnBackPasswordLogin').addEventListener('click', () => { resetLoginOtpUi('password'); setAuthStatus(''); });
    $('emailOtpLoginForm').addEventListener('submit', handleRequestLoginOtp);
    $('emailOtpVerifyForm').addEventListener('submit', handleVerifyLoginOtp);
    $('btnResendLoginOtp').addEventListener('click', handleResendLoginOtp);
    $('btnBackLoginOtpEmail').addEventListener('click', () => { resetLoginOtpUi('email'); setAuthStatus(''); });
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
        else if (act === 'apkinfo') openApkReleaseModal();
        else if (act === 'import') switchView('import');
        else if (act === 'offline') switchView('offline');
        else if (act === 'boost') $('boostModal').classList.remove('hidden');
        else if (act === 'signup') openAuthModal('', 'signup');
        else if (act === 'sandify') openAutoSandifyPlaylist();
        else if (act === 'liked') openLikedPlaylist();
        else if (act === 'home') switchView('home');
        else if (act === 'addsong') openAddSongModal();
        else if (act === 'notifs') openDailyNotifModal();
        else if (act === 'stats') {
          if (window.SandifyEcosystem && typeof window.SandifyEcosystem.openStatsModal === 'function') window.SandifyEcosystem.openStatsModal();
        } else if (act === 'artisthub') {
          if (window.SandifyEcosystem && typeof window.SandifyEcosystem.openArtistHubModal === 'function') window.SandifyEcosystem.openArtistHubModal();
        }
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
      $('btnConnectSpotifyOAuth').textContent = 'Connect Spotify Account';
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
    if ($('btnSheetTimer')) $('btnSheetTimer').addEventListener('click', () => { updateSleepTimerBadges(); $('sleepTimerModal').classList.remove('hidden'); pushBrowserNavEntry('modal-sleep'); syncNativeBackAvailability(); });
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
      $('createPlModal').classList.remove('hidden'); pushBrowserNavEntry('modal-createpl'); syncNativeBackAvailability();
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


    // Phase 3 Bindings: 5-Band Equalizer, Crossfade, Clear Queue, Playback Error Recovery & Desktop Shortcuts
    getEngine();
    syncEqAndCrossfadeUi();
    updatePlayerButtons();

    if ($('btnSheetEq')) $('btnSheetEq').addEventListener('click', () => { syncEqAndCrossfadeUi(); $('boostModal').classList.remove('hidden'); });
    document.querySelectorAll('[data-eqband]').forEach((sl) => {
      sl.addEventListener('input', (e) => {
        const eng = getEngine();
        if (!eng) return;
        eng.setEqBand(Number(sl.dataset.eqband), Number(e.target.value));
        syncEqAndCrossfadeUi();
        renderCustomEqPresetsList();
      });
    });
    document.querySelectorAll('[data-eqpreset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const eng = getEngine();
        if (!eng) return;
        const res = eng.applyEqPreset(btn.dataset.eqpreset);
        syncEqAndCrossfadeUi();
        renderCustomEqPresetsList();
        showToast(`Equalizer: ${res.label}`);
      });
    });

    // Phase 3 Bindings: Multi-Select, Custom EQ, Confirm & Rename Modals

    if ($('btnDetailSelectMode')) {
      $('btnDetailSelectMode').addEventListener('click', () => {
        if (currentDetailState && Array.isArray(currentDetailState.tracks)) enterMultiSelectMode('playlist', currentDetailState.tracks);
      });
    }
    if ($('btnSearchSelectMode')) {
      $('btnSearchSelectMode').addEventListener('click', () => {
        const songs = (lastSearchPayload && lastSearchPayload.categories && Array.isArray(lastSearchPayload.categories.songs))
          ? lastSearchPayload.categories.songs
          : ((lastSearchPayload && Array.isArray(lastSearchPayload.tracks)) ? lastSearchPayload.tracks : []);
        enterMultiSelectMode('search', songs);
      });
    }
    if ($('btnMsSelectAll')) $('btnMsSelectAll').addEventListener('click', selectAllVisibleMultiTracks);
    if ($('btnMsDeselectAll')) $('btnMsDeselectAll').addEventListener('click', deselectAllMultiTracks);
    if ($('btnMsCancel')) $('btnMsCancel').addEventListener('click', () => exitMultiSelectMode(true));
    if ($('btnMsAddToPlaylist')) {
      $('btnMsAddToPlaylist').addEventListener('click', () => {
        const chosen = Array.from(selectedTracksMap.values());
        if (!chosen.length) { showToast('Select at least one song first.'); return; }
        openAddToPlaylistPicker(chosen);
      });
    }

    renderCustomEqPresetsList();
    if ($('customEqSaveForm')) {
      $('customEqSaveForm').addEventListener('submit', (ev) => {
        ev.preventDefault();
        const eng = getEngine();
        const stEl = $('customEqStatusMsg');
        if (!eng || typeof eng.saveCustomPreset !== 'function') return;
        const nameVal = $('customEqNameInput') ? $('customEqNameInput').value : '';
        const res = eng.saveCustomPreset(nameVal, eng.state.eqGains);
        if (!res.ok) {
          if (stEl) { stEl.className = 'status-msg error'; stEl.textContent = res.error; }
          showToast(res.error);
          return;
        }
        if ($('customEqNameInput')) $('customEqNameInput').value = '';
        if (stEl) { stEl.className = 'status-msg ok'; stEl.textContent = res.updated ? `Updated "${res.preset.name}".` : `Saved "${res.preset.name}".`; }
        syncEqAndCrossfadeUi();
        renderCustomEqPresetsList();
        showToast(res.updated ? `Updated "${res.preset.name}"!` : `Saved custom EQ preset "${res.preset.name}"!`);
      });
    }

    if ($('btnConfirmCancelTop')) $('btnConfirmCancelTop').addEventListener('click', closeConfirmDialog);
    if ($('btnConfirmNo')) $('btnConfirmNo').addEventListener('click', closeConfirmDialog);
    if ($('btnConfirmYes')) {
      $('btnConfirmYes').addEventListener('click', () => {
        const fn = pendingConfirmCallback;
        closeConfirmDialog();
        if (typeof fn === 'function') fn();
      });
    }
    if ($('btnCloseRenamePreset')) $('btnCloseRenamePreset').addEventListener('click', closeRenamePresetDialog);
    if ($('btnCancelRenamePreset')) $('btnCancelRenamePreset').addEventListener('click', closeRenamePresetDialog);
    if ($('renamePresetForm')) {
      $('renamePresetForm').addEventListener('submit', (ev) => {
        ev.preventDefault();
        const eng = getEngine();
        if (!eng || !pendingRenamePresetId) return;
        const newName = $('renamePresetInput') ? $('renamePresetInput').value : '';
        const res = eng.renameCustomPreset(pendingRenamePresetId, newName);
        if (!res.ok) {
          if ($('renamePresetStatus')) { $('renamePresetStatus').className = 'status-msg error'; $('renamePresetStatus').textContent = res.error; }
          return;
        }
        closeRenamePresetDialog();
        renderCustomEqPresetsList();
        showToast(`Renamed preset to "${res.name}".`);
      });
    }

    if ($('btnEqReset')) {
      $('btnEqReset').addEventListener('click', () => {
        const eng = getEngine();
        if (!eng) return;
        eng.applyEqPreset('flat');
        syncEqAndCrossfadeUi();
        renderCustomEqPresetsList();
        showToast('Equalizer reset to Flat.');
      });
    }
    document.querySelectorAll('[data-xfade]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const eng = getEngine();
        if (!eng) return;
        const sec = eng.setCrossfadeSec(Number(btn.dataset.xfade));
        syncEqAndCrossfadeUi();
        showToast(sec > 0 ? `Crossfade set to ${sec}s (direct audio).` : 'Crossfade turned off.');
      });
    });
    if ($('btnClearQueue')) {
      $('btnClearQueue').addEventListener('click', () => {
        const eng = getEngine();
        if (!eng) return;
        const res = eng.clearUpcomingQueue(currentQueue, currentIndex);
        currentQueue = res.queue;
        currentIndex = res.currentIndex;
        renderQueueModal();
        showToast('Cleared upcoming queue.');
      });
    }
    if ($('btnRetryPlayback')) {
      $('btnRetryPlayback').addEventListener('click', () => {
        clearPlaybackError();
        if (currentQueue.length && currentIndex >= 0) {
          playFromQueue(currentQueue, currentIndex, isQueuePlaylistMode, playingContextName, false);
        }
      });
    }
    if ($('btnSkipErrorTrack')) {
      $('btnSkipErrorTrack').addEventListener('click', () => {
        clearPlaybackError();
        playStep(1, false);
      });
    }

    // Desktop Keyboard Shortcuts (Space: Play/Pause, Left/Right: Seek ±5s, M: Mute, Shift+N/P: Next/Prev)
    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowRight' && audio.duration) {
        e.preventDefault();
        audio.currentTime = Math.min(audio.duration, audio.currentTime + 5);
      } else if (e.code === 'ArrowLeft' && audio.duration) {
        e.preventDefault();
        audio.currentTime = Math.max(0, audio.currentTime - 5);
      } else if (e.key === 'm' || e.key === 'M') {
        const eng = getEngine();
        if (eng) setBoostVolume(eng.toggleMute());
      } else if (e.shiftKey && (e.key === 'N' || e.key === 'n')) {
        playStep(1, false);
      } else if (e.shiftKey && (e.key === 'P' || e.key === 'p')) {
        playStep(-1, false);
      }
    });


    // Phase 4 Bindings: Hero CTAs, Browse 10 Categories Grid & APK Release Information Modal
    updateHeroGreeting();
    renderBrowseCategoriesGrid();
    if ($('btnHeroPlayTrending')) {
      $('btnHeroPlayTrending').addEventListener('click', () => {
        if (homeFeed.popularAlbums && homeFeed.popularAlbums.length) {
          playFromQueue(homeFeed.popularAlbums, 0, true, 'Trending on Sandify', true);
        } else {
          executeSearch('trending hindi songs');
        }
      });
    }
    if ($('btnHeroOpenSearch')) $('btnHeroOpenSearch').addEventListener('click', () => { switchView('search'); if ($('mobileSearchInput')) $('mobileSearchInput').focus(); });
    if ($('btnHeroLocalMusic')) $('btnHeroLocalMusic').addEventListener('click', () => switchView('offline'));
    if ($('btnOpenApkInfoStrip')) $('btnOpenApkInfoStrip').addEventListener('click', openApkReleaseModal);
    if ($('btnCloseApkRelease')) $('btnCloseApkRelease').addEventListener('click', () => $('apkReleaseModal').classList.add('hidden'));
    if ($('btnApkRelDownload')) $('btnApkRelDownload').addEventListener('click', () => { handleApkDownload(); });
    if ($('btnApkUpdNow')) $('btnApkUpdNow').addEventListener('click', triggerInAppApkUpdate);
    if ($('btnApkUpdLater')) $('btnApkUpdLater').addEventListener('click', () => {
      writeLocalJson(LS_APK_UPD_DISMISSED, Date.now() + 12 * 60 * 60 * 1000);
      if ($('apkUpdatePopupModal')) $('apkUpdatePopupModal').classList.add('hidden');
      syncNativeBackAvailability();
    });

    // Boot sequence
    setupNativeApkBackGuard();
    // OTA Touch Gestures: Swipe-down on Full-Screen Player & in-app right-swipe Back (zero APK reinstall!)
    (() => {
      let sx = 0, sy = 0, st = 0, trackingSheet = false, trackingInAppBack = false;
      const npSheet = $('nowPlayingSheet');
      if (npSheet) {
        npSheet.addEventListener('touchstart', (ev) => {
          if (!ev.touches || ev.touches.length !== 1) return;
          sx = ev.touches[0].clientX; sy = ev.touches[0].clientY; st = Date.now();
          trackingSheet = npSheet.scrollTop <= 8;
        }, { passive: true });
        npSheet.addEventListener('touchend', (ev) => {
          if (!trackingSheet || !ev.changedTouches || !ev.changedTouches.length) return;
          trackingSheet = false;
          const dx = ev.changedTouches[0].clientX - sx;
          const dy = ev.changedTouches[0].clientY - sy;
          const dt = Date.now() - st;
          if (dt < 550 && ((dy > 90 && Math.abs(dx) < 75) || (dx > 95 && Math.abs(dy) < 55))) {
            handleSmartBackPress(false);
          }
        }, { passive: true });
      }
      document.addEventListener('touchstart', (ev) => {
        if (!ev.touches || ev.touches.length !== 1) return;
        const x = ev.touches[0].clientX;
        const y = ev.touches[0].clientY;
        // Capture comfortable inner-left swipe (24px..95px) outside Android OS edge zone
        if (x >= 24 && x <= 95 && activeView !== 'home') {
          sx = x; sy = y; st = Date.now(); trackingInAppBack = true;
        } else {
          trackingInAppBack = false;
        }
      }, { passive: true });
      document.addEventListener('touchend', (ev) => {
        if (!trackingInAppBack || !ev.changedTouches || !ev.changedTouches.length) return;
        trackingInAppBack = false;
        const dx = ev.changedTouches[0].clientX - sx;
        const dy = ev.changedTouches[0].clientY - sy;
        if (Date.now() - st < 500 && dx > 85 && Math.abs(dy) < 48) {
          handleSmartBackPress(false);
        }
      }, { passive: true });
    })();
    registerSecureServiceWorker();
    updateOnlineBadge();
    await computeDeviceFingerprint();
    updateMemberUi();
    syncGuestDeviceWithServer(0);
    renderRecentsShelf();
    refreshOfflineCacheState();
    applyAdminLayoutAndBanners();
    loadPublicConfig();
    document.querySelectorAll('[data-srchtab]').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => {
        activeSearchTab = tabBtn.dataset.srchtab || 'all';
        if (lastSearchPayload) renderCategorizedSearchView(lastSearchPayload, activeSearchTab);
      });
    });
    loadDynamicHomeFeed();
    loadRegionalHomeShelves();
    restoreSpotifyOAuthSession();
    checkSpotifyOAuthCallback();
    checkDirectPlayShareParam();
    // Phase 11 Bindings: Daily Automatic Music Notification Settings & In-App Pick Card
    if ($('btnOpenNotifSettings')) $('btnOpenNotifSettings').addEventListener('click', openDailyNotifModal);
    if ($('btnOpenNotifFromAccount')) $('btnOpenNotifFromAccount').addEventListener('click', () => { closeAuthModal(); openDailyNotifModal(); });
    if ($('btnCloseNotifModal')) $('btnCloseNotifModal').addEventListener('click', () => $('dailyNotifModal').classList.add('hidden'));
    if ($('btnNotifEnable')) $('btnNotifEnable').addEventListener('click', enableDailyNotificationsWithConsent);
    if ($('btnNotifDisable')) $('btnNotifDisable').addEventListener('click', disableDailyNotifications);
    if ($('btnSendTestNotif')) $('btnSendTestNotif').addEventListener('click', sendTestDailyNotificationNow);
    document.querySelectorAll('[data-notifslot]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pref = getDailyNotifPref();
        pref.slot = btn.dataset.notifslot || 'evening';
        saveDailyNotifPref(pref);
        if (pref.enabled) refreshDailyNotificationSchedule(true);
        renderDailyNotifModalUi();
      });
    });
    if ($('btnApplyCustomNotifTime')) {
      $('btnApplyCustomNotifTime').addEventListener('click', () => {
        const val = ($('notifCustomTimeInput') && $('notifCustomTimeInput').value) || '19:00';
        if (isQuietHoursTime(val)) {
          if ($('notifSettingsStatus')) $('notifSettingsStatus').textContent = 'Please choose a daytime/evening time between 07:00 AM and 09:59 PM (quiet hours protect your sleep).';
          return;
        }
        const pref = getDailyNotifPref();
        pref.slot = 'custom';
        pref.customTime = val;
        saveDailyNotifPref(pref);
        if (pref.enabled) refreshDailyNotificationSchedule(true);
        renderDailyNotifModalUi();
        if ($('notifSettingsStatus')) $('notifSettingsStatus').textContent = `Custom daily time saved: ${formatHHMM12h(val)}.`;
      });
    }
    if ($('btnDailyPickPlay')) $('btnDailyPickPlay').addEventListener('click', () => handleNotifDeepLinkTarget(activeDailyPickTarget));
    if ($('btnDailyPickDismiss')) {
      $('btnDailyPickDismiss').addEventListener('click', () => {
        const pref = getDailyNotifPref();
        pref.dismissedDate = todayKeyIST();
        saveDailyNotifPref(pref);
        if ($('dailyPickBanner')) $('dailyPickBanner').classList.add('hidden');
      });
    }
    updateNotifBellUi();
    checkNotifQueryParamOnBoot();

    // Phase 14 Bindings: Restore Last Played Song, Voice Search, Resume Pref & Branded Web Splash
    restoreLastPlayedState();
    if ($('chkAutoResumePlayback')) {
      $('chkAutoResumePlayback').checked = isAutoResumeEnabled();
      $('chkAutoResumePlayback').addEventListener('change', (ev) => {
        writeLocalJson(LS_RESUME_PREF, { enabled: Boolean(ev.target.checked) });
        showToast(ev.target.checked ? 'Auto-Resume Playback ON' : 'Auto-Resume Playback OFF (restores paused)');
      });
    }
    if ($('btnClearLastPlayed')) $('btnClearLastPlayed').addEventListener('click', clearLastPlayedState);

    // =========================================================================
    // SANDIFY AI MOOD DJ CONTROLLER (v6.7.0 — 100% Free Hinglish Mood Engine)
    // =========================================================================
    function getAiMoodPref() {
      const def = { askOnOpen: true, lastPromptMs: 0 };
      const s = readLocalJson(LS_AI_MOOD_PREF, null);
      if (!s || typeof s !== 'object') return def;
      return { askOnOpen: s.askOnOpen !== false, lastPromptMs: Number(s.lastPromptMs) || 0 };
    }

    function saveAiMoodPref(p) {
      writeLocalJson(LS_AI_MOOD_PREF, p);
    }

    function getTimeBasedHinglishGreeting() {
      const hr = new Date().getHours();
      const member = getMember();
      const nm = member && member.name ? ` ${member.name.split(' ')[0]}` : '';
      if (hr >= 5 && hr < 12) return `Good Morning${nm}! Aaj aapka mood kaisa hai aur subah kya sunne ki icha hai?`;
      if (hr >= 12 && hr < 17) return `Namaste${nm}! Dopahar ka mood kaisa hai? Batai, kaunse gaane chalayein?`;
      if (hr >= 17 && hr < 22) return `Good Evening${nm}! Aaj shaam aapka mood kaisa hai — kya sunne ki icha hai?`;
      return `Late Night Vibes${nm}! Abhi aapka mood kaisa hai aur kaunse gaane sunne hain?`;
    }

    function resetAiMoodToAskStep() {
      pendingAiMoodResult = null;
      if ($('aiMoodStepAsk')) $('aiMoodStepAsk').classList.remove('hidden');
      if ($('aiMoodStepConfirm')) $('aiMoodStepConfirm').classList.add('hidden');
      if ($('aiMoodStatusMsg')) $('aiMoodStatusMsg').textContent = '';
    }

    function openAiMoodModal(fromAutoGreeting = false) {
      if (!$('aiMoodModal')) return;
      const pref = getAiMoodPref();
      if (fromAutoGreeting) {
        pref.lastPromptMs = Date.now();
        saveAiMoodPref(pref);
      }
      if ($('chkAiMoodOnOpen')) $('chkAiMoodOnOpen').checked = pref.askOnOpen;
      if ($('aiMoodGreeting')) $('aiMoodGreeting').textContent = getTimeBasedHinglishGreeting();
      resetAiMoodToAskStep();
      $('aiMoodModal').classList.remove('hidden');
      pushBrowserNavEntry('modal-aimood');
      syncNativeBackAvailability();
    }

    let activeSpeechUtterance = null;
    let aiVoiceSpeaking = false;

    function stopAiMoodSpeech() {
      aiVoiceSpeaking = false;
      activeSpeechUtterance = null;
      if (inAndroidApk && window.SandifyAndroid && typeof window.SandifyAndroid.stopNativeSpeech === 'function') {
        try { window.SandifyAndroid.stopNativeSpeech(); } catch { /* ignore */ }
      }
      if ('speechSynthesis' in window) {
        try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
      }
      if ($('btnAiMoodSpeak')) $('btnAiMoodSpeak').textContent = '\uD83D\uDD0A Voice Intro';
    }

    function closeAiMoodModal() {
      aiMoodVoiceTarget = false;
      stopAiMoodSpeech();
      if ($('aiMoodModal')) $('aiMoodModal').classList.add('hidden');
      syncNativeBackAvailability();
    }

    function pickBestBrowserVoice(synth) {
      const voices = (synth && typeof synth.getVoices === 'function') ? synth.getVoices() : [];
      if (!voices || !voices.length) return null;
      return (
        voices.find((v) => /hi[-_]?in/i.test(v.lang)) ||
        voices.find((v) => /en[-_]?in/i.test(v.lang)) ||
        voices.find((v) => /^en[-_](gb|us)/i.test(v.lang)) ||
        voices.find((v) => v.default) ||
        voices[0]
      );
    }

    function speakAiMoodIntro(text) {
      const cleanTxt = Sec.cleanUserInputText(String(text || ''), 280);
      if (!cleanTxt) return;

      // Toggle stop if already speaking
      if (aiVoiceSpeaking) {
        stopAiMoodSpeech();
        return;
      }

      // 1. Native Android TextToSpeech (100% loud & reliable inside Sandify v6.7.0+ APK!)
      if (inAndroidApk && window.SandifyAndroid && typeof window.SandifyAndroid.speakNativeText === 'function') {
        aiVoiceSpeaking = true;
        if ($('btnAiMoodSpeak')) $('btnAiMoodSpeak').textContent = '\u23F9 Stop Voice';
        try {
          window.SandifyAndroid.speakNativeText(cleanTxt, 'hi-IN');
        } catch { /* ignore */ }
        setTimeout(() => {
          aiVoiceSpeaking = false;
          if ($('btnAiMoodSpeak')) $('btnAiMoodSpeak').textContent = '\uD83D\uDD0A Voice Intro';
        }, Math.min(12000, Math.max(3500, cleanTxt.length * 65)));
        return;
      }

      // 2. Web / Desktop Chrome & Edge SpeechSynthesis (fixes cancel()+speak() race, missing hi-IN voice, & Chromium GC bug!)
      if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance !== 'function') {
        showToast('Voice playback is not supported in this browser.');
        return;
      }

      const synth = window.speechSynthesis;
      const runSpeak = () => {
        try {
          const voice = pickBestBrowserVoice(synth);
          const u = new SpeechSynthesisUtterance(cleanTxt);
          activeSpeechUtterance = u; // Prevent Chromium garbage collection mid-speech
          if (voice) {
            u.voice = voice;
            u.lang = voice.lang || 'en-IN';
          } else {
            u.lang = 'en-IN';
          }
          u.volume = 1.0;
          u.rate = 0.98;
          u.pitch = 1.0;

          u.onstart = () => {
            aiVoiceSpeaking = true;
            if ($('btnAiMoodSpeak')) $('btnAiMoodSpeak').textContent = '\u23F9 Stop Voice';
          };
          u.onend = () => {
            aiVoiceSpeaking = false;
            activeSpeechUtterance = null;
            if ($('btnAiMoodSpeak')) $('btnAiMoodSpeak').textContent = '\uD83D\uDD0A Voice Intro';
          };
          u.onerror = () => {
            aiVoiceSpeaking = false;
            activeSpeechUtterance = null;
            if ($('btnAiMoodSpeak')) $('btnAiMoodSpeak').textContent = '\uD83D\uDD0A Voice Intro';
          };

          if (synth.paused) synth.resume();
          synth.speak(u);
        } catch {
          aiVoiceSpeaking = false;
          showToast('Could not play browser voice.');
        }
      };

      try {
        if (synth.speaking || synth.pending) {
          synth.cancel();
          setTimeout(runSpeak, 90);
        } else {
          // Wait briefly if Chromium hasn't loaded voices list yet
          const vList = synth.getVoices ? synth.getVoices() : [];
          if (!vList.length && 'onvoiceschanged' in synth) {
            let fired = false;
            const once = () => {
              if (fired) return;
              fired = true;
              synth.onvoiceschanged = null;
              runSpeak();
            };
            synth.onvoiceschanged = once;
            setTimeout(once, 250);
          } else {
            runSpeak();
          }
        }
      } catch {
        runSpeak();
      }
    }

    async function requestAiMoodMix(customText = '') {
      if (!navigator.onLine) {
        if ($('aiMoodStatusMsg')) $('aiMoodStatusMsg').textContent = 'Offline mode active — connect to internet for AI Mood DJ.';
        return;
      }
      const typed = Sec.cleanUserInputText(customText || ($('aiMoodTextInput') ? $('aiMoodTextInput').value : ''), 160);
      const member = getMember();
      const userName = member && member.name ? member.name.split(' ')[0] : '';
      const btn = $('btnAiMoodAskGo');
      if (btn) { btn.disabled = true; btn.textContent = 'AI aapke liye gaane chun raha hai...'; }
      if ($('aiMoodStatusMsg')) $('aiMoodStatusMsg').textContent = 'Mood & language samajh raha hai...';

      try {
        const res = await fetch(`${API_BASE}/api/ai-mood-mix`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: typed,
            mood: typed ? '' : aiMoodSelectedMood,
            lang: aiMoodSelectedLang,
            userName
          })
        });
        if (!res.ok) throw new Error('AI Mood HTTP error');
        const data = await res.json();
        const tracks = Array.isArray(data.tracks) ? data.tracks.map(sanitizeTrack) : [];
        if (!tracks.length) {
          if ($('aiMoodStatusMsg')) $('aiMoodStatusMsg').textContent = 'Koi song match nahi mila — kripya koi aur mood ya language try karein.';
          return;
        }
        pendingAiMoodResult = { ...data, tracks };
        if ($('aiMoodConfirmMsg')) $('aiMoodConfirmMsg').textContent = data.confirmationMessage || 'Aapka mood mix ready hai! Kya shuru karein?';
        if ($('aiMoodMixTitle')) $('aiMoodMixTitle').textContent = `${data.mixTitle || 'AI Mood Mix'} • ${tracks.length} MP3 Songs`;

        const prevBox = $('aiMoodPreviewList');
        if (prevBox) {
          prevBox.textContent = '';
          tracks.slice(0, 3).forEach((tr) => {
            const row = document.createElement('div');
            row.className = 'sp-ai-preview-row';
            const img = document.createElement('img');
            img.src = getSafeVisualUrl(tr.cover) || '/icons/icon-192.png';
            img.alt = tr.title;
            const meta = document.createElement('div');
            meta.className = 'sp-sug-meta';
            const tt = document.createElement('div');
            tt.className = 'sp-sug-title';
            tt.textContent = tr.title;
            const ar = document.createElement('div');
            ar.className = 'sp-sug-sub';
            ar.textContent = tr.artist;
            meta.append(tt, ar);
            row.append(img, meta);
            prevBox.appendChild(row);
          });
        }

        if ($('aiMoodStepAsk')) $('aiMoodStepAsk').classList.add('hidden');
        if ($('aiMoodStepConfirm')) $('aiMoodStepConfirm').classList.remove('hidden');
        if ($('aiMoodStatusMsg')) $('aiMoodStatusMsg').textContent = '';
      } catch {
        if ($('aiMoodStatusMsg')) $('aiMoodStatusMsg').textContent = 'Network issue — please tap again.';
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = '\u2728 Mere Mood Ke Gaane Ready Karo'; }
      }
    }

    const openAlexaAssistant = () => {
      if (window.SandifyAiAssistant && typeof window.SandifyAiAssistant.open === 'function') {
        window.SandifyAiAssistant.open(true);
      } else {
        openAiMoodModal(false);
      }
    };
    if ($('btnTopAiMood')) $('btnTopAiMood').addEventListener('click', openAlexaAssistant);
    if ($('btnHeroAiMood')) $('btnHeroAiMood').addEventListener('click', openAlexaAssistant);
    if ($('btnCloseAiMood')) $('btnCloseAiMood').addEventListener('click', closeAiMoodModal);
    if ($('btnAiMoodReset')) $('btnAiMoodReset').addEventListener('click', resetAiMoodToAskStep);
    if ($('btnAiMoodAskGo')) $('btnAiMoodAskGo').addEventListener('click', () => requestAiMoodMix());
    if ($('aiMoodTextInput')) {
      $('aiMoodTextInput').addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); requestAiMoodMix(); }
      });
    }
    document.querySelectorAll('#aiMoodChips [data-aimood]').forEach((b) => {
      b.addEventListener('click', () => {
        aiMoodSelectedMood = b.dataset.aimood || 'happy';
        document.querySelectorAll('#aiMoodChips [data-aimood]').forEach((x) => x.classList.toggle('active', x === b));
        if ($('aiMoodTextInput')) $('aiMoodTextInput').value = '';
      });
    });
    document.querySelectorAll('#aiMoodLangChips [data-ailang]').forEach((b) => {
      b.addEventListener('click', () => {
        aiMoodSelectedLang = b.dataset.ailang || '';
        document.querySelectorAll('#aiMoodLangChips [data-ailang]').forEach((x) => x.classList.toggle('active', x === b));
      });
    });
    if ($('chkAiMoodOnOpen')) {
      $('chkAiMoodOnOpen').addEventListener('change', (ev) => {
        const p = getAiMoodPref();
        p.askOnOpen = Boolean(ev.target.checked);
        saveAiMoodPref(p);
        showToast(p.askOnOpen ? 'AI Mood Greeting ON' : 'AI Mood Auto-Popup OFF (kabhi bhi AI DJ button se kholein)');
      });
    }
    if ($('btnAiMoodSpeak')) {
      $('btnAiMoodSpeak').addEventListener('click', () => {
        if (!pendingAiMoodResult) return;
        const msgToSpeak = pendingAiMoodResult.confirmationMessage || pendingAiMoodResult.voiceIntro || '';
        if (msgToSpeak) speakAiMoodIntro(msgToSpeak);
      });
    }
    if ($('btnAiMoodStartPlay')) {
      $('btnAiMoodStartPlay').addEventListener('click', () => {
        if (!pendingAiMoodResult || !pendingAiMoodResult.tracks.length) return;
        const mix = pendingAiMoodResult;
        activeAiMoodLock = {
          mood: mix.mood || 'happy',
          lang: mix.language || 'hindi',
          label: mix.mixTitle || 'AI Mood Mix'
        };
        if (mix.language && mix.language !== 'hindi') boostLanguageTaste(mix.language, 2);
        closeAiMoodModal();
        showToast(`Playing ${mix.mixTitle}`);
        playFromQueue(mix.tracks, 0, false, `AI Mood DJ • ${mix.mixTitle}`, true);
      });
    }
    if ($('btnAiMoodVoice')) {
      $('btnAiMoodVoice').addEventListener('click', () => {
        if (inAndroidApk && hasNativeHeadlessStt()) {
          aiMoodVoiceTarget = true;
          if ($('aiMoodStatusMsg')) $('aiMoodStatusMsg').textContent = 'Sandify is Listening... Apna mood aur language bolein!';
          const hasPerm = typeof window.SandifyAndroid.hasMicPermission === 'function'
            ? window.SandifyAndroid.hasMicPermission() === true : true;
          if (!hasPerm && typeof window.SandifyAndroid.requestMicPermission === 'function') {
            window.SandifyAndroid.requestMicPermission(true, 'hi-IN');
          } else {
            window.SandifyAndroid.startNativeSpeechRecognizer('hi-IN');
          }
          return;
        }
        const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRec) {
          if ($('aiMoodTextInput')) $('aiMoodTextInput').focus();
          showToast('Keyboard mic dabakar apna mood bolein!');
          return;
        }
        try {
          const r = new SpeechRec();
          r.lang = 'hi-IN';
          r.interimResults = false;
          if ($('aiMoodStatusMsg')) $('aiMoodStatusMsg').textContent = 'Sun raha hai... apna mood aur language bolein!';
          r.onresult = (ev) => {
            const spoken = ev.results && ev.results[0] && ev.results[0][0] ? ev.results[0][0].transcript : '';
            if (spoken) {
              if ($('aiMoodTextInput')) $('aiMoodTextInput').value = spoken;
              requestAiMoodMix(spoken);
            }
          };
          r.onerror = () => { if ($('aiMoodStatusMsg')) $('aiMoodStatusMsg').textContent = 'Voice capture nahi hua — neeche se mood chip choose karein.'; };
          r.start();
        } catch {
          if ($('aiMoodTextInput')) $('aiMoodTextInput').focus();
        }
      });
    }

    // Wire Live Search Autocomplete Dropdowns (Desktop + Mobile)
    const wireSuggestInput = (inpId, boxId) => {
      const inp = $(inpId);
      const box = $(boxId);
      if (!inp || !box) return;
      inp.addEventListener('focus', () => {
        if (inp.value.trim().length < 2) renderSearchSuggestBox(box, null, '');
        else triggerLiveSearchSuggest(inp.value, box);
      });
      inp.addEventListener('input', () => {
        if (suggestDebounceTimer) clearTimeout(suggestDebounceTimer);
        const v = inp.value.trim();
        if (v.length < 2) { renderSearchSuggestBox(box, null, ''); return; }
        suggestDebounceTimer = setTimeout(() => triggerLiveSearchSuggest(v, box), 220);
      });
    };
    wireSuggestInput('desktopSearchInput', 'desktopSearchSuggest');
    wireSuggestInput('mobileSearchInput', 'mobileSearchSuggest');
    document.addEventListener('click', (ev) => {
      const t = ev.target;
      if (!t || !t.closest) return;
      if (!t.closest('.sp-search-wrap') && !t.closest('.sp-search-card')) {
        hideAllSearchSuggestions();
      }
    });

    if ($('btnNotifOsSettings')) {
      $('btnNotifOsSettings').addEventListener('click', () => {
        if (window.SandifyAndroid && typeof window.SandifyAndroid.openNotificationSettings === 'function') {
          window.SandifyAndroid.openNotificationSettings();
        }
      });
    }

    // Smart App-Open AI Mood Greeting (4-hour cooldown, never interrupts active audio!)
    setTimeout(() => {
      const pref = getAiMoodPref();
      const cooldownOk = (Date.now() - pref.lastPromptMs) > (4 * 60 * 60 * 1000);
      const anyModalOpen = ['authModal', 'apkUpdatePopupModal', 'dailyNotifModal', 'voiceSearchModal', 'sandifyAiOverlay'].some((id) => $(id) && !$(id).classList.contains('hidden'));
      if (pref.askOnOpen && cooldownOk && navigator.onLine && !isAnyAudioPlaying() && !anyModalOpen && activeView === 'home') {
        openAiMoodModal(true);
      }
    }, 1500);

    if ($('btnVoiceSearchDesktop')) $('btnVoiceSearchDesktop').addEventListener('click', openVoiceSearchModal);
    if ($('btnVoiceSearchMobile')) $('btnVoiceSearchMobile').addEventListener('click', openVoiceSearchModal);
    if ($('btnCloseVoiceModal')) $('btnCloseVoiceModal').addEventListener('click', closeVoiceSearchModal);
    if ($('btnVoiceOrbToggle')) {
      $('btnVoiceOrbToggle').addEventListener('click', () => {
        if (voiceListening) stopVoiceRecognition();
        else startInAppVoiceSearch();
      });
    }
    document.querySelectorAll('#voiceLangChips [data-vlang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedVoiceLangCode = btn.dataset.vlang || 'hi-IN';
        selectedVoiceLangLabel = btn.dataset.vlabel || 'Hindi';
        writeLocalJson(LS_VOICE_LANG, { code: selectedVoiceLangCode, label: selectedVoiceLangLabel });
        document.querySelectorAll('#voiceLangChips [data-vlang]').forEach((b) => b.classList.toggle('active', b === btn));
        if (hasNativeHeadlessStt() || window.SpeechRecognition || window.webkitSpeechRecognition) startInAppVoiceSearch();
      });
    });
    if ($('btnVoiceUseKeyboardMic')) {
      $('btnVoiceUseKeyboardMic').addEventListener('click', () => {
        closeVoiceSearchModal();
        triggerDirectKeyboardVoiceTyping();
      });
    }
    ['mobileSearchInput', 'desktopSearchInput'].forEach((inpId) => {
      const inpEl = $(inpId);
      if (!inpEl) return;
      inpEl.addEventListener('input', () => {
        if (Date.now() > apkKeyboardVoiceUntilMs) return;
        const val = inpEl.value.trim();
        if (apkKeyboardVoiceTimer) clearTimeout(apkKeyboardVoiceTimer);
        if (val.length < 2) return;
        // Auto-start search ~1.1s after Gboard voice typing finishes speaking
        apkKeyboardVoiceTimer = setTimeout(() => {
          const latest = inpEl.value.trim();
          if (latest.length >= 2 && Date.now() <= apkKeyboardVoiceUntilMs + 2500) {
            const cleaned = cleanVoiceSpokenQuery(latest);
            if (cleaned) {
              inpEl.value = cleaned;
              executeSearch(cleaned);
            }
          }
        }, 1150);
      });
    });

    if ($('btnSplashRetry')) {
      $('btnSplashRetry').addEventListener('click', () => {
        if (navigator.onLine) {
          loadDynamicHomeFeed();
          dismissWebSplash(true);
        } else {
          showToast('Still offline — connect to Wi-Fi/Mobile data or open Offline Music.');
        }
      });
    }
    if ($('btnSplashOpenOffline')) {
      $('btnSplashOpenOffline').addEventListener('click', () => {
        dismissWebSplash(true);
        switchView('offline');
      });
    }

    window.addEventListener('pagehide', () => persistLastPlaybackState(true));
    window.addEventListener('beforeunload', () => persistLastPlaybackState(true));

    // Smoothly dismiss Web Splash once initial shell & last-played state are hydrated (never artificial 3-5s delay!)
    setTimeout(() => dismissWebSplash(false), 380);
    setTimeout(() => dismissWebSplash(true), 1800);

    // =========================================================================
    // PHASE 15 (v6.8.0): SANDIFY PLAYER BRIDGE FOR ALEXA-STYLE AI ASSISTANT
    // Connects Sandify AI directly to the existing Smart Audio Engine & Media3
    // =========================================================================
    let preDuckVolumePct = null;
    window.SandifyPlayerBridge = Object.freeze({
      getUserFirstName: () => {
        const m = getMember();
        return (m && m.name) ? Sec.cleanUserInputText(String(m.name).split(' ')[0], 24) : '';
      },
      getNowPlaying: () => {
        const paused = activeYtEmbedPlaying ? userPausedAudio : (activeNativeMedia3 ? !nativeMedia3Playing : audio.paused);
        const curSec = activeNativeMedia3 ? nativeMedia3PosSec : (audio && Number.isFinite(audio.currentTime) ? audio.currentTime : 0);
        const durSec = activeNativeMedia3 ? nativeMedia3DurSec : (audio && Number.isFinite(audio.duration) ? audio.duration : 0);
        return {
          track: currentTrack ? { ...currentTrack } : null,
          isPlaying: Boolean(currentTrack && !paused),
          isLiked: Boolean(currentTrack && isLiked(currentTrack.id)),
          volumePct: boostVolumePct,
          curSec,
          durSec
        };
      },
      playTracks: async (rawTracks, title, moodMeta) => {
        const cleanList = Array.isArray(rawTracks) ? rawTracks.map(sanitizeTrack).filter((t) => t && t.id) : [];
        if (!cleanList.length) return { started: false, track: null, reason: 'No playable tracks found.' };
        if (moodMeta && (moodMeta.mood || moodMeta.lang)) {
          activeAiMoodLock = {
            mood: moodMeta.mood || '',
            lang: moodMeta.lang || '',
            label: title || 'Sandify AI Mix'
          };
          if (moodMeta.lang && moodMeta.lang !== 'hindi') boostLanguageTaste(moodMeta.lang, 2);
        } else {
          activeAiMoodLock = null;
        }
        const res = await playFromQueue(cleanList, 0, false, `AI Mood DJ • ${title || 'Sandify AI'}`, false);
        const ok = Boolean(res && res.ok);
        return {
          started: ok,
          track: (res && res.track) || cleanList[0],
          reason: (res && res.reason) || (ok ? '' : 'Playback could not start.')
        };
      },
      repeatLast: async () => {
        if (currentTrack) {
          if (activeNativeMedia3 && window.SandifyAndroid) {
            window.SandifyAndroid.seekNative(0);
            window.SandifyAndroid.resumeNative();
            return { started: true, track: currentTrack };
          }
          if (audio && audio.src) {
            audio.currentTime = 0;
            try { await audio.play(); return { started: true, track: currentTrack }; } catch { /* fallback */ }
          }
          const r = await playFromQueue(currentQueue, Math.max(0, currentIndex), isQueuePlaylistMode, playingContextName, false);
          return { started: Boolean(r && r.ok), track: currentTrack };
        }
        const hist = readLocalJson(LS_HISTORY, []);
        if (Array.isArray(hist) && hist[0]) {
          const t = sanitizeTrack(hist[0]);
          const r = await playFromQueue([t], 0, false, 'Repeat Last Played', false);
          return { started: Boolean(r && r.ok), track: t };
        }
        return { started: false, track: null, reason: 'No recently played song found.' };
      },
      pause: () => {
        if (activeYtEmbedPlaying) { userPausedAudio = true; sendYtIframeCommand('pauseVideo'); updatePlayerButtons(); return; }
        if (activeNativeMedia3 && window.SandifyAndroid) { userPausedAudio = true; nativeMedia3Playing = false; window.SandifyAndroid.pauseNative(); updatePlayerButtons(); return; }
        if (audio && !audio.paused) { userPausedAudio = true; audio.pause(); updatePlayerButtons(); }
      },
      resume: () => {
        if (!checkGuestCanPlay(true)) return;
        if (activeYtEmbedPlaying) { userPausedAudio = false; sendYtIframeCommand('playVideo'); updatePlayerButtons(); return; }
        if (activeNativeMedia3 && window.SandifyAndroid) { userPausedAudio = false; nativeMedia3Playing = true; window.SandifyAndroid.resumeNative(); updatePlayerButtons(); return; }
        if (restoredTrackPendingLoad && currentTrack) {
          playFromQueue(currentQueue, currentIndex, isQueuePlaylistMode, playingContextName, false, playingPlaylistId, false, pendingRestoreSeekSec);
          return;
        }
        if (audio && audio.src) { userPausedAudio = false; audio.play().catch(() => {}); updatePlayerButtons(); }
        else if (homeFeed.popularAlbums && homeFeed.popularAlbums.length) {
          playFromQueue(homeFeed.popularAlbums, 0, false, 'Sandify AI Trending', false);
        }
      },
      togglePlay: () => togglePlay(),
      stop: () => {
        userPausedAudio = true;
        closeYouTubeAudioDock();
        stopNativeMedia3IfActive();
        if (audio) { audio.pause(); audio.currentTime = 0; }
        updatePlayerButtons();
      },
      next: () => playStep(1, false),
      previous: () => playStep(-1, false),
      volumeUp: () => {
        const next = Math.min(150, (Number(boostVolumePct) || 100) + 15);
        setBoostVolume(next, true);
        showToast(`Volume: ${next}%`);
      },
      volumeDown: () => {
        const next = Math.max(15, (Number(boostVolumePct) || 100) - 25);
        setBoostVolume(next, true);
        showToast(`Volume: ${next}%`);
      },
      toggleMute: () => {
        const eng = getEngine();
        if (eng) setBoostVolume(eng.toggleMute(), false);
      },
      duckForVoice: (shouldDuck) => {
        if (shouldDuck) {
          if (preDuckVolumePct === null) preDuckVolumePct = boostVolumePct;
          const ducked = Math.min(preDuckVolumePct, 22);
          setBoostVolume(ducked, false);
        } else if (preDuckVolumePct !== null) {
          const restore = preDuckVolumePct;
          preDuckVolumePct = null;
          setBoostVolume(restore, false);
        }
      },
      toggleLikeCurrent: () => {
        if (currentTrack) {
          toggleLike(currentTrack);
          showToast(isLiked(currentTrack.id) ? `Liked "${currentTrack.title}"` : `Removed "${currentTrack.title}" from Liked Songs`);
        }
      },
      addCurrentToPlaylist: () => {
        if (!currentTrack) { showToast('Play a song first to add it to a playlist.'); return; }
        openAddToPlaylistPicker(currentTrack);
      },
      playSimilar: async () => {
        if (!currentTrack) {
          if (homeFeed.popularAlbums && homeFeed.popularAlbums.length) {
            playFromQueue(homeFeed.popularAlbums, 0, false, 'Sandify AI Radio', false);
          }
          return;
        }
        await refillTasteBasedAutoQueue(currentTrack);
        if (currentIndex + 1 < currentQueue.length) {
          playFromQueue(currentQueue, currentIndex + 1, false, 'Related Songs', false);
        }
      }
    });

    // =========================================================================

    window.SandifyEcosystemBridge = Object.freeze({
      apiBase: API_BASE,
      isAmazonStoreMode: () => isAmazonStoreMode,
      fetchAudiusIndependentTracks: (q, lim) => fetchAudiusIndependentTracks(q, lim),
      getMember: () => getMember(),
      getHomeFeed: () => homeFeed,
      getCurrentDetail: () => currentDetailState,
      getCurrentTrack: () => currentTrack,
      getPlaylists: () => readLocalJson(LS_PLAYLISTS, []),
      getLiked: () => readLocalJson(LS_LIKED, []),
      getHistory: () => readLocalJson(LS_HISTORY, []),
      getEngine: () => getEngine(),
      showToast: (msg) => showToast(msg),
      openConfirmDialog: (opts) => openConfirmDialog(opts),
      openAddToPlaylistPicker: (tracks) => openAddToPlaylistPicker(tracks),
      switchView: (v) => switchView(v),
      executeSearch: (q) => executeSearch(q),
      setSleepTimer: (m) => setSleepTimer(m),
      setSafeVolume: (pct) => setBoostVolume(Math.max(0, Math.min(150, Number(pct) || 100)), false),
      playQueue: (tracks, idx, isPl, title, openSheet) => playFromQueue(tracks, idx || 0, Boolean(isPl), title || 'Sandify', Boolean(openSheet)),
      addToQueueNext: (track) => {
        if (!track || !track.id) return false;
        const clean = sanitizeTrack(track);
        if (currentQueue.length && currentIndex >= 0) currentQueue.splice(currentIndex + 1, 0, clean);
        else currentQueue.push(clean);
        persistQueueSnapshot();
        renderQueueModal();
        return true;
      },
      createPlaylist: (rawName, rawTracks = []) => {
        const name = Sec.cleanUserInputText(rawName, 60);
        if (!name) return { ok: false, error: 'Invalid playlist name.' };
        const pls = readLocalJson(LS_PLAYLISTS, []);
        const existing = pls.find((p) => p.name.toLowerCase() === name.toLowerCase());
        if (existing) return { ok: true, existed: true, playlist: existing };
        const seen = new Set();
        const tracks = [];
        (Array.isArray(rawTracks) ? rawTracks : []).forEach((t) => {
          if (t && t.id && !seen.has(t.id)) { seen.add(t.id); tracks.push(sanitizeTrack(t)); }
        });
        const pl = { id: 'pl_' + Date.now(), name, source: 'custom', importedAt: todayKeyIST(), tracks };
        pls.unshift(pl);
        writeLocalJson(LS_PLAYLISTS, pls.slice(0, 30));
        renderLibraryAll();
        return { ok: true, existed: false, playlist: pl };
      },
      renamePlaylistByName: (oldName, newName) => {
        const nOld = Sec.cleanUserInputText(oldName, 60).toLowerCase();
        const nNew = Sec.cleanUserInputText(newName, 60);
        if (!nOld || !nNew) return { ok: false, error: 'Please specify old and new playlist names.' };
        const pls = readLocalJson(LS_PLAYLISTS, []);
        const target = pls.find((p) => p.name.toLowerCase() === nOld);
        if (!target) return { ok: false, error: `Playlist "${oldName}" not found.` };
        target.name = nNew;
        writeLocalJson(LS_PLAYLISTS, pls);
        renderLibraryAll();
        return { ok: true, playlist: target };
      },
      addTracksToPlaylistByName: (plName, rawTracks) => {
        const targetName = Sec.cleanUserInputText(plName, 60).toLowerCase();
        const pls = readLocalJson(LS_PLAYLISTS, []);
        let target = pls.find((p) => p.name.toLowerCase() === targetName);
        if (!target && targetName) {
          target = { id: 'pl_' + Date.now(), name: Sec.cleanUserInputText(plName, 60), source: 'custom', importedAt: todayKeyIST(), tracks: [] };
          pls.unshift(target);
        }
        if (!target) return { ok: false, error: 'Playlist not found.' };
        const existingIds = new Set(target.tracks.map((t) => t.id));
        let added = 0; let skipped = 0;
        (Array.isArray(rawTracks) ? rawTracks : []).forEach((t) => {
          if (!t || !t.id) return;
          if (existingIds.has(t.id)) { skipped++; return; }
          existingIds.add(t.id);
          target.tracks.unshift(sanitizeTrack(t));
          added++;
        });
        writeLocalJson(LS_PLAYLISTS, pls.slice(0, 30));
        renderLibraryAll();
        return { ok: true, playlist: target, added, skipped };
      },
      removeSongFromPlaylistByName: (plName, songQuery) => {
        const pls = readLocalJson(LS_PLAYLISTS, []);
        const target = pls.find((p) => p.name.toLowerCase() === String(plName || '').toLowerCase());
        if (!target) return { ok: false, error: `Playlist "${plName}" not found.` };
        const q = String(songQuery || '').toLowerCase().trim();
        const match = target.tracks.find((t) => String(t.title || '').toLowerCase().includes(q));
        if (!match) return { ok: false, error: `Song matching "${songQuery}" not found in "${target.name}".` };
        target.tracks = target.tracks.filter((t) => t.id !== match.id);
        writeLocalJson(LS_PLAYLISTS, pls);
        renderLibraryAll();
        return { ok: true, removed: match, playlist: target };
      },
      openPlaylistByName: (plName) => {
        const pls = readLocalJson(LS_PLAYLISTS, []);
        const target = pls.find((p) => p.name.toLowerCase() === String(plName || '').toLowerCase());
        if (!target) return null;
        openDetailView({ id: target.id, type: 'PLAYLIST', title: target.name, desc: 'Your Playlist', gradClass: 'thumb-custom', tracks: target.tracks || [], canDelete: true });
        return target;
      },
      applySyncedPlaylists: (nextPls, nextLiked) => {
        if (Array.isArray(nextPls)) writeLocalJson(LS_PLAYLISTS, nextPls.slice(0, 30));
        if (Array.isArray(nextLiked)) writeLocalJson(LS_LIKED, nextLiked.slice(0, 500));
        renderLibraryAll();
      },
      sanitizeTrack: (t) => sanitizeTrack(t),
      getSafeVisualUrl: (u) => getSafeVisualUrl(u),
      renderTrackRowsInto: (el, trs, isPl, isOff, maxV) => renderTrackRowsInto(el, trs, isPl, isOff, maxV),
      openDetailView: (spec) => openDetailView(spec),
      pushModalNav: (tag) => { pushBrowserNavEntry(tag); syncNativeBackAvailability(); }
    });

    // PHASE 16 (v7.2.0): AUTO-DJ NONSTOP CROSSFADE + "HEY SANDIFY / HEY MUSIC"
    // HANDS-FREE WAKE-WORD ENGINE (100% Free — Web + Native Android Hook!)
    // =========================================================================
    function applyAiDjModeConfig(djCfg) {
      const eng = getEngine();
      if (djCfg && djCfg.enabled) {
        const cfSec = Math.max(3, Math.min(10, Number(djCfg.crossfadeSec) || 6));
        activeDjMode = {
          enabled: true,
          crossfadeSec: cfSec,
          jumpToHookSec: Math.max(0, Number(djCfg.jumpToHookSec) || 0),
          clipDurationSec: Math.max(0, Number(djCfg.clipDurationSec) || 0),
          languages: Array.isArray(djCfg.languages) ? djCfg.languages : []
        };
        if (eng) {
          eng.setCrossfadeSec(cfSec);
          syncEqAndCrossfadeUi();
        }
        showToast(activeDjMode.jumpToHookSec > 0
          ? `DJ Nonstop Mix ON (${cfSec}s Crossfade • Main Hook Mode)`
          : `DJ Nonstop Mix ON (${cfSec}s Crossfade • Zero Pause)`);
      } else if (activeDjMode.enabled) {
        activeDjMode = { enabled: false, crossfadeSec: 0, jumpToHookSec: 0, clipDurationSec: 0, languages: [] };
      }
    }

    // Intercept /api/ai-assistant/chat responses cleanly so DJ Nonstop Crossfade activates automatically!
    try {
      const _origFetch = window.fetch.bind(window);
      window.fetch = async function (input, init) {
        const resp = await _origFetch(input, init);
        try {
          const reqUrl = typeof input === 'string' ? input : (input && input.url) || '';
          if (reqUrl.includes('/api/ai-assistant/chat') && resp && resp.ok) {
            resp.clone().json().then((data) => {
              if (data && data.djMode) applyAiDjModeConfig(data.djMode);
            }).catch(() => {});
          }
        } catch { /* ignore */ }
        return resp;
      };
    } catch { /* ignore */ }

    const LS_WAKE_WORD_PREF = 'sandify_wake_word_v726';
    let wakeEnabled = false;
    let wakeRec = null;
    let wakeRecActive = false;
    let wakeRestartTimer = null;
    let wakeWatchdogTimer = null;
    let wakeCommandWindowUntil = 0;
    let wakeDuckRestoreTimer = null;
    let wakeBusy = false;
    let wakeCooldownUntil = 0;
    let wakeLastCmdHash = '';
    let wakeLastCmdAt = 0;
    let wakeBtnEl = null;
    let heroWakeBtnEl = null;
    let wakeStatusPillEl = null;
    let wakeLockSentinel = null;
    let wakePausedReason = '';
    let wakeOneShotNativePending = false;
    let wakeOneShotSafetyTimer = null;

    // STRICT 2-WORD WAKE PHRASE ONLY (Zero false triggers from song lyrics or background noise!)
    // Removed loose words like "a music", "he music", "hey song", "hey dj", standalone "sandify", "next song".
    const WAKE_TRIGGERS_RE = /(?:^|[\s,.:;!?])(hey\s+sandify|ok\s+sandify|okay\s+sandify|hello\s+sandify|sun\s+sandify|hey\s+sandip|ok\s+sandip|hey\s+sandeep|ok\s+sandeep|हे\s+सैंडिफाई|ओके\s+सैंडिफाई|हे\s+संदीप|ओके\s+संदीप)(?=$|[\s,.:;!?।])/i;

    function matchFastWakeControl(rawCmd) {
      const s = String(rawCmd || '').trim().toLowerCase();
      if (!s || s.split(/\s+/).length > 6) return null;
      if (/(next|skip|agla|badlo|change\s+song|song\s+change|gaana\s+badlo|gana\s+badlo|अगला|गाना\s*बदलो|सॉन्ग\s*चेंज|नेक्स्ट)/i.test(s)) return 'next';
      if (/(previous|prev|pichla|pichhla|back\s+song|pehle\s+wala|पिछला|प्रीवियस)/i.test(s)) return 'previous';
      if (/(pause|ruko|rok\s+do|roko|पॉज|पॉज़|रुको|रोक\s*दो|रोको)/i.test(s)) return 'pause';
      if (/(resume|continue|wapas\s+chalao|chalu\s+karo|शुरू\s*करो|वापस\s*चलाओ|रिज्यूम)/i.test(s)) return 'resume';
      if (/(^stop$|stop\s+music|band\s+karo|बंद\s*करो|स्टॉप)/i.test(s)) return 'stop';
      if (/(volume\s+up|volume\s+badhao|awaaz\s+badhao|awaz\s+badhao|louder|आवाज़\s*बढ़ाओ|आवाज\s*बढ़ाओ|वॉल्यूम\s*बढ़ाओ|तेज\s*करो)/i.test(s)) return 'volume_up';
      if (/(volume\s+down|volume\s+kam|awaaz\s+kam|awaz\s+kam|softer|आवाज़\s*कम|आवाज\s*कम|वॉल्यूम\s*कम|धीमा\s*करो)/i.test(s)) return 'volume_down';
      return null;
    }

    function looksLikePlayingSongEcho(rawText) {
      const words = String(rawText || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
      if (words.length === 0 || words.length > 10) return true;
      if (!currentTrack) return false;
      const trackWords = new Set(
        `${currentTrack.title || ''} ${currentTrack.artist || ''}`
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, ' ')
          .split(/\s+/)
          .filter((w) => w.length >= 4)
      );
      if (!trackWords.size) return false;
      let overlap = 0;
      for (const w of words) {
        const cw = w.replace(/[^a-z0-9]/g, '');
        if (cw.length >= 4 && trackWords.has(cw)) overlap++;
      }
      return overlap >= 2 && overlap / words.length >= 0.5;
    }

    function playSoftWakeChime() {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        const ctx = new AC();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(660, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(990, ctx.currentTime + 0.11);
        gain.gain.setValueAtTime(0.001, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.14, ctx.currentTime + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.17);
        setTimeout(() => { try { ctx.close(); } catch { /* ignore */ } }, 260);
      } catch { /* ignore */ }
    }

    function ensureWakeStatusPill() {
      if (wakeStatusPillEl && wakeStatusPillEl.isConnected) return wakeStatusPillEl;
      const el = document.createElement('div');
      el.id = 'sandifyWakeStatusPill';
      el.style.cssText = 'position:fixed;left:50%;bottom:' + (window.innerWidth <= 900 ? '138px' : '96px') + ';transform:translateX(-50%);z-index:9999;display:none;align-items:center;gap:8px;padding:8px 14px;border-radius:999px;background:rgba(12,18,22,0.95);border:1px solid #1ed760;color:#fff;font-size:12.5px;font-weight:600;box-shadow:0 8px 26px rgba(0,0,0,0.45);max-width:92vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none;';
      document.body.appendChild(el);
      wakeStatusPillEl = el;
      return el;
    }

    let wakePillHideTimer = null;
    function showWakeStatusPill(msg, durationMs = 4000, highlight = true) {
      const el = ensureWakeStatusPill();
      el.textContent = msg;
      el.style.borderColor = highlight ? '#1ed760' : 'rgba(255,255,255,0.28)';
      el.style.display = 'flex';
      if (wakePillHideTimer) clearTimeout(wakePillHideTimer);
      if (durationMs > 0) {
        wakePillHideTimer = setTimeout(() => { el.style.display = 'none'; }, durationMs);
      }
    }

    function hideWakeStatusPill() {
      if (wakePillHideTimer) { clearTimeout(wakePillHideTimer); wakePillHideTimer = null; }
      if (wakeStatusPillEl) wakeStatusPillEl.style.display = 'none';
    }

    async function requestWakeScreenLock() {
      try {
        if ('wakeLock' in navigator && document.visibilityState === 'visible' && !wakeLockSentinel) {
          wakeLockSentinel = await navigator.wakeLock.request('screen');
          wakeLockSentinel.addEventListener('release', () => { wakeLockSentinel = null; });
        }
      } catch { /* unsupported or battery saver */ }
    }

    function releaseWakeScreenLock() {
      if (wakeLockSentinel) {
        try { wakeLockSentinel.release(); } catch { /* ignore */ }
        wakeLockSentinel = null;
      }
    }

    function isOtherMicActivelyUsingHardware() {
      if (voiceListening) return true;
      const ai = window.SandifyAiAssistant;
      if (ai) {
        if (ai.state === 'listening' || ai.state === 'speaking' || ai.isListening || ai.isSpeaking) return true;
        const aiOv = $('sandifyAiOverlay');
        if (aiOv && !aiOv.classList.contains('hidden')) {
          const activeMicEl = aiOv.querySelector('.listening, .is-listening, .speaking, [data-listening="true"], [aria-pressed="true"]');
          if (activeMicEl) return true;
        }
      }
      return false;
    }

    function hasOfflineVoskWake() {
      return Boolean(
        window.SandifyAndroid &&
        typeof window.SandifyAndroid.hasOfflineWakeWord === 'function' &&
        window.SandifyAndroid.hasOfflineWakeWord() === true &&
        typeof window.SandifyAndroid.startBackgroundWakeWord === 'function'
      );
    }

    function hasNativeBgWake() {
      return Boolean(window.SandifyAndroid && typeof window.SandifyAndroid.startBackgroundWakeWord === 'function');
    }

    function hasNativeOneShotTrigger() {
      return Boolean(window.SandifyAndroid && typeof window.SandifyAndroid.triggerBackgroundVoiceOnce === 'function');
    }

    function hasNativeFgWake() {
      return Boolean(
        window.SandifyAndroid &&
        typeof window.SandifyAndroid.startNativeSpeechRecognizer === 'function' &&
        (typeof window.SandifyAndroid.hasNativeSpeechRecognizer !== 'function' || window.SandifyAndroid.hasNativeSpeechRecognizer() === true)
      );
    }

    function isAndroidNativeMode() {
      return Boolean(inAndroidApk || window.SandifyAndroid);
    }

    function updateWakeToggleBtnUi() {
      const inCommandWindow = Date.now() <= wakeCommandWindowUntil || wakeOneShotNativePending;
      const compactTop = window.innerWidth <= 900;
      const hasVosk = hasOfflineVoskWake();
      const nativeOneShotOnly = isAndroidNativeMode() && !hasVosk;

      let fullLabel = nativeOneShotOnly ? '🎙 Bolkar Song Badlein' : '🎙 Hey Sandify: OFF';
      let shortLabel = nativeOneShotOnly ? '🎙 Voice' : '🎙 OFF';
      let bg = 'rgba(255, 255, 255, 0.08)';
      let bc = 'rgba(255, 255, 255, 0.18)';
      let col = '#e5e7eb';

      if (inCommandWindow) {
        fullLabel = '🟢 Sun rahi hoon... Bolein!';
        shortLabel = '🟢 Bolein';
        bg = 'rgba(30, 215, 96, 0.35)';
        bc = '#1ed760';
        col = '#ffffff';
      } else if (!nativeOneShotOnly && wakeEnabled && wakePausedReason) {
        fullLabel = '🎙 Hey Sandify: WAIT';
        shortLabel = '🎙 WAIT';
        bg = 'rgba(250, 204, 21, 0.18)';
        bc = '#facc15';
        col = '#fde047';
      } else if (!nativeOneShotOnly && wakeEnabled && (wakeRecActive || hasVosk)) {
        fullLabel = '🟢 Hey Sandify: LIVE';
        shortLabel = '🟢 LIVE';
        bg = 'rgba(30, 215, 96, 0.22)';
        bc = '#1ed760';
        col = '#1ed760';
      } else if (wakeEnabled) {
        fullLabel = hasVosk ? '🎙 Hey Sandify: ON' : '🎙 Bolkar Song Badlein';
        shortLabel = hasVosk ? '🎙 ON' : '🎙 Voice';
        bg = 'rgba(30, 215, 96, 0.16)';
        bc = '#1ed760';
        col = '#86efac';
      }

      if (wakeBtnEl) {
        wakeBtnEl.textContent = compactTop ? shortLabel : fullLabel;
        wakeBtnEl.style.background = bg;
        wakeBtnEl.style.borderColor = bc;
        wakeBtnEl.style.color = col;
      }
      if (heroWakeBtnEl) {
        heroWakeBtnEl.textContent = fullLabel;
        heroWakeBtnEl.style.background = bg;
        heroWakeBtnEl.style.borderColor = bc;
        heroWakeBtnEl.style.color = col;
      }
    }

    function duckAudioDeepForWake(shouldDuck) {
      const bridge = window.SandifyPlayerBridge;
      if (!bridge) return;
      if (shouldDuck) {
        if (wakeDuckRestoreTimer) { clearTimeout(wakeDuckRestoreTimer); wakeDuckRestoreTimer = null; }
        bridge.duckForVoice(true);
        try {
          const eng = getEngine();
          if (eng && eng.gainNode) eng.gainNode.gain.value = 0.08;
          else if ($('audioEngine')) $('audioEngine').volume = 0.08;
        } catch { /* ignore */ }
      } else {
        bridge.duckForVoice(false);
        setBoostVolume(boostVolumePct, false);
      }
    }

    async function executeHandsFreeWakeCommand(rawCmd) {
      const cmd = Sec.cleanUserInputText(String(rawCmd || ''), 180).trim();
      if (!cmd || wakeBusy) return;
      const now = Date.now();
      const cmdFp = cmd.toLowerCase();
      if (cmdFp === wakeLastCmdHash && (now - wakeLastCmdAt) < 3500) return;
      wakeLastCmdHash = cmdFp;
      wakeLastCmdAt = now;

      wakeBusy = true;
      wakeCommandWindowUntil = 0;
      wakeCooldownUntil = now + 4500;
      updateWakeToggleBtnUi();
      const bridge = window.SandifyPlayerBridge;
      duckAudioDeepForWake(true);
      try {
        const fastCtrl = matchFastWakeControl(cmd);
        if (fastCtrl === 'next') {
          if (bridge) bridge.next();
          showWakeStatusPill('🎙 Next Song!', 2200, true);
          return;
        }
        if (fastCtrl === 'previous') {
          if (bridge) bridge.previous();
          showWakeStatusPill('🎙 Previous Song!', 2200, true);
          return;
        }
        if (fastCtrl === 'pause') {
          if (bridge) bridge.pause();
          showWakeStatusPill('🎙 Music Paused', 2200, true);
          return;
        }
        if (fastCtrl === 'resume') {
          if (bridge) bridge.resume();
          showWakeStatusPill('🎙 Music Resumed', 2200, true);
          return;
        }
        if (fastCtrl === 'stop') {
          if (bridge) bridge.stop();
          showWakeStatusPill('🎙 Music Stopped', 2200, true);
          return;
        }
        if (fastCtrl === 'volume_up') {
          if (bridge) bridge.volumeUp();
          showWakeStatusPill('🎙 Volume Up', 1800, true);
          return;
        }
        if (fastCtrl === 'volume_down') {
          if (bridge) bridge.volumeDown();
          showWakeStatusPill('🎙 Volume Down', 1800, true);
          return;
        }

        if (!navigator.onLine) {
          showWakeStatusPill('Offline — Next / Pause / Volume commands still work!', 3000, false);
          return;
        }
        showWakeStatusPill(`🎙 Sandify AI: "${cmd}"...`, 8000, true);
        const np = bridge ? bridge.getNowPlaying() : { track: null, isPlaying: false };
        const res = await fetch(`${API_BASE}/api/ai-assistant/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: cmd,
            userName: bridge ? bridge.getUserFirstName() : '',
            preferredLang: 'auto',
            voiceGender: 'female',
            nowPlaying: np.track ? {
              id: np.track.id,
              title: np.track.title,
              artist: np.track.artist,
              language: np.track.language || '',
              isPlaying: np.isPlaying
            } : {}
          })
        });
        if (!res.ok) return;
        const data = await res.json();
        if (data && data.djMode) applyAiDjModeConfig(data.djMode);
        if (data && data.action === 'pause' && bridge) bridge.pause();
        else if (data && data.action === 'resume' && bridge) bridge.resume();
        else if (data && data.action === 'next' && bridge) bridge.next();
        else if (data && data.action === 'previous' && bridge) bridge.previous();
        else if (data && data.action === 'stop' && bridge) bridge.stop();
        else if (data && data.action === 'volume_up' && bridge) bridge.volumeUp();
        else if (data && data.action === 'volume_down' && bridge) bridge.volumeDown();
        else if (data && Array.isArray(data.tracks) && data.tracks.length && bridge) {
          await bridge.playTracks(
            data.tracks,
            data.search_query || cmd,
            { mood: data.mood || '', lang: data.language || '' }
          );
          if (data.reply) showWakeStatusPill(`🎙 ${data.reply}`, 3800, true);
        } else if (data && data.reply) {
          showWakeStatusPill(`🎙 ${data.reply}`, 3800, true);
        }
      } catch {
        showWakeStatusPill('🎙 Command run nahi hua — phir bolein.', 2600, false);
      } finally {
        setTimeout(() => {
          duckAudioDeepForWake(false);
          wakeBusy = false;
          wakeCooldownUntil = Date.now() + 3500;
          updateWakeToggleBtnUi();
        }, 700);
      }
    }

    function openWakeListeningWindow() {
      const now = Date.now();
      const alreadyOpen = now <= wakeCommandWindowUntil;
      wakeCommandWindowUntil = now + 5500;
      duckAudioDeepForWake(true);
      updateWakeToggleBtnUi();
      if (!alreadyOpen) playSoftWakeChime();
      showWakeStatusPill('🎙 Haan boliye! (Next song / Pause / Koi bhi gaana)', 5500, true);
      if (wakeDuckRestoreTimer) clearTimeout(wakeDuckRestoreTimer);
      wakeDuckRestoreTimer = setTimeout(() => {
        if (Date.now() >= wakeCommandWindowUntil && !wakeBusy) {
          wakeCommandWindowUntil = 0;
          duckAudioDeepForWake(false);
          hideWakeStatusPill();
          updateWakeToggleBtnUi();
        }
      }, 5700);
    }

    // Strict FINAL-ONLY Web Wake-Word Processor (never fires on partial noise or song lyrics!)
    function processWakeTranscript(rawText, isFinalResult = true, confidence = 1.0) {
      if (!isFinalResult) return;
      const text = Sec.cleanUserInputText(String(rawText || ''), 160).trim();
      if (!text || wakeBusy) return;
      const now = Date.now();
      if (now < wakeCooldownUntil) return;
      if (typeof confidence === 'number' && confidence > 0 && confidence < 0.65) return;

      const wakeMatch = text.match(WAKE_TRIGGERS_RE);
      if (wakeMatch) {
        const afterWake = text.slice((wakeMatch.index || 0) + wakeMatch[0].length).replace(/^[\s,.:;!?।-]+/, '').trim();
        if (afterWake.length >= 2 && afterWake.split(/\s+/).length <= 10) {
          wakeCommandWindowUntil = 0;
          executeHandsFreeWakeCommand(afterWake);
        } else if (text.split(/\s+/).length <= 4) {
          openWakeListeningWindow();
        }
        return;
      }

      if (now <= wakeCommandWindowUntil && text.length >= 2 && !looksLikePlayingSongEcho(text)) {
        wakeCommandWindowUntil = 0;
        executeHandsFreeWakeCommand(text);
      }
    }

    // Native Android Background Notification "Speak" Hook (1-shot command — never loops!)
    window.sandifyOnBackgroundWakeCommand = (spokenText) => {
      stopOneShotNativeVoice(false);
      wakeCommandWindowUntil = 0;
      const txt = Sec.cleanUserInputText(String(spokenText || ''), 180).trim();
      if (!txt) return;
      const m = txt.match(WAKE_TRIGGERS_RE);
      const cleanCmd = m ? txt.slice((m.index || 0) + m[0].length).replace(/^[\s,.:;!?।-]+/, '').trim() : txt;
      if (cleanCmd.length >= 2) {
        executeHandsFreeWakeCommand(cleanCmd);
      }
    };

    // Live status updates from Offline Vosk Wake-Word Service (v7.2.7+ APK)
    window.sandifyOnWakeStatusEvent = (st, msg) => {
      const stateStr = String(st || '');
      const cleanMsg = Sec.cleanUserInputText(String(msg || ''), 160);
      if (stateStr === 'downloading' || stateStr === 'loading') {
        wakeEnabled = true;
        wakeRecActive = false;
        updateWakeToggleBtnUi();
        if (cleanMsg) showWakeStatusPill('⬇️ ' + cleanMsg, 12000, true);
      } else if (stateStr === 'live') {
        wakeEnabled = true;
        wakeRecActive = true;
        wakeOneShotNativePending = false;
        wakeCommandWindowUntil = 0;
        if (!wakeBusy) duckAudioDeepForWake(false);
        updateWakeToggleBtnUi();
        if (cleanMsg && cleanMsg.includes('Zero Pause')) {
          showWakeStatusPill('🟢 Hey Music / Hey Sandify LIVE! Bina touch kiye bolein.', 4200, true);
        }
      } else if (stateStr === 'triggered') {
        wakeEnabled = true;
        wakeOneShotNativePending = true;
        duckAudioDeepForWake(true);
        playSoftWakeChime();
        updateWakeToggleBtnUi();
        showWakeStatusPill(cleanMsg || '🟢 Haan boliye! Song naam ya Next/Pause bolein', 8500, true);
      } else if (stateStr === 'stopped') {
        wakeEnabled = false;
        wakeRecActive = false;
        wakeOneShotNativePending = false;
        wakeCommandWindowUntil = 0;
        duckAudioDeepForWake(false);
        writeLocalJson(LS_WAKE_WORD_PREF, { enabled: false });
        updateWakeToggleBtnUi();
        hideWakeStatusPill();
      } else if (stateStr === 'error') {
        wakeOneShotNativePending = false;
        duckAudioDeepForWake(false);
        updateWakeToggleBtnUi();
        if (cleanMsg) showWakeStatusPill('⚠️ ' + cleanMsg, 4500, false);
      }
    };

    function stopOneShotNativeVoice(restoreVolume = true) {
      wakeOneShotNativePending = false;
      if (wakeOneShotSafetyTimer) { clearTimeout(wakeOneShotSafetyTimer); wakeOneShotSafetyTimer = null; }
      if (restoreVolume && !wakeBusy) {
        duckAudioDeepForWake(false);
      }
      updateWakeToggleBtnUi();
    }

    // Handles ONLY explicit 1-shot user tap on Android APK (NEVER auto-restarts in a loop!)
    window.sandifyOnWakeNativeSttEvent = (ev) => {
      if (!wakeOneShotNativePending || !ev || !ev.type) return;
      if (ev.type === 'ready' || ev.type === 'speech_start') {
        showWakeStatusPill('🟢 Sun rahi hoon... Gaana ya Next/Pause bolein', 8000, true);
      } else if (ev.type === 'result') {
        const spoken = Sec.cleanUserInputText(String(ev.text || ''), 180).trim();
        stopOneShotNativeVoice(false);
        if (spoken.length >= 2) {
          const m = spoken.match(WAKE_TRIGGERS_RE);
          const cleanCmd = m ? spoken.slice((m.index || 0) + m[0].length).replace(/^[\s,.:;!?।-]+/, '').trim() : spoken;
          if (cleanCmd.length >= 2) {
            executeHandsFreeWakeCommand(cleanCmd);
            return;
          }
        }
        duckAudioDeepForWake(false);
        showWakeStatusPill('🎙 Awaaz clear nahi aayi — phir tap karke bolein.', 2600, false);
      } else if (ev.type === 'error') {
        stopOneShotNativeVoice(true);
        if (ev.code === 'permission') {
          showToast('Android Settings mein Sandify ko Microphone permission allow karein.');
        } else {
          showWakeStatusPill('🎙 Kuch suna nahi — jab bolna ho tab 🎙 Voice tap karein.', 2600, false);
        }
      }
    };

    function stopWebWakeListener() {
      if (wakeRestartTimer) { clearTimeout(wakeRestartTimer); wakeRestartTimer = null; }
      wakeRecActive = false;
      if (wakeRec) {
        try { wakeRec.onend = null; wakeRec.onerror = null; wakeRec.onstart = null; wakeRec.abort(); } catch { /* ignore */ }
        wakeRec = null;
      }
      updateWakeToggleBtnUi();
    }

    // Web-only strict listener (NEVER runs a mic loop on Android APK!)
    function startWebWakeListener() {
      if (!wakeEnabled || isAndroidNativeMode()) return;
      if (document.visibilityState !== 'visible') {
        wakePausedReason = 'bg';
        stopWebWakeListener();
        return;
      }
      if (isOtherMicActivelyUsingHardware()) {
        wakePausedReason = 'ai_mic';
        stopWebWakeListener();
        return;
      }
      wakePausedReason = '';

      if (wakeRec && wakeRecActive) {
        updateWakeToggleBtnUi();
        return;
      }

      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRec) return;
      stopWebWakeListener();
      try {
        const rec = new SpeechRec();
        wakeRec = rec;
        rec.lang = 'en-IN';
        rec.continuous = true;
        // FINAL results only + single best alternative prevents normal songs & room noise from triggering!
        rec.interimResults = false;
        rec.maxAlternatives = 1;

        rec.onstart = () => {
          wakeRecActive = true;
          wakePausedReason = '';
          updateWakeToggleBtnUi();
        };

        rec.onresult = (ev) => {
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const resObj = ev.results[i];
            if (!resObj || !resObj.isFinal || !resObj[0]) continue;
            const transcript = resObj[0].transcript || '';
            const conf = typeof resObj[0].confidence === 'number' ? resObj[0].confidence : 1.0;
            if (transcript) processWakeTranscript(transcript, true, conf);
          }
        };

        rec.onerror = (ev) => {
          const err = (ev && ev.error) || '';
          if (err === 'not-allowed' || err === 'service-not-allowed') {
            wakeEnabled = false;
            wakeRecActive = false;
            writeLocalJson(LS_WAKE_WORD_PREF, { enabled: false });
            stopWebWakeListener();
            releaseWakeScreenLock();
            showToast('Microphone permission blocked hai! Address bar ke 🔒 lock icon se Mic Allow karein.');
            showWakeStatusPill('🎙 Mic Permission Allow karein!', 4500, false);
          } else if (err === 'audio-capture') {
            wakeRecActive = false;
            updateWakeToggleBtnUi();
            showWakeStatusPill('🎙 Microphone detect nahi hua — mic check karein.', 3500, false);
          }
        };

        rec.onend = () => {
          wakeRec = null;
          wakeRecActive = false;
          updateWakeToggleBtnUi();
          if (wakeEnabled && !isAndroidNativeMode() && document.visibilityState === 'visible') {
            wakeRestartTimer = setTimeout(() => startWebWakeListener(), 900);
          }
        };

        rec.start();
      } catch {
        wakeRec = null;
        wakeRecActive = false;
        updateWakeToggleBtnUi();
      }
    }

    function startWakeWatchdog() {
      if (isAndroidNativeMode()) return;
      if (wakeWatchdogTimer) clearInterval(wakeWatchdogTimer);
      wakeWatchdogTimer = setInterval(() => {
        if (!wakeEnabled || isAndroidNativeMode()) return;
        if (document.visibilityState !== 'visible') return;
        const otherBusy = isOtherMicActivelyUsingHardware();
        if (otherBusy && wakeRecActive) {
          wakePausedReason = 'ai_mic';
          stopWebWakeListener();
        } else if (!otherBusy && !wakeRecActive && !wakeRestartTimer) {
          wakePausedReason = '';
          startWebWakeListener();
        }
      }, 1500);
    }

    function stopWakeWatchdog() {
      if (wakeWatchdogTimer) { clearInterval(wakeWatchdogTimer); wakeWatchdogTimer = null; }
    }

    let batteryPromptEl = null;

    function hideBatteryUnrestrictedPrompt() {
      if (batteryPromptEl && batteryPromptEl.parentNode) {
        batteryPromptEl.style.display = 'none';
      }
    }

    function showBatteryUnrestrictedPrompt() {
      if (!inAndroidApk || !window.SandifyAndroid) return;
      if (typeof window.SandifyAndroid.isBatteryOptimizationIgnored === 'function' && window.SandifyAndroid.isBatteryOptimizationIgnored()) {
        hideBatteryUnrestrictedPrompt();
        return;
      }
      if (typeof window.SandifyAndroid.requestBatteryUnrestricted !== 'function') return;

      if (!batteryPromptEl || !batteryPromptEl.isConnected) {
        const card = document.createElement('div');
        card.id = 'sandifyBatteryPromptCard';
        card.style.cssText = 'position:fixed;left:50%;bottom:148px;transform:translateX(-50%);z-index:10000;width:min(92vw,390px);background:rgba(14,20,24,0.97);border:1px solid #1ed760;border-radius:16px;padding:14px 16px;box-shadow:0 12px 34px rgba(0,0,0,0.65);color:#fff;font-family:inherit;';

        const title = document.createElement('div');
        title.style.cssText = 'font-size:14px;font-weight:700;color:#1ed760;margin-bottom:5px;';
        title.textContent = '🔋 Background Mode Allow Karein';

        const desc = document.createElement('div');
        desc.style.cssText = 'font-size:12.5px;line-height:1.45;color:#d1d5db;margin-bottom:12px;';
        desc.textContent = 'App minimize hone par bhi notification bar se voice control aur nonstop music chalane ke liye Battery Unrestricted allow karein.';

        const row = document.createElement('div');
        row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;';

        const laterBtn = document.createElement('button');
        laterBtn.type = 'button';
        laterBtn.textContent = 'Later';
        laterBtn.style.cssText = 'padding:7px 13px;border-radius:999px;border:1px solid rgba(255,255,255,0.2);background:rgba(255,255,255,0.08);color:#d1d5db;font-size:12px;font-weight:600;cursor:pointer;';
        laterBtn.addEventListener('click', () => hideBatteryUnrestrictedPrompt());

        const allowBtn = document.createElement('button');
        allowBtn.type = 'button';
        allowBtn.textContent = 'Allow Background Run';
        allowBtn.style.cssText = 'padding:7px 15px;border-radius:999px;border:none;background:#1ed760;color:#052e16;font-size:12px;font-weight:800;cursor:pointer;';
        allowBtn.addEventListener('click', () => {
          try { window.SandifyAndroid.requestBatteryUnrestricted(); } catch { /* ignore */ }
        });

        row.append(laterBtn, allowBtn);
        card.append(title, desc, row);
        document.body.appendChild(card);
        batteryPromptEl = card;
      }
      batteryPromptEl.style.display = 'block';
    }

    window.sandifyOnBatteryOptStatusChanged = (isUnrestricted) => {
      if (isUnrestricted) {
        const wasVisible = Boolean(batteryPromptEl && batteryPromptEl.style.display === 'block');
        hideBatteryUnrestrictedPrompt();
        if (wasVisible) {
          showWakeStatusPill('🔋 Background Mode Allowed!', 3500, true);
        }
      }
    };

    // Android APK: Clean 1-Shot Voice Command (ZERO continuous mic loop, ZERO song pauses!)
    function triggerAndroidOneShotVoiceCommand() {
      if (wakeOneShotNativePending) {
        // User tapped again to cancel listening
        stopOneShotNativeVoice(true);
        if (window.SandifyAndroid && typeof window.SandifyAndroid.stopNativeSpeechRecognizer === 'function') {
          try { window.SandifyAndroid.stopNativeSpeechRecognizer(); } catch { /* ignore */ }
        }
        hideWakeStatusPill();
        return;
      }

      // If old v7.2.3 looping background service is running, stop it immediately so it stops pausing songs!
      if (hasNativeBgWake() && !hasNativeOneShotTrigger() && window.SandifyAndroid && typeof window.SandifyAndroid.stopBackgroundWakeWord === 'function') {
        try { window.SandifyAndroid.stopBackgroundWakeWord(); } catch { /* ignore */ }
      }

      // If v7.2.6+ Zero-Pause Notification Background Voice Service is available, arm standby notification + listen ONCE!
      if (hasNativeOneShotTrigger()) {
        wakeEnabled = true;
        wakeOneShotNativePending = true;
        duckAudioDeepForWake(true);
        playSoftWakeChime();
        updateWakeToggleBtnUi();
        showWakeStatusPill('🟢 Sun rahi hoon... Gaana naam ya Next/Pause bolein', 8500, true);
        try { window.SandifyAndroid.triggerBackgroundVoiceOnce(); } catch { /* ignore */ }
        wakeOneShotSafetyTimer = setTimeout(() => stopOneShotNativeVoice(true), 9500);
        setTimeout(() => showBatteryUnrestrictedPrompt(), 1400);
        return;
      }

      // Fallback for existing v7.0.0 - v7.2.3 APKs: Native 1-shot SpeechRecognizer (runs ONCE and stops — NEVER loops!)
      if (hasNativeFgWake()) {
        wakeOneShotNativePending = true;
        duckAudioDeepForWake(true);
        playSoftWakeChime();
        updateWakeToggleBtnUi();
        showWakeStatusPill('🟢 Sun rahi hoon... Gaana naam ya Next/Pause bolein', 8500, true);
        try {
          const hasPerm = typeof window.SandifyAndroid.hasMicPermission === 'function'
            ? window.SandifyAndroid.hasMicPermission() === true : true;
          if (!hasPerm && typeof window.SandifyAndroid.requestMicPermission === 'function') {
            window.SandifyAndroid.requestMicPermission(true, 'hi-IN');
          } else {
            window.SandifyAndroid.startNativeSpeechRecognizer('hi-IN');
          }
        } catch {
          stopOneShotNativeVoice(true);
        }
        wakeOneShotSafetyTimer = setTimeout(() => stopOneShotNativeVoice(true), 9500);
        return;
      }

      showToast('Voice command unavailable on this device.');
    }

    async function toggleWakeWordMode(forceState) {
      // Tier 1 (v7.2.7+ APK): True Offline Zero-Pause Vosk Wake-Word ("Hey Music" & "Hey Sandify")!
      if (hasOfflineVoskWake()) {
        const next = typeof forceState === 'boolean' ? forceState : !wakeEnabled;
        wakeEnabled = next;
        writeLocalJson(LS_WAKE_WORD_PREF, { enabled: wakeEnabled });
        if (wakeEnabled) {
          wakeRecActive = false;
          updateWakeToggleBtnUi();
          try { window.SandifyAndroid.startBackgroundWakeWord(); } catch { /* ignore */ }
          showWakeStatusPill('🎙 Hey Music / Hey Sandify ON ho raha hai...', 5000, true);
          setTimeout(() => showBatteryUnrestrictedPrompt(), 1500);
        } else {
          wakeRecActive = false;
          stopOneShotNativeVoice(true);
          hideBatteryUnrestrictedPrompt();
          hideWakeStatusPill();
          try { window.SandifyAndroid.stopBackgroundWakeWord(); } catch { /* ignore */ }
          updateWakeToggleBtnUi();
          showToast('Hey Sandify Wake-Word OFF');
        }
        return;
      }

      // Tier 2 (Older v7.0.0 - v7.2.3 APKs without Vosk): Safe 1-shot Voice Command (zero song pause)
      if (isAndroidNativeMode()) {
        if (forceState === false) {
          stopOneShotNativeVoice(true);
          wakeEnabled = false;
          if (window.SandifyAndroid && typeof window.SandifyAndroid.stopBackgroundWakeWord === 'function') {
            try { window.SandifyAndroid.stopBackgroundWakeWord(); } catch { /* ignore */ }
          }
          updateWakeToggleBtnUi();
          return;
        }
        triggerAndroidOneShotVoiceCommand();
        return;
      }

      // Desktop / Web Browser: Strict Final-Only "Hey Sandify" mode
      const next = typeof forceState === 'boolean' ? forceState : !wakeEnabled;
      const hasWebSpeech = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
      if (next && !hasWebSpeech) {
        showToast('Aapke browser mein live wake-word support nahi hai. Chrome use karein.');
        return;
      }
      wakeEnabled = next;
      writeLocalJson(LS_WAKE_WORD_PREF, { enabled: wakeEnabled });
      updateWakeToggleBtnUi();
      if (wakeEnabled) {
        startWakeWatchdog();
        requestWakeScreenLock();
        startWebWakeListener();
        showWakeStatusPill('🟢 Strict "Hey Sandify" LIVE! Sirf "Hey Sandify" bolne par sunega.', 4500, true);
      } else {
        stopWakeWatchdog();
        stopWebWakeListener();
        releaseWakeScreenLock();
        hideWakeStatusPill();
        duckAudioDeepForWake(false);
        showToast('Hey Sandify Wake-Word OFF');
      }
    }

    window.SandifyWakeWord = Object.freeze({
      isEnabled: () => wakeEnabled,
      isLive: () => wakeRecActive || wakeOneShotNativePending,
      toggle: () => toggleWakeWordMode(),
      enable: () => toggleWakeWordMode(true),
      disable: () => toggleWakeWordMode(false),
      pauseTemporarily: () => { stopWebWakeListener(); stopOneShotNativeVoice(false); },
      resumeIfEnabled: () => { if (wakeEnabled && !isAndroidNativeMode()) startWebWakeListener(); },
      requestBatteryUnrestricted: () => showBatteryUnrestrictedPrompt()
    });

    // Inject compact topbar Voice button + full Hero Voice button
    try {
      const aiTopBtn = $('btnTopAiMood');
      if (aiTopBtn && aiTopBtn.parentNode && !document.getElementById('btnWakeWordToggle')) {
        const wBtn = document.createElement('button');
        wBtn.type = 'button';
        wBtn.id = 'btnWakeWordToggle';
        wBtn.className = 'sp-wake-pill';
        wBtn.title = isAndroidNativeMode() ? '1-Tap Voice Command (Zero Auto-Pause)' : 'Strict Wake Word: Bolein "Hey Sandify"';
        wBtn.addEventListener('click', () => toggleWakeWordMode());
        aiTopBtn.parentNode.insertBefore(wBtn, aiTopBtn.nextSibling);
        wakeBtnEl = wBtn;
      }
      const heroActions = document.querySelector('#homeHeroSection .sp-hero-actions');
      if (heroActions && !document.getElementById('btnHeroWakeWordToggle')) {
        const hBtn = document.createElement('button');
        hBtn.type = 'button';
        hBtn.id = 'btnHeroWakeWordToggle';
        hBtn.className = 'sp-wake-hero-btn';
        hBtn.title = isAndroidNativeMode() ? '1-Tap Voice Command: Gaana badlein bina pause ke' : 'Strict Wake Word: Bolein "Hey Sandify"';
        hBtn.addEventListener('click', () => toggleWakeWordMode());
        heroActions.appendChild(hBtn);
        heroWakeBtnEl = hBtn;
      }
      updateWakeToggleBtnUi();
      window.addEventListener('resize', () => {
        updateWakeToggleBtnUi();
        updateMemberUi();
      }, { passive: true });
    } catch { /* ignore */ }

    // Boot sync: On v7.2.7+ Vosk APK restore Offline Wake-Word cleanly; on older APKs kill legacy pausing loop!
    try {
      if (hasOfflineVoskWake()) {
        const savedWake = readLocalJson(LS_WAKE_WORD_PREF, { enabled: false });
        const alreadyRun = Boolean(typeof window.SandifyAndroid.isBackgroundWakeWordRunning === 'function' && window.SandifyAndroid.isBackgroundWakeWordRunning());
        if (alreadyRun || (savedWake && savedWake.enabled && typeof window.SandifyAndroid.hasMicPermission === 'function' && window.SandifyAndroid.hasMicPermission())) {
          wakeEnabled = true;
          wakeRecActive = alreadyRun;
          updateWakeToggleBtnUi();
          if (!alreadyRun) {
            try { window.SandifyAndroid.startBackgroundWakeWord(); } catch { /* ignore */ }
          }
        }
      } else if (isAndroidNativeMode() && hasNativeBgWake() && !hasNativeOneShotTrigger() && window.SandifyAndroid && typeof window.SandifyAndroid.stopBackgroundWakeWord === 'function') {
        window.SandifyAndroid.stopBackgroundWakeWord();
      }
    } catch { /* ignore */ }

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && wakeEnabled && !isAndroidNativeMode()) {
        requestWakeScreenLock();
        setTimeout(() => startWebWakeListener(), 350);
      } else if (document.visibilityState === 'hidden' && !isAndroidNativeMode()) {
        stopWebWakeListener();
      }
    });

    if (window.SandifyAndroid && typeof window.SandifyAndroid.notifyAppReady === 'function') {
      try { window.SandifyAndroid.notifyAppReady(); } catch { /* ignore */ }
    }
  });
})();
