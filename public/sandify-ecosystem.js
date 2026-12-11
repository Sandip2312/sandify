/* ============================================================================
 * Sandify Ecosystem Module (sandify-ecosystem.js) — Phases 4, 5 & 6
 *  - Phase 4: Trending Top 50 (10 Filters + Pagination), Regional Discovery,
 *             Artist Radio, Search History, Similar Songs, Discover Weekly
 *  - Phase 5: Sandify Smart DJ (6 Mood Modes) & 6 Smart Listening Modes
 *             (Driving Voice-First Overlay, Study, Relax, Workout, Sleep, Travel)
 *  - Phase 6: Consent-Based Listening Statistics, User Data JSON Export (No Secrets),
 *             Profile Preferences + Photo Magic-Byte Validation, Share/Collab Playlist,
 *             Optional Cloud Sync (Default OFF), Forgot Password & Artist Hub UI
 * ============================================================================ */
'use strict';

(function (global) {
  const $ = (id) => document.getElementById(id);
  const Sec = global.SandifySecurity;

  const LS_HISTORY_CONSENT = 'sandify_hist_consent_v1'; // 'yes' | 'no' | ''
  const LS_PLAY_EVENTS = 'sandify_local_play_events_v1';
  const LS_SEARCH_HISTORY = 'sandify_search_history_v1';
  const LS_DISCOVER_CACHE = 'sandify_discover_weekly_v1';
  const LS_PROFILE_PREFS = 'sandify_profile_prefs_v1';
  const LS_CLOUD_SYNC = 'sandify_cloud_sync_pref_v1';
  const LS_SHARE_META = 'sandify_playlist_shares_v1';

  const TRENDING_QUERIES = {
    top50: { label: 'Trending Top 50', q: 'top trending indian songs 2026' },
    weekly: { label: 'Weekly Trending', q: 'weekly top bollywood punjabi hits' },
    regional: { label: 'Regional Trending', q: 'trending gujarati bhojpuri rajasthani punjabi songs' },
    hindi: { label: 'Hindi Trending', q: 'trending hindi songs 2026' },
    punjabi: { label: 'Punjabi Trending', q: 'trending punjabi songs 2026' },
    bhojpuri: { label: 'Bhojpuri Trending', q: 'trending bhojpuri songs 2026' },
    gujarati: { label: 'Gujarati Trending', q: 'trending gujarati garba folk songs' },
    english: { label: 'English Trending', q: 'trending english pop hits 2026' },
    devotional: { label: 'Devotional Trending', q: 'popular hindi bhajan aarti hanuman chalisa' },
    recent: { label: 'Recently Popular', q: 'latest new release songs 2026' }
  };

  const SMART_DJ_MODES = {
    relax:    { title: 'Relax Mode',      q: 'calm acoustic hindi lofi relaxing songs', eq: 'latenight' },
    study:    { title: 'Study Mode',      q: 'soft instrumental piano lofi study beats', eq: 'flat' },
    workout:  { title: 'Workout Mode',    q: 'high energy punjabi bollywood workout gym songs', eq: 'workout' },
    romantic: { title: 'Romantic Mode',   q: 'best romantic hindi love songs arijit shreya', eq: 'bollywood' },
    sad:      { title: 'Sad Music Mode',  q: 'emotional sad hindi soulful songs', eq: 'vocal' },
    party:    { title: 'Party Mode',      q: 'bollywood punjabi party dance hits', eq: 'bass' }
  };

  function readJson(key, fallback) {
    try {
      const raw = global.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
  }
  function writeJson(key, val) {
    try { global.localStorage.setItem(key, JSON.stringify(val)); return true; } catch { return false; }
  }
  function getBridge() { return global.SandifyEcosystemBridge || null; }

  // Helper: Deduplicated catalog fetch via existing /api/search with resilientFetch + LRU cache
  const ecoCache = new Map();
  async function fetchCatalogTracks(query, limit = 25, page = 1) {
    const bridge = getBridge();
    if (!bridge || !navigator.onLine) return [];
    const ck = `${query}|${limit}|${page}`;
    const hit = ecoCache.get(ck);
    if (hit && (Date.now() - hit.ts) < 5 * 60 * 1000) return hit.tracks.slice();
    const fetcher = (Sec && typeof Sec.resilientFetch === 'function') ? Sec.resilientFetch : fetch;
    try {
      const res = await fetcher(`${bridge.apiBase}/api/search?q=${encodeURIComponent(query)}&limit=${limit}&page=${page}`, {
        headers: { Accept: 'application/json' }
      }, { retries: 1, timeoutMs: 10000 });
      if (!res.ok) return [];
      const data = await res.json();
      const raw = Array.isArray(data.tracks) ? data.tracks : [];
      const seen = new Set();
      const clean = [];
      for (const item of raw) {
        if (!item || !item.id || seen.has(item.id)) continue;
        seen.add(item.id);
        clean.push(bridge.sanitizeTrack(item));
      }
      ecoCache.set(ck, { ts: Date.now(), tracks: clean });
      if (ecoCache.size > 30) ecoCache.delete(ecoCache.keys().next().value);
      return clean;
    } catch {
      return [];
    }
  }

  // ============================================================================
  // PHASE 4.1: TRENDING TOP 50 (10 Categories + Actual Local Signals + Pagination)
  // ============================================================================
  let activeTrendCat = 'top50';
  let trendTracks = [];
  let trendVisibleCount = 10;

  function rankTracksWithRealSignals(tracks) {
    const events = isHistoryConsentEnabled() ? readJson(LS_PLAY_EVENTS, []) : [];
    const playCounts = new Map();
    const weekAgo = Date.now() - 7 * 86400 * 1000;
    events.forEach((ev) => {
      if (ev && ev.id && Number(ev.ts) >= weekAgo) {
        playCounts.set(ev.id, (playCounts.get(ev.id) || 0) + 1);
      }
    });
    const bridge = getBridge();
    const pls = bridge ? bridge.getPlaylists() : [];
    const plHits = new Map();
    pls.forEach((p) => (p.tracks || []).forEach((t) => { if (t && t.id) plHits.set(t.id, (plHits.get(t.id) || 0) + 1); }));

    return tracks.slice().sort((a, b) => {
      const sa = (playCounts.get(a.id) || 0) * 3 + (plHits.get(a.id) || 0) * 2;
      const sb = (playCounts.get(b.id) || 0) * 3 + (plHits.get(b.id) || 0) * 2;
      return sb - sa;
    });
  }

  function renderTrendingTop50List() {
    const host = $('trendingTop50List');
    const moreWrap = $('trendingLoadMoreWrap');
    const bridge = getBridge();
    if (!host || !bridge) return;
    if (!trendTracks.length) {
      host.textContent = '';
      const p = document.createElement('p');
      p.className = 'status-msg';
      p.textContent = navigator.onLine
        ? 'No trending tracks available for this filter right now. Try another category.'
        : 'Connect to the internet to load Trending Top 50.';
      host.appendChild(p);
      if (moreWrap) moreWrap.classList.add('hidden');
      return;
    }
    const slice = trendTracks.slice(0, trendVisibleCount);
    bridge.renderTrackRowsInto(host, slice, false, false, slice.length);
    if (moreWrap) moreWrap.classList.toggle('hidden', trendVisibleCount >= trendTracks.length);
  }

  async function loadTrendingCategory(catKey) {
    activeTrendCat = TRENDING_QUERIES[catKey] ? catKey : 'top50';
    trendVisibleCount = 10;
    document.querySelectorAll('#trendingFilterChips [data-trendcat]').forEach((b) => {
      b.classList.toggle('active', b.dataset.trendcat === activeTrendCat);
    });
    const cfg = TRENDING_QUERIES[activeTrendCat];
    if ($('trendingTop50Sub')) $('trendingTop50Sub').textContent = `${cfg.label} • Loading verified tracks...`;
    const list1 = await fetchCatalogTracks(cfg.q, 25, 1);
    const list2 = list1.length >= 20 ? await fetchCatalogTracks(cfg.q, 25, 2) : [];
    const seen = new Set();
    const merged = [];
    for (const tr of [...list1, ...list2]) {
      if (!seen.has(tr.id)) { seen.add(tr.id); merged.push(tr); }
      if (merged.length >= 50) break;
    }
    trendTracks = rankTracksWithRealSignals(merged);
    if ($('trendingTop50Sub')) {
      $('trendingTop50Sub').textContent = trendTracks.length
        ? `${cfg.label} • Showing ${trendTracks.length} available track(s)`
        : `${cfg.label} • No tracks available right now`;
    }
    renderTrendingTop50List();
  }

  // ============================================================================
  // PHASE 4.6: DISCOVER WEEKLY (Consent-Based + Refresh + Reset + Save)
  // ============================================================================
  let discoverWeeklyTracks = [];

  function isHistoryConsentEnabled() {
    return global.localStorage.getItem(LS_HISTORY_CONSENT) === 'yes';
  }
  function setHistoryConsent(allowed) {
    try { global.localStorage.setItem(LS_HISTORY_CONSENT, allowed ? 'yes' : 'no'); } catch { /* ignore */ }
    if ($('discoverWeeklyConsentBox')) $('discoverWeeklyConsentBox').classList.add('hidden');
    syncStatsConsentUi();
  }

  function renderDiscoverWeeklyCards(tracks) {
    const host = $('discoverWeeklyList');
    const bridge = getBridge();
    if (!host || !bridge) return;
    host.textContent = '';
    if (!tracks.length) {
      const p = document.createElement('p');
      p.className = 'status-msg';
      p.textContent = navigator.onLine
        ? 'Listen to a few tracks or tap Refresh to generate recommendations.'
        : 'Connect to the internet to load Discover Weekly.';
      host.appendChild(p);
      return;
    }
    const frag = document.createDocumentFragment();
    tracks.slice(0, 15).forEach((tr, idx) => {
      const card = document.createElement('div');
      card.className = 'sp-card';
      card.tabIndex = 0;
      const img = document.createElement('img');
      img.className = 'sp-card-img';
      img.src = bridge.getSafeVisualUrl(tr.cover) || '/icons/icon-192.png';
      img.alt = tr.title;
      img.loading = 'lazy';
      const title = document.createElement('div');
      title.className = 'sp-card-title';
      title.textContent = tr.title;
      const sub = document.createElement('div');
      sub.className = 'sp-card-sub';
      sub.textContent = tr.artist;
      card.append(img, title, sub);
      card.addEventListener('click', () => bridge.playQueue(tracks, idx, true, 'Discover Weekly', false));
      frag.appendChild(card);
    });
    host.appendChild(frag);
  }

  async function loadDiscoverWeekly(forceRefresh = false) {
    const consentRaw = global.localStorage.getItem(LS_HISTORY_CONSENT) || '';
    if ($('discoverWeeklyConsentBox')) {
      $('discoverWeeklyConsentBox').classList.toggle('hidden', Boolean(consentRaw));
    }
    const weekKey = `${new Date().getUTCFullYear()}-W${Math.ceil(new Date().getUTCDate() / 7)}`;
    if (!forceRefresh) {
      const cached = readJson(LS_DISCOVER_CACHE, null);
      if (cached && cached.weekKey === weekKey && Array.isArray(cached.tracks) && cached.tracks.length) {
        discoverWeeklyTracks = cached.tracks;
        renderDiscoverWeeklyCards(discoverWeeklyTracks);
        return;
      }
    }

    let seedQuery = 'popular indian melodies trending songs';
    let subText = 'Basic catalog discovery (listening history personalization is off).';
    if (isHistoryConsentEnabled()) {
      const events = readJson(LS_PLAY_EVENTS, []);
      if (events.length >= 3) {
        const artistCounts = new Map();
        events.slice(-60).forEach((ev) => {
          const a = String(ev.artist || '').split(',')[0].trim();
          if (a && a !== 'Device Audio') artistCounts.set(a, (artistCounts.get(a) || 0) + 1);
        });
        const topArtists = [...artistCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map((x) => x[0]);
        if (topArtists.length) {
          seedQuery = `${topArtists.join(' ')} popular songs`;
          subText = `Personalized for your listening history (${topArtists.join(', ')}) • Updated weekly.`;
        }
      } else {
        subText = 'Listening history enabled — play 3+ tracks for deeper personalization (showing starter picks).';
      }
    }
    if ($('discoverWeeklySub')) $('discoverWeeklySub').textContent = subText;
    const tracks = await fetchCatalogTracks(seedQuery, 15, 1);
    discoverWeeklyTracks = tracks;
    writeJson(LS_DISCOVER_CACHE, { weekKey, tracks });
    renderDiscoverWeeklyCards(tracks);
  }

  // ============================================================================
  // PHASE 4.3 (ARTIST RADIO), 4.4 (SEARCH HISTORY) & 4.5 (SIMILAR SONGS)
  // ============================================================================
  async function startArtistRadioFromDetail() {
    const bridge = getBridge();
    if (!bridge) return;
    const det = bridge.getCurrentDetail();
    const artistName = det && (det.dynArtistName || det.title);
    if (!artistName) return;
    bridge.showToast(`Building Artist Radio for ${artistName}...`);
    const related = await fetchCatalogTracks(`${artistName} similar artists top songs`, 20, 1);
    if (!related.length) { bridge.showToast('No related radio tracks available right now.'); return; }
    bridge.playQueue(related, 0, true, `${artistName} Radio`, true);
  }

  async function refreshSimilarSongsInSheet(track) {
    const host = $('sheetSimilarList');
    const bridge = getBridge();
    if (!host || !bridge || !track) return;
    const primaryArtist = String(track.artist || '').split(',')[0].trim();
    const q = primaryArtist && primaryArtist !== 'Device Audio' ? `${primaryArtist} similar songs` : `${track.title} songs`;
    const list = (await fetchCatalogTracks(q, 10, 1)).filter((t) => t.id !== track.id).slice(0, 6);
    host.textContent = '';
    if (!list.length) {
      const p = document.createElement('p');
      p.className = 'status-msg';
      p.textContent = navigator.onLine ? 'No similar recommendations available for this track.' : 'Connect online for similar song recommendations.';
      host.appendChild(p);
      return;
    }
    const frag = document.createDocumentFragment();
    list.forEach((tr) => {
      const row = document.createElement('div');
      row.className = 'sp-track-row';
      const img = document.createElement('img');
      img.className = 'sp-track-thumb';
      img.src = bridge.getSafeVisualUrl(tr.cover) || '/icons/icon-192.png';
      img.alt = tr.title;
      img.loading = 'lazy';
      const info = document.createElement('div');
      info.className = 'sp-track-info';
      const t = document.createElement('div'); t.className = 'sp-track-title'; t.textContent = tr.title;
      const a = document.createElement('div'); a.className = 'sp-track-artist'; a.textContent = tr.artist;
      info.append(t, a);
      info.addEventListener('click', () => bridge.playQueue([tr], 0, false, 'Similar Songs', false));
      const btns = document.createElement('div');
      btns.className = 'sp-track-btns';
      const qBtn = document.createElement('button');
      qBtn.type = 'button'; qBtn.className = 'sp-act-btn'; qBtn.textContent = '+ Queue';
      qBtn.addEventListener('click', () => { bridge.addToQueueNext(tr); bridge.showToast(`Added "${tr.title}" to Queue.`); });
      const plBtn = document.createElement('button');
      plBtn.type = 'button'; plBtn.className = 'sp-act-btn'; plBtn.textContent = '+ Playlist';
      plBtn.addEventListener('click', () => bridge.openAddToPlaylistPicker(tr));
      btns.append(qBtn, plBtn);
      row.append(img, info, btns);
      frag.appendChild(row);
    });
    host.appendChild(frag);
  }

  function recordSearchHistoryQuery(rawQ) {
    const q = Sec ? Sec.cleanUserInputText(rawQ, 80) : String(rawQ || '').trim().slice(0, 80);
    if (!q || q.length < 2) return;
    const prev = readJson(LS_SEARCH_HISTORY, []).filter((x) => x.toLowerCase() !== q.toLowerCase());
    prev.unshift(q);
    writeJson(LS_SEARCH_HISTORY, prev.slice(0, 10));
    renderSearchHistoryChips();
  }

  function renderSearchHistoryChips() {
    const box = $('searchHistoryBox');
    const host = $('searchHistoryChips');
    const bridge = getBridge();
    if (!box || !host) return;
    const items = readJson(LS_SEARCH_HISTORY, []);
    box.classList.toggle('hidden', !items.length);
    host.textContent = '';
    items.forEach((q) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sp-preset-btn';
      btn.textContent = q;
      btn.addEventListener('click', () => { if (bridge) bridge.executeSearch(q); });
      host.appendChild(btn);
    });
  }

  // ============================================================================
  // PHASE 5.6 (SMART DJ 6 MODES) & PHASE 5.7 (6 SMART LISTENING MODES)
  // ============================================================================
  let lastSmartDjState = { mode: '', title: '', tracks: [] };
  let activeListeningMode = '';

  async function activateSmartDjMode(modeKey) {
    const cfg = SMART_DJ_MODES[modeKey];
    const bridge = getBridge();
    if (!cfg || !bridge) return;
    document.querySelectorAll('#smartDjGrid [data-djmode]').forEach((b) => b.classList.toggle('active', b.dataset.djmode === modeKey));
    if ($('smartDjActiveStatus')) $('smartDjActiveStatus').textContent = `Smart DJ (${cfg.title}) • Fetching available tracks...`;
    const eng = bridge.getEngine();
    if (eng && cfg.eq) eng.applyEqPreset(cfg.eq);
    const tracks = await fetchCatalogTracks(cfg.q, 20, 1);
    if (!tracks.length) {
      if ($('smartDjActiveStatus')) $('smartDjActiveStatus').textContent = `Could not load ${cfg.title} tracks right now.`;
      bridge.showToast('No tracks available for this Smart DJ mode right now.');
      return;
    }
    lastSmartDjState = { mode: modeKey, title: `Smart DJ • ${cfg.title}`, tracks };
    if ($('btnSaveSmartDjPlaylist')) $('btnSaveSmartDjPlaylist').classList.remove('hidden');
    if ($('smartDjActiveStatus')) $('smartDjActiveStatus').textContent = `Active: ${cfg.title} (${tracks.length} songs queued)`;
    bridge.playQueue(tracks, 0, true, lastSmartDjState.title, false);
  }

  function syncDrivingOverlayMeta() {
    const bridge = getBridge();
    const tr = bridge ? bridge.getCurrentTrack() : null;
    if ($('drivingTrackTitle')) $('drivingTrackTitle').textContent = tr ? tr.title : 'No song playing';
    if ($('drivingTrackArtist')) $('drivingTrackArtist').textContent = tr ? tr.artist : 'Tap Voice to request a song safely';
  }

  function applyListeningMode(modeKey) {
    const bridge = getBridge();
    if (!bridge) return;
    const eng = bridge.getEngine();
    activeListeningMode = modeKey;
    document.querySelectorAll('#listeningModeChips [data-lmode]').forEach((b) => b.classList.toggle('active', b.dataset.lmode === modeKey));
    if ($('btnExitListeningMode')) $('btnExitListeningMode').classList.toggle('hidden', !modeKey);

    // IMPORTANT: Switching listening modes NEVER interrupts active playback!
    if (modeKey === 'driving') {
      syncDrivingOverlayMeta();
      if ($('drivingModeOverlay')) $('drivingModeOverlay').classList.remove('hidden');
      bridge.pushModalNav('modal-driving');
      if ($('listeningModeStatus')) $('listeningModeStatus').textContent = 'Driving Mode Active: Voice-first, low-distraction controls.';
    } else if (modeKey === 'study') {
      if (eng) eng.applyEqPreset('flat');
      bridge.setSafeVolume(80);
      if ($('listeningModeStatus')) $('listeningModeStatus').textContent = 'Study Mode Active: Flat EQ & calm 80% volume.';
      bridge.showToast('Study Mode active (playback uninterrupted).');
    } else if (modeKey === 'relax') {
      if (eng) eng.applyEqPreset('latenight');
      bridge.setSafeVolume(85);
      if ($('listeningModeStatus')) $('listeningModeStatus').textContent = 'Relax Mode Active: Warm Late-Night EQ & 85% volume.';
      bridge.showToast('Relax Mode active (playback uninterrupted).');
    } else if (modeKey === 'workout') {
      if (eng) eng.applyEqPreset('workout');
      bridge.setSafeVolume(100);
      if ($('listeningModeStatus')) $('listeningModeStatus').textContent = 'Workout Mode Active: Energetic Workout EQ & 100% volume.';
      bridge.showToast('Workout Mode active (playback uninterrupted).');
    } else if (modeKey === 'sleep') {
      if (eng) eng.applyEqPreset('latenight');
      bridge.setSafeVolume(65);
      bridge.setSleepTimer(30);
      if ($('listeningModeStatus')) $('listeningModeStatus').textContent = 'Sleep Mode Active: 30-min Sleep Timer & gentle 65% volume.';
      bridge.showToast('Sleep Mode active: 30-min Sleep Timer enabled.');
    } else if (modeKey === 'travel') {
      if ($('listeningModeStatus')) $('listeningModeStatus').textContent = 'Travel Mode Active: Quick access to your downloaded & device audio.';
      bridge.switchView('offline');
      bridge.showToast('Travel Mode: Opened Downloads for offline listening.');
    } else {
      if ($('drivingModeOverlay')) $('drivingModeOverlay').classList.add('hidden');
      if ($('listeningModeStatus')) $('listeningModeStatus').textContent = 'Tailor playback & controls for your activity without interrupting your song.';
    }
  }

  // ============================================================================
  // PHASE 6: LISTENING STATS (CONSENT), DATA EXPORT, PROFILE, SHARE & SYNC
  // ============================================================================
  function recordPlayEventForStats(track, contextName) {
    if (!isHistoryConsentEnabled() || !track || !track.id) return;
    const events = readJson(LS_PLAY_EVENTS, []);
    events.push({
      id: track.id,
      title: String(track.title || '').slice(0, 100),
      artist: String(track.artist || '').split(',')[0].trim().slice(0, 80),
      lang: String(track.language || '').trim().slice(0, 24) || 'Unspecified',
      playlist: String(contextName || '').slice(0, 60),
      ts: Date.now()
    });
    writeJson(LS_PLAY_EVENTS, events.slice(-1000));
  }

  function renderStatBars(hostId, entries, emptyText) {
    const host = $(hostId);
    if (!host) return;
    host.textContent = '';
    if (!entries.length) {
      const p = document.createElement('p');
      p.className = 'status-msg';
      p.textContent = emptyText;
      host.appendChild(p);
      return;
    }
    const maxVal = Math.max(1, entries[0][1]);
    entries.slice(0, 5).forEach(([label, count]) => {
      const row = document.createElement('div');
      row.className = 'sp-stat-bar-row';
      const head = document.createElement('div');
      head.className = 'sp-stat-bar-head';
      const lSpan = document.createElement('span'); lSpan.textContent = label;
      const cSpan = document.createElement('strong'); cSpan.textContent = `${count} plays`;
      head.append(lSpan, cSpan);
      const track = document.createElement('div'); track.className = 'sp-stat-bar-track';
      const fill = document.createElement('div'); fill.className = 'sp-stat-bar-fill';
      fill.style.width = `${Math.max(8, Math.round((count / maxVal) * 100))}%`;
      track.appendChild(fill);
      row.append(head, track);
      host.appendChild(row);
    });
  }

  function syncStatsConsentUi() {
    const enabled = isHistoryConsentEnabled();
    if ($('chkStatsHistoryEnabled')) $('chkStatsHistoryEnabled').checked = enabled;
    if ($('statsConsentLabel')) $('statsConsentLabel').textContent = enabled ? 'Enabled' : 'Disabled';
  }

  function renderListeningStatsModal() {
    syncStatsConsentUi();
    const events = readJson(LS_PLAY_EVENTS, []);
    const now = Date.now();
    const weekEv = events.filter((e) => (now - Number(e.ts || 0)) <= 7 * 86400 * 1000);
    const monthEv = events.filter((e) => (now - Number(e.ts || 0)) <= 30 * 86400 * 1000);
    if ($('statsWeeklySummary')) $('statsWeeklySummary').textContent = `${weekEv.length} plays`;
    if ($('statsMonthlySummary')) $('statsMonthlySummary').textContent = `${monthEv.length} plays`;

    const tally = (list, keyFn) => {
      const m = new Map();
      list.forEach((e) => {
        const k = String(keyFn(e) || '').trim();
        if (k && k !== 'Unspecified') m.set(k, (m.get(k) || 0) + 1);
      });
      return [...m.entries()].sort((a, b) => b[1] - a[1]);
    };

    const emptyMsg = isHistoryConsentEnabled()
      ? 'No plays recorded yet. Listen to songs to see real insights here.'
      : 'Listening history tracking is disabled. Enable it above to collect insights.';
    renderStatBars('statsTopArtists', tally(monthEv, (e) => e.artist), emptyMsg);
    renderStatBars('statsTopLanguages', tally(monthEv, (e) => e.lang), emptyMsg);
    renderStatBars('statsTopSongs', tally(monthEv, (e) => e.title), emptyMsg);
    renderStatBars('statsTopPlaylists', tally(monthEv, (e) => e.playlist), emptyMsg);
  }

  function downloadJsonFile(filename, dataObj) {
    const blob = new Blob([JSON.stringify(dataObj, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  // Strictly excludes passwords, OTPs, access tokens & secrets (Phase 6.8)
  function buildSafeUserDataExport(statsOnly = false) {
    const bridge = getBridge();
    const member = bridge ? bridge.getMember() : null;
    const prof = readJson(LS_PROFILE_PREFS, {});
    const eng = bridge ? bridge.getEngine() : null;
    const histAllowed = isHistoryConsentEnabled();

    if (statsOnly) {
      return {
        exportedAt: new Date().toISOString(),
        historyTrackingEnabled: histAllowed,
        listeningEvents: histAllowed ? readJson(LS_PLAY_EVENTS, []) : []
      };
    }
    return {
      exportedAt: new Date().toISOString(),
      service: 'Sandify (sandify.in)',
      profile: {
        displayName: prof.username || (member && member.name) || 'Guest',
        email: (member && member.email) || '',
        aiLanguagePreference: global.localStorage.getItem('sandify_ai_voice_lang_v68') || 'auto',
        aiVoicePreference: global.localStorage.getItem('sandify_ai_voice_gender_v70') || 'female'
      },
      savedPlaylists: bridge ? bridge.getPlaylists() : [],
      likedSongs: bridge ? bridge.getLiked() : [],
      customEqualizerPresets: (eng && typeof eng.getCustomPresets === 'function') ? eng.getCustomPresets() : [],
      listeningHistory: histAllowed ? readJson(LS_PLAY_EVENTS, []) : []
    };
  }

  // Share & Collaborative Playlist Modal (Phase 6.4 & 6.5)
  let activeSharePlaylist = null;
  function openSharePlaylistModal() {
    const bridge = getBridge();
    if (!bridge) return;
    const det = bridge.getCurrentDetail();
    if (!det) return;
    activeSharePlaylist = det;
    const shareMap = readJson(LS_SHARE_META, {});
    const entry = shareMap[det.id] || { privacy: 'private', shareToken: '' };

    if ($('sharePlSubtitle')) $('sharePlSubtitle').textContent = `Playlist: "${det.title}" (${(det.tracks || []).length} songs)`;
    if ($('sharePlPrivacySelect')) $('sharePlPrivacySelect').value = entry.privacy;
    updateShareLinkInputUi(det, entry);
    if ($('sharePlStatusMsg')) $('sharePlStatusMsg').textContent = '';
    if ($('sharePlaylistModal')) {
      $('sharePlaylistModal').classList.remove('hidden');
      bridge.pushModalNav('modal-sharepl');
    }
  }

  function updateShareLinkInputUi(det, entry) {
    const inp = $('sharePlLinkInput');
    if (!inp) return;
    if (entry.privacy === 'public' && entry.shareToken) {
      const compactTracks = (det.tracks || []).slice(0, 15).map((t) => t.title).join('|');
      inp.value = `${global.location.origin}/?shared_pl=${encodeURIComponent(entry.shareToken)}&pl_name=${encodeURIComponent(det.title)}&tracks=${encodeURIComponent(compactTracks)}`;
    } else {
      inp.value = '';
    }
  }

  function initProfileAndCloudSyncUi() {
    const prof = readJson(LS_PROFILE_PREFS, {});
    if ($('profileUsernameInput') && prof.username) $('profileUsernameInput').value = prof.username;
    if ($('accountAvatarImg') && prof.avatarDataUrl) $('accountAvatarImg').src = prof.avatarDataUrl;
    const cs = readJson(LS_CLOUD_SYNC, { enabled: false, lastSync: '' });
    if ($('chkCloudSyncConsent')) $('chkCloudSyncConsent').checked = Boolean(cs.enabled);
    if ($('btnCloudSyncNow')) $('btnCloudSyncNow').disabled = !cs.enabled;
    if ($('cloudSyncStatusBadge')) $('cloudSyncStatusBadge').textContent = cs.enabled ? 'Enabled (Consent Given)' : 'Disabled';
    if ($('cloudSyncLastTime')) $('cloudSyncLastTime').textContent = `Last sync: ${cs.lastSync || 'Never'}`;
  }

  async function runCloudSyncAttempt() {
    const bridge = getBridge();
    const member = bridge ? bridge.getMember() : null;
    if (!member || !member.token) {
      if (bridge) bridge.showToast('Please sign in first to run Cloud Sync.');
      return;
    }
    if ($('cloudSyncStatusBadge')) $('cloudSyncStatusBadge').textContent = 'Syncing...';
    try {
      const payload = buildSafeUserDataExport(false);
      const res = await fetch(`${bridge.apiBase}/api/user/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-User-Token': member.token },
        body: JSON.stringify(payload)
      });
      if (res.status === 404) {
        if ($('cloudSyncStatusBadge')) $('cloudSyncStatusBadge').textContent = 'Backend Pending';
        if (bridge) bridge.showToast('Cloud Sync requires Phase 6 Cloudflare Worker deployment. Local library stays safe.');
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const ts = new Date().toLocaleString('en-IN');
      writeJson(LS_CLOUD_SYNC, { enabled: true, lastSync: ts });
      if ($('cloudSyncStatusBadge')) $('cloudSyncStatusBadge').textContent = 'Synced';
      if ($('cloudSyncLastTime')) $('cloudSyncLastTime').textContent = `Last sync: ${ts}`;
      if (bridge) bridge.showToast('Cloud Sync completed!');
    } catch {
      if ($('cloudSyncStatusBadge')) $('cloudSyncStatusBadge').textContent = 'Sync Unavailable';
      if (bridge) bridge.showToast('Could not reach Cloud Sync endpoint right now. Local data untouched.');
    }
  }

  // ============================================================================
  // INIT & BINDINGS
  // ============================================================================
  function bootEcosystem() {
    const bridge = getBridge();
    if (!bridge) return;

    // 1. Trending Top 50 bindings
    document.querySelectorAll('#trendingFilterChips [data-trendcat]').forEach((btn) => {
      btn.addEventListener('click', () => loadTrendingCategory(btn.dataset.trendcat));
    });
    if ($('btnTrendingLoadMore')) {
      $('btnTrendingLoadMore').addEventListener('click', () => { trendVisibleCount += 15; renderTrendingTop50List(); });
    }
    if ($('btnPlayTrendingTop50')) {
      $('btnPlayTrendingTop50').addEventListener('click', () => {
        if (trendTracks.length) bridge.playQueue(trendTracks, 0, true, 'Trending Top 50', false);
        else bridge.showToast('Trending Top 50 is still loading.');
      });
    }

    // 2. Discover Weekly bindings
    if ($('btnEnableHistoryConsent')) $('btnEnableHistoryConsent').addEventListener('click', () => { setHistoryConsent(true); loadDiscoverWeekly(true); });
    if ($('btnKeepBasicDiscovery')) $('btnKeepBasicDiscovery').addEventListener('click', () => { setHistoryConsent(false); loadDiscoverWeekly(true); });
    if ($('btnRefreshDiscoverWeekly')) $('btnRefreshDiscoverWeekly').addEventListener('click', () => loadDiscoverWeekly(true));
    if ($('btnResetDiscoverWeekly')) {
      $('btnResetDiscoverWeekly').addEventListener('click', () => {
        global.localStorage.removeItem(LS_DISCOVER_CACHE);
        loadDiscoverWeekly(true);
        bridge.showToast('Discover Weekly recommendations reset.');
      });
    }
    if ($('btnSaveDiscoverWeekly')) {
      $('btnSaveDiscoverWeekly').addEventListener('click', () => {
        if (!discoverWeeklyTracks.length) { bridge.showToast('No Discover Weekly tracks to save yet.'); return; }
        const res = bridge.createPlaylist('Discover Weekly Mix', discoverWeeklyTracks);
        if (res.ok) bridge.showToast('Saved Discover Weekly to your playlists!');
      });
    }

    // 3. Artist Radio & Similar Songs & Search History
    if ($('btnDetailArtistRadio')) $('btnDetailArtistRadio').addEventListener('click', startArtistRadioFromDetail);
    if ($('btnRefreshSimilar')) {
      $('btnRefreshSimilar').addEventListener('click', () => {
        const cur = bridge.getCurrentTrack();
        if (cur) refreshSimilarSongsInSheet(cur);
      });
    }
    if ($('btnClearSearchHistory')) {
      $('btnClearSearchHistory').addEventListener('click', () => {
        global.localStorage.removeItem(LS_SEARCH_HISTORY);
        renderSearchHistoryChips();
        bridge.showToast('Search history cleared.');
      });
    }
    ['desktopSearchForm', 'mobileSearchForm'].forEach((fid) => {
      const f = $(fid);
      if (f) {
        f.addEventListener('submit', () => {
          const val = ($('mobileSearchInput') && $('mobileSearchInput').value) || ($('desktopSearchInput') && $('desktopSearchInput').value) || '';
          if (val.trim()) recordSearchHistoryQuery(val.trim());
        });
      }
    });
    renderSearchHistoryChips();

    // 4. Smart DJ 6 Modes & Smart Listening Modes
    document.querySelectorAll('#smartDjGrid [data-djmode]').forEach((tile) => {
      tile.addEventListener('click', () => activateSmartDjMode(tile.dataset.djmode));
    });
    if ($('btnSaveSmartDjPlaylist')) {
      $('btnSaveSmartDjPlaylist').addEventListener('click', () => {
        if (!lastSmartDjState.tracks.length) return;
        const res = bridge.createPlaylist(lastSmartDjState.title || 'Smart DJ Mix', lastSmartDjState.tracks);
        if (res.ok) bridge.showToast(`Saved "${res.playlist.name}"!`);
      });
    }
    document.querySelectorAll('#listeningModeChips [data-lmode]').forEach((btn) => {
      btn.addEventListener('click', () => applyListeningMode(btn.dataset.lmode));
    });
    if ($('btnExitListeningMode')) $('btnExitListeningMode').addEventListener('click', () => applyListeningMode(''));
    if ($('btnCloseDrivingMode')) $('btnCloseDrivingMode').addEventListener('click', () => applyListeningMode(''));
    if ($('btnDrivingPrev')) $('btnDrivingPrev').addEventListener('click', () => global.SandifyPlayerBridge && global.SandifyPlayerBridge.previous());
    if ($('btnDrivingPlayPause')) $('btnDrivingPlayPause').addEventListener('click', () => global.SandifyPlayerBridge && global.SandifyPlayerBridge.togglePlay());
    if ($('btnDrivingNext')) $('btnDrivingNext').addEventListener('click', () => global.SandifyPlayerBridge && global.SandifyPlayerBridge.next());
    if ($('btnDrivingVoice')) {
      $('btnDrivingVoice').addEventListener('click', () => {
        if ($('btnFloatingAiOrb')) $('btnFloatingAiOrb').click();
      });
    }

    // 5. Phase 6 Modals & Account Features
    const openStatsModal = () => {
      renderListeningStatsModal();
      if ($('statsModal')) { $('statsModal').classList.remove('hidden'); bridge.pushModalNav('modal-stats'); }
    };
    const openArtistHubModal = () => {
      if ($('artistHubStatusMsg')) $('artistHubStatusMsg').textContent = '';
      if ($('artistHubModal')) { $('artistHubModal').classList.remove('hidden'); bridge.pushModalNav('modal-artisthub'); }
    };

    if ($('btnOpenStatsFromAccount')) $('btnOpenStatsFromAccount').addEventListener('click', openStatsModal);
    if ($('btnCloseStatsModal')) $('btnCloseStatsModal').addEventListener('click', () => $('statsModal').classList.add('hidden'));
    if ($('chkStatsHistoryEnabled')) {
      $('chkStatsHistoryEnabled').addEventListener('change', (ev) => {
        setHistoryConsent(Boolean(ev.target.checked));
        renderListeningStatsModal();
      });
    }
    if ($('btnExportStatsJson')) {
      $('btnExportStatsJson').addEventListener('click', () => {
        downloadJsonFile('sandify-listening-stats.json', buildSafeUserDataExport(true));
        bridge.showToast('Exported listening statistics JSON.');
      });
    }
    if ($('btnClearListeningStats')) {
      $('btnClearListeningStats').addEventListener('click', () => {
        bridge.openConfirmDialog({
          title: 'Delete Listening History',
          message: 'Permanently delete all on-device listening history & statistics? Playlists and liked songs remain safe.',
          confirmLabel: 'Delete History',
          onConfirm: () => {
            global.localStorage.removeItem(LS_PLAY_EVENTS);
            renderListeningStatsModal();
            bridge.showToast('Listening history deleted.');
          }
        });
      });
    }
    if ($('btnExportUserDataJson')) {
      $('btnExportUserDataJson').addEventListener('click', () => {
        downloadJsonFile('sandify-my-account-data.json', buildSafeUserDataExport(false));
        bridge.showToast('Exported your Sandify data (passwords & tokens excluded).');
      });
    }

    // Profile Username & Photo Upload (Magic-Bytes Validated via Sec.validateUploadedFile!)
    initProfileAndCloudSyncUi();
    if ($('btnSaveProfilePrefs')) {
      $('btnSaveProfilePrefs').addEventListener('click', () => {
        const uname = Sec.cleanUserInputText($('profileUsernameInput') ? $('profileUsernameInput').value : '', 40);
        if (!uname || uname.length < 2) {
          if ($('profileEditStatus')) $('profileEditStatus').textContent = 'Display name must be at least 2 characters.';
          return;
        }
        const prev = readJson(LS_PROFILE_PREFS, {});
        writeJson(LS_PROFILE_PREFS, { ...prev, username: uname, updatedAt: Date.now() });
        if ($('profileEditStatus')) $('profileEditStatus').textContent = `Saved display name "${uname}".`;
        bridge.showToast('Profile display name updated.');
      });
    }
    if ($('profilePhotoInput')) {
      $('profilePhotoInput').addEventListener('change', async (ev) => {
        const file = ev.target && ev.target.files && ev.target.files[0];
        if (!file) return;
        const check = await Sec.validateUploadedFile(file, ['image/png', 'image/jpeg', 'image/webp'], 500 * 1024);
        if (!check.ok) {
          if ($('profileEditStatus')) $('profileEditStatus').textContent = check.reason;
          bridge.showToast(check.reason);
          ev.target.value = '';
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          const prev = readJson(LS_PROFILE_PREFS, {});
          if (writeJson(LS_PROFILE_PREFS, { ...prev, avatarDataUrl: dataUrl })) {
            if ($('accountAvatarImg')) $('accountAvatarImg').src = dataUrl;
            if ($('profileEditStatus')) $('profileEditStatus').textContent = 'Profile photo saved on device.';
            bridge.showToast('Profile photo updated!');
          } else {
            bridge.showToast('Image too large for browser storage. Choose a smaller photo.');
          }
        };
        reader.readAsDataURL(file);
        ev.target.value = '';
      });
    }

    // Optional Cloud Sync (Default OFF + Explicit Consent)
    if ($('chkCloudSyncConsent')) {
      $('chkCloudSyncConsent').addEventListener('change', (ev) => {
        const on = Boolean(ev.target.checked);
        const prev = readJson(LS_CLOUD_SYNC, { enabled: false, lastSync: '' });
        writeJson(LS_CLOUD_SYNC, { ...prev, enabled: on });
        if ($('btnCloudSyncNow')) $('btnCloudSyncNow').disabled = !on;
        if ($('cloudSyncStatusBadge')) $('cloudSyncStatusBadge').textContent = on ? 'Enabled (Consent Given)' : 'Disabled';
        bridge.showToast(on ? 'Optional Cloud Sync enabled.' : 'Cloud Sync disabled. Local data stays intact.');
      });
    }
    if ($('btnCloudSyncNow')) $('btnCloudSyncNow').addEventListener('click', runCloudSyncAttempt);

    // Forgot Password Recovery Tab + Backend-Ready Fetch
    if ($('tabRecoveryBtn')) {
      $('tabRecoveryBtn').addEventListener('click', () => {
        ['authTabSignup', 'authTabLogin'].forEach((id) => { if ($(id)) $(id).classList.add('hidden'); });
        if ($('authTabRecovery')) $('authTabRecovery').classList.remove('hidden');
        document.querySelectorAll('[data-authtab]').forEach((b) => b.classList.toggle('active', b.dataset.authtab === 'recovery'));
      });
    }
    ['tabSignupBtn', 'tabLoginBtn'].forEach((tid) => {
      if ($(tid)) $(tid).addEventListener('click', () => { if ($('authTabRecovery')) $('authTabRecovery').classList.add('hidden'); });
    });
    if ($('forgotReqForm')) {
      $('forgotReqForm').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const email = Sec.isValidEmail($('forgotEmailInput') ? $('forgotEmailInput').value : '');
        const st = $('forgotStatusMsg');
        if (!email) { if (st) st.textContent = 'Enter a valid email address.'; return; }
        if (st) st.textContent = 'Requesting password reset OTP...';
        try {
          const res = await fetch(`${bridge.apiBase}/api/auth/forgot-password`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email })
          });
          if (res.status === 404) {
            if (st) st.textContent = 'Password recovery backend endpoint is pending Cloudflare Worker Phase 6 update. Contact ecomsandip@gmail.com for manual help.';
            return;
          }
          if ($('forgotResetForm')) $('forgotResetForm').classList.remove('hidden');
          if (st) st.textContent = 'If an account exists for this email, a 6-digit OTP has been sent.';
        } catch {
          if (st) st.textContent = 'Network error. Please retry shortly.';
        }
      });
    }
    if ($('forgotResetForm')) {
      $('forgotResetForm').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const email = Sec.isValidEmail($('forgotEmailInput') ? $('forgotEmailInput').value : '');
        const otp = String($('forgotOtpInput') ? $('forgotOtpInput').value : '').trim();
        const newPassword = String($('forgotNewPassInput') ? $('forgotNewPassInput').value : '');
        const st = $('forgotStatusMsg');
        if (newPassword.length < 8) { if (st) st.textContent = 'Password must be at least 8 characters.'; return; }
        try {
          const res = await fetch(`${bridge.apiBase}/api/auth/reset-password`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, otp, newPassword })
          });
          const d = await res.json().catch(() => ({}));
          if (!res.ok) { if (st) st.textContent = d.error || 'Could not reset password.'; return; }
          if (st) st.textContent = 'Password reset successful! You can now log in.';
          if ($('forgotResetForm')) $('forgotResetForm').classList.add('hidden');
        } catch {
          if (st) st.textContent = 'Network error during password reset.';
        }
      });
    }

    // Share & Collaborative Playlist Bindings
    if ($('btnDetailSharePl')) $('btnDetailSharePl').addEventListener('click', openSharePlaylistModal);
    if ($('btnCloseSharePl')) $('btnCloseSharePl').addEventListener('click', () => $('sharePlaylistModal').classList.add('hidden'));
    if ($('sharePlPrivacySelect')) {
      $('sharePlPrivacySelect').addEventListener('change', (ev) => {
        if (!activeSharePlaylist) return;
        const priv = ev.target.value === 'public' ? 'public' : 'private';
        const map = readJson(LS_SHARE_META, {});
        const token = priv === 'public' ? (map[activeSharePlaylist.id]?.shareToken || `sh_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`) : '';
        map[activeSharePlaylist.id] = { privacy: priv, shareToken: token, updatedAt: Date.now() };
        writeJson(LS_SHARE_META, map);
        updateShareLinkInputUi(activeSharePlaylist, map[activeSharePlaylist.id]);
        if ($('sharePlStatusMsg')) $('sharePlStatusMsg').textContent = priv === 'public' ? 'Public share link generated.' : 'Playlist set to Private.';
      });
    }
    if ($('btnCopySharePlLink')) {
      $('btnCopySharePlLink').addEventListener('click', () => {
        const val = $('sharePlLinkInput') ? $('sharePlLinkInput').value : '';
        if (!val) { bridge.showToast('Switch privacy to Public first to generate a share link.'); return; }
        if (navigator.clipboard) navigator.clipboard.writeText(val).catch(() => {});
        bridge.showToast('Shareable playlist link copied!');
      });
    }
    if ($('btnRevokeSharePl')) {
      $('btnRevokeSharePl').addEventListener('click', () => {
        if (!activeSharePlaylist) return;
        const map = readJson(LS_SHARE_META, {});
        map[activeSharePlaylist.id] = { privacy: 'private', shareToken: '' };
        writeJson(LS_SHARE_META, map);
        if ($('sharePlPrivacySelect')) $('sharePlPrivacySelect').value = 'private';
        updateShareLinkInputUi(activeSharePlaylist, map[activeSharePlaylist.id]);
        if ($('sharePlStatusMsg')) $('sharePlStatusMsg').textContent = 'Sharing revoked. Playlist is now Private.';
      });
    }
    if ($('collabInviteForm')) {
      $('collabInviteForm').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const email = Sec.isValidEmail($('collabEmailInput') ? $('collabEmailInput').value : '');
        const role = $('collabRoleSelect') ? $('collabRoleSelect').value : 'viewer';
        const st = $('sharePlStatusMsg');
        if (!email || !activeSharePlaylist) { if (st) st.textContent = 'Enter a valid collaborator email.'; return; }
        const member = bridge.getMember();
        if (!member || !member.token) { if (st) st.textContent = 'Sign in first to invite collaborators.'; return; }
        try {
          const res = await fetch(`${bridge.apiBase}/api/playlists/collaborate/invite`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-Token': member.token },
            body: JSON.stringify({ playlistId: activeSharePlaylist.id, email, role })
          });
          if (res.status === 404) {
            if (st) st.textContent = 'Multi-user collaboration requires Phase 6 Cloudflare Worker deployment.';
            return;
          }
          if (!res.ok) { if (st) st.textContent = 'Could not send invitation.'; return; }
          if (st) st.textContent = `Invitation sent to ${email} (${role}).`;
        } catch {
          if (st) st.textContent = 'Collaboration server unreachable right now.';
        }
      });
    }

    // Artist Hub Bindings
    if ($('btnOpenArtistHubAccount')) $('btnOpenArtistHubAccount').addEventListener('click', openArtistHubModal);
    if ($('btnCloseArtistHub')) $('btnCloseArtistHub').addEventListener('click', () => $('artistHubModal').classList.add('hidden'));
    if ($('artistSubmitForm')) {
      $('artistSubmitForm').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const st = $('artistHubStatusMsg');
        const member = bridge.getMember();
        if (!member || !member.token) { if (st) st.textContent = 'Please sign in first to submit an Artist Profile.'; return; }
        const payload = {
          artistName: Sec.cleanUserInputText($('artistHubNameInput').value, 80),
          language: Sec.cleanUserInputText($('artistHubLangInput').value, 40),
          genre: Sec.cleanUserInputText($('artistHubGenreInput').value, 40),
          bio: Sec.cleanUserInputText($('artistHubBioInput').value, 400),
          socialUrl: Sec.safeUrl($('artistHubSocialInput').value || ''),
          ownershipConfirmed: Boolean($('artistHubOwnershipChk').checked)
        };
        if (!payload.ownershipConfirmed) { if (st) st.textContent = 'Ownership confirmation is required.'; return; }
        try {
          const res = await fetch(`${bridge.apiBase}/api/artists/submit`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-Token': member.token },
            body: JSON.stringify(payload)
          });
          if (res.status === 404) {
            if (st) st.textContent = 'Artist Hub moderation queue requires Phase 6 Cloudflare Worker deployment. Email ecomsandip@gmail.com in the meantime.';
            return;
          }
          if (!res.ok) { if (st) st.textContent = 'Submission failed. Please verify fields and retry.'; return; }
          $('artistSubmitForm').reset();
          if (st) st.textContent = 'Artist profile submitted for admin verification & copyright review!';
        } catch {
          if (st) st.textContent = 'Network error submitting artist profile.';
        }
      });
    }

    // Listen to Now Playing events -> record consent-based stats + refresh Similar Songs + sync Driving Mode!
    global.addEventListener('sandify:nowplaying', (ev) => {
      const tr = (ev && ev.detail && ev.detail.track) || bridge.getCurrentTrack();
      const ctx = (ev && ev.detail && ev.detail.contextName) || '';
      if (tr) {
        recordPlayEventForStats(tr, ctx);
        syncDrivingOverlayMeta();
        if (navigator.onLine) refreshSimilarSongsInSheet(tr);
      }
    });

    global.SandifyEcosystem = Object.freeze({
      openStatsModal,
      openArtistHubModal,
      loadTrendingCategory,
      loadDiscoverWeekly,
      activateSmartDjMode,
      applyListeningMode,
      buildSafeUserDataExport
    });

    // Lazy boot Discovery shelves after main feed settles (keeps initial load fast!)
    setTimeout(() => {
      if (navigator.onLine) {
        loadTrendingCategory('top50');
        loadDiscoverWeekly(false);
      }
    }, 900);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => setTimeout(bootEcosystem, 150));
  } else {
    setTimeout(bootEcosystem, 150);
  }
})(window);
