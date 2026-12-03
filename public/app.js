/* ============================================================================
 * Sandify v2 Frontend App (app.js)
 *  - 30-Minute Daily Guest Timer (counts ONLY real playing seconds; resets daily)
 *  - 1-Tap Google Direct Gmail Fetch (bina OTP) + Mobile Number -> Lifetime Free
 *  - Optional Manual Email + 6-Digit OTP Backup Signup
 *  - Real-time APK Download Counter & Lifetime Members Count
 *  - Daily Auto-Updated Music + 1000+ Song Spotify Playlist Import
 *  - Pure DOM rendering (zero untrusted innerHTML), DPDP Delete Account & Clear
 * ============================================================================ */
'use strict';

(function () {
  const Sec = window.SandifySecurity;

  // Replace with your deployed Cloudflare Worker URL
  const API_BASE = 'https://sandify-api.sandip2312.workers.dev';
  const GUEST_DAILY_LIMIT_SEC = 30 * 60; // 30 minutes per day without login

  const ALLOWED_IMAGE_HOSTS = [
    'c.saavncdn.com',
    'i.scdn.co',
    'mosaic.scdn.co',
    'image-cdn-ak.spotifycdn.com',
    'image-cdn-fa.spotifycdn.com',
    'lh3.googleusercontent.com'
  ];
  const ALLOWED_AUDIO_HOSTS = [
    'saavncdn.com',
    'sklktecdnems01.cdnsrv.jio.com',
    new URL(API_BASE).hostname
  ];

  const LS_LIKED = 'sandify_liked_v1';
  const LS_HISTORY = 'sandify_history_v1';
  const LS_PLAYLISTS = 'sandify_playlists_v1';
  const LS_GUEST_USAGE = 'sandify_guest_usage_v2';
  const LS_MEMBER_PROFILE = 'sandify_member_v2';

  let currentQueue = [];
  let currentIndex = -1;
  let activeLibraryTab = 'playlists';
  let deferredPwaPrompt = null;
  let pendingGoogleIdToken = null;
  let pendingOtpChallengeId = null;
  let googleInitDone = false;

  let publicConfig = {
    totalDownloads: 0,
    totalUsers: 0,
    appVersion: 'v2.0.0',
    apkSize: '12 MB',
    apkDownloadUrl: '',
    noticeText: 'Your Music, Your Wave • Official Android APK',
    accentColor: '#22e58b',
    googleClientId: ''
  };

  const $ = (id) => document.getElementById(id);

  function todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function readLocalJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  function writeLocalJson(key, data) {
    try { localStorage.setItem(key, JSON.stringify(data)); } catch { /* ignore */ }
  }

  function getMember() {
    const m = readLocalJson(LS_MEMBER_PROFILE, null);
    if (m && m.plan === 'lifetime_free' && typeof m.token === 'string' && m.token.length >= 24) return m;
    return null;
  }

  function isLifetimeUnlocked() { return Boolean(getMember()); }

  function getGuestPlayedSecToday() {
    const rec = readLocalJson(LS_GUEST_USAGE, { date: todayKey(), sec: 0 });
    if (!rec || rec.date !== todayKey()) return 0;
    return Math.max(0, Math.floor(Number(rec.sec) || 0));
  }

  function saveGuestPlayedSecToday(sec) {
    writeLocalJson(LS_GUEST_USAGE, { date: todayKey(), sec: Math.max(0, Math.floor(sec)) });
  }

  function formatMMSS(totalSec) {
    const s = Math.max(0, Math.floor(totalSec));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  function updateMemberUi() {
    const chip = $('btnTrialChip');
    const heroBtn = $('btnOpenSignupHero');
    const delBtn = $('btnDeleteMyAccount');
    const member = getMember();

    if (member) {
      const firstName = Sec.cleanUserInputText(member.name || 'Member', 24).split(' ')[0];
      chip.textContent = `${firstName} • Lifetime Free`;
      chip.classList.add('unlocked');
      heroBtn.classList.add('hidden');
      delBtn.classList.remove('hidden');
      return;
    }

    const remaining = Math.max(0, GUEST_DAILY_LIMIT_SEC - getGuestPlayedSecToday());
    chip.classList.remove('unlocked');
    chip.textContent = remaining > 0
      ? `Guest: ${formatMMSS(remaining)} left • Unlock Free`
      : 'Trial Over • Create Free ID';
    heroBtn.classList.remove('hidden');
    delBtn.classList.add('hidden');
  }

  function checkGuestCanPlay(openModalIfBlocked) {
    if (isLifetimeUnlocked()) return true;
    if (getGuestPlayedSecToday() >= GUEST_DAILY_LIMIT_SEC) {
      const audio = $('audioEngine');
      if (!audio.paused) audio.pause();
      if (openModalIfBlocked) {
        openAuthModal('Aaj ka 30-minute free guest time poora ho gaya! Apni Free Sandify ID banayein aur Lifetime Free Unlimited Music suniye.');
      }
      return false;
    }
    return true;
  }

  setInterval(() => {
    if (isLifetimeUnlocked()) return;
    const audio = $('audioEngine');
    if (!audio || audio.paused || audio.ended || !audio.currentSrc) return;

    const nextSec = getGuestPlayedSecToday() + 1;
    saveGuestPlayedSecToday(nextSec);
    updateMemberUi();

    if (nextSec >= GUEST_DAILY_LIMIT_SEC) {
      audio.pause();
      openAuthModal('Aaj ka 30-minute free guest time poora ho gaya! Apni Free Sandify ID banayein aur Lifetime Free Unlimited Music suniye.');
    }
  }, 1000);

  function openAuthModal(customSub) {
    if (isLifetimeUnlocked()) return;
    if (customSub) $('authModalSub').textContent = customSub;
    $('authModalStatus').textContent = '';
    $('authModal').classList.remove('hidden');
    initGoogleSignInButton();
  }

  function closeAuthModal() { $('authModal').classList.add('hidden'); }

  function initGoogleSignInButton() {
    const clientId = publicConfig.googleClientId;
    const host = $('googleBtnContainer');
    const hint = $('googleHintMsg');

    if (!clientId) {
      hint.textContent = 'Admin: Set GOOGLE_CLIENT_ID in Cloudflare Worker secrets to enable 1-Tap Direct Gmail Fetch.';
      return;
    }
    if (!window.google || !window.google.accounts || !window.google.accounts.id) {
      hint.textContent = 'Loading Google Sign-In...';
      setTimeout(initGoogleSignInButton, 600);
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
      theme: 'filled_black',
      size: 'large',
      shape: 'pill',
      text: 'continue_with',
      width: 300
    });
    hint.textContent = 'Tap above to fetch your Name & Gmail automatically (bina OTP).';
  }

  async function handleGoogleCredentialResponse(response) {
    const statusEl = $('authModalStatus');
    if (!response || !response.credential) {
      statusEl.textContent = 'Google sign-in cancelled.';
      return;
    }
    await Sec.locks.run('google-preview', async () => {
      statusEl.textContent = 'Verifying your Gmail ID securely on server...';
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
          statusEl.textContent = 'Welcome back! Lifetime Free access restored.';
          setTimeout(closeAuthModal, 900);
          return;
        }

        pendingGoogleIdToken = response.credential;
        $('gNameInput').value = Sec.cleanUserInputText(data.name || '', 80);
        $('gEmailInput').value = Sec.isValidEmail(data.email || '');
        $('googleVerifiedBadge').textContent = `Verified Gmail: ${data.email} (No OTP required)`;
        $('googleStepBox').classList.add('hidden');
        $('googleCompleteForm').classList.remove('hidden');
        statusEl.textContent = 'Step 2: Enter your 10-digit mobile number to activate Lifetime Free.';
      } catch (err) {
        statusEl.textContent = Sec.cleanUserInputText(err.message || 'Could not verify Google account.', 140);
      }
    });
  }

  async function handleGoogleCompleteSubmit(e) {
    e.preventDefault();
    const statusEl = $('authModalStatus');
    const name = Sec.cleanUserInputText($('gNameInput').value, 80);
    const mobile = Sec.isValidIndianMobile($('gMobileInput').value);
    const consent = $('gDpdpConsent').checked;

    if (!pendingGoogleIdToken) { statusEl.textContent = 'Please select your Gmail ID first.'; return; }
    if (name.length < 2) { statusEl.textContent = 'Please enter your valid name.'; return; }
    if (!mobile) { statusEl.textContent = 'Please enter a valid 10-digit Indian mobile number.'; return; }
    if (!consent) { statusEl.textContent = 'Please accept the Privacy Policy checkbox.'; return; }

    await Sec.locks.run('google-register', async () => {
      $('btnGoogleActivate').disabled = true;
      statusEl.textContent = 'Activating your Lifetime Free Sandify ID...';
      try {
        const res = await fetch(`${API_BASE}/api/auth/google-register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: pendingGoogleIdToken, name, mobile, dpdpConsent: true })
        });
        const data = await res.json();
        if (!res.ok || !data.userToken) throw new Error(data.error || 'Registration failed.');

        pendingGoogleIdToken = null;
        completeLocalUnlock(data.user, data.userToken);
        if (Number.isFinite(Number(data.totalUsers))) {
          $('liveUsersCount').textContent = Math.floor(Number(data.totalUsers)).toLocaleString('en-IN');
        }
        statusEl.textContent = 'Success! Your Sandify account is now Lifetime Free!';
        setTimeout(closeAuthModal, 900);
      } catch (err) {
        statusEl.textContent = Sec.cleanUserInputText(err.message || 'Activation failed.', 140);
      } finally {
        $('btnGoogleActivate').disabled = false;
      }
    });
  }

  async function handleManualOtpRequest(e) {
    e.preventDefault();
    const statusEl = $('authModalStatus');
    const name = Sec.cleanUserInputText($('mNameInput').value, 80);
    const mobile = Sec.isValidIndianMobile($('mMobileInput').value);
    const email = Sec.isValidEmail($('mEmailInput').value);
    const consent = $('mDpdpConsent').checked;

    if (name.length < 2) { statusEl.textContent = 'Please enter your valid name.'; return; }
    if (!mobile) { statusEl.textContent = 'Please enter a valid 10-digit Indian mobile number.'; return; }
    if (!email) { statusEl.textContent = 'Please enter a valid email address.'; return; }
    if (!consent) { statusEl.textContent = 'Please accept the Privacy Policy checkbox.'; return; }

    await Sec.locks.run('manual-otp-req', async () => {
      $('btnSendUserOtp').disabled = true;
      statusEl.textContent = 'Sending 6-digit OTP to your email...';
      try {
        const res = await fetch(`${API_BASE}/api/auth/email-otp-request`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, mobile, email, dpdpConsent: true })
        });
        const data = await res.json();
        if (!res.ok || !data.challengeId) throw new Error(data.error || 'Could not send OTP.');

        pendingOtpChallengeId = data.challengeId;
        $('manualOtpRequestForm').classList.add('hidden');
        $('manualOtpVerifyForm').classList.remove('hidden');
        statusEl.textContent = '6-digit OTP sent to your email (valid 5 minutes).';
      } catch (err) {
        statusEl.textContent = Sec.cleanUserInputText(err.message || 'OTP request failed.', 140);
      } finally {
        $('btnSendUserOtp').disabled = false;
      }
    });
  }

  async function handleManualOtpVerify(e) {
    e.preventDefault();
    const statusEl = $('authModalStatus');
    const otp = Sec.cleanUserInputText($('mOtpInput').value, 6);
    if (!/^[0-9]{6}$/.test(otp) || !pendingOtpChallengeId) {
      statusEl.textContent = 'Enter a valid 6-digit numeric OTP.';
      return;
    }

    await Sec.locks.run('manual-otp-verify', async () => {
      $('btnVerifyUserOtp').disabled = true;
      statusEl.textContent = 'Verifying OTP...';
      try {
        const res = await fetch(`${API_BASE}/api/auth/email-otp-verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ challengeId: pendingOtpChallengeId, otp })
        });
        const data = await res.json();
        if (!res.ok || !data.userToken) throw new Error(data.error || 'Invalid or expired OTP.');

        pendingOtpChallengeId = null;
        completeLocalUnlock(data.user, data.userToken);
        if (Number.isFinite(Number(data.totalUsers))) {
          $('liveUsersCount').textContent = Math.floor(Number(data.totalUsers)).toLocaleString('en-IN');
        }
        statusEl.textContent = 'Verified! Sandify is now Lifetime Free for you.';
        setTimeout(closeAuthModal, 900);
      } catch (err) {
        statusEl.textContent = Sec.cleanUserInputText(err.message || 'OTP verification failed.', 140);
      } finally {
        $('btnVerifyUserOtp').disabled = false;
      }
    });
  }

  function completeLocalUnlock(user, userToken) {
    writeLocalJson(LS_MEMBER_PROFILE, {
      name: Sec.cleanUserInputText(user.name || 'Member', 80),
      email: Sec.isValidEmail(user.email || ''),
      plan: 'lifetime_free',
      token: userToken
    });
    updateMemberUi();
  }

  async function deleteMyAccount() {
    const member = getMember();
    if (!member) return;
    await Sec.locks.run('delete-account', async () => {
      try {
        await fetch(`${API_BASE}/api/user/delete`, {
          method: 'POST',
          headers: { 'X-User-Token': member.token }
        });
      } catch { /* proceed */ }
      await clearAllLocalData();
      updateMemberUi();
      $('downloadStatusMsg').textContent = 'Your Sandify account and all local data have been deleted.';
    });
  }

  async function loadPublicConfig() {
    try {
      const res = await fetch(`${API_BASE}/api/public-config`, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('Config unavailable');
      const data = await res.json();

      const downloads = Math.max(0, Math.floor(Number(data.totalDownloads) || 0));
      const users = Math.max(0, Math.floor(Number(data.totalUsers) || 0));
      const version = Sec.cleanUserInputText(data.appVersion || 'v2.0.0', 20);
      const size = Sec.cleanUserInputText(data.apkSize || '12 MB', 20);
      const notice = Sec.cleanUserInputText(data.noticeText || 'Your Music, Your Wave • Official Android APK', 120);
      const accent = Sec.safeHexColor(data.accentColor, '#22e58b');

      publicConfig = {
        totalDownloads: downloads,
        totalUsers: users,
        appVersion: version,
        apkSize: size,
        apkDownloadUrl: Sec.safeUrl(data.apkDownloadUrl || ''),
        noticeText: notice,
        accentColor: accent,
        googleClientId: Sec.cleanUserInputText(data.googleClientId || '', 140)
      };

      document.documentElement.style.setProperty('--accent', accent);
      $('liveDownloadsCount').textContent = downloads.toLocaleString('en-IN');
      $('liveUsersCount').textContent = users.toLocaleString('en-IN');
      $('apkVersionBadge').textContent = version;
      $('apkSizeValue').textContent = size;
      $('appNoticePill').textContent = notice;
    } catch {
      $('liveDownloadsCount').textContent = 'Live Soon';
      $('liveUsersCount').textContent = 'Live Soon';
      $('apkSizeValue').textContent = '12 MB';
    }
  }

  async function handleApkDownload() {
    const statusEl = $('downloadStatusMsg');
    const btn = $('btnDownloadApk');
    await Sec.locks.run('apk-download', async () => {
      btn.disabled = true;
      statusEl.textContent = 'Preparing verified Sandify APK download...';
      try {
        const res = await fetch(`${API_BASE}/api/download-apk`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ client: 'web' })
        });
        const data = await res.json();
        const dlUrl = Sec.safeUrl(data.downloadUrl || publicConfig.apkDownloadUrl);
        if (!res.ok || !dlUrl) throw new Error(data.error || 'APK URL not configured yet in Admin Panel.');

        if (Number.isFinite(Number(data.totalDownloads))) {
          $('liveDownloadsCount').textContent = Math.floor(Number(data.totalDownloads)).toLocaleString('en-IN');
        }
        statusEl.textContent = 'Download started! Install Sandify.apk on your Android phone.';
        window.location.assign(dlUrl);
      } catch (err) {
        statusEl.textContent = Sec.cleanUserInputText(err.message || 'Unable to start download.', 140);
      } finally {
        btn.disabled = false;
      }
    });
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

  async function loadDailyTrending() {
    const statusEl = $('searchStatusMsg');
    await Sec.locks.run('load-trending', async () => {
      statusEl.textContent = 'Loading today\'s fresh releases & trending tracks...';
      try {
        const res = await fetch(`${API_BASE}/api/trending`);
        if (!res.ok) throw new Error('Trending unavailable');
        const data = await res.json();
        const tracks = Array.isArray(data.tracks) ? data.tracks.map(sanitizeTrack) : [];
        renderTrackList($('exploreTrackList'), tracks);
        statusEl.textContent = tracks.length
          ? `Showing ${tracks.length} daily auto-updated tracks.`
          : 'No tracks returned yet. Set MUSIC_API_BASE in Cloudflare Worker.';
      } catch {
        statusEl.textContent = 'Deploy your Cloudflare Worker and set API_BASE in app.js to load daily charts.';
      }
    });
  }

  async function handleSearch(e) {
    e.preventDefault();
    const q = Sec.cleanUserInputText($('searchInput').value, 100);
    if (!q) return;

    const statusEl = $('searchStatusMsg');
    await Sec.locks.run('search-music', async () => {
      statusEl.textContent = `Searching for "${q}"...`;
      try {
        const res = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(q)}`);
        if (!res.ok) throw new Error('Search failed');
        const data = await res.json();
        const tracks = Array.isArray(data.tracks) ? data.tracks.map(sanitizeTrack) : [];
        renderTrackList($('exploreTrackList'), tracks);
        statusEl.textContent = tracks.length ? `Found ${tracks.length} results for "${q}".` : `No songs found for "${q}".`;
      } catch {
        statusEl.textContent = 'Search failed. Verify your Cloudflare Worker URL.';
      }
    });
  }

  async function handleSpotifyImport(e) {
    e.preventDefault();
    const safeSpotify = Sec.safeUrl($('spotifyUrlInput').value.trim(), ['open.spotify.com']);
    const cleanName = Sec.cleanUserInputText($('customPlaylistName').value, 60);
    const statusEl = $('spotifyStatusMsg');

    if (!safeSpotify || !safeSpotify.includes('/playlist/')) {
      statusEl.textContent = 'Please paste a valid public https://open.spotify.com/playlist/... link.';
      return;
    }

    await Sec.locks.run('spotify-import', async () => {
      $('btnSpotifyImport').disabled = true;
      statusEl.textContent = 'Fetching all tracks in batches (supports 1000+ songs)...';
      try {
        const res = await fetch(`${API_BASE}/api/spotify-playlist`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ playlistUrl: safeSpotify })
        });
        const data = await res.json();
        if (!res.ok || !Array.isArray(data.tracks)) {
          throw new Error(data.error || 'Could not import playlist. Ensure it is Public.');
        }

        const sanitizedTracks = data.tracks.map((t) => sanitizeTrack({ ...t, source: 'spotify', audioUrl: '' }));
        const playlistObj = {
          id: 'pl_' + Date.now(),
          name: cleanName || Sec.cleanUserInputText(data.playlistName || 'Imported Spotify Playlist', 60),
          importedAt: todayKey(),
          tracks: sanitizedTracks
        };

        const existing = readLocalJson(LS_PLAYLISTS, []);
        existing.unshift(playlistObj);
        writeLocalJson(LS_PLAYLISTS, existing.slice(0, 20));

        statusEl.textContent = `Imported "${playlistObj.name}" (${sanitizedTracks.length} songs) to your device!`;
        activeLibraryTab = 'playlists';
        renderLibrary();
      } catch (err) {
        statusEl.textContent = Sec.cleanUserInputText(err.message || 'Spotify import failed.', 140);
      } finally {
        $('btnSpotifyImport').disabled = false;
      }
    });
  }

  async function resolveTrackAudioIfNeeded(track) {
    if (track.audioUrl) return track.audioUrl;
    const query = `${track.title} ${track.artist}`.trim();
    const res = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(query)}&limit=1`);
    if (!res.ok) return '';
    const data = await res.json();
    const first = Array.isArray(data.tracks) && data.tracks[0] ? sanitizeTrack(data.tracks[0]) : null;
    if (first && first.audioUrl) {
      track.audioUrl = first.audioUrl;
      return first.audioUrl;
    }
    return '';
  }

  async function playFromQueue(tracks, index) {
    if (!tracks[index]) return;
    if (!checkGuestCanPlay(true)) return;

    currentQueue = tracks;
    currentIndex = index;
    const track = tracks[index];

    $('playerTitle').textContent = track.title;
    $('playerArtist').textContent = track.artist;
    $('playerCover').src = track.cover;

    const audio = $('audioEngine');
    let streamUrl = track.audioUrl;
    if (!streamUrl) {
      $('playerArtist').textContent = `${track.artist} • Matching audio...`;
      streamUrl = await resolveTrackAudioIfNeeded(track);
    }

    const verifiedUrl = Sec.safeUrl(streamUrl, ALLOWED_AUDIO_HOSTS);
    if (!verifiedUrl) {
      $('playerArtist').textContent = `${track.artist} • Audio unavailable`;
      return;
    }

    audio.src = verifiedUrl;
    $('playerArtist').textContent = track.artist;
    try { await audio.play(); } catch { /* autoplay wait */ }

    saveToHistory(track);
    if ('mediaSession' in navigator) {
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

    if (tracks[index + 1] && !tracks[index + 1].audioUrl) {
      resolveTrackAudioIfNeeded(tracks[index + 1]).catch(() => {});
    }
  }

  function playStep(delta) {
    if (!currentQueue.length) return;
    const nextIdx = (currentIndex + delta + currentQueue.length) % currentQueue.length;
    playFromQueue(currentQueue, nextIdx);
  }

  function toggleLike(track) {
    const liked = readLocalJson(LS_LIKED, []);
    const idx = liked.findIndex((t) => t.id === track.id);
    if (idx >= 0) liked.splice(idx, 1);
    else liked.unshift(sanitizeTrack(track));
    writeLocalJson(LS_LIKED, liked.slice(0, 500));
    renderLibrary();
  }

  function isLiked(trackId) { return readLocalJson(LS_LIKED, []).some((t) => t.id === trackId); }

  function saveToHistory(track) {
    const hist = readLocalJson(LS_HISTORY, []).filter((t) => t.id !== track.id);
    hist.unshift(sanitizeTrack(track));
    writeLocalJson(LS_HISTORY, hist.slice(0, 100));
    if (activeLibraryTab === 'history') renderLibrary();
  }

  function renderTrackList(container, tracks) {
    container.textContent = '';
    if (!tracks.length) {
      const empty = document.createElement('p');
      empty.className = 'status-msg';
      empty.textContent = 'No songs to show yet.';
      container.appendChild(empty);
      return;
    }
    const frag = document.createDocumentFragment();
    tracks.slice(0, 200).forEach((track, idx) => {
      const row = document.createElement('div');
      row.className = 'track-row';

      const img = document.createElement('img');
      img.className = 'track-cover';
      img.alt = track.title;
      img.loading = 'lazy';
      img.src = track.cover;

      const info = document.createElement('div');
      info.className = 'track-info';
      const title = document.createElement('div');
      title.className = 'track-title';
      title.textContent = track.title;
      const artist = document.createElement('div');
      artist.className = 'track-artist';
      artist.textContent = track.artist;
      info.append(title, artist);

      const actions = document.createElement('div');
      actions.className = 'track-actions';

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'icon-btn';
      playBtn.textContent = 'Play';
      playBtn.addEventListener('click', () => playFromQueue(tracks, idx));

      const likeBtn = document.createElement('button');
      likeBtn.type = 'button';
      likeBtn.className = isLiked(track.id) ? 'icon-btn liked' : 'icon-btn';
      likeBtn.textContent = isLiked(track.id) ? 'Liked' : 'Like';
      likeBtn.addEventListener('click', () => {
        toggleLike(track);
        likeBtn.className = isLiked(track.id) ? 'icon-btn liked' : 'icon-btn';
        likeBtn.textContent = isLiked(track.id) ? 'Liked' : 'Like';
      });

      actions.append(playBtn, likeBtn);
      row.append(img, info, actions);
      frag.appendChild(row);
    });
    container.appendChild(frag);
  }

  function renderLibrary() {
    const listEl = $('libraryList');
    const metaEl = $('libraryMetaBar');
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === activeLibraryTab);
    });

    if (activeLibraryTab === 'liked') {
      const liked = readLocalJson(LS_LIKED, []);
      metaEl.textContent = `${liked.length} liked songs stored locally.`;
      renderTrackList(listEl, liked);
      return;
    }
    if (activeLibraryTab === 'history') {
      const hist = readLocalJson(LS_HISTORY, []);
      metaEl.textContent = `${hist.length} recently played songs stored locally.`;
      renderTrackList(listEl, hist);
      return;
    }

    const playlists = readLocalJson(LS_PLAYLISTS, []);
    metaEl.textContent = playlists.length
      ? `${playlists.length} imported playlist(s) saved on your device.`
      : 'No Spotify playlists imported yet.';
    listEl.textContent = '';

    playlists.forEach((pl) => {
      const row = document.createElement('div');
      row.className = 'track-row';
      const info = document.createElement('div');
      info.className = 'track-info';
      const title = document.createElement('div');
      title.className = 'track-title';
      title.textContent = `${pl.name} (${pl.tracks.length} songs)`;
      const sub = document.createElement('div');
      sub.className = 'track-artist';
      sub.textContent = `Imported on ${pl.importedAt}`;
      info.append(title, sub);

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'icon-btn';
      openBtn.textContent = 'Open & Play';
      openBtn.addEventListener('click', () => {
        metaEl.textContent = `Viewing "${pl.name}" — ${pl.tracks.length} tracks`;
        renderTrackList(listEl, pl.tracks);
      });

      row.append(info, openBtn);
      listEl.appendChild(row);
    });
  }

  async function handleCoverUpload(e) {
    const file = e.target.files && e.target.files[0];
    const statusEl = $('coverUploadStatus');
    if (!file) return;
    const check = await Sec.validateUploadedFile(file, ['image/png', 'image/jpeg', 'image/webp'], 500 * 1024);
    if (!check.ok) {
      statusEl.textContent = `Blocked: ${check.reason}`;
      e.target.value = '';
      return;
    }
    $('playerCover').src = URL.createObjectURL(file);
    statusEl.textContent = 'Verified via Magic Bytes and applied locally.';
  }

  async function clearAllLocalData() {
    localStorage.clear();
    sessionStorage.clear();
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    renderLibrary();
    updateMemberUi();
    $('downloadStatusMsg').textContent = 'All local playlists, liked songs, history, and caches have been cleared.';
  }

  function registerSecureServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const isHttps = window.location.protocol === 'https:';
    const isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    if (!isHttps && !isLocal) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPwaPrompt = e;
    $('btnInstallPwa').classList.remove('hidden');
  });

  document.addEventListener('DOMContentLoaded', () => {
    $('btnDownloadApk').addEventListener('click', handleApkDownload);
    $('btnRefreshTrending').addEventListener('click', loadDailyTrending);
    $('searchForm').addEventListener('submit', handleSearch);
    $('spotifyForm').addEventListener('submit', handleSpotifyImport);
    $('btnPrevTrack').addEventListener('click', () => playStep(-1));
    $('btnNextTrack').addEventListener('click', () => playStep(1));
    $('audioEngine').addEventListener('ended', () => playStep(1));
    $('audioEngine').addEventListener('play', () => checkGuestCanPlay(true));
    $('coverUploadInput').addEventListener('change', handleCoverUpload);
    $('btnClearLocalData').addEventListener('click', clearAllLocalData);
    $('btnDeleteMyAccount').addEventListener('click', deleteMyAccount);

    $('btnTrialChip').addEventListener('click', () => openAuthModal());
    $('btnOpenSignupHero').addEventListener('click', () => openAuthModal());
    $('btnCloseAuthModal').addEventListener('click', closeAuthModal);
    $('googleCompleteForm').addEventListener('submit', handleGoogleCompleteSubmit);
    $('manualOtpRequestForm').addEventListener('submit', handleManualOtpRequest);
    $('manualOtpVerifyForm').addEventListener('submit', handleManualOtpVerify);

    $('btnToggleOtpFlow').addEventListener('click', () => {
      $('manualOtpRequestForm').classList.toggle('hidden');
    });

    $('btnInstallPwa').addEventListener('click', async () => {
      if (!deferredPwaPrompt) return;
      deferredPwaPrompt.prompt();
      await deferredPwaPrompt.userChoice;
      deferredPwaPrompt = null;
      $('btnInstallPwa').classList.add('hidden');
    });

    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeLibraryTab = btn.dataset.tab;
        renderLibrary();
      });
    });

    registerSecureServiceWorker();
    updateMemberUi();
    loadPublicConfig();
    loadDailyTrending();
    renderLibrary();
  });
})();
