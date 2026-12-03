'use strict';

(function () {
  const Sec = window.SandifySecurity;
  const API_BASE = 'https://sandify-api.sandip2312.workers.dev';

  let adminSessionToken = null;
  let pendingChallengeId = null;
  let cachedUsers = [];
  let sectionOrderState = [];
  let songsState = [];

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

  function switchAdminTab(tabName) {
    document.querySelectorAll('.adm-tab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.admtab === tabName);
    });
    const map = {
      overview: 'admPanelOverview',
      layout: 'admPanelLayout',
      songs: 'admPanelSongs',
      users: 'admPanelUsers'
    };
    Object.entries(map).forEach(([k, id]) => {
      const el = $(id);
      if (el) el.classList.toggle('hidden', k !== tabName);
    });
  }

  async function requestOtp(e) {
    e.preventDefault();
    const pass = $('adminPassword').value;
    if (!pass) return;
    await Sec.locks.run('admin-step1', async () => {
      $('btnRequestOtp').disabled = true;
      $('authStatus').textContent = 'Verifying passphrase...';
      try {
        const res = await fetch(`${API_BASE}/api/admin/request-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: pass })
        });
        const data = await res.json();
        $('adminPassword').value = '';
        if (!res.ok || !data.challengeId) throw new Error(data.error || 'Authentication failed.');
        pendingChallengeId = data.challengeId;
        $('step1Form').classList.add('hidden');
        $('step2Form').classList.remove('hidden');
        $('authStatus').textContent = '6-digit OTP sent to registered admin email (valid 5 minutes).';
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
        pendingChallengeId = null;
        $('loginCard').classList.add('hidden');
        $('dashboardCard').classList.remove('hidden');
        await loadAdminData();
      } catch (err) {
        $('authStatus').textContent = Sec.cleanUserInputText(err.message || 'Invalid OTP.', 140);
      } finally {
        $('btnVerifyOtp').disabled = false;
      }
    });
  }

  async function loadAdminData() {
    if (!adminSessionToken) return;
    const res = await fetch(`${API_BASE}/api/admin/overview`, {
      headers: { 'X-Admin-Token': adminSessionToken }
    });
    const data = await res.json();
    if (!res.ok) {
      setStatus('Session expired. Please sign in again.', 'error');
      return;
    }

    const cfg = data.config || {};
    $('admDownloads').textContent = Number(cfg.totalDownloads || 0).toLocaleString('en-IN');
    $('admUsers').textContent = Number(cfg.totalUsers || 0).toLocaleString('en-IN');
    $('admGuestsToday').textContent = Number(data.guestCountToday || 0).toLocaleString('en-IN');

    songsState = Array.isArray(data.songs) ? data.songs : [];
    $('admSongsCount').textContent = songsState.length.toLocaleString('en-IN');

    // Fill Config Form
    $('cfgVersion').value = Sec.cleanUserInputText(cfg.appVersion || 'v4.2.0', 20);
    $('cfgSize').value = Sec.cleanUserInputText(cfg.apkSize || '12 MB', 20);
    $('cfgApkUrl').value = Sec.safeUrl(cfg.apkDownloadUrl || '');
    if ($('cfgApkReleaseDate')) $('cfgApkReleaseDate').value = Sec.cleanUserInputText(cfg.apkReleaseDate || '', 32);
    if ($('cfgApkMinAndroid')) $('cfgApkMinAndroid').value = Sec.cleanUserInputText(cfg.apkMinAndroid || 'Android 7.0 (API 24)+', 40);
    if ($('cfgApkChangelog')) $('cfgApkChangelog').value = Sec.cleanUserInputText(cfg.apkChangelog || '', 300);
    if ($('cfgApkSha256')) $('cfgApkSha256').value = Sec.cleanUserInputText(cfg.apkSha256 || '', 64);
    $('cfgNotice').value = Sec.cleanUserInputText(cfg.noticeText || '', 120);
    $('cfgAccent').value = Sec.safeHexColor(cfg.accentColor, '#1ed760');
    $('cfgManualDownloads').value = '';
    $('cfgShowApkStrip').checked = Boolean(cfg.showApkStrip);
    if ($('cfgShowCommunityShelf')) $('cfgShowCommunityShelf').checked = Boolean(cfg.showCommunityShelf);
    if ($('cfgShowSearchChips')) $('cfgShowSearchChips').checked = Boolean(cfg.showSearchChips);
    if ($('cfgShowAddSongInSearch')) $('cfgShowAddSongInSearch').checked = Boolean(cfg.showAddSongInSearch);
    if ($('cfgShowSearchCount')) $('cfgShowSearchCount').checked = Boolean(cfg.showSearchCount);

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
    renderSongsManagerList();

    // Render Download Logs
    const dlBody = $('downloadLogsBody');
    dlBody.textContent = '';
    (data.downloadLogs || []).forEach((d) => {
      const tr = document.createElement('tr');
      [d.timestamp, d.client, d.origin].forEach((val) => {
        const td = document.createElement('td');
        td.textContent = Sec.cleanUserInputText(val || '', 120);
        tr.appendChild(td);
      });
      dlBody.appendChild(tr);
    });

    // Render DMCA Takedown Claims Table
    const dmcaBody = $('dmcaTableBody');
    if (dmcaBody) {
      dmcaBody.textContent = '';
      const claims = Array.isArray(data.dmcaClaims) ? data.dmcaClaims : [];
      if (!claims.length) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 6;
        td.textContent = 'No copyright/DMCA takedown claims recorded.';
        tr.appendChild(td);
        dmcaBody.appendChild(tr);
      } else {
        claims.forEach((cl) => {
          const tr = document.createElement('tr');
          [cl.id, `${cl.claimant_name} (${cl.claimant_email})`, cl.song_title || cl.target_url, String(cl.status || 'open').toUpperCase(), cl.created_at].forEach((val) => {
            const td = document.createElement('td');
            td.textContent = Sec.cleanUserInputText(val || '', 120);
            tr.appendChild(td);
          });
          const tdAct = document.createElement('td');
          ['reviewing', 'removed', 'dismissed'].forEach((st) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = st === 'removed' ? 'adm-mini-btn del' : 'adm-mini-btn';
            b.textContent = st;
            b.addEventListener('click', () => updateDmcaStatus(cl.id, st));
            tdAct.appendChild(b);
          });
          tr.appendChild(tdAct);
          dmcaBody.appendChild(tr);
        });
      }
    }

    // Render Audit Logs
    const aBody = $('auditTableBody');
    aBody.textContent = '';
    (data.auditLogs || []).forEach((log) => {
      const tr = document.createElement('tr');
      [log.timestamp, log.event, log.status, log.detail].forEach((val) => {
        const td = document.createElement('td');
        td.textContent = Sec.cleanUserInputText(val || '', 120);
        tr.appendChild(td);
      });
      aBody.appendChild(tr);
    });

    // Render Users Table with Delete action
    cachedUsers = Array.isArray(data.users) ? data.users : [];
    const uBody = $('usersTableBody');
    uBody.textContent = '';
    cachedUsers.forEach((u) => {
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

    // Render Guest Devices Table with Reset Timer action
    const gBody = $('guestDevicesBody');
    gBody.textContent = '';
    (data.guestDevices || []).forEach((g) => {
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

  // --------------------------------------------------------------------------
  // SECTION / BANNER REORDERING (↑ Up / ↓ Down + Show / Hide)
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
  // SONGS MANAGER (↑ Up / ↓ Down Arrange + Pin + Edit + Delete)
  // --------------------------------------------------------------------------
  function renderSongsManagerList() {
    const host = $('admSongsList');
    host.textContent = '';
    if (!songsState.length) {
      const p = document.createElement('p');
      p.className = 'status-msg';
      p.textContent = 'No pinned or community songs yet. Add a song above or search the catalog to pin one!';
      host.appendChild(p);
      return;
    }

    songsState.forEach((song, idx) => {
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
      t.textContent = `${idx + 1}. ${song.title}`;
      const s = document.createElement('div');
      s.className = 'sp-track-artist';
      const modLabel = String(song.moderationStatus || 'approved').toUpperCase();
      s.textContent = `[${modLabel}] ${song.artist} • ${song.sourcePlatform} • by ${song.addedBy}`;
      meta.append(t, s);
      left.append(img, meta);

      const btns = document.createElement('div');
      btns.className = 'adm-order-btns';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'adm-mini-btn';
      upBtn.textContent = '\u2191';
      upBtn.title = 'Move Up';
      upBtn.disabled = idx === 0;
      upBtn.addEventListener('click', () => {
        const tmp = songsState[idx - 1];
        songsState[idx - 1] = songsState[idx];
        songsState[idx] = tmp;
        renderSongsManagerList();
      });

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'adm-mini-btn';
      downBtn.textContent = '\u2193';
      downBtn.title = 'Move Down';
      downBtn.disabled = idx === songsState.length - 1;
      downBtn.addEventListener('click', () => {
        const tmp = songsState[idx + 1];
        songsState[idx + 1] = songsState[idx];
        songsState[idx] = tmp;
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
      editBtn.addEventListener('click', () => editSongPrompt(song));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'adm-mini-btn del';
      delBtn.textContent = 'Delete';
      delBtn.addEventListener('click', () => deleteSongById(song.id));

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
      btns.append(upBtn, downBtn, pinBtn, editBtn, delBtn);
      row.append(left, btns);
      host.appendChild(row);
    });
  }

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
      setStatus(res.ok ? 'Song order saved live to Website & APK!' : (data.error || 'Reorder failed.'), res.ok ? 'success' : 'error');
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

  async function updateDmcaStatus(id, status) {
    if (!adminSessionToken) return;
    const res = await fetch(`${API_BASE}/api/admin/dmca/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ id, status })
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

  async function editSongPrompt(song) {
    if (!adminSessionToken) return;
    const newTitle = window.prompt('Edit Song Title:', song.title);
    if (newTitle === null) return;
    const newArtist = window.prompt('Edit Artist Name:', song.artist);
    if (newArtist === null) return;
    const res = await fetch(`${API_BASE}/api/admin/songs/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ id: song.id, title: newTitle, artist: newArtist })
    });
    if (res.ok) {
      setStatus(`Saved changes for "${newTitle}".`, 'success');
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
      setStatus('Adding song to live database...');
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
        setStatus('Song published live to Website & APK!', 'success');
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
      setStatus(list.length ? `Found ${list.length} songs. Click "+ Pin to Home" to feature & arrange them.` : 'No songs found.');
    } catch {
      setStatus('Search failed.', 'error');
    }
  }

  async function saveConfig(e) {
    e.preventDefault();
    if (!adminSessionToken) return;
    const payload = {
      appVersion: Sec.cleanUserInputText($('cfgVersion').value, 20),
      apkSize: Sec.cleanUserInputText($('cfgSize').value, 20),
      apkDownloadUrl: Sec.safeUrl($('cfgApkUrl').value),
      apkReleaseDate: $('cfgApkReleaseDate') ? Sec.cleanUserInputText($('cfgApkReleaseDate').value, 32) : '',
      apkMinAndroid: $('cfgApkMinAndroid') ? Sec.cleanUserInputText($('cfgApkMinAndroid').value, 40) : 'Android 7.0 (API 24)+',
      apkChangelog: $('cfgApkChangelog') ? Sec.cleanUserInputText($('cfgApkChangelog').value, 300) : '',
      apkSha256: $('cfgApkSha256') ? $('cfgApkSha256').value.trim() : '',
      noticeText: Sec.cleanUserInputText($('cfgNotice').value, 120),
      accentColor: Sec.safeHexColor($('cfgAccent').value, '#1ed760'),
      showApkStrip: $('cfgShowApkStrip').checked,
      showCommunityShelf: $('cfgShowCommunityShelf') ? $('cfgShowCommunityShelf').checked : false,
      showSearchChips: $('cfgShowSearchChips') ? $('cfgShowSearchChips').checked : false,
      showAddSongInSearch: $('cfgShowAddSongInSearch') ? $('cfgShowAddSongInSearch').checked : false,
      showSearchCount: $('cfgShowSearchCount') ? $('cfgShowSearchCount').checked : false,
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
        if (s.id === 'community_songs' && $('cfgShowCommunityShelf')) return { ...s, visible: $('cfgShowCommunityShelf').checked };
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
        res.ok ? 'All layout, banner & social link changes are now LIVE on Website & APK!' : (data.error || 'Update failed.'),
        res.ok ? 'success' : 'error'
      );
      if (res.ok) await loadAdminData();
    });
  }

  async function deleteMemberByEmail(email) {
    if (!adminSessionToken || !window.confirm(`Delete member ${email}?`)) return;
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
      $('cfgVersion').value = Sec.cleanUserInputText(cfg.appVersion || 'v4.2.0', 20);
      $('cfgSize').value = Sec.cleanUserInputText(cfg.apkSize || '12 MB', 20);
      $('cfgApkUrl').value = Sec.safeUrl(cfg.apkDownloadUrl || '');
    if ($('cfgApkReleaseDate')) $('cfgApkReleaseDate').value = Sec.cleanUserInputText(cfg.apkReleaseDate || '', 32);
    if ($('cfgApkMinAndroid')) $('cfgApkMinAndroid').value = Sec.cleanUserInputText(cfg.apkMinAndroid || 'Android 7.0 (API 24)+', 40);
    if ($('cfgApkChangelog')) $('cfgApkChangelog').value = Sec.cleanUserInputText(cfg.apkChangelog || '', 300);
    if ($('cfgApkSha256')) $('cfgApkSha256').value = Sec.cleanUserInputText(cfg.apkSha256 || '', 64);
      $('cfgNotice').value = Sec.cleanUserInputText(cfg.noticeText || '', 120);
      $('cfgAccent').value = Sec.safeHexColor(cfg.accentColor, '#1ed760');
      if (Array.isArray(cfg.sectionOrder)) { sectionOrderState = cfg.sectionOrder; renderSectionOrderList(); }
      setStatus('Backup loaded into form. Go to Banners & Layout tab and click Save.', 'success');
    } catch {
      setStatus('Invalid JSON backup file.', 'error');
    }
    e.target.value = '';
  }

  function logout() {
    if (adminSessionToken) {
      fetch(`${API_BASE}/api/admin/logout`, { method: 'POST', headers: { 'X-Admin-Token': adminSessionToken } }).catch(() => {});
    }
    adminSessionToken = null;
    pendingChallengeId = null;
    cachedUsers = [];
    songsState = [];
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
    $('btnSaveSongOrder').addEventListener('click', saveSongOrder);
    $('btnExportUsersCsv').addEventListener('click', exportUsersCsv);
    $('btnExportBackup').addEventListener('click', exportSanitizedBackup);
    $('restoreFileInput').addEventListener('change', restoreSanitizedBackup);
    $('btnRefreshAdmin').addEventListener('click', loadAdminData);
    $('btnResetAllGuests').addEventListener('click', () => {
      if (window.confirm('Reset 30-minute timer for all guest devices?')) resetGuestDevice('ALL');
    });
    $('btnLogout').addEventListener('click', logout);

    document.querySelectorAll('.adm-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchAdminTab(btn.dataset.admtab));
    });
  });
})();
