/* ============================================================================
 * Sandify v2 Isolated Admin Portal Script (admin.js)
 *  - ZERO hardcoded secrets, passwords, or keys
 *  - RAM-ONLY session token (never localStorage or cookies)
 *  - View Registered Lifetime Free Users + Formula-Safe CSV Export
 *  - Sanitized JSON Backup/Restore (strips sensitive keys automatically)
 * ============================================================================ */
'use strict';

(function () {
  const Sec = window.SandifySecurity;
  const API_BASE = 'https://sandify-api.sandip2312.workers.dev';

  let adminSessionToken = null;
  let pendingChallengeId = null;
  let cachedUsers = [];

  const SENSITIVE_KEYS = new Set([
    'password', 'passwordhash', 'salt', 'pin', 'token', 'sessiontoken',
    'otp', 'apikey', 'clientsecret', 'secret', 'authorization'
  ]);

  const $ = (id) => document.getElementById(id);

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

  async function requestOtp(e) {
    e.preventDefault();
    const pass = $('adminPassword').value;
    if (!pass) return;

    await Sec.locks.run('admin-step1', async () => {
      $('btnRequestOtp').disabled = true;
      $('authStatus').textContent = 'Verifying passphrase (5,000-round salted SHA-256)...';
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
        if (!res.ok || !data.sessionToken) throw new Error(data.error || 'OTP failed.');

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
      $('dashStatus').textContent = 'Session expired. Please login again.';
      return;
    }

    $('admDownloads').textContent = Number(data.config.totalDownloads || 0).toLocaleString('en-IN');
    $('admUsers').textContent = Number(data.config.totalUsers || 0).toLocaleString('en-IN');
    $('admVersion').textContent = Sec.cleanUserInputText(data.config.appVersion || 'v2.0.0', 20);

    $('cfgVersion').value = Sec.cleanUserInputText(data.config.appVersion || 'v2.0.0', 20);
    $('cfgSize').value = Sec.cleanUserInputText(data.config.apkSize || '12 MB', 20);
    $('cfgApkUrl').value = Sec.safeUrl(data.config.apkDownloadUrl || '');
    $('cfgNotice').value = Sec.cleanUserInputText(data.config.noticeText || '', 120);
    $('cfgAccent').value = Sec.safeHexColor(data.config.accentColor, '#22e58b');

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
      uBody.appendChild(tr);
    });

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
  }

  async function saveConfig(e) {
    e.preventDefault();
    if (!adminSessionToken) return;
    const payload = {
      appVersion: Sec.cleanUserInputText($('cfgVersion').value, 20),
      apkSize: Sec.cleanUserInputText($('cfgSize').value, 20),
      apkDownloadUrl: Sec.safeUrl($('cfgApkUrl').value),
      noticeText: Sec.cleanUserInputText($('cfgNotice').value, 120),
      accentColor: Sec.safeHexColor($('cfgAccent').value, '#22e58b')
    };
    if (!payload.apkDownloadUrl) {
      $('dashStatus').textContent = 'APK Download URL must be a valid HTTPS link.';
      return;
    }

    await Sec.locks.run('admin-save', async () => {
      const res = await fetch(`${API_BASE}/api/admin/update-config`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Token': adminSessionToken
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      $('dashStatus').textContent = res.ok
        ? 'Public config updated successfully.'
        : Sec.cleanUserInputText(data.error || 'Update failed.', 120);
      if (res.ok) await loadAdminData();
    });
  }

  async function exportUsersCsv() {
    if (!adminSessionToken) return;
    const res = await fetch(`${API_BASE}/api/admin/users-all`, {
      headers: { 'X-Admin-Token': adminSessionToken }
    });
    const data = await res.json();
    const rows = Array.isArray(data.users) ? data.users : cachedUsers;

    const header = ['Name', 'Mobile', 'Email', 'Auth_Method', 'Plan', 'Joined_UTC'];
    const csvLines = [header.join(',')];
    rows.forEach((u) => {
      csvLines.push([
        Sec.sanitizeCsvCell(u.name),
        Sec.sanitizeCsvCell(u.mobile),
        Sec.sanitizeCsvCell(u.email),
        Sec.sanitizeCsvCell(u.auth_provider),
        Sec.sanitizeCsvCell(u.plan),
        Sec.sanitizeCsvCell(u.created_at)
      ].join(','));
    });

    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sandify-users-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    $('dashStatus').textContent = `Exported ${rows.length} users to formula-safe CSV.`;
  }

  async function exportSanitizedBackup() {
    if (!adminSessionToken) return;
    const res = await fetch(`${API_BASE}/api/admin/overview`, {
      headers: { 'X-Admin-Token': adminSessionToken }
    });
    const raw = await res.json();
    const safeBackup = stripSensitiveFields({
      exportedAt: new Date().toISOString(),
      config: raw.config || {}
    });
    const blob = new Blob([JSON.stringify(safeBackup, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sandify-safe-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    $('dashStatus').textContent = 'Sanitized JSON config backup exported (secrets stripped).';
  }

  async function restoreSanitizedBackup(e) {
    const file = e.target.files && e.target.files[0];
    if (!file || !adminSessionToken) return;
    if (file.size > 100 * 1024) {
      $('dashStatus').textContent = 'Backup file too large (max 100 KB).';
      return;
    }
    try {
      const parsed = stripSensitiveFields(JSON.parse(await file.text()));
      const cfg = parsed.config || parsed;
      $('cfgVersion').value = Sec.cleanUserInputText(cfg.appVersion || 'v2.0.0', 20);
      $('cfgSize').value = Sec.cleanUserInputText(cfg.apkSize || '12 MB', 20);
      $('cfgApkUrl').value = Sec.safeUrl(cfg.apkDownloadUrl || '');
      $('cfgNotice').value = Sec.cleanUserInputText(cfg.noticeText || '', 120);
      $('cfgAccent').value = Sec.safeHexColor(cfg.accentColor, '#22e58b');
      $('dashStatus').textContent = 'Backup loaded into form (sensitive fields stripped). Click Save.';
    } catch {
      $('dashStatus').textContent = 'Invalid JSON backup file.';
    }
    e.target.value = '';
  }

  function logout() {
    if (adminSessionToken) {
      fetch(`${API_BASE}/api/admin/logout`, {
        method: 'POST',
        headers: { 'X-Admin-Token': adminSessionToken }
      }).catch(() => {});
    }
    adminSessionToken = null;
    pendingChallengeId = null;
    cachedUsers = [];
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
    $('btnExportUsersCsv').addEventListener('click', exportUsersCsv);
    $('btnExportBackup').addEventListener('click', exportSanitizedBackup);
    $('restoreFileInput').addEventListener('change', restoreSanitizedBackup);
    $('btnLogout').addEventListener('click', logout);
  });
})();
