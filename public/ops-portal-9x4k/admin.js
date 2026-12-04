'use strict';

(function () {
  const Sec = window.SandifySecurity;
  const API_BASE = 'https://sandify-api.sandip2312.workers.dev';

  let adminSessionToken = null;
  let currentAdmin = null;
  let pendingChallengeId = null;
  let cachedUsers = [];
  let sectionOrderState = [];
  let songsState = [];
  let catalogState = [];
  let dmcaState = [];
  let regionalState = [];
  let missingState = [];
  let activeRegFilter = 'all';
  let notifConfigState = { enabled: true, paused: false, defaultTime: '19:00', templates: [] };
  let adminUsersState = [];
  let activeModFilter = 'all';
  let activeCatFilter = 'all';
  let idleLockTimer = null;
  const ADMIN_IDLE_LOCK_MS = 15 * 60 * 1000;

  function resetAdminIdleLock() {
    if (idleLockTimer) clearTimeout(idleLockTimer);
    if (!adminSessionToken) return;
    idleLockTimer = setTimeout(() => {
      if (adminSessionToken) {
        logout();
        $('authStatus').textContent = 'Admin session auto-locked after 15 minutes of inactivity.';
      }
    }, ADMIN_IDLE_LOCK_MS);
  }

  const SENSITIVE_KEYS = new Set([
    'password', 'passwordhash', 'salt', 'pin', 'token', 'sessiontoken',
    'otp', 'apikey', 'clientsecret', 'secret', 'authorization'
  ]);

  const $ = (id) => document.getElementById(id);

  function setStatus(msg, type = '') {
    const el = $('dashStatus');
    el.textContent = Sec.cleanUserInputText(msg, 180);
    el.className = type ? `status-msg ${type}` : 'status-msg';
  }

  function formatDuration(totalSec) {
    const s = Math.max(0, Math.floor(Number(totalSec) || 0));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    if (hrs > 0) return `${hrs}h ${mins}m`;
    if (mins > 0) return `${mins}m`;
    return `${s}s`;
  }

  function hasRole(minRole) {
    if (!currentAdmin) return false;
    const rank = { analyst: 1, moderator: 2, super_admin: 3 };
    return (rank[currentAdmin.role] || 0) >= (rank[minRole] || 1);
  }

  function stripSensitiveFields(obj) {
    if (Array.isArray(obj)) return obj.map(stripSensitiveFields);
    if (obj && typeof obj === 'object') {
      const clean = {};
      for (const [k, v] of Object.entries(obj)) {
        if (SENSITIVE_KEYS.has(k.toLowerCase())) continue;
        clean[k] = stripSensitiveFields(v);
      }
      return clean;
    }
    return obj;
  }

  function applyRolePermissionsToUi() {
    if (!currentAdmin) return;
    $('admRoleBadge').textContent = String(currentAdmin.role || 'analyst').toUpperCase();
    $('admWhoAmI').textContent = `${currentAdmin.name || 'Admin'} (${currentAdmin.email || ''})`;

    document.querySelectorAll('.adm-tab-btn[data-minrole]').forEach((btn) => {
      const allowed = hasRole(btn.dataset.minrole);
      btn.classList.toggle('hidden', !allowed);
    });
    if ($('btnClearErrorLogs')) {
      $('btnClearErrorLogs').classList.toggle('hidden', !hasRole('super_admin'));
    }
  }

  function switchAdminTab(tabName) {
    document.querySelectorAll('.adm-tab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.admtab === tabName);
    });
    const map = {
      dashboard: 'admPanelDashboard',
      songs: 'admPanelSongs',
      catalog: 'admPanelCatalog',
      regional: 'admPanelRegional',
      notifications: 'admPanelNotifications',
      dmca: 'admPanelDmca',
      settings: 'admPanelSettings',
      users: 'admPanelUsers',
      logs: 'admPanelLogs'
    };
    Object.entries(map).forEach(([k, id]) => {
      const el = $(id);
      if (el) el.classList.toggle('hidden', k !== tabName);
    });
  }

  async function requestOtp(e) {
    e.preventDefault();
    const email = Sec.isValidEmail($('adminEmail').value);
    const pass = $('adminPassword').value;
    if (!pass) return;
    await Sec.locks.run('admin-step1', async () => {
      $('btnRequestOtp').disabled = true;
      $('authStatus').textContent = 'Verifying credentials...';
      try {
        const res = await fetch(`${API_BASE}/api/admin/request-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password: pass })
        });
        const data = await res.json();
        $('adminPassword').value = '';
        if (!res.ok || !data.challengeId) throw new Error(data.error || 'Authentication failed.');
        pendingChallengeId = data.challengeId;
        $('step1Form').classList.add('hidden');
        $('step2Form').classList.remove('hidden');
        $('authStatus').textContent = `6-digit OTP sent to registered admin email (valid 5 minutes).`;
      } catch (err) {
        $('authStatus').textContent = Sec.cleanUserInputText(err.message || 'Login error.', 140);
      } finally {
        $('btnRequestOtp').disabled = false;
      }
    });
  }

  async function verifyOtp(e) {
    e.preventDefault();
    const otp = Sec.cleanUserInputText($('adminOtp').value, 6);
    if (!/^[0-9]{6}$/.test(otp) || !pendingChallengeId) {
      $('authStatus').textContent = 'Enter a valid 6-digit numeric OTP.';
      return;
    }
    await Sec.locks.run('admin-step2', async () => {
      $('btnVerifyOtp').disabled = true;
      $('authStatus').textContent = 'Verifying OTP...';
      try {
        const res = await fetch(`${API_BASE}/api/admin/verify-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ challengeId: pendingChallengeId, otp })
        });
        const data = await res.json();
        $('adminOtp').value = '';
        if (!res.ok || !data.sessionToken) throw new Error(data.error || 'Invalid OTP.');
        adminSessionToken = data.sessionToken;
        currentAdmin = data.admin || { role: 'super_admin', name: 'Admin', email: '' };
        pendingChallengeId = null;
        $('loginCard').classList.add('hidden');
        $('dashboardCard').classList.remove('hidden');
        applyRolePermissionsToUi();
        switchAdminTab('dashboard');
        resetAdminIdleLock();
        await loadAdminData();
      } catch (err) {
        $('authStatus').textContent = Sec.cleanUserInputText(err.message || 'Invalid OTP.', 140);
      } finally {
        $('btnVerifyOtp').disabled = false;
      }
    });
  }

  function renderEmptyTableRow(tbody, colSpan, message) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = colSpan;
    td.textContent = message;
    tr.appendChild(td);
    tbody.appendChild(tr);
  }

  async function loadAdminData() {
    if (!adminSessionToken) return;
    const res = await fetch(`${API_BASE}/api/admin/overview`, {
      headers: { 'X-Admin-Token': adminSessionToken }
    });
    const data = await res.json();
    if (!res.ok) {
      setStatus(data.error || 'Session expired. Please sign in again.', 'error');
      return;
    }

    if (data.currentAdmin) {
      currentAdmin = data.currentAdmin;
      applyRolePermissionsToUi();
    }

    const cfg = data.config || {};
    const an = data.analytics || {};

    // Populate Real KPI Grid (strictly live database counts — zero fake stats!)
    $('admUsers').textContent = Number(an.totalUsers || cfg.totalUsers || 0).toLocaleString('en-IN');
    $('admDau').textContent = Number(an.dauToday || 0).toLocaleString('en-IN');
    $('admMau').textContent = Number(an.mau30d || 0).toLocaleString('en-IN');
    $('admDownloads').textContent = Number(cfg.totalDownloads || 0).toLocaleString('en-IN');
    $('admSongsApproved').textContent = Number(an.totalSongsApproved || 0).toLocaleString('en-IN');
    $('admSongsPending').textContent = Number(an.totalSongsPending || 0).toLocaleString('en-IN');
    $('admCuratedPlaylists').textContent = Number(an.totalCuratedPlaylists || 0).toLocaleString('en-IN');
    $('admListeningTime').textContent = formatDuration(an.totalListeningSeconds || 0);
    $('admFailedPlays').textContent = Number(an.failedPlaybackCount || 0).toLocaleString('en-IN');
    $('admAppErrors').textContent = Number(an.appErrorCount || 0).toLocaleString('en-IN');

    // Render API Health Grid
    renderApiHealthGrid(an.apiHealth || {});

    // Render Top Songs & Top Artists from real playback_events
    const topSB = $('topSongsBody');
    topSB.textContent = '';
    const topSongs = Array.isArray(an.topSongs) ? an.topSongs : [];
    if (!topSongs.length) {
      renderEmptyTableRow(topSB, 5, 'No playback telemetry recorded yet.');
    } else {
      topSongs.forEach((s, idx) => {
        const tr = document.createElement('tr');
        [String(idx + 1), s.title, s.artist, s.source_platform, String(s.plays)].forEach((v) => {
          const td = document.createElement('td');
          td.textContent = Sec.cleanUserInputText(v || '', 90);
          tr.appendChild(td);
        });
        topSB.appendChild(tr);
      });
    }

    const topAB = $('topArtistsBody');
    topAB.textContent = '';
    const topArtists = Array.isArray(an.topArtists) ? an.topArtists : [];
    if (!topArtists.length) {
      renderEmptyTableRow(topAB, 4, 'No artist playback telemetry recorded yet.');
    } else {
      topArtists.forEach((a, idx) => {
        const tr = document.createElement('tr');
        [String(idx + 1), a.artist, String(a.plays), formatDuration(a.total_sec)].forEach((v) => {
          const td = document.createElement('td');
          td.textContent = Sec.cleanUserInputText(v || '', 90);
          tr.appendChild(td);
        });
        topAB.appendChild(tr);
      });
    }

    // Render Recent APK Downloads
    const dlBody = $('downloadLogsBody');
    dlBody.textContent = '';
    const dlLogs = Array.isArray(data.downloadLogs) ? data.downloadLogs : [];
    if (!dlLogs.length) {
      renderEmptyTableRow(dlBody, 3, 'No APK downloads logged yet.');
    } else {
      dlLogs.forEach((d) => {
        const tr = document.createElement('tr');
        [d.timestamp, d.client, d.origin].forEach((val) => {
          const td = document.createElement('td');
          td.textContent = Sec.cleanUserInputText(val || '', 120);
          tr.appendChild(td);
        });
        dlBody.appendChild(tr);
      });
    }

    // Render Failed Playbacks, Error Logs, Audit Logs
    const fpBody = $('failedPlaybacksBody');
    fpBody.textContent = '';
    const fps = Array.isArray(an.failedPlaybacks) ? an.failedPlaybacks : [];
    if (!fps.length) {
      renderEmptyTableRow(fpBody, 5, 'Zero failed playback requests recorded.');
    } else {
      fps.forEach((f) => {
        const tr = document.createElement('tr');
        [f.created_at, f.title, f.artist, f.source_platform, f.user_type].forEach((val) => {
          const td = document.createElement('td');
          td.textContent = Sec.cleanUserInputText(val || '', 110);
          tr.appendChild(td);
        });
        fpBody.appendChild(tr);
      });
    }

    const errBody = $('errorLogsBody');
    errBody.textContent = '';
    const errs = Array.isArray(an.errorLogs) ? an.errorLogs : [];
    if (!errs.length) {
      renderEmptyTableRow(errBody, 4, 'No application errors logged.');
    } else {
      errs.forEach((er) => {
        const tr = document.createElement('tr');
        [er.created_at, er.source, er.code, er.message].forEach((val) => {
          const td = document.createElement('td');
          td.textContent = Sec.cleanUserInputText(val || '', 160);
          tr.appendChild(td);
        });
        errBody.appendChild(tr);
      });
    }

    const aBody = $('auditTableBody');
    aBody.textContent = '';
    const audits = Array.isArray(data.auditLogs) ? data.auditLogs : [];
    if (!audits.length) {
      renderEmptyTableRow(aBody, 4, 'No security audit logs yet.');
    } else {
      audits.forEach((log) => {
        const tr = document.createElement('tr');
        [log.timestamp, log.event, log.status, log.detail].forEach((val) => {
          const td = document.createElement('td');
          td.textContent = Sec.cleanUserInputText(val || '', 120);
          tr.appendChild(td);
        });
        aBody.appendChild(tr);
      });
    }

    // Moderator+ Modules: Songs, Catalog, DMCA
    if (hasRole('moderator')) {
      songsState = Array.isArray(data.songs) ? data.songs : [];
      catalogState = Array.isArray(data.managedCatalog) ? data.managedCatalog : [];
      dmcaState = Array.isArray(data.dmcaClaims) ? data.dmcaClaims : [];
      regionalState = Array.isArray(data.regionalCatalogue) ? data.regionalCatalogue : [];
      missingState = Array.isArray(data.missingQueries) ? data.missingQueries : [];
      if ($('regYtQuotaLine')) {
        const qUsed = Number(data.ytQuotaCallsToday) || 0;
        const qCap = Number(data.ytQuotaCapToday) || 85;
        $('regYtQuotaLine').textContent = `Manage verified regional songs (Official YouTube / Licensed only). Today's YouTube API search calls: ${qUsed}/${qCap} (12h KV cache active).`;
      }
      renderSongsManagerList();
      renderCatalogManagerList();
      renderRegionalCatalogueList();
      renderMissingSongsList();
      notifConfigState = (cfg.dailyNotifications && typeof cfg.dailyNotifications === 'object') ? JSON.parse(JSON.stringify(cfg.dailyNotifications)) : { enabled: true, paused: false, defaultTime: '19:00', templates: [] };
      renderNotificationsAdminModule(data.notificationStats || {});
      renderDmcaCardsList();
    }

    // Super Admin Modules: Settings, Users, Guest Devices, RBAC Roles
    if (hasRole('super_admin')) {
      $('cfgVersion').value = Sec.cleanUserInputText(cfg.appVersion || 'v6.0.0', 20);
      if ($('cfgVersionCode')) $('cfgVersionCode').value = String(cfg.apkVersionCode || 600);
      if ($('cfgApkUpdatePrompt')) $('cfgApkUpdatePrompt').checked = cfg.apkUpdatePromptEnabled !== false;
      if ($('cfgApkForceUpdate')) $('cfgApkForceUpdate').checked = Boolean(cfg.apkForceUpdate);
      $('cfgSize').value = Sec.cleanUserInputText(cfg.apkSize || '12 MB', 20);
      $('cfgApkUrl').value = Sec.safeUrl(cfg.apkDownloadUrl || '');
      $('cfgApkReleaseDate').value = Sec.cleanUserInputText(cfg.apkReleaseDate || '', 32);
      $('cfgApkMinAndroid').value = Sec.cleanUserInputText(cfg.apkMinAndroid || 'Android 7.0 (API 24)+', 40);
      $('cfgApkChangelog').value = Sec.cleanUserInputText(cfg.apkChangelog || '', 300);
      $('cfgApkSha256').value = Sec.cleanUserInputText(cfg.apkSha256 || '', 64);
      $('cfgNotice').value = Sec.cleanUserInputText(cfg.noticeText || '', 120);
      $('cfgAccent').value = Sec.safeHexColor(cfg.accentColor, '#1ed760');
      $('cfgManualDownloads').value = '';
      $('cfgShowApkStrip').checked = Boolean(cfg.showApkStrip);
      $('cfgShowCommunityShelf').checked = Boolean(cfg.showCommunityShelf);
      $('cfgShowSearchChips').checked = Boolean(cfg.showSearchChips);
      $('cfgShowAddSongInSearch').checked = Boolean(cfg.showAddSongInSearch);
      $('cfgShowSearchCount').checked = Boolean(cfg.showSearchCount);

      const promo = cfg.promoBanner || {};
      $('cfgPromoEnabled').checked = Boolean(promo.enabled);
      $('cfgPromoTitle').value = Sec.cleanUserInputText(promo.title || '', 80);
      $('cfgPromoSub').value = Sec.cleanUserInputText(promo.subtitle || '', 160);
      $('cfgPromoBtnText').value = Sec.cleanUserInputText(promo.buttonText || 'Open', 30);
      $('cfgPromoLink').value = Sec.safeUrl(promo.linkUrl || '');
      $('cfgPromoImg').value = Sec.safeUrl(promo.imageUrl || '');

      const soc = cfg.socialLinks || {};
      $('cfgYoutube').value = Sec.safeUrl(soc.youtube || '');
      $('cfgInstagram').value = Sec.safeUrl(soc.instagram || '');
      $('cfgWebsite').value = Sec.safeUrl(soc.website || '');
      $('cfgWebsiteLabel').value = Sec.cleanUserInputText(soc.websiteLabel || 'Label Cropper Tool', 50);

      sectionOrderState = Array.isArray(cfg.sectionOrder) ? cfg.sectionOrder.map((s) => ({ ...s })) : [];
      renderSectionOrderList();

      cachedUsers = Array.isArray(data.users) ? data.users : [];
      renderUsersTable(cachedUsers);

      adminUsersState = Array.isArray(data.adminUsers) ? data.adminUsers : [];
      renderAdminRolesList();

      const gBody = $('guestDevicesBody');
      gBody.textContent = '';
      const guests = Array.isArray(data.guestDevices) ? data.guestDevices : [];
      if (!guests.length) {
        renderEmptyTableRow(gBody, 5, 'No guest devices tracked yet.');
      } else {
        guests.forEach((g) => {
          const mins = Math.floor((Number(g.used_seconds) || 0) / 60);
          const secs = (Number(g.used_seconds) || 0) % 60;
          const tr = document.createElement('tr');
          [g.device_type, `${mins}m ${secs}s / 30m`, g.usage_date, g.updated_at].forEach((val) => {
            const td = document.createElement('td');
            td.textContent = Sec.cleanUserInputText(val || '', 120);
            tr.appendChild(td);
          });
          const tdAct = document.createElement('td');
          const rstBtn = document.createElement('button');
          rstBtn.type = 'button';
          rstBtn.className = 'adm-mini-btn';
          rstBtn.textContent = 'Reset 30m';
          rstBtn.addEventListener('click', () => resetGuestDevice(g.device_key));
          tdAct.appendChild(rstBtn);
          tr.appendChild(tdAct);
          gBody.appendChild(tr);
        });
      }
    }
  }

  function renderApiHealthGrid(health) {
    const host = $('apiHealthGrid');
    if (!host) return;
    host.textContent = '';
    const items = [
      ['Cloudflare D1', health.d1Database, 'Connected', 'Error'],
      ['YouTube Data API v3', health.youtubeApiV3, 'Configured', 'Secret Missing'],
      ['Spotify OAuth API', health.spotifyOAuth, 'Configured', 'Not Configured'],
      ['Google Sign-In', health.googleSignIn, 'Configured', 'Not Configured'],
      ['Jamendo Direct API', health.jamendoApi, 'Configured', 'Optional'],
      ['Resend MFA Email', health.resendMfaEmail, 'Configured', 'Secret Missing']
    ];
    items.forEach(([label, ok, okTxt, badTxt]) => {
      const box = document.createElement('div');
      box.className = 'stat-box';
      const l = document.createElement('div');
      l.className = 'stat-label';
      l.textContent = label;
      const v = document.createElement('div');
      v.className = ok ? 'adm-status-approved' : 'adm-status-pending';
      v.textContent = ok ? okTxt : badTxt;
      box.append(l, v);
      host.appendChild(box);
    });
  }

  function renderUsersTable(list) {
    const uBody = $('usersTableBody');
    uBody.textContent = '';
    if (!list.length) {
      renderEmptyTableRow(uBody, 6, 'No matching registered members.');
      return;
    }
    list.forEach((u) => {
      const tr = document.createElement('tr');
      [u.name, u.mobile, u.email, u.auth_provider, u.created_at].forEach((val) => {
        const td = document.createElement('td');
        td.textContent = Sec.cleanUserInputText(val || '', 120);
        tr.appendChild(td);
      });
      const tdAct = document.createElement('td');
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'adm-mini-btn del';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', () => deleteMemberByEmail(u.email));
      tdAct.appendChild(delBtn);
      tr.appendChild(tdAct);
      uBody.appendChild(tr);
    });
  }

  // --------------------------------------------------------------------------
  // SECTION / BANNER REORDERING
  // --------------------------------------------------------------------------
  function renderSectionOrderList() {
    const host = $('sectionOrderList');
    host.textContent = '';
    sectionOrderState.forEach((sec, idx) => {
      const row = document.createElement('div');
      row.className = 'adm-order-row';

      const left = document.createElement('div');
      left.className = 'adm-order-left';
      const lbl = document.createElement('strong');
      lbl.textContent = `${idx + 1}. ${sec.label}`;
      left.appendChild(lbl);

      const btns = document.createElement('div');
      btns.className = 'adm-order-btns';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'adm-mini-btn';
      upBtn.textContent = '\u2191 Up';
      upBtn.disabled = idx === 0;
      upBtn.addEventListener('click', () => {
        const tmp = sectionOrderState[idx - 1];
        sectionOrderState[idx - 1] = sectionOrderState[idx];
        sectionOrderState[idx] = tmp;
        renderSectionOrderList();
      });

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'adm-mini-btn';
      downBtn.textContent = '\u2193 Down';
      downBtn.disabled = idx === sectionOrderState.length - 1;
      downBtn.addEventListener('click', () => {
        const tmp = sectionOrderState[idx + 1];
        sectionOrderState[idx + 1] = sectionOrderState[idx];
        sectionOrderState[idx] = tmp;
        renderSectionOrderList();
      });

      const visBtn = document.createElement('button');
      visBtn.type = 'button';
      visBtn.className = sec.visible ? 'adm-mini-btn pin-on' : 'adm-mini-btn del';
      visBtn.textContent = sec.visible ? 'Visible' : 'Hidden';
      visBtn.addEventListener('click', () => {
        sec.visible = !sec.visible;
        renderSectionOrderList();
      });

      btns.append(upBtn, downBtn, visBtn);
      row.append(left, btns);
      host.appendChild(row);
    });
  }

  // --------------------------------------------------------------------------
  // SONG MODERATION & MANAGER (Modal Edit — clean modal editor)
  // --------------------------------------------------------------------------
  function renderSongsManagerList() {
    const host = $('admSongsList');
    host.textContent = '';
    const filtered = activeModFilter === 'all'
      ? songsState
      : songsState.filter((s) => (s.moderationStatus || 'approved') === activeModFilter);

    if (!filtered.length) {
      const p = document.createElement('p');
      p.className = 'status-msg';
      p.textContent = `No songs in "${activeModFilter}" filter.`;
      host.appendChild(p);
      return;
    }

    filtered.forEach((song) => {
      const realIdx = songsState.indexOf(song);
      const row = document.createElement('div');
      row.className = 'adm-order-row';

      const left = document.createElement('div');
      left.className = 'adm-order-left';
      const img = document.createElement('img');
      img.className = 'adm-order-thumb';
      img.src = Sec.safeUrl(song.cover || '') || '/icons/icon-192.png';
      img.alt = song.title;

      const meta = document.createElement('div');
      const t = document.createElement('div');
      t.className = 'sp-track-title';
      t.textContent = `${realIdx + 1}. ${song.title}`;
      const s = document.createElement('div');
      s.className = 'sp-track-artist';
      const modLabel = String(song.moderationStatus || 'approved').toUpperCase();
      const ownTxt = song.ownershipConfirmed ? ' • Ownership Confirmed' : '';
      s.textContent = `[${modLabel}] ${song.artist} • ${song.licenseType || song.sourcePlatform}${ownTxt} • by ${song.addedBy}`;
      meta.append(t, s);
      left.append(img, meta);

      const btns = document.createElement('div');
      btns.className = 'adm-order-btns';

      if (song.moderationStatus !== 'approved') {
        const appBtn = document.createElement('button');
        appBtn.type = 'button';
        appBtn.className = 'adm-mini-btn pin-on';
        appBtn.textContent = 'Approve';
        appBtn.addEventListener('click', () => setSongModeration(song, 'approved'));
        btns.appendChild(appBtn);
      }
      if (song.moderationStatus !== 'rejected') {
        const rejBtn = document.createElement('button');
        rejBtn.type = 'button';
        rejBtn.className = 'adm-mini-btn del';
        rejBtn.textContent = 'Reject';
        rejBtn.addEventListener('click', () => setSongModeration(song, 'rejected'));
        btns.appendChild(rejBtn);
      }

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'adm-mini-btn';
      upBtn.textContent = '\u2191';
      upBtn.disabled = realIdx <= 0;
      upBtn.addEventListener('click', () => {
        const tmp = songsState[realIdx - 1];
        songsState[realIdx - 1] = songsState[realIdx];
        songsState[realIdx] = tmp;
        renderSongsManagerList();
      });

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'adm-mini-btn';
      downBtn.textContent = '\u2193';
      downBtn.disabled = realIdx >= songsState.length - 1;
      downBtn.addEventListener('click', () => {
        const tmp = songsState[realIdx + 1];
        songsState[realIdx + 1] = songsState[realIdx];
        songsState[realIdx] = tmp;
        renderSongsManagerList();
      });

      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = song.isFeatured ? 'adm-mini-btn pin-on' : 'adm-mini-btn';
      pinBtn.textContent = song.isFeatured ? 'Pinned' : 'Pin Home';
      pinBtn.addEventListener('click', () => toggleSongPin(song));

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'adm-mini-btn';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', () => openEditSongModal(song));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'adm-mini-btn del';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', () => deleteSongById(song.id));

      btns.append(upBtn, downBtn, pinBtn, editBtn, delBtn);
      row.append(left, btns);
      host.appendChild(row);
    });
  }

  function openEditSongModal(song) {
    $('editSongId').value = song.id;
    $('editSongTitle').value = song.title || '';
    $('editSongArtist').value = song.artist || '';
    $('editSongCover').value = Sec.safeUrl(song.cover || '');
    $('admEditSongModal').classList.remove('hidden');
  }

  async function saveEditSongModal(e) {
    e.preventDefault();
    if (!adminSessionToken) return;
    const payload = {
      id: $('editSongId').value,
      title: $('editSongTitle').value.trim(),
      artist: $('editSongArtist').value.trim(),
      cover: $('editSongCover').value.trim()
    };
    const res = await fetch(`${API_BASE}/api/admin/songs/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (res.ok) {
      $('admEditSongModal').classList.add('hidden');
      setStatus(`Saved metadata for "${payload.title}".`, 'success');
      await loadAdminData();
    } else {
      setStatus(data.error || 'Could not update song.', 'error');
    }
  }

  // --------------------------------------------------------------------------
  // CATALOG MANAGER (Artists, Albums, Curated Playlists, Categories)
  // --------------------------------------------------------------------------
  function renderCatalogManagerList() {
    const host = $('admCatalogList');
    host.textContent = '';
    const filtered = activeCatFilter === 'all'
      ? catalogState
      : catalogState.filter((it) => it.item_type === activeCatFilter);

    if (!filtered.length) {
      const p = document.createElement('p');
      p.className = 'status-msg';
      p.textContent = 'No managed catalog items in this filter yet. Add one using the form above.';
      host.appendChild(p);
      return;
    }

    filtered.forEach((it) => {
      const row = document.createElement('div');
      row.className = 'adm-order-row';

      const left = document.createElement('div');
      left.className = 'adm-order-left';
      const img = document.createElement('img');
      img.className = 'adm-order-thumb';
      img.src = Sec.safeUrl(it.cover_url || '') || '/icons/icon-192.png';
      img.alt = it.name;
      const meta = document.createElement('div');
      const t = document.createElement('div');
      t.className = 'sp-track-title';
      t.textContent = `[${String(it.item_type || '').toUpperCase()}] ${it.name}`;
      const s = document.createElement('div');
      s.className = 'sp-track-artist';
      s.textContent = `${it.subtitle || 'No subtitle'} • Tag: ${it.tag} • Query: ${it.query_or_url} • Order: ${it.sort_order}`;
      meta.append(t, s);
      left.append(img, meta);

      const btns = document.createElement('div');
      btns.className = 'adm-order-btns';

      const visBtn = document.createElement('button');
      visBtn.type = 'button';
      visBtn.className = Number(it.is_visible) ? 'adm-mini-btn pin-on' : 'adm-mini-btn del';
      visBtn.textContent = Number(it.is_visible) ? 'Visible' : 'Hidden';
      visBtn.addEventListener('click', () => saveCatalogItemDirect({
        id: it.id, itemType: it.item_type, name: it.name, subtitle: it.subtitle,
        queryOrUrl: it.query_or_url, coverUrl: it.cover_url, tag: it.tag,
        sortOrder: it.sort_order, isVisible: !Number(it.is_visible)
      }));

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'adm-mini-btn';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', () => {
        $('catEditId').value = it.id;
        $('catItemType').value = it.item_type;
        $('catName').value = it.name;
        $('catSubtitle').value = it.subtitle || '';
        $('catTag').value = it.tag || 'hindi';
        $('catQuery').value = it.query_or_url || '';
        $('catCover').value = it.cover_url || '';
        $('catSortOrder').value = String(it.sort_order || 100);
        $('catVisible').checked = Boolean(Number(it.is_visible));
        $('catFormHeading').textContent = `Editing: ${it.name}`;
        $('btnCancelCatEdit').classList.remove('hidden');
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'adm-mini-btn del';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', () => deleteCatalogItem(it.id));

      btns.append(visBtn, editBtn, delBtn);
      row.append(left, btns);
      host.appendChild(row);
    });
  }

  function resetCatalogForm() {
    $('catEditId').value = '';
    $('catName').value = '';
    $('catSubtitle').value = '';
    $('catQuery').value = '';
    $('catCover').value = '';
    $('catSortOrder').value = '100';
    $('catVisible').checked = true;
    $('catFormHeading').textContent = 'Add Artist / Album / Curated Playlist / Category';
    $('btnCancelCatEdit').classList.add('hidden');
  }

  async function saveCatalogItemDirect(payload) {
    if (!adminSessionToken) return;
    const res = await fetch(`${API_BASE}/api/admin/catalog/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (res.ok) {
      resetCatalogForm();
      setStatus(`Catalog item "${payload.name}" saved live!`, 'success');
      await loadAdminData();
    } else {
      setStatus(data.error || 'Catalog save failed.', 'error');
    }
  }

  async function handleCatalogFormSubmit(e) {
    e.preventDefault();
    await saveCatalogItemDirect({
      id: $('catEditId').value.trim(),
      itemType: $('catItemType').value,
      name: $('catName').value.trim(),
      subtitle: $('catSubtitle').value.trim(),
      tag: $('catTag').value.trim() || 'hindi',
      queryOrUrl: $('catQuery').value.trim() || $('catName').value.trim(),
      coverUrl: $('catCover').value.trim(),
      sortOrder: Number($('catSortOrder').value) || 100,
      isVisible: $('catVisible').checked
    });
  }

  async function deleteCatalogItem(id) {
    if (!adminSessionToken) return;
    const res = await fetch(`${API_BASE}/api/admin/catalog/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ id })
    });
    if (res.ok) {
      setStatus('Catalog item deleted.', 'success');
      await loadAdminData();
    }
  }


  // --------------------------------------------------------------------------
  // REGIONAL MUSIC CATALOGUE MANAGER & MISSING SONGS REPORT (Phase 10)
  // --------------------------------------------------------------------------
  function resetRegionalForm() {
    $('regEditId').value = '';
    $('regTitle').value = '';
    $('regArtist').value = '';
    $('regAlbum').value = '';
    $('regMovie').value = '';
    $('regLabel').value = '';
    $('regOfficialUrl').value = '';
    $('regAudioUrl').value = '';
    $('regCoverUrl').value = '';
    $('regYear').value = '';
    $('regFeatured').checked = true;
    $('regFormHeading').textContent = 'Regional Music Catalogue Manager';
    $('btnCancelRegEdit').classList.add('hidden');
  }

  function renderRegionalCatalogueList() {
    const host = $('admRegionalList');
    if (!host) return;
    host.textContent = '';
    const filtered = activeRegFilter === 'all'
      ? regionalState
      : activeRegFilter === 'other'
      ? regionalState.filter((r) => !['marwadi', 'rajasthani', 'gujarati'].includes(String(r.language || '').toLowerCase()))
      : regionalState.filter((r) => String(r.language || '').toLowerCase() === activeRegFilter);

    if (!filtered.length) {
      const p = document.createElement('p');
      p.className = 'status-msg';
      p.textContent = 'No regional catalogue entries in this filter yet.';
      host.appendChild(p);
      return;
    }

    filtered.forEach((r) => {
      const row = document.createElement('div');
      row.className = 'adm-order-row';

      const left = document.createElement('div');
      left.className = 'adm-order-left';
      const img = document.createElement('img');
      img.className = 'adm-order-thumb';
      img.src = Sec.safeUrl(r.cover_url || '') || '/icons/icon-192.png';
      img.alt = r.title;
      const meta = document.createElement('div');
      const t = document.createElement('div');
      t.className = 'sp-track-title';
      t.textContent = `[${String(r.language || '').toUpperCase()} / ${r.region}] ${r.title}`;
      const s = document.createElement('div');
      s.className = 'sp-track-artist';
      s.textContent = `${r.artist} • ${r.category} • ${r.source_type} • Status: ${String(r.verification_status || 'verified').toUpperCase()}${r.label ? ' • ' + r.label : ''}`;
      meta.append(t, s);
      left.append(img, meta);

      const btns = document.createElement('div');
      btns.className = 'adm-order-btns';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'adm-mini-btn';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', () => {
        $('regEditId').value = r.id;
        $('regTitle').value = r.title || '';
        $('regArtist').value = r.artist || '';
        $('regLanguage').value = r.language || 'marwadi';
        $('regRegion').value = r.region || 'Rajasthan';
        $('regCategory').value = r.category || 'Folk';
        $('regAlbum').value = r.album || '';
        $('regMovie').value = r.movie || '';
        $('regLabel').value = r.label || '';
        $('regSourceType').value = r.source_type || 'youtube_official';
        $('regVerification').value = r.verification_status || 'verified';
        $('regYear').value = r.release_year ? String(r.release_year) : '';
        $('regOfficialUrl').value = r.official_url || '';
        $('regAudioUrl').value = r.audio_url || '';
        $('regCoverUrl').value = r.cover_url || '';
        $('regFeatured').checked = Boolean(Number(r.is_featured));
        $('regFormHeading').textContent = `Editing Regional Track: ${r.title}`;
        $('btnCancelRegEdit').classList.remove('hidden');
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'adm-mini-btn del';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async () => {
        if (!window.confirm(`Delete regional track "${r.title}"?`)) return;
        const res = await fetch(`${API_BASE}/api/admin/regional/delete`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
          body: JSON.stringify({ id: r.id })
        });
        if (res.ok) { setStatus('Regional track deleted.', 'success'); await loadAdminData(); }
      });

      btns.append(editBtn, delBtn);
      row.append(left, btns);
      host.appendChild(row);
    });
  }

  async function handleRegionalFormSubmit(e) {
    e.preventDefault();
    if (!adminSessionToken) return;
    await Sec.locks.run('adm-reg-save', async () => {
      $('btnSaveRegional').disabled = true;
      try {
        const res = await fetch(`${API_BASE}/api/admin/regional/save`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
          body: JSON.stringify({
            id: $('regEditId').value.trim(),
            title: $('regTitle').value.trim(),
            artist: $('regArtist').value.trim(),
            language: $('regLanguage').value,
            region: $('regRegion').value,
            category: $('regCategory').value.trim() || 'Folk',
            album: $('regAlbum').value.trim(),
            movie: $('regMovie').value.trim(),
            label: $('regLabel').value.trim(),
            sourceType: $('regSourceType').value,
            verificationStatus: $('regVerification').value,
            releaseYear: Number($('regYear').value) || 0,
            officialUrl: $('regOfficialUrl').value.trim(),
            audioUrl: $('regAudioUrl').value.trim(),
            coverUrl: $('regCoverUrl').value.trim(),
            isFeatured: $('regFeatured').checked
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not save regional track.');
        resetRegionalForm();
        setStatus('Regional track saved live on Sandify!', 'success');
        await loadAdminData();
      } catch (err) {
        setStatus(err.message || 'Save failed.', 'error');
      } finally {
        $('btnSaveRegional').disabled = false;
      }
    });
  }

  function renderMissingSongsList() {
    const host = $('admMissingList');
    if (!host) return;
    host.textContent = '';
    if (!missingState.length) {
      const p = document.createElement('p');
      p.className = 'status-msg';
      p.textContent = 'No missing song searches logged yet.';
      host.appendChild(p);
      return;
    }

    missingState.forEach((m) => {
      const row = document.createElement('div');
      row.className = 'adm-order-row';

      const left = document.createElement('div');
      left.className = 'adm-order-left';
      const meta = document.createElement('div');
      const t = document.createElement('div');
      t.className = 'sp-track-title';
      t.textContent = `"${m.sample_query}" — ${m.hit_count} search(es)`;
      const s = document.createElement('div');
      s.className = 'sp-track-artist';
      s.textContent = `Lang: ${m.detected_language || 'unknown'} • Region: ${m.detected_region || 'unknown'} • Status: ${String(m.status || 'open').toUpperCase()} • Last: ${m.last_seen_at}`;
      meta.append(t, s);
      left.appendChild(meta);

      const btns = document.createElement('div');
      btns.className = 'adm-order-btns';

      const prefillBtn = document.createElement('button');
      prefillBtn.type = 'button';
      prefillBtn.className = 'adm-mini-btn pin-on';
      prefillBtn.textContent = '+ Add Track';
      prefillBtn.addEventListener('click', () => {
        resetRegionalForm();
        $('regTitle').value = m.sample_query || '';
        if (m.detected_language && $('regLanguage').querySelector(`option[value="${m.detected_language}"]`)) {
          $('regLanguage').value = m.detected_language;
        }
        if (m.detected_region && $('regRegion').querySelector(`option[value="${m.detected_region}"]`)) {
          $('regRegion').value = m.detected_region;
        }
        $('regTitle').focus();
      });

      const resBtn = document.createElement('button');
      resBtn.type = 'button';
      resBtn.className = 'adm-mini-btn';
      resBtn.textContent = 'Resolved';
      resBtn.addEventListener('click', () => updateMissingQuery(m.query_norm, 'resolved'));

      const rtsBtn = document.createElement('button');
      rtsBtn.type = 'button';
      rtsBtn.className = 'adm-mini-btn';
      rtsBtn.textContent = 'No Free Rights';
      rtsBtn.addEventListener('click', () => updateMissingQuery(m.query_norm, 'rights_unavailable'));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'adm-mini-btn del';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', async () => {
        const res = await fetch(`${API_BASE}/api/admin/missing/delete`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
          body: JSON.stringify({ queryNorm: m.query_norm })
        });
        if (res.ok) { setStatus('Removed missing query entry.', 'success'); await loadAdminData(); }
      });

      btns.append(prefillBtn, resBtn, rtsBtn, delBtn);
      row.append(left, btns);
      host.appendChild(row);
    });
  }

  async function updateMissingQuery(queryNorm, status) {
    if (!adminSessionToken) return;
    const res = await fetch(`${API_BASE}/api/admin/missing/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ queryNorm, status })
    });
    if (res.ok) {
      setStatus(`Marked "${queryNorm}" as ${status}.`, 'success');
      await loadAdminData();
    }
  }


  // --------------------------------------------------------------------------
  // DAILY AUTOMATIC NOTIFICATION MANAGEMENT (Phase 11 — Zero Fake Stats!)
  // --------------------------------------------------------------------------
  function renderNotificationsAdminModule(stats) {
    const st = stats || {};
    const slots = st.bySlot || {};
    const modes = st.byMode || {};
    if ($('admNotifOptIn')) $('admNotifOptIn').textContent = String(Number(st.optedInCount) || 0);
    if ($('admNotifOptOut')) $('admNotifOptOut').textContent = String(Number(st.optedOutCount) || 0);
    if ($('admNotifEvening')) $('admNotifEvening').textContent = String(Number(slots.evening) || 0);
    if ($('admNotifMorning')) $('admNotifMorning').textContent = String(Number(slots.morning) || 0);
    if ($('admNotifOtherSlots')) $('admNotifOtherSlots').textContent = String((Number(slots.afternoon) || 0) + (Number(slots.custom) || 0));
    if ($('admNotifModeBreakdown')) {
      const langsTxt = Array.isArray(st.topLanguages) && st.topLanguages.length
        ? ' • Top Opt-In Languages: ' + st.topLanguages.map((x) => `${x.lang} (${x.count})`).join(', ')
        : '';
      $('admNotifModeBreakdown').textContent = `Client modes (opted-in): Native APK: ${Number(modes.native_apk) || 0} • Existing APK (OTA): ${Number(modes.legacy_apk) || 0} • Web/PWA: ${Number(modes.web) || 0}${langsTxt}`;
    }

    if ($('admNotifEnabled')) $('admNotifEnabled').checked = notifConfigState.enabled !== false;
    if ($('admNotifPaused')) $('admNotifPaused').checked = Boolean(notifConfigState.paused);
    if ($('admNotifStatusBadge')) {
      $('admNotifStatusBadge').textContent = notifConfigState.enabled === false ? 'DISABLED' : (notifConfigState.paused ? 'PAUSED' : 'ACTIVE');
    }

    const listHost = $('admNotifTemplatesList');
    if (listHost) {
      listHost.textContent = '';
      const tpls = Array.isArray(notifConfigState.templates) ? notifConfigState.templates : [];
      if (!tpls.length) {
        const p = document.createElement('p');
        p.className = 'status-msg';
        p.textContent = 'No templates configured.';
        listHost.appendChild(p);
      } else {
        tpls.forEach((t, idx) => {
          const row = document.createElement('div');
          row.className = 'adm-order-row';
          const left = document.createElement('div');
          left.className = 'adm-order-left';
          const meta = document.createElement('div');
          const titleEl = document.createElement('div');
          titleEl.className = 'sp-track-title';
          titleEl.textContent = `[${String(t.category || '').toUpperCase()} • ${String(t.tone || '').toUpperCase()}] ${t.title}`;
          const subEl = document.createElement('div');
          subEl.className = 'sp-track-artist';
          subEl.textContent = `${t.body} (Target: ${t.target || 'home'})`;
          meta.append(titleEl, subEl);
          left.appendChild(meta);

          const btns = document.createElement('div');
          btns.className = 'adm-order-btns';

          const togBtn = document.createElement('button');
          togBtn.type = 'button';
          togBtn.className = t.enabled !== false ? 'adm-mini-btn pin-on' : 'adm-mini-btn del';
          togBtn.textContent = t.enabled !== false ? 'Active' : 'Disabled';
          togBtn.addEventListener('click', () => {
            t.enabled = t.enabled === false;
            renderNotificationsAdminModule(stats);
          });

          const editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'adm-mini-btn';
          editBtn.textContent = 'Edit';
          editBtn.addEventListener('click', () => {
            $('ntEditIdx').value = String(idx);
            $('ntCategory').value = t.category || 'discovery';
            $('ntTone').value = t.tone || 'mood';
            $('ntTarget').value = t.target || 'home';
            $('ntTitle').value = t.title || '';
            $('ntBody').value = t.body || '';
            $('admNotifFormTitle').textContent = `Editing Template #${idx + 1}`;
            $('btnCancelNotifTpl').classList.remove('hidden');
          });

          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'adm-mini-btn del';
          delBtn.textContent = 'Delete';
          delBtn.addEventListener('click', () => {
            notifConfigState.templates.splice(idx, 1);
            renderNotificationsAdminModule(stats);
          });

          btns.append(togBtn, editBtn, delBtn);
          row.append(left, btns);
          listHost.appendChild(row);
        });
      }
    }

    // Upcoming 7-day non-repeating rotation preview
    const prevHost = $('admNotifSchedulePreview');
    if (prevHost) {
      prevHost.textContent = '';
      const activeTpls = (notifConfigState.templates || []).filter((t) => t.enabled !== false);
      if (!activeTpls.length) {
        const p = document.createElement('p');
        p.className = 'status-msg';
        p.textContent = 'Enable at least 1 template to preview upcoming 7-day rotation.';
        prevHost.appendChild(p);
      } else {
        const now = new Date();
        for (let d = 0; d < 7; d++) {
          const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d);
          const tpl = activeTpls[d % activeTpls.length];
          const row = document.createElement('div');
          row.className = 'adm-order-row';
          const lbl = document.createElement('div');
          lbl.textContent = `Day ${d + 1} (${dt.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}): ${tpl.title} — ${tpl.body}`;
          row.appendChild(lbl);
          prevHost.appendChild(row);
        }
      }
    }
  }

  function resetNotifTplForm() {
    $('ntEditIdx').value = '-1';
    $('ntTitle').value = '';
    $('ntBody').value = '';
    $('ntTarget').value = 'home';
    $('admNotifFormTitle').textContent = 'Add / Edit Daily Notification Template';
    $('btnCancelNotifTpl').classList.add('hidden');
  }

  function handleNotifTplFormSubmit(e) {
    e.preventDefault();
    const entry = {
      id: `nt_${Date.now()}`,
      category: $('ntCategory').value,
      tone: $('ntTone').value,
      target: $('ntTarget').value.trim() || 'home',
      title: $('ntTitle').value.trim(),
      body: $('ntBody').value.trim(),
      enabled: true
    };
    if (!entry.title || !entry.body) return;
    if (!Array.isArray(notifConfigState.templates)) notifConfigState.templates = [];
    const idx = Number($('ntEditIdx').value);
    if (idx >= 0 && idx < notifConfigState.templates.length) {
      entry.id = notifConfigState.templates[idx].id || entry.id;
      notifConfigState.templates[idx] = entry;
    } else {
      notifConfigState.templates.unshift(entry);
    }
    resetNotifTplForm();
    renderNotificationsAdminModule({});
    setStatus('Template updated locally — click "Save Notification Settings & Templates" to publish live!', 'success');
  }

  async function saveNotifSettingsLive() {
    if (!adminSessionToken) return;
    await Sec.locks.run('adm-notif-save', async () => {
      $('btnSaveNotifSettings').disabled = true;
      try {
        const res = await fetch(`${API_BASE}/api/admin/notifications/save`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
          body: JSON.stringify({
            enabled: $('admNotifEnabled').checked,
            paused: $('admNotifPaused').checked,
            defaultTime: '19:00',
            templates: notifConfigState.templates
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to save notification settings.');
        setStatus('Daily Notification settings & templates are now LIVE!', 'success');
        await loadAdminData();
      } catch (err) {
        setStatus(err.message || 'Save failed.', 'error');
      } finally {
        $('btnSaveNotifSettings').disabled = false;
      }
    });
  }

  async function sendAdminBrowserTestNotification() {
    const activeTpls = (notifConfigState.templates || []).filter((t) => t.enabled !== false);
    const sample = activeTpls[0] || { title: 'SANDIFY – Your Daily Music', body: 'Test notification from SANDIFY Admin Control Center.' };
    if (!('Notification' in window)) {
      setStatus('This browser does not support desktop Web Notifications.', 'error');
      return;
    }
    let perm = Notification.permission;
    if (perm === 'default') perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      setStatus('Notification permission denied in this browser.', 'error');
      return;
    }
    new Notification(sample.title, { body: sample.body, icon: '/icons/icon-192.png' });
    setStatus('Test notification delivered to this browser!', 'success');
  }

  // --------------------------------------------------------------------------
  // DMCA / COPYRIGHT WORKFLOW (Full Details + Admin Resolution Notes)
  // --------------------------------------------------------------------------
  function renderDmcaCardsList() {
    const host = $('dmcaCardsList');
    host.textContent = '';
    if (!dmcaState.length) {
      const p = document.createElement('p');
      p.className = 'status-msg';
      p.textContent = 'No copyright/DMCA takedown claims recorded.';
      host.appendChild(p);
      return;
    }

    dmcaState.forEach((cl) => {
      const card = document.createElement('div');
      card.className = 'sp-panel-card stack';

      const head = document.createElement('div');
      head.className = 'sp-section-head';
      const title = document.createElement('strong');
      title.textContent = `${cl.id} — ${cl.song_title || cl.target_url}`;
      const badge = document.createElement('span');
      const stLower = String(cl.status || 'open').toLowerCase();
      badge.className = stLower === 'removed' ? 'adm-status-approved' : stLower === 'open' ? 'adm-status-pending' : 'sp-shelf-tag';
      badge.textContent = stLower.toUpperCase();
      head.append(title, badge);

      const meta = document.createElement('div');
      meta.className = 'sp-track-artist';
      meta.textContent = `Claimant: ${cl.claimant_name} (${cl.claimant_email}) • Target: ${cl.target_url} • Submitted: ${cl.created_at}`;

      const desc = document.createElement('p');
      desc.className = 'sp-release-text';
      desc.textContent = cl.work_description || '';

      const noteRow = document.createElement('div');
      noteRow.className = 'sp-form-row';
      const noteInput = document.createElement('input');
      noteInput.type = 'text';
      noteInput.className = 'input';
      noteInput.maxLength = 250;
      noteInput.placeholder = 'Admin resolution note (e.g. Track removed from D1 on YYYY-MM-DD)';
      noteInput.value = cl.admin_note || '';
      noteRow.appendChild(noteInput);

      const actRow = document.createElement('div');
      actRow.className = 'adm-order-btns';
      ['reviewing', 'removed', 'dismissed'].forEach((st) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = st === 'removed' ? 'adm-mini-btn del' : st === 'reviewing' ? 'adm-mini-btn pin-on' : 'adm-mini-btn';
        b.textContent = `Mark ${st}`;
        b.addEventListener('click', () => updateDmcaStatus(cl.id, st, noteInput.value.trim()));
        actRow.appendChild(b);
      });

      card.append(head, meta, desc, noteRow, actRow);
      host.appendChild(card);
    });
  }

  // --------------------------------------------------------------------------
  // RBAC ADMIN ROLE MANAGEMENT (super_admin ONLY)
  // --------------------------------------------------------------------------
  function renderAdminRolesList() {
    const host = $('admRolesList');
    if (!host) return;
    host.textContent = '';
    if (!adminUsersState.length) {
      const p = document.createElement('p');
      p.className = 'status-msg';
      p.textContent = 'Only Primary Root Super Admin is active. Add Moderator or Analyst accounts above as needed.';
      host.appendChild(p);
      return;
    }

    adminUsersState.forEach((au) => {
      const row = document.createElement('div');
      row.className = 'adm-order-row';

      const left = document.createElement('div');
      left.className = 'adm-order-left';
      const meta = document.createElement('div');
      const t = document.createElement('div');
      t.className = 'sp-track-title';
      t.textContent = `${au.name} (${au.email})`;
      const s = document.createElement('div');
      s.className = 'sp-track-artist';
      s.textContent = `Role: ${String(au.role).toUpperCase()} • Status: ${Number(au.is_active) ? 'ACTIVE' : 'DISABLED'} • Added: ${au.created_at}`;
      meta.append(t, s);
      left.appendChild(meta);

      const btns = document.createElement('div');
      btns.className = 'adm-order-btns';

      const togBtn = document.createElement('button');
      togBtn.type = 'button';
      togBtn.className = Number(au.is_active) ? 'adm-mini-btn pin-on' : 'adm-mini-btn';
      togBtn.textContent = Number(au.is_active) ? 'Disable' : 'Enable';
      togBtn.addEventListener('click', async () => {
        const res = await fetch(`${API_BASE}/api/admin/roles/toggle`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
          body: JSON.stringify({ id: au.id, isActive: !Number(au.is_active) })
        });
        if (res.ok) { setStatus(`Updated status for ${au.email}.`, 'success'); await loadAdminData(); }
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'adm-mini-btn del';
      delBtn.textContent = 'Remove';
      delBtn.addEventListener('click', async () => {
        if (!window.confirm(`Remove admin account ${au.email}?`)) return;
        const res = await fetch(`${API_BASE}/api/admin/roles/delete`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
          body: JSON.stringify({ id: au.id })
        });
        if (res.ok) { setStatus(`Removed admin ${au.email}.`, 'success'); await loadAdminData(); }
      });

      btns.append(togBtn, delBtn);
      row.append(left, btns);
      host.appendChild(row);
    });
  }

  async function handleAddAdminRole(e) {
    e.preventDefault();
    if (!adminSessionToken) return;
    await Sec.locks.run('adm-role-create', async () => {
      $('btnAddAdminRole').disabled = true;
      try {
        const res = await fetch(`${API_BASE}/api/admin/roles/create`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
          body: JSON.stringify({
            name: $('roleNameInput').value.trim(),
            email: $('roleEmailInput').value.trim(),
            role: $('roleTypeSelect').value,
            password: $('rolePassInput').value
          })
        });
        const data = await res.json();
        $('rolePassInput').value = '';
        if (!res.ok) throw new Error(data.error || 'Could not create admin account.');
        $('roleNameInput').value = '';
        $('roleEmailInput').value = '';
        setStatus('Admin role account created with PBKDF2-100k + MFA!', 'success');
        await loadAdminData();
      } catch (err) {
        setStatus(err.message || 'Role creation failed.', 'error');
      } finally {
        $('btnAddAdminRole').disabled = false;
      }
    });
  }

  // --------------------------------------------------------------------------
  // SHARED API ACTIONS
  // --------------------------------------------------------------------------
  async function saveSongOrder() {
    if (!adminSessionToken || !songsState.length) return;
    await Sec.locks.run('adm-reorder', async () => {
      setStatus('Saving song arrangement...');
      const res = await fetch(`${API_BASE}/api/admin/songs/reorder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
        body: JSON.stringify({ orderedIds: songsState.map((s) => s.id) })
      });
      const data = await res.json();
      setStatus(res.ok ? 'Song order saved live!' : (data.error || 'Reorder failed.'), res.ok ? 'success' : 'error');
      if (res.ok) await loadAdminData();
    });
  }

  async function setSongModeration(song, status) {
    if (!adminSessionToken) return;
    const res = await fetch(`${API_BASE}/api/admin/songs/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ id: song.id, moderationStatus: status })
    });
    if (res.ok) {
      setStatus(`Song "${song.title}" marked as ${status.toUpperCase()}.`, 'success');
      await loadAdminData();
    }
  }

  async function updateDmcaStatus(id, status, adminNote = '') {
    if (!adminSessionToken) return;
    const res = await fetch(`${API_BASE}/api/admin/dmca/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ id, status, adminNote })
    });
    if (res.ok) {
      setStatus(`DMCA claim ${id} updated to ${status.toUpperCase()}.`, 'success');
      await loadAdminData();
    }
  }

  async function toggleSongPin(song) {
    if (!adminSessionToken) return;
    const res = await fetch(`${API_BASE}/api/admin/songs/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ id: song.id, isFeatured: !song.isFeatured })
    });
    if (res.ok) {
      setStatus(`Updated pin status for "${song.title}".`, 'success');
      await loadAdminData();
    }
  }

  async function deleteSongById(id) {
    if (!adminSessionToken) return;
    const res = await fetch(`${API_BASE}/api/admin/songs/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ id })
    });
    if (res.ok) {
      setStatus('Song deleted.', 'success');
      await loadAdminData();
    }
  }

  async function handleAdminAddSong(e) {
    e.preventDefault();
    if (!adminSessionToken) return;
    await Sec.locks.run('adm-add-song', async () => {
      $('btnAdmAddSong').disabled = true;
      setStatus('Adding verified song...');
      try {
        const res = await fetch(`${API_BASE}/api/admin/songs/add`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
          body: JSON.stringify({
            url: $('admSongUrl').value.trim(),
            title: $('admSongTitle').value.trim(),
            artist: $('admSongArtist').value.trim(),
            isFeatured: $('admSongFeatured').checked
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not add song.');
        $('admSongUrl').value = '';
        $('admSongTitle').value = '';
        $('admSongArtist').value = '';
        setStatus('Song published live!', 'success');
        await loadAdminData();
      } catch (err) {
        setStatus(err.message || 'Add song error.', 'error');
      } finally {
        $('btnAdmAddSong').disabled = false;
      }
    });
  }

  async function handleAdminQuickSearch(e) {
    e.preventDefault();
    const q = Sec.cleanUserInputText($('admQuickSearchInput').value, 80);
    if (!q) return;
    const host = $('admQuickSearchResults');
    host.textContent = '';
    setStatus(`Searching "${q}"...`);
    try {
      const res = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(q)}&limit=8`);
      const data = await res.json();
      const list = Array.isArray(data.tracks) ? data.tracks : [];
      list.forEach((tr) => {
        const row = document.createElement('div');
        row.className = 'adm-order-row';
        const left = document.createElement('div');
        left.className = 'adm-order-left';
        const img = document.createElement('img');
        img.className = 'adm-order-thumb';
        img.src = Sec.safeUrl(tr.cover || '') || '/icons/icon-192.png';
        img.alt = tr.title;
        const meta = document.createElement('div');
        const t = document.createElement('div');
        t.className = 'sp-track-title';
        t.textContent = tr.title;
        const s = document.createElement('div');
        s.className = 'sp-track-artist';
        s.textContent = tr.artist;
        meta.append(t, s);
        left.append(img, meta);

        const pinBtn = document.createElement('button');
        pinBtn.type = 'button';
        pinBtn.className = 'btn btn-primary';
        pinBtn.textContent = '+ Pin to Home';
        pinBtn.addEventListener('click', async () => {
          const addRes = await fetch(`${API_BASE}/api/admin/songs/add`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
            body: JSON.stringify({
              directTrack: true,
              title: tr.title,
              artist: tr.artist,
              cover: tr.cover,
              audioUrl: tr.audioUrl,
              youtubeId: tr.youtubeId || '',
              isFeatured: true
            })
          });
          if (addRes.ok) {
            setStatus(`Pinned "${tr.title}" to Home Featured Picks!`, 'success');
            await loadAdminData();
          }
        });
        row.append(left, pinBtn);
        host.appendChild(row);
      });
      setStatus(list.length ? `Found ${list.length} songs.` : 'No songs found.');
    } catch {
      setStatus('Search failed.', 'error');
    }
  }

  async function saveConfig(e) {
    e.preventDefault();
    if (!adminSessionToken) return;
    const payload = {
      appVersion: Sec.cleanUserInputText($('cfgVersion').value, 20),
      apkVersionCode: Number($('cfgVersionCode') ? $('cfgVersionCode').value : 600) || 600,
      apkUpdatePromptEnabled: $('cfgApkUpdatePrompt') ? $('cfgApkUpdatePrompt').checked : true,
      apkForceUpdate: $('cfgApkForceUpdate') ? $('cfgApkForceUpdate').checked : false,
      apkSize: Sec.cleanUserInputText($('cfgSize').value, 20),
      apkDownloadUrl: Sec.safeUrl($('cfgApkUrl').value),
      apkReleaseDate: Sec.cleanUserInputText($('cfgApkReleaseDate').value, 32),
      apkMinAndroid: Sec.cleanUserInputText($('cfgApkMinAndroid').value, 40),
      apkChangelog: Sec.cleanUserInputText($('cfgApkChangelog').value, 300),
      apkSha256: $('cfgApkSha256').value.trim(),
      noticeText: Sec.cleanUserInputText($('cfgNotice').value, 120),
      accentColor: Sec.safeHexColor($('cfgAccent').value, '#1ed760'),
      showApkStrip: $('cfgShowApkStrip').checked,
      showCommunityShelf: $('cfgShowCommunityShelf').checked,
      showSearchChips: $('cfgShowSearchChips').checked,
      showAddSongInSearch: $('cfgShowAddSongInSearch').checked,
      showSearchCount: $('cfgShowSearchCount').checked,
      manualDownloads: $('cfgManualDownloads').value.trim(),
      promoBanner: {
        enabled: $('cfgPromoEnabled').checked,
        title: Sec.cleanUserInputText($('cfgPromoTitle').value, 80),
        subtitle: Sec.cleanUserInputText($('cfgPromoSub').value, 160),
        buttonText: Sec.cleanUserInputText($('cfgPromoBtnText').value, 30),
        linkUrl: Sec.safeUrl($('cfgPromoLink').value),
        imageUrl: Sec.safeUrl($('cfgPromoImg').value)
      },
      sectionOrder: sectionOrderState.map((s) => {
        if (s.id === 'apk_strip') return { ...s, visible: $('cfgShowApkStrip').checked };
        if (s.id === 'community_songs') return { ...s, visible: $('cfgShowCommunityShelf').checked };
        return s;
      }),
      socialLinks: {
        youtube: Sec.safeUrl($('cfgYoutube').value),
        instagram: Sec.safeUrl($('cfgInstagram').value),
        website: Sec.safeUrl($('cfgWebsite').value),
        websiteLabel: Sec.cleanUserInputText($('cfgWebsiteLabel').value, 50)
      }
    };
    if (!payload.apkDownloadUrl) {
      setStatus('APK Download URL must be a valid HTTPS link.', 'error');
      return;
    }

    await Sec.locks.run('admin-save', async () => {
      const res = await fetch(`${API_BASE}/api/admin/update-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      setStatus(
        res.ok ? 'All APK release, layout, banner & social settings are now LIVE!' : (data.error || 'Update failed.'),
        res.ok ? 'success' : 'error'
      );
      if (res.ok) await loadAdminData();
    });
  }

  async function deleteMemberByEmail(email) {
    if (!adminSessionToken || !window.confirm(`Delete member ${email}? This anonymizes their submissions per DPDP Act.`)) return;
    const res = await fetch(`${API_BASE}/api/admin/users/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ email })
    });
    if (res.ok) { setStatus(`Deleted user ${email}.`, 'success'); await loadAdminData(); }
  }

  async function resetGuestDevice(deviceKey) {
    if (!adminSessionToken) return;
    const res = await fetch(`${API_BASE}/api/admin/guests/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ deviceKey })
    });
    if (res.ok) { setStatus('Guest 30-minute timer reset successfully.', 'success'); await loadAdminData(); }
  }

  async function clearErrorLogs() {
    if (!adminSessionToken || !window.confirm('Clear all application error logs from D1?')) return;
    const res = await fetch(`${API_BASE}/api/admin/errors/clear`, {
      method: 'POST',
      headers: { 'X-Admin-Token': adminSessionToken }
    });
    if (res.ok) { setStatus('Error logs cleared.', 'success'); await loadAdminData(); }
  }

  async function exportUsersCsv() {
    if (!adminSessionToken) return;
    const res = await fetch(`${API_BASE}/api/admin/users-all`, { headers: { 'X-Admin-Token': adminSessionToken } });
    const data = await res.json();
    const rows = Array.isArray(data.users) ? data.users : cachedUsers;
    const header = ['Name', 'Mobile', 'Email', 'Auth_Method', 'Plan', 'Joined_UTC'];
    const csvLines = [header.join(',')];
    rows.forEach((u) => {
      csvLines.push([
        Sec.sanitizeCsvCell(u.name), Sec.sanitizeCsvCell(u.mobile), Sec.sanitizeCsvCell(u.email),
        Sec.sanitizeCsvCell(u.auth_provider), Sec.sanitizeCsvCell(u.plan), Sec.sanitizeCsvCell(u.created_at)
      ].join(','));
    });
    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sandify-users-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus(`Exported ${rows.length} members to CSV.`, 'success');
  }

  async function exportSanitizedBackup() {
    if (!adminSessionToken) return;
    const res = await fetch(`${API_BASE}/api/admin/overview`, { headers: { 'X-Admin-Token': adminSessionToken } });
    const raw = await res.json();
    const safeBackup = stripSensitiveFields({ exportedAt: new Date().toISOString(), config: raw.config || {} });
    const blob = new Blob([JSON.stringify(safeBackup, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sandify-safe-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    setStatus('Sanitized config backup exported.', 'success');
  }

  async function restoreSanitizedBackup(e) {
    const file = e.target.files && e.target.files[0];
    if (!file || !adminSessionToken) return;
    if (file.size > 100 * 1024) { setStatus('Backup file too large (max 100 KB).', 'error'); return; }
    try {
      const parsed = stripSensitiveFields(JSON.parse(await file.text()));
      const cfg = parsed.config || parsed;
      $('cfgVersion').value = Sec.cleanUserInputText(cfg.appVersion || 'v6.0.0', 20);
      $('cfgSize').value = Sec.cleanUserInputText(cfg.apkSize || '12 MB', 20);
      $('cfgApkUrl').value = Sec.safeUrl(cfg.apkDownloadUrl || '');
      $('cfgApkReleaseDate').value = Sec.cleanUserInputText(cfg.apkReleaseDate || '', 32);
      $('cfgApkMinAndroid').value = Sec.cleanUserInputText(cfg.apkMinAndroid || 'Android 7.0 (API 24)+', 40);
      $('cfgApkChangelog').value = Sec.cleanUserInputText(cfg.apkChangelog || '', 300);
      $('cfgApkSha256').value = Sec.cleanUserInputText(cfg.apkSha256 || '', 64);
      $('cfgNotice').value = Sec.cleanUserInputText(cfg.noticeText || '', 120);
      $('cfgAccent').value = Sec.safeHexColor(cfg.accentColor, '#1ed760');
      if (Array.isArray(cfg.sectionOrder)) { sectionOrderState = cfg.sectionOrder; renderSectionOrderList(); }
      setStatus('Backup loaded into Settings form. Review and click Save All Settings Live.', 'success');
    } catch {
      setStatus('Invalid JSON backup file.', 'error');
    }
    e.target.value = '';
  }

  function logout() {
    if (idleLockTimer) { clearTimeout(idleLockTimer); idleLockTimer = null; }
    if (adminSessionToken) {
      fetch(`${API_BASE}/api/admin/logout`, { method: 'POST', headers: { 'X-Admin-Token': adminSessionToken } }).catch(() => {});
    }
    adminSessionToken = null;
    currentAdmin = null;
    pendingChallengeId = null;
    cachedUsers = [];
    songsState = [];
    catalogState = [];
    dmcaState = [];
    adminUsersState = [];
    $('dashboardCard').classList.add('hidden');
    $('loginCard').classList.remove('hidden');
    $('step2Form').classList.add('hidden');
    $('step1Form').classList.remove('hidden');
    $('authStatus').textContent = 'Session locked and RAM token wiped.';
  }

  document.addEventListener('DOMContentLoaded', () => {
    $('step1Form').addEventListener('submit', requestOtp);
    $('step2Form').addEventListener('submit', verifyOtp);
    $('configForm').addEventListener('submit', saveConfig);
    $('admAddSongForm').addEventListener('submit', handleAdminAddSong);
    $('admQuickSearchForm').addEventListener('submit', handleAdminQuickSearch);
    $('admCatalogForm').addEventListener('submit', handleCatalogFormSubmit);
    $('btnCancelCatEdit').addEventListener('click', resetCatalogForm);
    if ($('admRegionalForm')) $('admRegionalForm').addEventListener('submit', handleRegionalFormSubmit);
    if ($('btnCancelRegEdit')) $('btnCancelRegEdit').addEventListener('click', resetRegionalForm);
    if ($('admNotifTplForm')) $('admNotifTplForm').addEventListener('submit', handleNotifTplFormSubmit);
    if ($('btnCancelNotifTpl')) $('btnCancelNotifTpl').addEventListener('click', resetNotifTplForm);
    if ($('btnSaveNotifSettings')) $('btnSaveNotifSettings').addEventListener('click', saveNotifSettingsLive);
    if ($('btnAdmTestNotif')) $('btnAdmTestNotif').addEventListener('click', sendAdminBrowserTestNotification);
    document.querySelectorAll('[data-regfilter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        activeRegFilter = chip.dataset.regfilter || 'all';
        document.querySelectorAll('[data-regfilter]').forEach((c) => c.classList.toggle('active', c === chip));
        renderRegionalCatalogueList();
      });
    });
    $('admRoleForm').addEventListener('submit', handleAddAdminRole);
    $('admEditSongForm').addEventListener('submit', saveEditSongModal);
    $('btnCloseEditSong').addEventListener('click', () => $('admEditSongModal').classList.add('hidden'));
    $('btnSaveSongOrder').addEventListener('click', saveSongOrder);
    $('btnExportUsersCsv').addEventListener('click', exportUsersCsv);
    $('btnExportBackup').addEventListener('click', exportSanitizedBackup);
    $('restoreFileInput').addEventListener('change', restoreSanitizedBackup);
    $('btnRefreshAdmin').addEventListener('click', loadAdminData);
    $('btnClearErrorLogs').addEventListener('click', clearErrorLogs);
    $('btnResetAllGuests').addEventListener('click', () => {
      if (window.confirm('Reset 30-minute timer for all guest devices?')) resetGuestDevice('ALL');
    });
    $('btnLogout').addEventListener('click', logout);

    $('admUserSearchInput').addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      const filtered = q
        ? cachedUsers.filter((u) => `${u.name} ${u.mobile} ${u.email}`.toLowerCase().includes(q))
        : cachedUsers;
      renderUsersTable(filtered);
    });

    document.querySelectorAll('.adm-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchAdminTab(btn.dataset.admtab));
    });

    document.querySelectorAll('[data-modfilter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        activeModFilter = chip.dataset.modfilter || 'all';
        document.querySelectorAll('[data-modfilter]').forEach((c) => c.classList.toggle('active', c === chip));
        renderSongsManagerList();
      });
    });

    ['click', 'keydown', 'mousemove'].forEach((evName) => document.addEventListener(evName, resetAdminIdleLock, { passive: true }));

    document.querySelectorAll('[data-catfilter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        activeCatFilter = chip.dataset.catfilter || 'all';
        document.querySelectorAll('[data-catfilter]').forEach((c) => c.classList.toggle('active', c === chip));
        renderCatalogManagerList();
      });
    });
  });
})();
