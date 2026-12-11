/* ============================================================================
 * SANDIFY Pro SaaS Admin Console v6.5.0 — Pure DOM, Zero innerHTML, Zero Popups
 *  - 5-Role RBAC (super_admin, content_manager, moderator, support_manager, analyst)
 *  - 12 Real D1 KPI Cards + 8 Pure-SVG Real Data Charts (zero external CDN)
 *  - Complete User Management (Filters, Date Range, Saved Filters, Details, Suspend/Reactivate)
 *  - Music Management + Bulk Actions + Movie Soundtrack Grouping & Bulk Add
 *  - Search Analytics + Missing Queries + Daily Notifications Preview + DMCA
 *  - APK SHA-256 Verification Guard + Persistent Activity Logs + Safe Backup
 * ============================================================================ */
'use strict';

(function () {
  // v6.9.5 Strict Admin Domain Lock: Admin Console works ONLY on https://sandify.in
  try {
    const curHost = String(window.location.hostname || '').toLowerCase();
    if (curHost === 'www.sandify.in') {
      window.location.replace(`https://sandify.in${window.location.pathname}${window.location.search}${window.location.hash}`);
      return;
    }
    if (curHost !== 'sandify.in' && curHost !== 'localhost' && curHost !== '127.0.0.1') {
      window.location.replace('https://sandify.in/');
      return;
    }
  } catch { /* ignore */ }

  const Sec = window.SandifySecurity;
  const API_BASE = 'https://sandify-api.sandip2312.workers.dev';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const LS_SAVED_USER_FILTERS = 'sandify_adm_saved_ufilters_v65';
  const LS_SIDEBAR_COLLAPSED = 'sandify_adm_sb_collapsed_v65';
  const ADMIN_IDLE_LOCK_MS = 15 * 60 * 1000;

  // Session & State (token stays strictly in RAM!)
  let adminSessionToken = null;
  let currentAdmin = null;
  let pendingChallengeId = null;
  let idleLockTimer = null;

  let overviewData = null;
  let cachedUsers = [];
  let songsState = [];
  let selectedSongIds = new Set();
  let catalogState = [];
  let regionalState = [];
  let movieOstState = [];
  let missingState = [];
  let dmcaState = [];
  let adminUsersState = [];
  let activityLogsState = [];
  let sectionOrderState = [];

  const RECOMMENDED_HOME_SECTIONS = [
    { id: 'hero_banner', label: 'Hero Greeting ("Good afternoon, Name")', visible: true },
    { id: 'quick_grid', label: 'Quick Access Grid', visible: true },
    { id: 'category_chips', label: 'Top Language Filter Chips', visible: true },
    { id: 'categories_grid', label: 'Browse by Language & Mood', visible: true },
    { id: 'listening_modes', label: 'Smart Listening Modes', visible: true },
    { id: 'smart_dj', label: 'Sandify Smart DJ (6 Mood Modes)', visible: true },
    { id: 'trending_top50', label: 'Trending Top 50', visible: true },
    { id: 'promo_banner', label: 'Custom Promo Banner', visible: true },
    { id: 'apk_strip', label: 'Android APK Download Strip', visible: true },
    { id: 'pinned_songs', label: 'Featured Picks (Admin Pinned)', visible: true },
    { id: 'popular_albums', label: 'Popular Albums & Singles', visible: true },
    { id: 'community_songs', label: 'Newly Added by Community', visible: true },
    { id: 'recommended', label: 'Recommended For You', visible: true },
    { id: 'popular_artists', label: 'Popular Artists', visible: true },
    { id: 'popular_radio', label: 'Popular Radio', visible: true },
    { id: 'new_releases', label: 'New Releases For You', visible: true },
    { id: 'charts', label: 'Featured Charts & Best of 2026', visible: true },
    { id: 'focus', label: 'Music for Concentration', visible: true },
    { id: 'regional_shelves', label: 'Regional Music Collections', visible: true },
    { id: 'recents', label: 'Recents', visible: true }
  ];

  function mergeAdminSectionOrder(rawOrder) {
    const cleaned = (Array.isArray(rawOrder) ? rawOrder : [])
      .filter((s) => s && s.id && s.id !== 'discover_weekly')
      .map((s) => ({ id: s.id, label: s.label || s.id, visible: s.visible !== false }));
    if (!cleaned.length) return RECOMMENDED_HOME_SECTIONS.map((s) => ({ ...s }));
    const have = new Set(cleaned.map((s) => s.id));

    // Ensure Hero -> Browse blocks are present at top if missing
    const missingTop = RECOMMENDED_HOME_SECTIONS
      .slice(0, 4)
      .filter((s) => !have.has(s.id))
      .map((s) => ({ ...s }));
    if (missingTop.length) {
      cleaned.unshift(...missingTop);
      missingTop.forEach((s) => have.add(s.id));
    }

    // Ensure Smart Listening Modes -> Sandify Smart DJ -> Trending Top 50 sit right after Browse by Language & Mood
    const missingNew = RECOMMENDED_HOME_SECTIONS
      .filter((s) => ['listening_modes', 'smart_dj', 'trending_top50'].includes(s.id) && !have.has(s.id))
      .map((s) => ({ ...s }));
    if (missingNew.length) {
      const bIdx = cleaned.findIndex((s) => s.id === 'categories_grid');
      const insertAt = bIdx >= 0 ? bIdx + 1 : Math.min(4, cleaned.length);
      cleaned.splice(insertAt, 0, ...missingNew);
      missingNew.forEach((s) => have.add(s.id));
    }

    // Append any remaining known sections if missing
    RECOMMENDED_HOME_SECTIONS.forEach((s) => {
      if (!have.has(s.id)) cleaned.push({ ...s });
    });
    return cleaned;
  }

  let visibleHomeCategoriesState = ['hindi', 'punjabi', 'bhojpuri', 'gujarati', 'english', 'devotional'];
  const HOME_CAT_OPTIONS = [
    ['hindi', 'Hindi'], ['punjabi', 'Punjabi'], ['bhojpuri', 'Bhojpuri'], ['gujarati', 'Gujarati'],
    ['english', 'English'], ['devotional', 'Bhajan & Devotional'], ['marwadi', 'Marwadi'], ['rajasthani', 'Rajasthani'],
    ['garba', 'Gujarati Garba'], ['haryanvi', 'Haryanvi'], ['marathi', 'Marathi'], ['bengali', 'Bengali'],
    ['tamil', 'Tamil'], ['telugu', 'Telugu'], ['malayalam', 'Malayalam'], ['kannada', 'Kannada'],
    ['assamese', 'Assamese'], ['odia', 'Odia'], ['kashmiri', 'Kashmiri'], ['folk', 'Indian Folk'],
    ['classical', 'Indian Classical'], ['sufi', 'Sufi'], ['indie', 'Indie Music'], ['romantic', 'Romantic'],
    ['sad', 'Sad'], ['workout', 'Workout'], ['relaxation', 'Relaxation']
  ];
  const MAIN_6_CATS = ['hindi', 'punjabi', 'bhojpuri', 'gujarati', 'english', 'devotional'];
  let notifConfigState = { enabled: true, paused: false, defaultTime: '19:00', templates: [] };

  // Active Filters & Pagination
  let activeSection = 'dashboard';
  let activeUserFilter = 'all';
  let usersPage = 1;
  let activeModFilter = 'all';
  let songsPage = 1;
  let activeCatFilter = 'all';
  let activeRegFilter = 'all';
  let regionalPage = 1;
  let activeMsFilter = 'all';
  let missingPage = 1;
  let activityPage = 1;
  const PAGE_SIZE = 10;

  const SENSITIVE_KEYS = new Set([
    'password', 'passwordhash', 'password_hash', 'password_salt', 'salt', 'pin',
    'token', 'sessiontoken', 'otp', 'apikey', 'clientsecret', 'secret', 'authorization'
  ]);

  const $ = (id) => document.getElementById(id);

  // ==========================================================================
  // UI UTILITIES: TOASTS, CUSTOM CONFIRM MODAL, SKELETONS, CSV, PAGINATION
  // ==========================================================================
  function showToast(msg, type = 'success') {
    const host = $('admToastHost');
    if (!host) return;
    const el = document.createElement('div');
    el.className = `toast-item${type === 'error' ? ' error' : type === 'warn' ? ' warn' : ''}`;
    el.textContent = Sec.cleanUserInputText(msg, 180);
    host.appendChild(el);
    setTimeout(() => { el.remove(); }, 4200);
  }

  function setStatus(msg, type = '') {
    if (msg) showToast(msg, type === 'error' ? 'error' : type === 'warn' ? 'warn' : 'success');
    const el = $('dashStatus');
    if (el) {
      el.textContent = Sec.cleanUserInputText(msg, 180);
      el.className = type ? `status-inline ${type}` : 'status-inline';
    }
  }

  function showConfirmModal({ title, message, confirmText = 'Confirm', danger = true, askReason = false, reasonLabel = 'Reason (optional)' }) {
    return new Promise((resolve) => {
      const modal = $('admConfirmModal');
      $('confirmModalTitle').textContent = title || 'Confirm Action';
      $('confirmModalMessage').textContent = message || 'Are you sure you want to proceed?';
      const okBtn = $('btnConfirmOk');
      okBtn.textContent = confirmText;
      okBtn.className = danger ? 'btn btn-danger' : 'btn btn-primary';
      const rWrap = $('confirmReasonWrap');
      const rInput = $('confirmReasonInput');
      $('confirmReasonLabel').textContent = reasonLabel;
      rInput.value = '';
      rWrap.classList.toggle('hidden', !askReason);
      modal.classList.remove('hidden');

      const cleanup = (result) => {
        modal.classList.add('hidden');
        okBtn.onclick = null;
        $('btnConfirmCancel').onclick = null;
        $('btnConfirmCancelX').onclick = null;
        resolve(result);
      };
      okBtn.onclick = () => cleanup({ confirmed: true, reason: rInput.value.trim() });
      $('btnConfirmCancel').onclick = () => cleanup({ confirmed: false, reason: '' });
      $('btnConfirmCancelX').onclick = () => cleanup({ confirmed: false, reason: '' });
    });
  }

  function formatDuration(totalSec) {
    const s = Math.max(0, Math.floor(Number(totalSec) || 0));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    if (hrs > 0) return `${hrs}h ${mins}m`;
    if (mins > 0) return `${mins}m`;
    return `${s}s`;
  }

  function formatShortDate(iso) {
    if (!iso) return '--';
    return String(iso).slice(0, 16).replace('T', ' ');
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

  function downloadCsvFile(filename, headers, rows) {
    const lines = [headers.join(',')];
    rows.forEach((r) => lines.push(r.map((cell) => Sec.sanitizeCsvCell(cell)).join(',')));
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function renderEmptyTableRow(tbody, colSpan, message) {
    tbody.textContent = '';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = colSpan;
    td.textContent = message;
    tr.appendChild(td);
    tbody.appendChild(tr);
  }

  function renderPagination(hostEl, totalItems, currentPage, onPageChange) {
    if (!hostEl) return;
    hostEl.textContent = '';
    const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
    const safePage = Math.min(Math.max(1, currentPage), totalPages);
    const start = totalItems === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
    const end = Math.min(totalItems, safePage * PAGE_SIZE);

    const info = document.createElement('span');
    info.textContent = `Showing ${start}–${end} of ${totalItems} records (Page ${safePage} of ${totalPages})`;

    const ctrls = document.createElement('div');
    ctrls.className = 'row';
    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'btn btn-secondary btn-sm';
    prev.textContent = '← Prev';
    prev.disabled = safePage <= 1;
    prev.addEventListener('click', () => onPageChange(safePage - 1));

    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'btn btn-secondary btn-sm';
    next.textContent = 'Next →';
    next.disabled = safePage >= totalPages;
    next.addEventListener('click', () => onPageChange(safePage + 1));

    ctrls.append(prev, next);
    hostEl.append(info, ctrls);
  }

  function makePill(text, tone = 'muted') {
    const span = document.createElement('span');
    span.className = `pill pill-${tone}`;
    span.textContent = text;
    return span;
  }

  function resetAdminIdleLock() {
    if (idleLockTimer) clearTimeout(idleLockTimer);
    if (!adminSessionToken) return;
    idleLockTimer = setTimeout(() => {
      if (adminSessionToken) {
        logout();
        $('authStatus').textContent = 'Session auto-locked after 15 minutes of inactivity.';
      }
    }, ADMIN_IDLE_LOCK_MS);
  }

  // ==========================================================================
  // 5-ROLE RBAC PERMISSION HELPERS
  // ==========================================================================
  function hasAnyRole(rolesList) {
    if (!currentAdmin || !currentAdmin.role) return false;
    return rolesList.includes(currentAdmin.role);
  }

  function applyRolePermissionsToUi() {
    if (!currentAdmin) return;
    const role = currentAdmin.role || 'analyst';
    $('admRoleBadge').textContent = role.replace(/_/g, ' ').toUpperCase();
    $('admWhoAmI').textContent = currentAdmin.name || currentAdmin.email || 'Admin';
    $('sbAvatar').textContent = (currentAdmin.name || 'A').charAt(0).toUpperCase();

    document.querySelectorAll('.sb-nav-btn[data-roles]').forEach((btn) => {
      const allowed = btn.dataset.roles.split(',').map((s) => s.trim());
      btn.classList.toggle('hidden', !allowed.includes(role));
    });

    if ($('btnClearErrorLogs')) $('btnClearErrorLogs').classList.toggle('hidden', role !== 'super_admin');
    if ($('backupCardBox')) $('backupCardBox').classList.toggle('hidden', role !== 'super_admin');
    if ($('btnExportUsersCsv')) $('btnExportUsersCsv').classList.toggle('hidden', role !== 'super_admin');
  }

  // ==========================================================================
  // SIDEBAR NAVIGATION & BREADCRUMBS
  // ==========================================================================
  const SECTION_MAP = {
    dashboard: 'secDashboard',
    users: 'secUsers',
    search: 'secSearch',
    music: 'secMusic',
    movies: 'secMovies',
    regional: 'secRegional',
    content: 'secContent',
    notifications: 'secNotifications',
    moderation: 'secModeration',
    apk: 'secApk',
    security: 'secSecurity',
    system: 'secSystem'
  };

  function switchSection(sectionKey) {
    if (!SECTION_MAP[sectionKey]) return;
    const navBtn = document.querySelector(`.sb-nav-btn[data-section="${sectionKey}"]`);
    if (navBtn && navBtn.classList.contains('hidden')) {
      showToast('Your role does not have permission for that module.', 'warn');
      return;
    }
    activeSection = sectionKey;
    document.querySelectorAll('.sb-nav-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.section === sectionKey);
    });
    Object.entries(SECTION_MAP).forEach(([k, id]) => {
      const el = $(id);
      if (el) el.classList.toggle('hidden', k !== sectionKey);
    });
    if ($('tbBreadcrumbCur') && navBtn) {
      $('tbBreadcrumbCur').textContent = navBtn.dataset.bc || sectionKey;
    }
    // Close mobile sidebar drawer if open
    $('dashboardCard').classList.remove('mobile-open');
    $('sbBackdrop').classList.add('hidden');
    closePopovers();
  }

  function closePopovers() {
    if ($('quickActionsPop')) $('quickActionsPop').classList.add('hidden');
    if ($('alertsPopover')) $('alertsPopover').classList.add('hidden');
    if ($('globalSearchDropdown')) $('globalSearchDropdown').classList.add('hidden');
  }

  // ==========================================================================
  // PURE-SVG DATA VISUALIZATION ENGINE (8 REAL CHARTS, ZERO EXTERNAL CDN)
  // ==========================================================================
  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    return el;
  }

  function renderChartEmpty(host, msg) {
    host.textContent = '';
    const box = document.createElement('div');
    box.className = 'chart-empty';
    box.textContent = msg || 'No live D1 records yet — updates automatically as users interact with SANDIFY.';
    host.appendChild(box);
  }

  function renderAreaLineChart(host, points, strokeColor = '#1ed760', fillColor = 'rgba(30,215,96,0.18)') {
    if (!host) return;
    if (!Array.isArray(points) || !points.length) { renderChartEmpty(host); return; }
    host.textContent = '';
    const W = 460, H = 190, padL = 34, padR = 14, padT = 16, padB = 28;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const maxV = Math.max(1, ...points.map((p) => Number(p.value) || 0));

    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'img' });
    // Grid lines
    for (let g = 0; g <= 3; g++) {
      const y = padT + (plotH * g) / 3;
      svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, stroke: '#232d40', 'stroke-width': 1 }));
      const valLbl = Math.round(maxV * (1 - g / 3));
      const t = svgEl('text', { x: padL - 6, y: y + 4, fill: '#8b9bb4', 'font-size': 10, 'text-anchor': 'end' });
      t.textContent = String(valLbl);
      svg.appendChild(t);
    }

    const coords = points.map((p, i) => {
      const x = points.length === 1 ? padL + plotW / 2 : padL + (plotW * i) / (points.length - 1);
      const y = padT + plotH - ((Number(p.value) || 0) / maxV) * plotH;
      return { x, y, label: String(p.label || '').slice(-5), value: Number(p.value) || 0 };
    });

    if (coords.length > 1) {
      const areaD = `M ${coords[0].x} ${padT + plotH} ` +
        coords.map((c) => `L ${c.x} ${c.y}`).join(' ') +
        ` L ${coords[coords.length - 1].x} ${padT + plotH} Z`;
      svg.appendChild(svgEl('path', { d: areaD, fill: fillColor }));
      const lineD = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
      svg.appendChild(svgEl('path', { d: lineD, fill: 'none', stroke: strokeColor, 'stroke-width': 2.4, 'stroke-linecap': 'round' }));
    }

    const step = Math.max(1, Math.ceil(coords.length / 6));
    coords.forEach((c, idx) => {
      const dot = svgEl('circle', { cx: c.x, cy: c.y, r: 3.5, fill: strokeColor, stroke: '#0f131b', 'stroke-width': 1.5 });
      const title = svgEl('title');
      title.textContent = `${points[idx].label}: ${c.value}`;
      dot.appendChild(title);
      svg.appendChild(dot);
      if (idx % step === 0 || idx === coords.length - 1) {
        const xl = svgEl('text', { x: c.x, y: H - 8, fill: '#8b9bb4', 'font-size': 10, 'text-anchor': 'middle' });
        xl.textContent = c.label;
        svg.appendChild(xl);
      }
    });
    host.appendChild(svg);
  }

  function renderVerticalBarChart(host, points, barColor = '#38bdf8') {
    if (!host) return;
    if (!Array.isArray(points) || !points.length) { renderChartEmpty(host); return; }
    host.textContent = '';
    const W = 460, H = 190, padL = 34, padR = 14, padT = 16, padB = 28;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const maxV = Math.max(1, ...points.map((p) => Number(p.value) || 0));
    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'img' });

    for (let g = 0; g <= 3; g++) {
      const y = padT + (plotH * g) / 3;
      svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, stroke: '#232d40', 'stroke-width': 1 }));
      const t = svgEl('text', { x: padL - 6, y: y + 4, fill: '#8b9bb4', 'font-size': 10, 'text-anchor': 'end' });
      t.textContent = String(Math.round(maxV * (1 - g / 3)));
      svg.appendChild(t);
    }

    const slotW = plotW / points.length;
    const barW = Math.min(38, Math.max(10, slotW * 0.58));
    points.forEach((p, idx) => {
      const v = Number(p.value) || 0;
      const bh = Math.max(2, (v / maxV) * plotH);
      const x = padL + idx * slotW + (slotW - barW) / 2;
      const y = padT + plotH - bh;
      const rect = svgEl('rect', { x, y, width: barW, height: bh, rx: 5, fill: barColor });
      const title = svgEl('title');
      title.textContent = `${p.label}: ${v}`;
      rect.appendChild(title);
      svg.appendChild(rect);

      const valT = svgEl('text', { x: x + barW / 2, y: y - 4, fill: '#e2e8f0', 'font-size': 10, 'text-anchor': 'middle' });
      valT.textContent = String(v);
      svg.appendChild(valT);

      const xl = svgEl('text', { x: x + barW / 2, y: H - 8, fill: '#8b9bb4', 'font-size': 10, 'text-anchor': 'middle' });
      xl.textContent = String(p.label || '').slice(-7);
      svg.appendChild(xl);
    });
    host.appendChild(svg);
  }

  function renderHorizontalBarList(host, items, fillClass = '') {
    if (!host) return;
    if (!Array.isArray(items) || !items.length) { renderChartEmpty(host); return; }
    host.textContent = '';
    const maxV = Math.max(1, ...items.map((i) => Number(i.value) || 0));
    const list = document.createElement('div');
    list.className = 'hbar-list';
    items.slice(0, 10).forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'hbar-row';
      const meta = document.createElement('div');
      meta.className = 'hbar-meta';
      const nm = document.createElement('span');
      nm.className = 'hbar-name';
      nm.textContent = `${idx + 1}. ${item.label}`;
      const vl = document.createElement('span');
      vl.className = 'hbar-val';
      vl.textContent = String(item.value);
      meta.append(nm, vl);

      const track = document.createElement('div');
      track.className = 'hbar-track';
      const fill = document.createElement('div');
      fill.className = `hbar-fill${fillClass ? ' ' + fillClass : ''}`;
      const pct = Math.max(4, Math.round(((Number(item.value) || 0) / maxV) * 100));
      fill.style.width = `${pct}%`;
      track.appendChild(fill);
      row.append(meta, track);
      list.appendChild(row);
    });
    host.appendChild(list);
  }

  function renderSearchSuccessGauge(host, sr) {
    if (!host) return;
    const total = Number(sr && sr.totalSearches) || 0;
    if (total === 0) {
      renderChartEmpty(host, 'No searches logged yet since v6.5 upgrade — live metrics appear automatically on first search.');
      return;
    }
    host.textContent = '';
    const pct = Math.max(0, Math.min(100, Number(sr.successRatePct) || 0));
    const r = 54, circ = 2 * Math.PI * r;
    const dash = (pct / 100) * circ;

    const wrap = document.createElement('div');
    wrap.className = 'gauge-wrap';

    const svg = svgEl('svg', { viewBox: '0 0 140 140', class: 'gauge-svg', role: 'img' });
    svg.appendChild(svgEl('circle', { cx: 70, cy: 70, r, fill: 'none', stroke: '#232d40', 'stroke-width': 12 }));
    svg.appendChild(svgEl('circle', {
      cx: 70, cy: 70, r, fill: 'none', stroke: pct >= 75 ? '#1ed760' : pct >= 45 ? '#fbbf24' : '#f43f5e',
      'stroke-width': 12, 'stroke-linecap': 'round',
      'stroke-dasharray': `${dash} ${circ}`,
      transform: 'rotate(-90 70 70)'
    }));
    const tPct = svgEl('text', { x: 70, y: 74, fill: '#ffffff', 'font-size': 22, 'font-weight': 800, 'text-anchor': 'middle' });
    tPct.textContent = `${pct}%`;
    const tSub = svgEl('text', { x: 70, y: 92, fill: '#8b9bb4', 'font-size': 10, 'text-anchor': 'middle' });
    tSub.textContent = 'SUCCESS RATE';
    svg.append(tPct, tSub);

    const stats = document.createElement('div');
    stats.className = 'gauge-stats';
    [
      ['Total Searches', total],
      ['Matched Queries', Number(sr.successSearches) || 0],
      ['No-Result Queries', Number(sr.noResultSearches) || 0],
      ['Avg Latency', `${Number(sr.avgResponseMs) || 0} ms`]
    ].forEach(([l, v]) => {
      const m = document.createElement('div');
      m.className = 'mini-metric';
      const mv = document.createElement('div');
      mv.className = 'mini-metric-v';
      mv.textContent = String(v);
      const ml = document.createElement('div');
      ml.className = 'mini-metric-l';
      ml.textContent = l;
      m.append(mv, ml);
      stats.appendChild(m);
    });

    wrap.append(svg, stats);
    host.appendChild(wrap);
  }

  // ==========================================================================
  // AUTHENTICATION (MFA STEP 1 + STEP 2 + LOGOUT)
  // ==========================================================================
  async function requestOtp(e) {
    e.preventDefault();
    const email = Sec.isValidEmail($('adminEmail').value);
    const pass = $('adminPassword').value;
    if (!email) {
      $('authStatus').className = 'status-inline error';
      $('authStatus').textContent = 'Please enter a valid registered Admin Email.';
      $('adminEmail').focus();
      return;
    }
    if (!pass) {
      $('authStatus').className = 'status-inline error';
      $('authStatus').textContent = 'Please enter your Admin Passphrase.';
      $('adminPassword').focus();
      return;
    }
    await Sec.locks.run('admin-step1', async () => {
      $('btnRequestOtp').disabled = true;
      $('authStatus').textContent = 'Verifying credentials...';
      $('authStatus').className = 'status-inline';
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
        $('authStatus').className = 'status-inline success';
        $('authStatus').textContent = '6-digit OTP sent to registered admin email (valid 5 minutes).';
        $('adminOtp').focus();
      } catch (err) {
        $('authStatus').className = 'status-inline error';
        $('authStatus').textContent = Sec.cleanUserInputText(err.message || 'Login error.', 160);
      } finally {
        $('btnRequestOtp').disabled = false;
      }
    });
  }

  async function verifyOtp(e) {
    e.preventDefault();
    const otp = Sec.cleanUserInputText($('adminOtp').value, 6);
    if (!/^[0-9]{6}$/.test(otp) || !pendingChallengeId) {
      $('authStatus').className = 'status-inline error';
      $('authStatus').textContent = 'Enter a valid 6-digit numeric OTP.';
      return;
    }
    await Sec.locks.run('admin-step2', async () => {
      $('btnVerifyOtp').disabled = true;
      $('authStatus').textContent = 'Unlocking admin console...';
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
        switchSection('dashboard');
        resetAdminIdleLock();
        showToast(`Signed in as ${currentAdmin.name || currentAdmin.role}`);
        await loadAdminData();
      } catch (err) {
        $('authStatus').className = 'status-inline error';
        $('authStatus').textContent = Sec.cleanUserInputText(err.message || 'Invalid OTP.', 160);
      } finally {
        $('btnVerifyOtp').disabled = false;
      }
    });
  }

  function logout() {
    if (idleLockTimer) { clearTimeout(idleLockTimer); idleLockTimer = null; }
    if (adminSessionToken) {
      fetch(`${API_BASE}/api/admin/logout`, { method: 'POST', headers: { 'X-Admin-Token': adminSessionToken } }).catch(() => {});
    }
    adminSessionToken = null;
    currentAdmin = null;
    pendingChallengeId = null;
    overviewData = null;
    cachedUsers = [];
    songsState = [];
    selectedSongIds.clear();
    $('dashboardCard').classList.add('hidden');
    $('loginCard').classList.remove('hidden');
    $('step2Form').classList.add('hidden');
    $('step1Form').classList.remove('hidden');
    $('authStatus').className = 'status-inline';
    $('authStatus').textContent = 'Session locked and RAM token wiped.';
  }

  // ==========================================================================
  // MASTER DATA LOADER & DASHBOARD RENDERER
  // ==========================================================================
  function showLoadingSkeletons() {
    ['chartDailyUsers', 'chartMonthlyUsers', 'chartDailyPlays', 'chartTopSongs'].forEach((id) => {
      const el = $(id);
      if (!el || el.children.length) return;
      const sk = document.createElement('div');
      sk.className = 'skel';
      el.appendChild(sk);
    });
  }

  async function loadAdminData() {
    if (!adminSessionToken) return;
    showLoadingSkeletons();
    try {
      const res = await fetch(`${API_BASE}/api/admin/overview`, {
        headers: { 'X-Admin-Token': adminSessionToken }
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 401) { logout(); return; }
        showToast(data.error || 'Could not load overview.', 'error');
        return;
      }
      overviewData = data;
      if (data.currentAdmin) {
        currentAdmin = data.currentAdmin;
        applyRolePermissionsToUi();
      }
      hydrateAllModules(data);
    } catch {
      showToast('Network error loading admin data.', 'error');
    }
  }

  function hydrateAllModules(data) {
    const cfg = data.config || {};
    const an = data.analytics || {};
    const ch = an.charts || {};
    const sys = an.systemHealth || {};

    cachedUsers = Array.isArray(data.users) ? data.users : [];
    songsState = Array.isArray(data.songs) ? data.songs : [];
    catalogState = Array.isArray(data.managedCatalog) ? data.managedCatalog : [];
    regionalState = Array.isArray(data.regionalCatalogue) ? data.regionalCatalogue : [];
    movieOstState = Array.isArray(data.movieSoundtracks) ? data.movieSoundtracks : [];
    missingState = Array.isArray(data.missingQueries) ? data.missingQueries : [];
    dmcaState = Array.isArray(data.dmcaClaims) ? data.dmcaClaims : [];
    adminUsersState = Array.isArray(data.adminUsers) ? data.adminUsers : [];
    activityLogsState = Array.isArray(data.activityLogs) && data.activityLogs.length
      ? data.activityLogs
      : (Array.isArray(data.auditLogs) ? data.auditLogs.map((l) => ({
        created_at: l.timestamp, actor_email: l.actor || 'admin', actor_role: l.role || 'admin',
        action: l.event, status: l.status, detail: l.detail
      })) : []);

    // 1. 12 Real KPI Cards
    $('kpiTotalUsers').textContent = Number(an.totalUsers || 0).toLocaleString('en-IN');
    $('kpiDau').textContent = Number(an.dauToday || 0).toLocaleString('en-IN');
    $('kpiMau').textContent = Number(an.mau30d || 0).toLocaleString('en-IN');
    $('kpiNewUsers').textContent = Number(an.newUsers7d || 0).toLocaleString('en-IN');
    $('kpiNewTodayFoot').textContent = `${Number(an.newUsersToday || 0)} joined today`;

    $('kpiTotalSongs').textContent = Number(an.totalSongs || 0).toLocaleString('en-IN');
    $('kpiSongsFoot').textContent = `${an.totalSongsApproved || 0} comm • ${an.totalRegionalSongs || 0} reg • ${an.totalMovieSongs || 0} OST`;
    $('kpiTotalAlbums').textContent = Number(an.totalAlbums || 0).toLocaleString('en-IN');
    $('kpiTotalArtists').textContent = Number(an.totalArtists || 0).toLocaleString('en-IN');
    $('kpiTotalPlaylists').textContent = Number(an.totalPlaylists || 0).toLocaleString('en-IN');

    $('kpiTotalPlays').textContent = Number(an.totalPlaybackEvents || 0).toLocaleString('en-IN');
    $('kpiListeningTime').textContent = formatDuration(an.totalListeningSeconds || 0);
    $('kpiFailedPlays').textContent = Number(an.failedPlaybackCount || 0).toLocaleString('en-IN');
    $('kpiNoResultSearches').textContent = Number(an.noResultSearchCount || 0).toLocaleString('en-IN');

    $('dashLatencyPill').textContent = `DB ${sys.dbLatencyMs || 0} ms`;

    // 2. 8 Real SVG Charts
    renderAreaLineChart($('chartDailyUsers'), ch.dailyUsersGrowth || [], '#1ed760', 'rgba(30,215,96,0.18)');
    renderVerticalBarChart($('chartMonthlyUsers'), ch.monthlyUsersGrowth || [], '#38bdf8');
    renderAreaLineChart($('chartDailyPlays'), ch.dailyMusicPlays || [], '#a855f7', 'rgba(168,85,247,0.18)');
    renderHorizontalBarList($('chartTopSongs'), (an.topSongs || []).map((s) => ({ label: `${s.title} — ${s.artist}`, value: s.plays })), '');
    renderHorizontalBarList($('chartTopArtists'), (an.topArtists || []).map((a) => ({ label: a.artist, value: a.plays })), 'purple');
    renderHorizontalBarList($('chartPopularLangs'), ch.popularLanguages || [], 'amber');
    renderHorizontalBarList($('chartSearchedMovies'), ch.mostSearchedMovies || [], '');
    renderSearchSuccessGauge($('chartSearchSuccess'), ch.searchSuccessRate || {});

    // 3. Alerts Bell & Sidebar Badges
    const openDmca = dmcaState.filter((d) => String(d.status || '').toLowerCase() === 'open').length;
    const pendingSongs = Number(an.totalSongsPending || 0);
    const openMissing = missingState.filter((m) => String(m.status || 'open') === 'open').length;
    const totalAlerts = openDmca + pendingSongs;

    $('sbBadgeAlerts').textContent = String(totalAlerts);
    $('sbBadgeAlerts').classList.toggle('hidden', totalAlerts === 0);
    $('sbBadgeMissing').textContent = String(openMissing);
    $('sbBadgeMissing').classList.toggle('hidden', openMissing === 0);
    $('tbAlertCount').textContent = String(totalAlerts + openMissing);
    $('tbAlertCount').classList.toggle('hidden', totalAlerts + openMissing === 0);
    renderAlertsPopover(openDmca, pendingSongs, openMissing, Number(an.failedPlaybackCount || 0));

    // 4. Hydrate All Functional Sections
    renderUsersSection(data.guestDevices || []);
    renderSearchAnalyticsSection(an);
    renderMusicLibrarySection(an.apiHealth || {});
    renderMovieSoundtracksSection();
    renderRegionalSection(data);
    renderContentAndHomepageSection(cfg);
    notifConfigState = (cfg.dailyNotifications && typeof cfg.dailyNotifications === 'object')
      ? JSON.parse(JSON.stringify(cfg.dailyNotifications))
      : { enabled: true, paused: false, defaultTime: '19:00', templates: [] };
    renderNotificationsSection(data.notificationStats || {});
    renderModerationSection(an);
    renderApkAndSettingsSection(cfg, data.downloadLogs || []);
    renderSecurityAndRolesSection();
    renderSystemMonitoringSection(an);
  }

  function renderAlertsPopover(openDmca, pendingSongs, openMissing, failedPlays) {
    const body = $('alertsPopoverBody');
    if (!body) return;
    body.textContent = '';
    const alerts = [];
    if (openDmca > 0) alerts.push({ txt: `${openDmca} Open DMCA / Copyright Claim(s)`, sec: 'moderation', tone: 'red' });
    if (pendingSongs > 0) alerts.push({ txt: `${pendingSongs} Pending Song Submission(s)`, sec: 'moderation', tone: 'amber' });
    if (openMissing > 0) alerts.push({ txt: `${openMissing} Missing Search Queries to review`, sec: 'search', tone: 'cyan' });
    if (failedPlays > 0) alerts.push({ txt: `${failedPlays} Failed Playback Event(s)`, sec: 'system', tone: 'amber' });

    if (!alerts.length) {
      const p = document.createElement('p');
      p.className = 'card-sub';
      p.textContent = 'All clear! Zero pending alerts.';
      body.appendChild(p);
      return;
    }
    alerts.forEach((a) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pop-item';
      const s = document.createElement('span');
      s.textContent = a.txt;
      btn.append(s, makePill('Open', a.tone));
      btn.addEventListener('click', () => switchSection(a.sec));
      body.appendChild(btn);
    });
  }

  // ==========================================================================
  // SECTION 2: USER MANAGEMENT (FILTERS, SAVED FILTERS, DETAIL MODAL, SUSPEND)
  // ==========================================================================
  function getFilteredUsers() {
    const q = ($('userSearchInput') ? $('userSearchInput').value : '').trim().toLowerCase();
    const fromD = $('userDateFrom') ? $('userDateFrom').value : '';
    const toD = $('userDateTo') ? $('userDateTo').value : '';
    const now = Date.now();
    const d7 = now - 7 * 86400000;
    const d30 = now - 30 * 86400000;

    return cachedUsers.filter((u) => {
      const st = String(u.status || 'active').toLowerCase();
      const createdMs = Date.parse(u.created_at || '') || 0;
      const lastActMs = Date.parse(u.last_active || u.created_at || '') || 0;
      const dayStr = String(u.created_at || '').slice(0, 10);

      if (activeUserFilter === 'active' && st !== 'active') return false;
      if (activeUserFilter === 'suspended' && st !== 'suspended') return false;
      if (activeUserFilter === 'new' && createdMs < d7) return false;
      if (activeUserFilter === 'inactive' && lastActMs >= d30) return false;
      if (fromD && dayStr < fromD) return false;
      if (toD && dayStr > toD) return false;
      if (q && !`${u.name} ${u.email} ${u.mobile} ${u.auth_provider}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function renderSavedUserFilters() {
    const bar = $('savedUserFiltersBar');
    if (!bar) return;
    bar.textContent = '';
    let saved = [];
    try { saved = JSON.parse(localStorage.getItem(LS_SAVED_USER_FILTERS) || '[]'); } catch { saved = []; }
    if (!Array.isArray(saved) || !saved.length) { bar.classList.add('hidden'); return; }
    bar.classList.remove('hidden');
    const lbl = document.createElement('span');
    lbl.className = 'card-sub';
    lbl.textContent = 'Saved Filters:';
    bar.appendChild(lbl);
    saved.forEach((f, idx) => {
      const wrap = document.createElement('div');
      wrap.className = 'row';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.textContent = `★ ${f.label}`;
      btn.addEventListener('click', () => {
        activeUserFilter = f.filter || 'all';
        $('userSearchInput').value = f.q || '';
        $('userDateFrom').value = f.from || '';
        $('userDateTo').value = f.to || '';
        document.querySelectorAll('[data-ufilter]').forEach((c) => c.classList.toggle('active', c.dataset.ufilter === activeUserFilter));
        usersPage = 1;
        renderUsersTable();
      });
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn btn-secondary btn-sm';
      del.textContent = '✕';
      del.addEventListener('click', () => {
        saved.splice(idx, 1);
        localStorage.setItem(LS_SAVED_USER_FILTERS, JSON.stringify(saved));
        renderSavedUserFilters();
      });
      wrap.append(btn, del);
      bar.appendChild(wrap);
    });
  }

  function renderUsersTable() {
    const tbody = $('usersTableBody');
    if (!tbody) return;
    const filtered = getFilteredUsers();
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    usersPage = Math.min(usersPage, totalPages);
    const slice = filtered.slice((usersPage - 1) * PAGE_SIZE, usersPage * PAGE_SIZE);

    if (!slice.length) {
      renderEmptyTableRow(tbody, 8, 'No users match the current filter.');
      renderPagination($('usersPagination'), 0, 1, () => {});
      return;
    }

    tbody.textContent = '';
    const isSuper = hasAnyRole(['super_admin']);
    slice.forEach((u) => {
      const tr = document.createElement('tr');
      const isSusp = String(u.status || 'active') === 'suspended';
      const isVer = Number(u.verified ?? 1) === 1;

      const tdUser = document.createElement('td');
      const uName = document.createElement('div');
      uName.className = 'tbl-main-txt';
      uName.textContent = Sec.cleanUserInputText(u.name || 'User', 80);
      const uDev = document.createElement('div');
      uDev.className = 'tbl-sub-txt';
      uDev.textContent = Sec.cleanUserInputText(u.device_type || u.auth_provider || 'Direct', 60);
      tdUser.append(uName, uDev);

      const tdContact = document.createElement('td');
      const uEm = document.createElement('div');
      uEm.textContent = Sec.cleanUserInputText(u.email || '', 120);
      const uMob = document.createElement('div');
      uMob.className = 'tbl-sub-txt';
      uMob.textContent = Sec.cleanUserInputText(u.mobile || '--', 20);
      tdContact.append(uEm, uMob);

      const tdReg = document.createElement('td');
      tdReg.textContent = formatShortDate(u.created_at);

      const tdAct = document.createElement('td');
      tdAct.textContent = formatShortDate(u.last_active || u.created_at);

      const tdStatus = document.createElement('td');
      tdStatus.appendChild(makePill(isSusp ? 'Suspended' : 'Active', isSusp ? 'red' : 'green'));

      const tdVer = document.createElement('td');
      tdVer.appendChild(makePill(isVer ? 'Verified' : 'Unverified', isVer ? 'cyan' : 'amber'));

      const tdSummary = document.createElement('td');
      tdSummary.textContent = `${Number(u.submissions_count) || 0} submission(s)`;

      const tdBtns = document.createElement('td');
      const rowBtns = document.createElement('div');
      rowBtns.className = 'row';

      const detBtn = document.createElement('button');
      detBtn.type = 'button';
      detBtn.className = 'btn btn-secondary btn-sm';
      detBtn.textContent = 'Details';
      detBtn.addEventListener('click', () => openUserDetailModal(u.email));

      const suspBtn = document.createElement('button');
      suspBtn.type = 'button';
      suspBtn.className = isSusp ? 'btn btn-primary btn-sm' : 'btn btn-warn btn-sm';
      suspBtn.textContent = isSusp ? 'Reactivate' : 'Suspend';
      suspBtn.addEventListener('click', () => toggleUserSuspension(u, !isSusp));

      rowBtns.append(detBtn, suspBtn);
      if (isSuper) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-danger btn-sm';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', () => deleteMemberByEmail(u.email));
        rowBtns.appendChild(delBtn);
      }
      tdBtns.appendChild(rowBtns);

      tr.append(tdUser, tdContact, tdReg, tdAct, tdStatus, tdVer, tdSummary, tdBtns);
      tbody.appendChild(tr);
    });

    renderPagination($('usersPagination'), filtered.length, usersPage, (p) => { usersPage = p; renderUsersTable(); });
  }

  function renderUsersSection(guestDevices) {
    renderSavedUserFilters();
    renderUsersTable();

    const gBody = $('guestDevicesBody');
    if (!gBody) return;
    if (!guestDevices.length) {
      renderEmptyTableRow(gBody, 5, 'No guest devices tracked yet.');
      return;
    }
    gBody.textContent = '';
    guestDevices.forEach((g) => {
      const mins = Math.floor((Number(g.used_seconds) || 0) / 60);
      const secs = (Number(g.used_seconds) || 0) % 60;
      const tr = document.createElement('tr');
      [g.device_type, `${mins}m ${secs}s / 30m`, g.usage_date, formatShortDate(g.updated_at)].forEach((val) => {
        const td = document.createElement('td');
        td.textContent = Sec.cleanUserInputText(val || '', 120);
        tr.appendChild(td);
      });
      const tdA = document.createElement('td');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-secondary btn-sm';
      btn.textContent = 'Reset 30m';
      btn.addEventListener('click', () => resetGuestDevice(g.device_key));
      tdA.appendChild(btn);
      tr.appendChild(tdA);
      gBody.appendChild(tr);
    });
  }

  async function openUserDetailModal(email) {
    if (!adminSessionToken) return;
    $('udTitle').textContent = `Account: ${email}`;
    const body = $('udBody');
    body.textContent = '';
    const sk = document.createElement('div');
    sk.className = 'skel';
    body.appendChild(sk);
    $('admUserDetailModal').classList.remove('hidden');

    try {
      const res = await fetch(`${API_BASE}/api/admin/users/detail?email=${encodeURIComponent(email)}`, {
        headers: { 'X-Admin-Token': adminSessionToken }
      });
      const data = await res.json();
      if (!res.ok || !data.user) throw new Error(data.error || 'Could not fetch user details.');
      const u = data.user;
      const subs = Array.isArray(data.submissions) ? data.submissions : [];
      body.textContent = '';

      const grid = document.createElement('div');
      grid.className = 'grid-2';
      [
        ['Full Name', u.name],
        ['Email', u.email],
        ['Mobile', u.mobile],
        ['Plan', u.plan || 'lifetime_free'],
        ['Auth Method / Device', u.device_type || u.auth_provider],
        ['Registered', formatShortDate(u.created_at)],
        ['Last Active', formatShortDate(u.last_active)],
        ['Account Status', `${String(u.status || 'active').toUpperCase()} • ${u.verified ? 'VERIFIED' : 'UNVERIFIED'}`]
      ].forEach(([k, v]) => {
        const box = document.createElement('div');
        box.className = 'mini-metric';
        const l = document.createElement('div'); l.className = 'mini-metric-l'; l.textContent = k;
        const val = document.createElement('div'); val.className = 'tbl-main-txt'; val.textContent = Sec.cleanUserInputText(v || '--', 120);
        box.append(l, val);
        grid.appendChild(box);
      });
      body.appendChild(grid);

      // Verification & Admin Note form
      const ctrlCard = document.createElement('div');
      ctrlCard.className = 'card stack-sm';
      const noteIn = document.createElement('input');
      noteIn.type = 'text';
      noteIn.className = 'input';
      noteIn.maxLength = 240;
      noteIn.placeholder = 'Internal support / moderation note...';
      noteIn.value = u.admin_note || '';

      const btnRow = document.createElement('div');
      btnRow.className = 'row';
      const verBtn = document.createElement('button');
      verBtn.type = 'button';
      verBtn.className = 'btn btn-secondary btn-sm';
      verBtn.textContent = u.verified ? 'Mark Unverified' : '✓ Verify Account';
      verBtn.addEventListener('click', async () => {
        await updateUserStatusApi(u.email, { verified: !u.verified, adminNote: noteIn.value.trim() });
        openUserDetailModal(u.email);
      });
      const saveNoteBtn = document.createElement('button');
      saveNoteBtn.type = 'button';
      saveNoteBtn.className = 'btn btn-primary btn-sm';
      saveNoteBtn.textContent = 'Save Support Note';
      saveNoteBtn.addEventListener('click', async () => {
        await updateUserStatusApi(u.email, { adminNote: noteIn.value.trim() });
      });
      btnRow.append(verBtn, saveNoteBtn);
      ctrlCard.append(noteIn, btnRow);
      body.appendChild(ctrlCard);

      const subTitle = document.createElement('h4');
      subTitle.textContent = `User Activity — Submitted Songs (${subs.length})`;
      body.appendChild(subTitle);
      if (!subs.length) {
        const p = document.createElement('p');
        p.className = 'card-sub';
        p.textContent = 'No community song submissions by this user.';
        body.appendChild(p);
      } else {
        const wrap = document.createElement('div');
        wrap.className = 'table-wrap';
        const tbl = document.createElement('table');
        tbl.className = 'data-table';
        const tb = document.createElement('tbody');
        subs.forEach((s) => {
          const tr = document.createElement('tr');
          [s.title, s.artist, String(s.moderation_status || '').toUpperCase(), formatShortDate(s.created_at)].forEach((c) => {
            const td = document.createElement('td'); td.textContent = Sec.cleanUserInputText(c || '', 90); tr.appendChild(td);
          });
          tb.appendChild(tr);
        });
        tbl.appendChild(tb);
        wrap.appendChild(tbl);
        body.appendChild(wrap);
      }
    } catch (err) {
      body.textContent = '';
      const p = document.createElement('p');
      p.className = 'status-inline error';
      p.textContent = err.message || 'Failed to load user details.';
      body.appendChild(p);
    }
  }

  async function updateUserStatusApi(email, patch) {
    const res = await fetch(`${API_BASE}/api/admin/users/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ email, ...patch })
    });
    const data = await res.json();
    if (!res.ok) { showToast(data.error || 'User update failed.', 'error'); return false; }
    showToast(`Updated account status for ${email}`);
    await loadAdminData();
    return true;
  }

  async function toggleUserSuspension(user, suspend) {
    const res = await showConfirmModal({
      title: suspend ? `Suspend ${user.name || user.email}?` : `Reactivate ${user.name || user.email}?`,
      message: suspend
        ? 'Suspended users cannot sign in until reactivated. Their existing data and playlists remain completely preserved.'
        : 'This user will immediately regain login access to SANDIFY.',
      confirmText: suspend ? 'Suspend Account' : 'Reactivate Account',
      danger: suspend,
      askReason: suspend,
      reasonLabel: 'Suspension Reason (shown on login attempt)'
    });
    if (!res.confirmed) return;
    await updateUserStatusApi(user.email, {
      status: suspend ? 'suspended' : 'active',
      suspendReason: res.reason
    });
  }

  async function deleteMemberByEmail(email) {
    const conf = await showConfirmModal({
      title: 'Permanently Delete User Account?',
      message: `This will permanently delete ${email} and anonymize their song submissions per DPDP Act. This cannot be undone.`,
      confirmText: 'Delete Account',
      danger: true
    });
    if (!conf.confirmed) return;
    const res = await fetch(`${API_BASE}/api/admin/users/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ email })
    });
    if (res.ok) { showToast(`Deleted user ${email}`); await loadAdminData(); }
    else { const d = await res.json().catch(() => ({})); showToast(d.error || 'Delete failed.', 'error'); }
  }

  async function resetGuestDevice(deviceKey) {
    const res = await fetch(`${API_BASE}/api/admin/guests/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ deviceKey })
    });
    if (res.ok) { showToast('Guest 30-minute timer reset!'); await loadAdminData(); }
  }

  // ==========================================================================
  // SECTION 3: SEARCH ANALYTICS & MISSING QUERIES
  // ==========================================================================
  function renderSearchAnalyticsSection(an) {
    const sr = (an.charts && an.charts.searchSuccessRate) || {};
    const sa = an.searchAnalytics || {};
    $('saTotalSearches').textContent = String(Number(sr.totalSearches) || 0);
    $('saSuccessRate').textContent = `${Number(sr.successRatePct) || 0}%`;
    $('saTotalClicks').textContent = String(Number(sr.totalClicks) || 0);
    $('saAvgMs').textContent = `${Number(sr.avgResponseMs) || 0} ms`;

    const fillSmall = (tbodyId, list, cols) => {
      const tb = $(tbodyId);
      if (!tb) return;
      if (!list || !list.length) { renderEmptyTableRow(tb, cols, 'No recorded search logs yet.'); return; }
      tb.textContent = '';
      list.forEach((r) => {
        const tr = document.createElement('tr');
        [r.label || r.query_norm, String(r.searches || 0), String(r.clicks || 0)].forEach((v) => {
          const td = document.createElement('td'); td.textContent = Sec.cleanUserInputText(v, 80); tr.appendChild(td);
        });
        tb.appendChild(tr);
      });
    };
    fillSmall('saTopSongsBody', sa.mostSearchedSongs, 3);
    fillSmall('saTopMoviesBody', sa.mostSearchedMovies, 3);
    fillSmall('saTopArtistsBody', sa.mostSearchedArtists, 3);

    renderMissingQueriesTable();
  }

  function renderMissingQueriesTable() {
    const tb = $('admMissingBody');
    if (!tb) return;
    const q = ($('missingSearchInput') ? $('missingSearchInput').value : '').trim().toLowerCase();
    const filtered = missingState.filter((m) => !q || `${m.sample_query} ${m.detected_language} ${m.detected_region}`.toLowerCase().includes(q));
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    missingPage = Math.min(missingPage, totalPages);
    const slice = filtered.slice((missingPage - 1) * PAGE_SIZE, missingPage * PAGE_SIZE);

    if (!slice.length) {
      renderEmptyTableRow(tb, 6, 'No missing search queries recorded.');
      renderPagination($('missingPagination'), 0, 1, () => {});
      return;
    }

    const canEdit = hasAnyRole(['super_admin', 'content_manager', 'moderator']);
    tb.textContent = '';
    slice.forEach((m) => {
      const tr = document.createElement('tr');
      const tdQ = document.createElement('td');
      const qm = document.createElement('div'); qm.className = 'tbl-main-txt'; qm.textContent = m.sample_query;
      tdQ.appendChild(qm);

      const tdL = document.createElement('td');
      tdL.textContent = `${m.detected_language || '--'} / ${m.detected_region || '--'}`;

      const tdH = document.createElement('td');
      tdH.appendChild(makePill(String(m.hit_count || 1), 'amber'));

      const tdS = document.createElement('td');
      const st = String(m.status || 'open').toLowerCase();
      tdS.appendChild(makePill(st, st === 'resolved' ? 'green' : st === 'open' ? 'amber' : 'muted'));

      const tdT = document.createElement('td');
      tdT.textContent = formatShortDate(m.last_seen_at);

      const tdA = document.createElement('td');
      const row = document.createElement('div');
      row.className = 'row';
      if (canEdit) {
        const addReg = document.createElement('button');
        addReg.type = 'button';
        addReg.className = 'btn btn-primary btn-sm';
        addReg.textContent = '+ Regional';
        addReg.addEventListener('click', () => {
          switchSection('regional');
          resetRegionalForm();
          $('regTitle').value = m.sample_query || '';
          $('regTitle').focus();
        });
        const addOst = document.createElement('button');
        addOst.type = 'button';
        addOst.className = 'btn btn-secondary btn-sm';
        addOst.textContent = '+ Movie OST';
        addOst.addEventListener('click', () => {
          switchSection('movies');
          resetMovieOstForm();
          $('msMovieName').value = m.sample_query || '';
          $('msMovieName').focus();
        });
        const doneBtn = document.createElement('button');
        doneBtn.type = 'button';
        doneBtn.className = 'btn btn-secondary btn-sm';
        doneBtn.textContent = '✓ Resolve';
        doneBtn.addEventListener('click', () => updateMissingQuery(m.query_norm, 'resolved'));
        row.append(addReg, addOst, doneBtn);
      } else {
        row.appendChild(makePill('Read-only', 'muted'));
      }
      tdA.appendChild(row);
      tr.append(tdQ, tdL, tdH, tdS, tdT, tdA);
      tb.appendChild(tr);
    });
    renderPagination($('missingPagination'), filtered.length, missingPage, (p) => { missingPage = p; renderMissingQueriesTable(); });
  }

  async function updateMissingQuery(queryNorm, status) {
    const res = await fetch(`${API_BASE}/api/admin/missing/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ queryNorm, status })
    });
    if (res.ok) { showToast(`Marked "${queryNorm}" as ${status}`); await loadAdminData(); }
  }

  // ==========================================================================
  // SECTION 4: MUSIC MANAGEMENT SYSTEM & BULK ACTIONS
  // ==========================================================================
  function updateSongsBulkBar() {
    const bar = $('songsBulkBar');
    if (!bar) return;
    bar.classList.toggle('hidden', selectedSongIds.size === 0);
    if ($('songsBulkCount')) $('songsBulkCount').textContent = `${selectedSongIds.size} song(s) selected`;
  }

  function renderMusicLibrarySection(apiHealth) {
    renderSongsTable();
    const grid = $('musicSourcesGrid');
    if (!grid) return;
    grid.textContent = '';
    const sources = [
      ['YouTube Official API v3', Boolean(apiHealth.youtubeApiV3), 'Visible Compliant Embeds'],
      ['Audius Licensed Discovery', true, 'Direct Independent Streams'],
      ['Jamendo Licensed API', Boolean(apiHealth.jamendoApi), 'Optional CC Direct Audio'],
      ['Artist Verified Uploads', true, 'Admin-Moderated Direct URLs']
    ];
    sources.forEach(([name, active, sub]) => {
      const tile = document.createElement('div');
      tile.className = 'health-tile';
      const top = document.createElement('div'); top.className = 'row-between';
      const t = document.createElement('strong'); t.textContent = name;
      top.append(t, makePill(active ? 'Active' : 'Optional', active ? 'green' : 'muted'));
      const s = document.createElement('div'); s.className = 'card-sub'; s.textContent = sub;
      tile.append(top, s);
      grid.appendChild(tile);
    });
  }

  function renderSongsTable() {
    const tb = $('admSongsBody');
    if (!tb) return;
    const q = ($('songFilterInput') ? $('songFilterInput').value : '').trim().toLowerCase();
    const filtered = songsState.filter((s) => {
      if (activeModFilter !== 'all' && (s.moderationStatus || 'approved') !== activeModFilter) return false;
      if (q && !`${s.title} ${s.artist} ${s.addedBy}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    songsPage = Math.min(songsPage, totalPages);
    const slice = filtered.slice((songsPage - 1) * PAGE_SIZE, songsPage * PAGE_SIZE);

    if (!slice.length) {
      renderEmptyTableRow(tb, 8, 'No songs match this filter.');
      renderPagination($('songsPagination'), 0, 1, () => {});
      updateSongsBulkBar();
      return;
    }

    tb.textContent = '';
    slice.forEach((song) => {
      const realIdx = songsState.indexOf(song);
      const tr = document.createElement('tr');

      const tdChk = document.createElement('td');
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = selectedSongIds.has(song.id);
      chk.addEventListener('change', () => {
        if (chk.checked) selectedSongIds.add(song.id);
        else selectedSongIds.delete(song.id);
        updateSongsBulkBar();
      });
      tdChk.appendChild(chk);

      const tdSong = document.createElement('td');
      const wrap = document.createElement('div');
      wrap.className = 'tbl-title-cell';
      const img = document.createElement('img');
      img.className = 'tbl-thumb';
      img.src = Sec.safeUrl(song.cover || '') || '/icons/icon-192.png';
      img.alt = song.title;
      const meta = document.createElement('div');
      const mt = document.createElement('div'); mt.className = 'tbl-main-txt'; mt.textContent = song.title;
      const ma = document.createElement('div'); ma.className = 'tbl-sub-txt'; ma.textContent = song.artist;
      meta.append(mt, ma);
      wrap.append(img, meta);
      tdSong.appendChild(wrap);

      const tdSrc = document.createElement('td');
      tdSrc.textContent = `${song.sourcePlatform || 'web'} (${song.licenseType || 'embed'})`;

      const tdBy = document.createElement('td');
      tdBy.textContent = Sec.cleanUserInputText(song.addedBy || 'admin', 60);

      const tdSt = document.createElement('td');
      const st = String(song.moderationStatus || 'approved');
      tdSt.appendChild(makePill(st, st === 'approved' ? 'green' : st === 'pending' ? 'amber' : 'red'));

      const tdFeat = document.createElement('td');
      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = song.isFeatured ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm';
      pinBtn.textContent = song.isFeatured ? '★ Pinned' : 'Pin';
      pinBtn.addEventListener('click', () => toggleSongPin(song));
      tdFeat.appendChild(pinBtn);

      const tdOrd = document.createElement('td');
      const ordRow = document.createElement('div'); ordRow.className = 'row';
      const up = document.createElement('button'); up.type = 'button'; up.className = 'btn btn-secondary btn-sm'; up.textContent = '↑'; up.disabled = realIdx <= 0;
      up.addEventListener('click', () => { [songsState[realIdx - 1], songsState[realIdx]] = [songsState[realIdx], songsState[realIdx - 1]]; renderSongsTable(); });
      const dn = document.createElement('button'); dn.type = 'button'; dn.className = 'btn btn-secondary btn-sm'; dn.textContent = '↓'; dn.disabled = realIdx >= songsState.length - 1;
      dn.addEventListener('click', () => { [songsState[realIdx + 1], songsState[realIdx]] = [songsState[realIdx], songsState[realIdx + 1]]; renderSongsTable(); });
      ordRow.append(up, dn);
      tdOrd.appendChild(ordRow);

      const tdAct = document.createElement('td');
      const actRow = document.createElement('div'); actRow.className = 'row';
      if (st !== 'approved') {
        const appB = document.createElement('button'); appB.type = 'button'; appB.className = 'btn btn-primary btn-sm'; appB.textContent = 'Approve';
        appB.addEventListener('click', () => setSongModeration(song, 'approved'));
        actRow.appendChild(appB);
      }
      const edB = document.createElement('button'); edB.type = 'button'; edB.className = 'btn btn-secondary btn-sm'; edB.textContent = 'Edit';
      edB.addEventListener('click', () => openEditSongModal(song));
      const dlB = document.createElement('button'); dlB.type = 'button'; dlB.className = 'btn btn-danger btn-sm'; dlB.textContent = 'Remove';
      dlB.addEventListener('click', () => deleteSongById(song));
      actRow.append(edB, dlB);
      tdAct.appendChild(actRow);

      tr.append(tdChk, tdSong, tdSrc, tdBy, tdSt, tdFeat, tdOrd, tdAct);
      tb.appendChild(tr);
    });
    renderPagination($('songsPagination'), filtered.length, songsPage, (p) => { songsPage = p; renderSongsTable(); });
    updateSongsBulkBar();
  }

  async function runBulkSongAction(action) {
    const ids = [...selectedSongIds];
    if (!ids.length) return;
    if (action === 'delete') {
      const conf = await showConfirmModal({
        title: `Delete ${ids.length} Selected Songs?`,
        message: 'Selected tracks will be permanently removed from Sandify.',
        confirmText: `Delete ${ids.length} Songs`,
        danger: true
      });
      if (!conf.confirmed) return;
    }
    const res = await fetch(`${API_BASE}/api/admin/songs/bulk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ ids, action })
    });
    const data = await res.json();
    if (res.ok) {
      selectedSongIds.clear();
      showToast(`Bulk ${action} applied to ${data.count} song(s)!`);
      await loadAdminData();
    } else {
      showToast(data.error || 'Bulk action failed.', 'error');
    }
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
    if (res.ok) {
      $('admEditSongModal').classList.add('hidden');
      showToast(`Updated "${payload.title}"`);
      await loadAdminData();
    } else {
      const d = await res.json().catch(() => ({}));
      showToast(d.error || 'Update failed.', 'error');
    }
  }

  async function setSongModeration(song, status) {
    const res = await fetch(`${API_BASE}/api/admin/songs/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ id: song.id, moderationStatus: status })
    });
    if (res.ok) { showToast(`"${song.title}" marked ${status.toUpperCase()}`); await loadAdminData(); }
  }

  async function toggleSongPin(song) {
    const res = await fetch(`${API_BASE}/api/admin/songs/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ id: song.id, isFeatured: !song.isFeatured })
    });
    if (res.ok) { showToast(`Updated Featured pin for "${song.title}"`); await loadAdminData(); }
  }

  async function deleteSongById(song) {
    const conf = await showConfirmModal({
      title: 'Remove Song?',
      message: `Remove "${song.title}" by ${song.artist} from Sandify?`,
      confirmText: 'Remove Song',
      danger: true
    });
    if (!conf.confirmed) return;
    const res = await fetch(`${API_BASE}/api/admin/songs/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ id: song.id })
    });
    if (res.ok) { showToast('Song removed.'); await loadAdminData(); }
  }

  async function saveSongOrder() {
    if (!songsState.length) return;
    const res = await fetch(`${API_BASE}/api/admin/songs/reorder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({ orderedIds: songsState.map((s) => s.id) })
    });
    if (res.ok) { showToast('Song sort order saved live!'); await loadAdminData(); }
  }

  async function handleAdminAddSong(e) {
    e.preventDefault();
    await Sec.locks.run('adm-add-song', async () => {
      $('btnAdmAddSong').disabled = true;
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
        showToast('Verified song published live!');
        await loadAdminData();
      } catch (err) {
        showToast(err.message || 'Add song error.', 'error');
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
    try {
      const res = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(q)}&limit=6`);
      const data = await res.json();
      const list = Array.isArray(data.tracks) ? data.tracks : [];
      if (!list.length) {
        const p = document.createElement('p'); p.className = 'card-sub'; p.textContent = 'No tracks found.'; host.appendChild(p); return;
      }
      list.forEach((tr) => {
        const row = document.createElement('div');
        row.className = 'order-row';
        const left = document.createElement('div'); left.className = 'tbl-title-cell';
        const img = document.createElement('img'); img.className = 'tbl-thumb'; img.src = Sec.safeUrl(tr.cover || '') || '/icons/icon-192.png'; img.alt = tr.title;
        const m = document.createElement('div');
        const t = document.createElement('div'); t.className = 'tbl-main-txt'; t.textContent = tr.title;
        const a = document.createElement('div'); a.className = 'tbl-sub-txt'; a.textContent = tr.artist;
        m.append(t, a); left.append(img, m);

        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'btn btn-primary btn-sm'; btn.textContent = '+ Pin';
        btn.addEventListener('click', async () => {
          const r2 = await fetch(`${API_BASE}/api/admin/songs/add`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
            body: JSON.stringify({ directTrack: true, title: tr.title, artist: tr.artist, cover: tr.cover, audioUrl: tr.audioUrl, youtubeId: tr.youtubeId || '', isFeatured: true })
          });
          if (r2.ok) { showToast(`Pinned "${tr.title}" to Home!`); await loadAdminData(); }
        });
        row.append(left, btn);
        host.appendChild(row);
      });
    } catch {
      showToast('Quick search failed.', 'error');
    }
  }

  // ==========================================================================
  // SECTION 5: MOVIE SOUNDTRACK MANAGER (GROUPED BY MOVIE + BULK + EDIT MOVIE)
  // ==========================================================================
  function resetMovieOstForm() {
    $('msEditId').value = '';
    $('msMovieName').value = '';
    $('msAltMovieName').value = '';
    $('msYear').value = '';
    $('msLanguage').value = 'hindi';
    $('msAlbumName').value = '';
    $('msSongName').value = '';
    $('msArtist').value = '';
    $('msLabel').value = '';
    $('msSource').value = 'youtube_official';
    $('msStatus').value = 'verified';
    $('msTrackNum').value = '1';
    $('msOfficialLink').value = '';
    $('msAudioUrl').value = '';
    $('msCoverUrl').value = '';
    $('msFormHeading').textContent = 'Add / Edit Single Movie Soundtrack Song';
    $('btnCancelMsEdit').classList.add('hidden');
  }

  function renderMovieSoundtracksSection() {
    const host = $('admMovieGroupsHost');
    if (!host) return;
    host.textContent = '';
    const q = ($('msFilterInput') ? $('msFilterInput').value : '').trim().toLowerCase();
    const filtered = movieOstState.filter((r) => {
      if (activeMsFilter !== 'all' && String(r.language || '').toLowerCase() !== activeMsFilter) return false;
      if (q && !`${r.movie_name} ${r.alt_movie_name} ${r.album_name} ${r.song_name} ${r.artist}`.toLowerCase().includes(q)) return false;
      return true;
    });

    if (!filtered.length) {
      const p = document.createElement('p');
      p.className = 'card-sub';
      p.textContent = 'No mapped movie soundtracks match this filter yet. Use "+ Add Movie & Multiple Songs" or the form above.';
      host.appendChild(p);
      return;
    }

    // Group tracks by Movie Name
    const groups = new Map();
    filtered.forEach((r) => {
      const key = r.movie_name || 'Unknown Movie';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    });

    for (const [movieName, tracks] of groups.entries()) {
      const first = tracks[0];
      const verifiedCnt = tracks.filter((t) => t.verification_status === 'verified').length;
      const card = document.createElement('div');
      card.className = 'movie-group-card';

      const head = document.createElement('div');
      head.className = 'movie-group-head';
      const left = document.createElement('div');
      const ttl = document.createElement('div');
      ttl.className = 'tbl-main-txt';
      ttl.textContent = `${movieName}${first.release_year ? ` (${first.release_year})` : ''}`;
      const sub = document.createElement('div');
      sub.className = 'tbl-sub-txt';
      sub.textContent = `${String(first.language || 'hindi').toUpperCase()} • Album: ${first.album_name || movieName}${first.alt_movie_name ? ` • Alt: ${first.alt_movie_name}` : ''}`;
      left.append(ttl, sub);

      const right = document.createElement('div');
      right.className = 'row';
      right.appendChild(makePill(`${verifiedCnt}/${tracks.length} Verified`, verifiedCnt === tracks.length ? 'green' : 'amber'));

      const editMovieBtn = document.createElement('button');
      editMovieBtn.type = 'button';
      editMovieBtn.className = 'btn btn-secondary btn-sm';
      editMovieBtn.textContent = 'Edit Movie';
      editMovieBtn.addEventListener('click', () => {
        $('meOldName').value = movieName;
        $('meNewName').value = movieName;
        $('meAltName').value = first.alt_movie_name || '';
        $('meYear').value = first.release_year ? String(first.release_year) : '';
        $('meLang').value = first.language || 'hindi';
        $('meAlbum').value = first.album_name || movieName;
        $('meLabel').value = first.music_label || '';
        $('admMovieEditModal').classList.remove('hidden');
      });

      const addTrackBtn = document.createElement('button');
      addTrackBtn.type = 'button';
      addTrackBtn.className = 'btn btn-primary btn-sm';
      addTrackBtn.textContent = '+ Add Song';
      addTrackBtn.addEventListener('click', () => {
        resetMovieOstForm();
        $('msMovieName').value = movieName;
        $('msAltMovieName').value = first.alt_movie_name || '';
        $('msYear').value = first.release_year ? String(first.release_year) : '';
        $('msLanguage').value = first.language || 'hindi';
        $('msAlbumName').value = first.album_name || movieName;
        $('msLabel').value = first.music_label || '';
        $('msTrackNum').value = String(tracks.length + 1);
        $('msSongName').focus();
      });

      right.append(editMovieBtn, addTrackBtn);
      head.append(left, right);
      card.appendChild(head);

      const tWrap = document.createElement('div');
      tWrap.className = 'table-wrap';
      const tbl = document.createElement('table');
      tbl.className = 'data-table';
      const tb = document.createElement('tbody');
      tracks.forEach((r) => {
        const tr = document.createElement('tr');
        const tdNum = document.createElement('td'); tdNum.textContent = `#${r.track_number || 1}`;
        const tdSong = document.createElement('td');
        const sn = document.createElement('div'); sn.className = 'tbl-main-txt'; sn.textContent = r.song_name;
        const sa = document.createElement('div'); sa.className = 'tbl-sub-txt'; sa.textContent = r.artist;
        tdSong.append(sn, sa);
        const tdSrc = document.createElement('td'); tdSrc.textContent = r.verified_source || 'youtube_official';
        const tdSt = document.createElement('td');
        tdSt.appendChild(makePill(r.verification_status || 'verified', r.verification_status === 'verified' ? 'green' : 'amber'));
        const tdAct = document.createElement('td');
        const aRow = document.createElement('div'); aRow.className = 'row';
        const ed = document.createElement('button'); ed.type = 'button'; ed.className = 'btn btn-secondary btn-sm'; ed.textContent = 'Edit';
        ed.addEventListener('click', () => {
          $('msEditId').value = r.id;
          $('msMovieName').value = r.movie_name || '';
          $('msAltMovieName').value = r.alt_movie_name || '';
          $('msYear').value = r.release_year ? String(r.release_year) : '';
          $('msLanguage').value = r.language || 'hindi';
          $('msAlbumName').value = r.album_name || '';
          $('msSongName').value = r.song_name || '';
          $('msArtist').value = r.artist || '';
          $('msLabel').value = r.music_label || '';
          $('msSource').value = r.verified_source || 'youtube_official';
          $('msStatus').value = r.verification_status || 'verified';
          $('msTrackNum').value = String(r.track_number || 1);
          $('msOfficialLink').value = r.official_link || '';
          $('msAudioUrl').value = r.audio_url || '';
          $('msCoverUrl').value = r.cover_url || '';
          $('msFormHeading').textContent = `Editing: ${r.movie_name} — ${r.song_name}`;
          $('btnCancelMsEdit').classList.remove('hidden');
          $('msSongName').focus();
        });
        const del = document.createElement('button'); del.type = 'button'; del.className = 'btn btn-danger btn-sm'; del.textContent = 'Unmap';
        del.addEventListener('click', async () => {
          const conf = await showConfirmModal({
            title: 'Remove Incorrect Soundtrack Mapping?',
            message: `Remove "${r.song_name}" from "${r.movie_name}"?`,
            confirmText: 'Remove Mapping',
            danger: true
          });
          if (!conf.confirmed) return;
          const res = await fetch(`${API_BASE}/api/admin/movies/delete`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
            body: JSON.stringify({ id: r.id })
          });
          if (res.ok) { showToast('Mapping removed & KV cache refreshed!'); await loadAdminData(); }
        });
        aRow.append(ed, del);
        tdAct.appendChild(aRow);
        tr.append(tdNum, tdSong, tdSrc, tdSt, tdAct);
        tb.appendChild(tr);
      });
      tbl.appendChild(tb);
      tWrap.appendChild(tbl);
      card.appendChild(tWrap);
      host.appendChild(card);
    }
  }

  async function handleMovieOstFormSubmit(e) {
    e.preventDefault();
    await Sec.locks.run('adm-ms-save', async () => {
      $('btnSaveMovieOst').disabled = true;
      try {
        const res = await fetch(`${API_BASE}/api/admin/movies/save`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
          body: JSON.stringify({
            id: $('msEditId').value.trim(),
            movieName: $('msMovieName').value.trim(),
            altMovieName: $('msAltMovieName').value.trim(),
            releaseYear: Number($('msYear').value) || 0,
            language: $('msLanguage').value,
            albumName: $('msAlbumName').value.trim(),
            songName: $('msSongName').value.trim(),
            artist: $('msArtist').value.trim(),
            musicLabel: $('msLabel').value.trim(),
            verifiedSource: $('msSource').value,
            verificationStatus: $('msStatus').value,
            trackNumber: Number($('msTrackNum').value) || 1,
            officialLink: $('msOfficialLink').value.trim(),
            audioUrl: $('msAudioUrl').value.trim(),
            coverUrl: $('msCoverUrl').value.trim()
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not save soundtrack.');
        resetMovieOstForm();
        showToast('Movie soundtrack track saved & KV cache refreshed!');
        await loadAdminData();
      } catch (err) {
        showToast(err.message || 'Save failed.', 'error');
      } finally {
        $('btnSaveMovieOst').disabled = false;
      }
    });
  }

  async function handleMovieBulkSubmit(e) {
    e.preventDefault();
    const lines = $('mbSongsLines').value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const songs = lines.map((line, i) => {
      const parts = line.split('|').map((p) => p.trim());
      return {
        songName: parts[0] || '',
        artist: parts[1] || 'Soundtrack Artist',
        officialLink: parts[2] || '',
        verifiedSource: (parts[2] && parts[2].includes('youtu')) ? 'youtube_official' : 'artist_licensed',
        trackNumber: i + 1,
        verificationStatus: 'verified'
      };
    }).filter((s) => s.songName);

    if (!songs.length) { showToast('Enter at least one valid line: Song Name | Artist | Official URL', 'error'); return; }
    const res = await fetch(`${API_BASE}/api/admin/movies/bulk-save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({
        movieName: $('mbMovieName').value.trim(),
        altMovieName: $('mbAltName').value.trim(),
        releaseYear: Number($('mbYear').value) || 0,
        language: $('mbLang').value,
        albumName: $('mbAlbum').value.trim(),
        musicLabel: $('mbLabel').value.trim(),
        songs
      })
    });
    const data = await res.json();
    if (res.ok) {
      $('admMovieBulkModal').classList.add('hidden');
      $('mbSongsLines').value = '';
      showToast(`Published ${data.added} movie soundtrack tracks live!`);
      await loadAdminData();
    } else {
      showToast(data.error || 'Bulk publish failed.', 'error');
    }
  }

  async function handleMovieEditSubmit(e) {
    e.preventDefault();
    const res = await fetch(`${API_BASE}/api/admin/movies/edit-movie`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({
        oldMovieName: $('meOldName').value,
        movieName: $('meNewName').value.trim(),
        altMovieName: $('meAltName').value.trim(),
        releaseYear: Number($('meYear').value) || 0,
        language: $('meLang').value.trim(),
        albumName: $('meAlbum').value.trim(),
        musicLabel: $('meLabel').value.trim()
      })
    });
    if (res.ok) {
      $('admMovieEditModal').classList.add('hidden');
      showToast('Updated movie metadata across all tracks!');
      await loadAdminData();
    } else {
      const d = await res.json().catch(() => ({}));
      showToast(d.error || 'Could not update movie.', 'error');
    }
  }

  // ==========================================================================
  // SECTION 6: REGIONAL CATALOGUE
  // ==========================================================================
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
    $('regFormHeading').textContent = 'Add / Edit Regional Track';
    $('btnCancelRegEdit').classList.add('hidden');
  }

  function renderRegionalSection(data) {
    if (data && $('regYtQuotaLine')) {
      const qUsed = Number(data.ytQuotaCallsToday) || 0;
      const qCap = Number(data.ytQuotaCapToday) || 85;
      $('regYtQuotaLine').textContent = `Manage verified regional songs (Official YouTube / Licensed only). Today's YouTube API search calls: ${qUsed}/${qCap} (12h KV cache active).`;
    }
    const tb = $('admRegionalBody');
    if (!tb) return;
    const q = ($('regSearchInput') ? $('regSearchInput').value : '').trim().toLowerCase();
    const filtered = regionalState.filter((r) => {
      const lang = String(r.language || '').toLowerCase();
      if (activeRegFilter === 'other' && ['marwadi', 'rajasthani', 'gujarati'].includes(lang)) return false;
      if (activeRegFilter !== 'all' && activeRegFilter !== 'other' && lang !== activeRegFilter) return false;
      if (q && !`${r.title} ${r.artist} ${r.language} ${r.region} ${r.category}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    regionalPage = Math.min(regionalPage, totalPages);
    const slice = filtered.slice((regionalPage - 1) * PAGE_SIZE, regionalPage * PAGE_SIZE);

    if (!slice.length) {
      renderEmptyTableRow(tb, 6, 'No regional tracks match this filter.');
      renderPagination($('regionalPagination'), 0, 1, () => {});
      return;
    }

    tb.textContent = '';
    slice.forEach((r) => {
      const tr = document.createElement('tr');
      const tdT = document.createElement('td');
      const wrap = document.createElement('div'); wrap.className = 'tbl-title-cell';
      const img = document.createElement('img'); img.className = 'tbl-thumb'; img.src = Sec.safeUrl(r.cover_url || '') || '/icons/icon-192.png'; img.alt = r.title;
      const m = document.createElement('div');
      const t = document.createElement('div'); t.className = 'tbl-main-txt'; t.textContent = r.title;
      const a = document.createElement('div'); a.className = 'tbl-sub-txt'; a.textContent = r.artist;
      m.append(t, a); wrap.append(img, m); tdT.appendChild(wrap);

      const tdLR = document.createElement('td'); tdLR.textContent = `${String(r.language || '').toUpperCase()} / ${r.region}`;
      const tdCat = document.createElement('td'); tdCat.textContent = r.category || 'Folk';
      const tdSrc = document.createElement('td'); tdSrc.textContent = r.source_type || 'youtube_official';
      const tdSt = document.createElement('td'); tdSt.appendChild(makePill(r.verification_status || 'verified', r.verification_status === 'verified' ? 'green' : 'amber'));

      const tdAct = document.createElement('td');
      const row = document.createElement('div'); row.className = 'row';
      const ed = document.createElement('button'); ed.type = 'button'; ed.className = 'btn btn-secondary btn-sm'; ed.textContent = 'Edit';
      ed.addEventListener('click', () => {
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
        $('regFormHeading').textContent = `Editing: ${r.title}`;
        $('btnCancelRegEdit').classList.remove('hidden');
      });
      const dl = document.createElement('button'); dl.type = 'button'; dl.className = 'btn btn-danger btn-sm'; dl.textContent = 'Delete';
      dl.addEventListener('click', async () => {
        const conf = await showConfirmModal({ title: 'Delete Regional Track?', message: `Delete "${r.title}" from Regional Catalogue?`, confirmText: 'Delete' });
        if (!conf.confirmed) return;
        const res = await fetch(`${API_BASE}/api/admin/regional/delete`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
          body: JSON.stringify({ id: r.id })
        });
        if (res.ok) { showToast('Regional track deleted.'); await loadAdminData(); }
      });
      row.append(ed, dl);
      tdAct.appendChild(row);
      tr.append(tdT, tdLR, tdCat, tdSrc, tdSt, tdAct);
      tb.appendChild(tr);
    });
    renderPagination($('regionalPagination'), filtered.length, regionalPage, (p) => { regionalPage = p; renderRegionalSection(); });
  }

  async function handleRegionalFormSubmit(e) {
    e.preventDefault();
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
        showToast('Regional track saved live!');
        await loadAdminData();
      } catch (err) {
        showToast(err.message || 'Save failed.', 'error');
      } finally {
        $('btnSaveRegional').disabled = false;
      }
    });
  }

  // ==========================================================================
  // SECTION 7: PLAYLISTS, CATALOG & HOMEPAGE BANNERS/SECTIONS
  // ==========================================================================
  function resetCatalogForm() {
    $('catEditId').value = '';
    $('catName').value = '';
    $('catSubtitle').value = '';
    $('catQuery').value = '';
    $('catCover').value = '';
    $('catSortOrder').value = '100';
    $('catVisible').checked = true;
    $('catFormHeading').textContent = 'Add Curated Playlist / Artist / Album / Category';
    $('btnCancelCatEdit').classList.add('hidden');
  }

  function renderContentAndHomepageSection(cfg) {
    renderCatalogTable();
    if (cfg) {
      const promo = cfg.promoBanner || {};
      $('cfgPromoEnabled').checked = Boolean(promo.enabled);
      $('cfgPromoTitle').value = Sec.cleanUserInputText(promo.title || '', 80);
      $('cfgPromoSub').value = Sec.cleanUserInputText(promo.subtitle || '', 160);
      $('cfgPromoBtnText').value = Sec.cleanUserInputText(promo.buttonText || 'Open', 30);
      $('cfgPromoLink').value = Sec.safeUrl(promo.linkUrl || '');
      $('cfgPromoImg').value = Sec.safeUrl(promo.imageUrl || '');
      sectionOrderState = mergeAdminSectionOrder(cfg.sectionOrder);
      visibleHomeCategoriesState = Array.isArray(cfg.visibleHomeCategories) && cfg.visibleHomeCategories.length
        ? cfg.visibleHomeCategories.slice()
        : MAIN_6_CATS.slice();
      if ($('cfgShowAllCatChip')) $('cfgShowAllCatChip').checked = cfg.showAllCategoryChip === true;
      if ($('cfgFilterBrowseGrid')) $('cfgFilterBrowseGrid').checked = cfg.filterBrowseGridCategories !== false;
      renderSectionOrderList();
      renderHomeCategoryToggles();
    }
  }

  function renderHomeCategoryToggles() {
    const host = $('homeCatToggleHost');
    if (!host) return;
    host.textContent = '';
    const activeSet = new Set(visibleHomeCategoriesState);
    HOME_CAT_OPTIONS.forEach(([id, label]) => {
      const on = activeSet.has(id);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = on ? 'chip active' : 'chip';
      chip.textContent = `${on ? '✓ ' : ''}${label}`;
      chip.addEventListener('click', () => {
        if (activeSet.has(id)) {
          if (visibleHomeCategoriesState.length <= 1) {
            showToast('At least 1 main language must remain visible.', 'warn');
            return;
          }
          visibleHomeCategoriesState = visibleHomeCategoriesState.filter((x) => x !== id);
        } else {
          visibleHomeCategoriesState = [...visibleHomeCategoriesState, id];
        }
        renderHomeCategoryToggles();
      });
      host.appendChild(chip);
    });
  }

  function renderCatalogTable() {
    const tb = $('admCatalogBody');
    if (!tb) return;
    const filtered = catalogState.filter((it) => {
      if (activeCatFilter === 'all') return true;
      if (activeCatFilter === 'private') return !Number(it.is_visible);
      return it.item_type === activeCatFilter;
    });
    if (!filtered.length) { renderEmptyTableRow(tb, 6, 'No catalog items match this filter.'); return; }
    tb.textContent = '';
    filtered.forEach((it) => {
      const tr = document.createElement('tr');
      const tdItem = document.createElement('td');
      const w = document.createElement('div'); w.className = 'tbl-title-cell';
      const img = document.createElement('img'); img.className = 'tbl-thumb'; img.src = Sec.safeUrl(it.cover_url || '') || '/icons/icon-192.png'; img.alt = it.name;
      const m = document.createElement('div');
      const n = document.createElement('div'); n.className = 'tbl-main-txt'; n.textContent = it.name;
      const s = document.createElement('div'); s.className = 'tbl-sub-txt'; s.textContent = it.subtitle || '--';
      m.append(n, s); w.append(img, m); tdItem.appendChild(w);

      const tdType = document.createElement('td'); tdType.appendChild(makePill(it.item_type || 'playlist', 'purple'));
      const tdTQ = document.createElement('td'); tdTQ.textContent = `${it.tag || 'hindi'} • ${it.query_or_url || ''}`;
      const tdVis = document.createElement('td'); tdVis.appendChild(makePill(Number(it.is_visible) ? 'Public' : 'Private', Number(it.is_visible) ? 'green' : 'muted'));
      const tdOrd = document.createElement('td'); tdOrd.textContent = String(it.sort_order || 100);
      const tdA = document.createElement('td');
      const row = document.createElement('div'); row.className = 'row';
      const ed = document.createElement('button'); ed.type = 'button'; ed.className = 'btn btn-secondary btn-sm'; ed.textContent = 'Edit';
      ed.addEventListener('click', () => {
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
      const dl = document.createElement('button'); dl.type = 'button'; dl.className = 'btn btn-danger btn-sm'; dl.textContent = 'Delete';
      dl.addEventListener('click', async () => {
        const conf = await showConfirmModal({ title: 'Delete Content Item?', message: `Delete "${it.name}"?`, confirmText: 'Delete' });
        if (!conf.confirmed) return;
        const res = await fetch(`${API_BASE}/api/admin/catalog/delete`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
          body: JSON.stringify({ id: it.id })
        });
        if (res.ok) { showToast('Content item deleted.'); await loadAdminData(); }
      });
      row.append(ed, dl);
      tdA.appendChild(row);
      tr.append(tdItem, tdType, tdTQ, tdVis, tdOrd, tdA);
      tb.appendChild(tr);
    });
  }

  async function handleCatalogFormSubmit(e) {
    e.preventDefault();
    const res = await fetch(`${API_BASE}/api/admin/catalog/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({
        id: $('catEditId').value.trim(),
        itemType: $('catItemType').value,
        name: $('catName').value.trim(),
        subtitle: $('catSubtitle').value.trim(),
        tag: $('catTag').value.trim() || 'hindi',
        queryOrUrl: $('catQuery').value.trim() || $('catName').value.trim(),
        coverUrl: $('catCover').value.trim(),
        sortOrder: Number($('catSortOrder').value) || 100,
        isVisible: $('catVisible').checked
      })
    });
    const d = await res.json();
    if (res.ok) { resetCatalogForm(); showToast('Catalog item saved live!'); await loadAdminData(); }
    else showToast(d.error || 'Catalog save failed.', 'error');
  }

  function renderSectionOrderList() {
    const host = $('sectionOrderList');
    if (!host) return;
    host.textContent = '';
    sectionOrderState.forEach((sec, idx) => {
      const row = document.createElement('div');
      row.className = 'order-row';
      const lbl = document.createElement('strong');
      lbl.textContent = `${idx + 1}. ${sec.label}`;
      const btns = document.createElement('div'); btns.className = 'row';
      const up = document.createElement('button'); up.type = 'button'; up.className = 'btn btn-secondary btn-sm'; up.textContent = '↑'; up.disabled = idx === 0;
      up.addEventListener('click', () => { [sectionOrderState[idx - 1], sectionOrderState[idx]] = [sectionOrderState[idx], sectionOrderState[idx - 1]]; renderSectionOrderList(); });
      const dn = document.createElement('button'); dn.type = 'button'; dn.className = 'btn btn-secondary btn-sm'; dn.textContent = '↓'; dn.disabled = idx === sectionOrderState.length - 1;
      dn.addEventListener('click', () => { [sectionOrderState[idx + 1], sectionOrderState[idx]] = [sectionOrderState[idx], sectionOrderState[idx + 1]]; renderSectionOrderList(); });
      const vis = document.createElement('button'); vis.type = 'button'; vis.className = sec.visible ? 'btn btn-primary btn-sm' : 'btn btn-danger btn-sm'; vis.textContent = sec.visible ? 'Visible' : 'Hidden';
      vis.addEventListener('click', () => { sec.visible = !sec.visible; renderSectionOrderList(); });
      btns.append(up, dn, vis);
      row.append(lbl, btns);
      host.appendChild(row);
    });
  }

  async function saveHomepageContent() {
    const res = await fetch(`${API_BASE}/api/admin/content/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({
        promoBanner: {
          enabled: $('cfgPromoEnabled').checked,
          title: $('cfgPromoTitle').value.trim(),
          subtitle: $('cfgPromoSub').value.trim(),
          buttonText: $('cfgPromoBtnText').value.trim() || 'Open',
          linkUrl: $('cfgPromoLink').value.trim(),
          imageUrl: $('cfgPromoImg').value.trim()
        },
        sectionOrder: sectionOrderState,
        visibleHomeCategories: visibleHomeCategoriesState,
        showAllCategoryChip: $('cfgShowAllCatChip') ? $('cfgShowAllCatChip').checked : false,
        filterBrowseGridCategories: $('cfgFilterBrowseGrid') ? $('cfgFilterBrowseGrid').checked : true
      })
    });
    const data = await res.json();
    if (res.ok) { showToast('Homepage layout, banners & languages published live (zero APK reinstall)!'); await loadAdminData(); }
    else showToast(data.error || 'Could not update homepage.', 'error');
  }

  // ==========================================================================
  // SECTION 8: DAILY NOTIFICATION MANAGEMENT (FREE LOCAL SCHEDULING)
  // ==========================================================================
  function updateLiveNotifPreview() {
    const t = ($('ntTitle') && $('ntTitle').value.trim()) || 'SANDIFY – Mood Upgrade Time';
    const b = ($('ntBody') && $('ntBody').value.trim()) || 'Aaj Hindi & Arijit Singh vibes play karo!';
    const tgt = ($('ntTarget') && $('ntTarget').value.trim()) || 'home';
    if ($('ntPreviewTitle')) $('ntPreviewTitle').textContent = t;
    if ($('ntPreviewBody')) $('ntPreviewBody').textContent = b.replace(/\{lang\}/gi, 'Hindi').replace(/\{artist\}/gi, 'Arijit Singh').replace(/\{song\}/gi, 'Tum Hi Ho');
    if ($('ntPreviewTarget')) $('ntPreviewTarget').textContent = `Target: ${tgt}`;
  }

  function renderNotificationsSection(stats) {
    const st = stats || {};
    const slots = st.bySlot || {};
    const modes = st.byMode || {};
    $('admNotifOptIn').textContent = String(Number(st.optedInCount) || 0);
    $('admNotifOptOut').textContent = String(Number(st.optedOutCount) || 0);
    $('admNotifEvening').textContent = String(Number(slots.evening) || 0);
    $('admNotifOtherSlots').textContent = String((Number(slots.morning) || 0) + (Number(slots.afternoon) || 0) + (Number(slots.custom) || 0));
    const langsTxt = Array.isArray(st.topLanguages) && st.topLanguages.length
      ? ' • Top Languages: ' + st.topLanguages.map((x) => `${x.lang} (${x.count})`).join(', ')
      : '';
    $('admNotifModeBreakdown').textContent = `Opted-in modes — Native APK: ${Number(modes.native_apk) || 0} • Existing APK (OTA): ${Number(modes.legacy_apk) || 0} • Web/PWA: ${Number(modes.web) || 0}${langsTxt}`;

    $('admNotifEnabled').checked = notifConfigState.enabled !== false;
    $('admNotifPaused').checked = Boolean(notifConfigState.paused);
    if ($('admNotifDefaultTime')) $('admNotifDefaultTime').value = notifConfigState.defaultTime || '19:00';
    $('admNotifStatusBadge').textContent = notifConfigState.enabled === false ? 'DISABLED' : (notifConfigState.paused ? 'PAUSED' : 'ACTIVE');

    const listHost = $('admNotifTemplatesList');
    listHost.textContent = '';
    const tpls = Array.isArray(notifConfigState.templates) ? notifConfigState.templates : [];
    tpls.forEach((t, idx) => {
      const row = document.createElement('div');
      row.className = 'order-row';
      const meta = document.createElement('div');
      const tt = document.createElement('div'); tt.className = 'tbl-main-txt'; tt.textContent = `[${String(t.category || '').toUpperCase()} • ${String(t.tone || '').toUpperCase()}] ${t.title}`;
      const tb = document.createElement('div'); tb.className = 'tbl-sub-txt'; tb.textContent = `${t.body} • Target: ${t.target || 'home'}`;
      meta.append(tt, tb);

      const btns = document.createElement('div'); btns.className = 'row';
      const tog = document.createElement('button'); tog.type = 'button'; tog.className = t.enabled !== false ? 'btn btn-primary btn-sm' : 'btn btn-danger btn-sm'; tog.textContent = t.enabled !== false ? 'Active' : 'Off';
      tog.addEventListener('click', () => { t.enabled = t.enabled === false; renderNotificationsSection(stats); });
      const ed = document.createElement('button'); ed.type = 'button'; ed.className = 'btn btn-secondary btn-sm'; ed.textContent = 'Edit';
      ed.addEventListener('click', () => {
        $('ntEditIdx').value = String(idx);
        $('ntCategory').value = t.category || 'discovery';
        $('ntTone').value = t.tone || 'mood';
        $('ntTarget').value = t.target || 'home';
        $('ntTitle').value = t.title || '';
        $('ntBody').value = t.body || '';
        $('admNotifFormTitle').textContent = `Editing Template #${idx + 1}`;
        $('btnCancelNotifTpl').classList.remove('hidden');
        updateLiveNotifPreview();
      });
      const dl = document.createElement('button'); dl.type = 'button'; dl.className = 'btn btn-danger btn-sm'; dl.textContent = 'Delete';
      dl.addEventListener('click', () => { notifConfigState.templates.splice(idx, 1); renderNotificationsSection(stats); });
      btns.append(tog, ed, dl);
      row.append(meta, btns);
      listHost.appendChild(row);
    });

    const prevHost = $('admNotifSchedulePreview');
    prevHost.textContent = '';
    const activeTpls = tpls.filter((t) => t.enabled !== false);
    const now = new Date();
    for (let d = 0; d < Math.min(7, activeTpls.length); d++) {
      const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d);
      const tpl = activeTpls[d % activeTpls.length];
      const row = document.createElement('div');
      row.className = 'order-row';
      const l = document.createElement('span');
      l.textContent = `Day ${d + 1} (${dt.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}): ${tpl.title}`;
      row.append(l, makePill(tpl.category, 'cyan'));
      prevHost.appendChild(row);
    }
    updateLiveNotifPreview();
  }

  function resetNotifTplForm() {
    $('ntEditIdx').value = '-1';
    $('ntTitle').value = '';
    $('ntBody').value = '';
    $('ntTarget').value = 'home';
    $('admNotifFormTitle').textContent = 'Add / Edit Notification Template';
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
    renderNotificationsSection(overviewData ? overviewData.notificationStats : {});
    showToast('Template staged — click "Publish Live" to push to all devices!');
  }

  async function saveNotifSettingsLive() {
    const res = await fetch(`${API_BASE}/api/admin/notifications/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
      body: JSON.stringify({
        enabled: $('admNotifEnabled').checked,
        paused: $('admNotifPaused').checked,
        defaultTime: ($('admNotifDefaultTime') && $('admNotifDefaultTime').value) || '19:00',
        templates: notifConfigState.templates
      })
    });
    const d = await res.json();
    if (res.ok) { showToast('Daily Notifications settings & templates published live!'); await loadAdminData(); }
    else showToast(d.error || 'Save failed.', 'error');
  }

  async function sendAdminBrowserTestNotification() {
    const activeTpls = (notifConfigState.templates || []).filter((t) => t.enabled !== false);
    const sample = activeTpls[0] || { title: 'SANDIFY – Daily Pick', body: 'Test notification from SANDIFY Pro Admin.' };
    if (!('Notification' in window)) { showToast('Browser does not support desktop notifications.', 'warn'); return; }
    let perm = Notification.permission;
    if (perm === 'default') perm = await Notification.requestPermission();
    if (perm !== 'granted') { showToast('Notification permission denied in this browser.', 'warn'); return; }
    new Notification(sample.title, { body: sample.body, icon: '/icons/icon-192.png' });
    showToast('Test notification sent to this browser!');
  }

  // ==========================================================================
  // SECTION 9: COPYRIGHT, DMCA & MODERATION HISTORY
  // ==========================================================================
  function renderModerationSection(an) {
    const openDmca = dmcaState.filter((c) => String(c.status || 'open').toLowerCase() === 'open').length;
    $('modOpenDmca').textContent = String(openDmca);
    $('modPendingSongs').textContent = String(Number(an.totalSongsPending) || 0);
    $('modApprovedSongs').textContent = String(Number(an.totalSongsApproved) || 0);
    $('modRejectedSongs').textContent = String(Number(an.totalSongsRejected) || 0);

    const host = $('dmcaCardsList');
    host.textContent = '';
    if (!dmcaState.length) {
      const p = document.createElement('p'); p.className = 'card-sub'; p.textContent = 'Zero copyright/DMCA complaints recorded.'; host.appendChild(p);
    } else {
      dmcaState.forEach((cl) => {
        const card = document.createElement('div');
        card.className = 'movie-group-card stack-sm';
        const head = document.createElement('div'); head.className = 'row-between';
        const title = document.createElement('strong'); title.textContent = `${cl.id} — ${cl.song_title || cl.target_url}`;
        const stL = String(cl.status || 'open').toLowerCase();
        head.append(title, makePill(stL, stL === 'removed' ? 'green' : stL === 'open' ? 'red' : 'amber'));
        const meta = document.createElement('div'); meta.className = 'tbl-sub-txt';
        meta.textContent = `Claimant: ${cl.claimant_name} (${cl.claimant_email}) • Target: ${cl.target_url} • ${formatShortDate(cl.created_at)}`;
        const desc = document.createElement('p'); desc.className = 'card-sub'; desc.textContent = cl.work_description || '';
        const noteIn = document.createElement('input'); noteIn.type = 'text'; noteIn.className = 'input'; noteIn.maxLength = 250;
        noteIn.placeholder = 'Resolution note...'; noteIn.value = cl.admin_note || '';
        const bRow = document.createElement('div'); bRow.className = 'row';
        ['reviewing', 'removed', 'dismissed'].forEach((st) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = st === 'removed' ? 'btn btn-danger btn-sm' : st === 'reviewing' ? 'btn btn-warn btn-sm' : 'btn btn-secondary btn-sm';
          b.textContent = `Mark ${st}`;
          b.addEventListener('click', async () => {
            const res = await fetch(`${API_BASE}/api/admin/dmca/update`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
              body: JSON.stringify({ id: cl.id, status: st, adminNote: noteIn.value.trim() })
            });
            if (res.ok) { showToast(`DMCA ${cl.id} marked ${st.toUpperCase()}`); await loadAdminData(); }
          });
          bRow.appendChild(b);
        });
        card.append(head, meta, desc, noteIn, bRow);
        host.appendChild(card);
      });
    }

    // User-submitted songs ownership queue
    const subTb = $('modSubmissionsBody');
    const userSubs = songsState.filter((s) => s.addedBy && !['super_admin', 'moderator', 'content_manager', 'admin'].includes(s.addedBy));
    if (!userSubs.length) {
      renderEmptyTableRow(subTb, 6, 'No user-submitted songs pending ownership review.');
    } else {
      subTb.textContent = '';
      userSubs.forEach((s) => {
        const tr = document.createElement('tr');
        const tdT = document.createElement('td'); tdT.textContent = `${s.title} — ${s.artist}`;
        const tdBy = document.createElement('td'); tdBy.textContent = s.addedBy;
        const tdOwn = document.createElement('td'); tdOwn.appendChild(makePill(s.ownershipConfirmed ? 'Confirmed' : 'Link Embed', s.ownershipConfirmed ? 'green' : 'cyan'));
        const tdLic = document.createElement('td'); tdLic.textContent = s.licenseType || 'link_embed';
        const tdSt = document.createElement('td');
        const st = s.moderationStatus || 'pending';
        tdSt.appendChild(makePill(st, st === 'approved' ? 'green' : st === 'pending' ? 'amber' : 'red'));
        const tdAct = document.createElement('td');
        const r = document.createElement('div'); r.className = 'row';
        const ap = document.createElement('button'); ap.type = 'button'; ap.className = 'btn btn-primary btn-sm'; ap.textContent = 'Approve';
        ap.addEventListener('click', () => setSongModeration(s, 'approved'));
        const rj = document.createElement('button'); rj.type = 'button'; rj.className = 'btn btn-danger btn-sm'; rj.textContent = 'Reject';
        rj.addEventListener('click', () => setSongModeration(s, 'rejected'));
        r.append(ap, rj); tdAct.appendChild(r);
        tr.append(tdT, tdBy, tdOwn, tdLic, tdSt, tdAct);
        subTb.appendChild(tr);
      });
    }

    // Moderation History from persistent activity logs
    const histTb = $('modHistoryBody');
    const modHist = activityLogsState.filter((l) => /SONG|DMCA|MOVIE|REGIONAL|MOD/i.test(String(l.action || '')));
    if (!modHist.length) {
      renderEmptyTableRow(histTb, 5, 'No moderation history logged yet.');
    } else {
      histTb.textContent = '';
      modHist.slice(0, 30).forEach((l) => {
        const tr = document.createElement('tr');
        [formatShortDate(l.created_at), l.actor_email || l.actor_role || 'admin', l.action, l.status, l.detail].forEach((v) => {
          const td = document.createElement('td'); td.textContent = Sec.cleanUserInputText(v || '', 120); tr.appendChild(td);
        });
        histTb.appendChild(tr);
      });
    }
  }

  // ==========================================================================
  // SECTION 10: APK RELEASES & APP CONFIG (WITH SHA-256 INTEGRITY GUARD)
  // ==========================================================================
  function renderApkAndSettingsSection(cfg, dlLogs) {
    if (!hasAnyRole(['super_admin'])) return;
    $('cfgVersion').value = Sec.cleanUserInputText(cfg.appVersion || 'v6.1.0', 20);
    $('cfgVersionCode').value = String(cfg.apkVersionCode || 610);
    $('cfgSize').value = Sec.cleanUserInputText(cfg.apkSize || '12 MB', 20);
    $('cfgApkReleaseDate').value = Sec.cleanUserInputText(cfg.apkReleaseDate || '', 32);
    $('cfgApkMinAndroid').value = Sec.cleanUserInputText(cfg.apkMinAndroid || 'Android 7.0 (API 24)+', 40);
    $('cfgApkUrl').value = Sec.safeUrl(cfg.apkDownloadUrl || '');
    $('cfgApkChangelog').value = Sec.cleanUserInputText(cfg.apkChangelog || '', 300);
    $('cfgApkSha256').value = Sec.cleanUserInputText(cfg.apkSha256 || '', 64);
    $('cfgApkUpdatePrompt').checked = cfg.apkUpdatePromptEnabled !== false;
    $('cfgApkForceUpdate').checked = Boolean(cfg.apkForceUpdate);
    $('cfgNotice').value = Sec.cleanUserInputText(cfg.noticeText || '', 120);
    $('cfgAccent').value = Sec.safeHexColor(cfg.accentColor, '#1ed760');
    $('cfgManualDownloads').value = '';
    $('cfgShowApkStrip').checked = Boolean(cfg.showApkStrip);
    $('cfgShowCommunityShelf').checked = Boolean(cfg.showCommunityShelf);
    $('cfgShowSearchChips').checked = Boolean(cfg.showSearchChips);
    $('cfgShowAddSongInSearch').checked = Boolean(cfg.showAddSongInSearch);
    $('cfgShowSearchCount').checked = Boolean(cfg.showSearchCount);

    const soc = cfg.socialLinks || {};
    $('cfgYoutube').value = Sec.safeUrl(soc.youtube || '');
    $('cfgInstagram').value = Sec.safeUrl(soc.instagram || '');
    $('cfgWebsite').value = Sec.safeUrl(soc.website || '');
    $('cfgWebsiteLabel').value = Sec.cleanUserInputText(soc.websiteLabel || 'Label Cropper Tool', 50);

    const hasValidSha = /^[a-f0-9]{64}$/i.test(cfg.apkSha256 || '');
    $('apkVerifiedPill').classList.toggle('hidden', !hasValidSha);
    $('apkUnverifiedPill').classList.toggle('hidden', hasValidSha);

    const dlBody = $('downloadLogsBody');
    if (!dlLogs.length) { renderEmptyTableRow(dlBody, 3, 'No APK downloads logged yet.'); return; }
    dlBody.textContent = '';
    dlLogs.forEach((d) => {
      const tr = document.createElement('tr');
      [formatShortDate(d.timestamp), d.client, d.origin].forEach((v) => {
        const td = document.createElement('td'); td.textContent = Sec.cleanUserInputText(v || '', 120); tr.appendChild(td);
      });
      dlBody.appendChild(tr);
    });
  }

  async function saveConfig(e) {
    e.preventDefault();
    const shaVal = $('cfgApkSha256').value.trim();
    if (shaVal && !/^[a-fA-F0-9]{64}$/.test(shaVal)) {
      showToast('Invalid SHA-256 checksum: must be exact 64 hex characters.', 'error');
      return;
    }
    if ($('cfgRequireVerifiedApk').checked && !shaVal) {
      showToast('Verification guard active: enter a valid 64-char SHA-256 checksum to publish.', 'error');
      return;
    }
    const payload = {
      appVersion: Sec.cleanUserInputText($('cfgVersion').value, 20),
      apkVersionCode: Number($('cfgVersionCode').value) || 610,
      apkUpdatePromptEnabled: $('cfgApkUpdatePrompt').checked,
      apkForceUpdate: $('cfgApkForceUpdate').checked,
      apkSize: Sec.cleanUserInputText($('cfgSize').value, 20),
      apkDownloadUrl: Sec.safeUrl($('cfgApkUrl').value),
      apkReleaseDate: Sec.cleanUserInputText($('cfgApkReleaseDate').value, 32),
      apkMinAndroid: Sec.cleanUserInputText($('cfgApkMinAndroid').value, 40),
      apkChangelog: Sec.cleanUserInputText($('cfgApkChangelog').value, 300),
      apkSha256: shaVal,
      requireVerifiedApk: $('cfgRequireVerifiedApk').checked,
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
        title: $('cfgPromoTitle').value.trim(),
        subtitle: $('cfgPromoSub').value.trim(),
        buttonText: $('cfgPromoBtnText').value.trim() || 'Open',
        linkUrl: $('cfgPromoLink').value.trim(),
        imageUrl: $('cfgPromoImg').value.trim()
      },
      sectionOrder: sectionOrderState,
      visibleHomeCategories: visibleHomeCategoriesState,
      showAllCategoryChip: $('cfgShowAllCatChip') ? $('cfgShowAllCatChip').checked : false,
      filterBrowseGridCategories: $('cfgFilterBrowseGrid') ? $('cfgFilterBrowseGrid').checked : true,
      socialLinks: {
        youtube: Sec.safeUrl($('cfgYoutube').value),
        instagram: Sec.safeUrl($('cfgInstagram').value),
        website: Sec.safeUrl($('cfgWebsite').value),
        websiteLabel: Sec.cleanUserInputText($('cfgWebsiteLabel').value, 50)
      }
    };
    if (!payload.apkDownloadUrl) { showToast('APK Download URL must start with https://', 'error'); return; }
    await Sec.locks.run('admin-save', async () => {
      const res = await fetch(`${API_BASE}/api/admin/update-config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (res.ok) { showToast('APK release & platform configuration published live!'); await loadAdminData(); }
      else showToast(data.error || 'Config update failed.', 'error');
    });
  }

  // ==========================================================================
  // SECTION 11: SECURITY, 5-ROLE RBAC & PERSISTENT ACTIVITY LOGS
  // ==========================================================================
  function renderSecurityAndRolesSection() {
    const rb = $('admRolesBody');
    if (rb) {
      if (!adminUsersState.length) {
        renderEmptyTableRow(rb, 5, 'Primary Root Super Admin active. Create additional role accounts above.');
      } else {
        rb.textContent = '';
        adminUsersState.forEach((au) => {
          const tr = document.createElement('tr');
          const tdN = document.createElement('td');
          const n1 = document.createElement('div'); n1.className = 'tbl-main-txt'; n1.textContent = au.name;
          const n2 = document.createElement('div'); n2.className = 'tbl-sub-txt'; n2.textContent = au.email;
          tdN.append(n1, n2);
          const tdR = document.createElement('td'); tdR.appendChild(makePill(String(au.role || '').replace(/_/g, ' '), 'purple'));
          const tdS = document.createElement('td'); tdS.appendChild(makePill(Number(au.is_active) ? 'Active' : 'Disabled', Number(au.is_active) ? 'green' : 'red'));
          const tdC = document.createElement('td'); tdC.textContent = formatShortDate(au.created_at);
          const tdA = document.createElement('td');
          const row = document.createElement('div'); row.className = 'row';
          const tog = document.createElement('button'); tog.type = 'button'; tog.className = 'btn btn-secondary btn-sm';
          tog.textContent = Number(au.is_active) ? 'Disable' : 'Enable';
          tog.addEventListener('click', async () => {
            const r = await fetch(`${API_BASE}/api/admin/roles/toggle`, {
              method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
              body: JSON.stringify({ id: au.id, isActive: !Number(au.is_active) })
            });
            if (r.ok) { showToast(`Updated ${au.email}`); await loadAdminData(); }
          });
          const dl = document.createElement('button'); dl.type = 'button'; dl.className = 'btn btn-danger btn-sm'; dl.textContent = 'Remove';
          dl.addEventListener('click', async () => {
            const conf = await showConfirmModal({ title: 'Remove Admin Account?', message: `Revoke admin access for ${au.email}?`, confirmText: 'Remove Admin' });
            if (!conf.confirmed) return;
            const r = await fetch(`${API_BASE}/api/admin/roles/delete`, {
              method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Token': adminSessionToken },
              body: JSON.stringify({ id: au.id })
            });
            if (r.ok) { showToast(`Removed admin ${au.email}`); await loadAdminData(); }
          });
          row.append(tog, dl); tdA.appendChild(row);
          tr.append(tdN, tdR, tdS, tdC, tdA);
          rb.appendChild(tr);
        });
      }
    }
    renderActivityLogsTable();
  }

  function renderActivityLogsTable() {
    const tb = $('activityLogsBody');
    if (!tb) return;
    const q = ($('actLogFilterInput') ? $('actLogFilterInput').value : '').trim().toLowerCase();
    const filtered = activityLogsState.filter((l) => !q || `${l.actor_email} ${l.actor_role} ${l.action} ${l.detail}`.toLowerCase().includes(q));
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    activityPage = Math.min(activityPage, totalPages);
    const slice = filtered.slice((activityPage - 1) * PAGE_SIZE, activityPage * PAGE_SIZE);

    if (!slice.length) {
      renderEmptyTableRow(tb, 6, 'No activity logs match this filter.');
      renderPagination($('activityPagination'), 0, 1, () => {});
      return;
    }
    tb.textContent = '';
    slice.forEach((l) => {
      const tr = document.createElement('tr');
      [formatShortDate(l.created_at), l.actor_email || 'system', l.actor_role || 'system', l.action, l.status, l.detail].forEach((v) => {
        const td = document.createElement('td'); td.textContent = Sec.cleanUserInputText(v || '', 140); tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
    renderPagination($('activityPagination'), filtered.length, activityPage, (p) => { activityPage = p; renderActivityLogsTable(); });
  }

  async function handleAddAdminRole(e) {
    e.preventDefault();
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
    const d = await res.json();
    $('rolePassInput').value = '';
    if (res.ok) {
      $('roleNameInput').value = '';
      $('roleEmailInput').value = '';
      showToast('Team admin role created with PBKDF2-100k + MFA!');
      await loadAdminData();
    } else showToast(d.error || 'Could not create role.', 'error');
  }

  // ==========================================================================
  // SECTION 12: SYSTEM MONITORING, ERROR LOGS & SAFE BACKUP
  // ==========================================================================
  function renderSystemMonitoringSection(an) {
    const sys = an.systemHealth || {};
    const health = an.apiHealth || {};
    $('sysWorkerVer').textContent = sys.workerVersion || 'v6.5.0';
    $('sysDbLatency').textContent = `${sys.dbLatencyMs || 0} ms`;
    $('sysLastBackup').textContent = sys.lastBackupAt ? formatShortDate(sys.lastBackupAt) : 'Not recorded yet';
    $('sysErrorCount').textContent = String(Number(an.appErrorCount) || 0);

    const grid = $('apiHealthGrid');
    grid.textContent = '';
    [
      ['Cloudflare D1 SQL', health.d1Database, 'Connected', 'Error'],
      ['Cloudflare KV Cache', health.kvStore, 'Operational', 'Error'],
      ['YouTube Data API v3', health.youtubeApiV3, 'Configured', 'Secret Missing'],
      ['Spotify OAuth API', health.spotifyOAuth, 'Configured', 'Not Configured'],
      ['Google Sign-In', health.googleSignIn, 'Configured', 'Optional'],
      ['Jamendo Direct API', health.jamendoApi, 'Configured', 'Optional'],
      ['Resend MFA Email', health.resendMfaEmail, 'Configured', 'Secret Missing'],
      ['Legacy Stream Fallback', health.legacyStreamFallback, 'Enabled', 'Disabled']
    ].forEach(([lbl, ok, okT, badT]) => {
      const tile = document.createElement('div');
      tile.className = 'health-tile';
      const l = document.createElement('span'); l.className = 'card-sub'; l.textContent = lbl;
      tile.append(l, makePill(ok ? okT : badT, ok ? 'green' : 'amber'));
      grid.appendChild(tile);
    });

    const fpBody = $('failedPlaybacksBody');
    const fps = Array.isArray(an.failedPlaybacks) ? an.failedPlaybacks : [];
    if (!fps.length) renderEmptyTableRow(fpBody, 4, 'Zero playback failures recorded.');
    else {
      fpBody.textContent = '';
      fps.forEach((f) => {
        const tr = document.createElement('tr');
        [formatShortDate(f.created_at), `${f.title} — ${f.artist}`, f.source_platform, f.user_type].forEach((v) => {
          const td = document.createElement('td'); td.textContent = Sec.cleanUserInputText(v || '', 100); tr.appendChild(td);
        });
        fpBody.appendChild(tr);
      });
    }

    const errBody = $('errorLogsBody');
    const errs = Array.isArray(an.errorLogs) ? an.errorLogs : [];
    if (!errs.length) renderEmptyTableRow(errBody, 4, 'Zero application errors logged.');
    else {
      errBody.textContent = '';
      errs.forEach((er) => {
        const tr = document.createElement('tr');
        [formatShortDate(er.created_at), er.source, er.code, er.message].forEach((v) => {
          const td = document.createElement('td'); td.textContent = Sec.cleanUserInputText(v || '', 160); tr.appendChild(td);
        });
        errBody.appendChild(tr);
      });
    }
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
    await fetch(`${API_BASE}/api/admin/backup-mark`, { method: 'POST', headers: { 'X-Admin-Token': adminSessionToken } }).catch(() => {});
    showToast('Sanitized configuration backup exported!');
    await loadAdminData();
  }

  async function restoreSanitizedBackup(e) {
    const file = e.target.files && e.target.files[0];
    if (!file || !adminSessionToken) return;
    if (file.size > 120 * 1024) { showToast('Backup file too large (max 120 KB).', 'error'); return; }
    try {
      const parsed = stripSensitiveFields(JSON.parse(await file.text()));
      const cfg = parsed.config || parsed;
      renderApkAndSettingsSection(cfg, (overviewData && overviewData.downloadLogs) || []);
      renderContentAndHomepageSection(cfg);
      switchSection('apk');
      showToast('Backup loaded into form — review and click "Save & Publish" to apply.');
    } catch {
      showToast('Invalid JSON backup file.', 'error');
    }
    e.target.value = '';
  }

  // ==========================================================================
  // GLOBAL SEARCH (Ctrl + K across Users, Songs, Movies, Regional & Missing)
  // ==========================================================================
  function runGlobalSearch(rawQ) {
    const drop = $('globalSearchDropdown');
    const q = String(rawQ || '').trim().toLowerCase();
    if (!q || q.length < 2) { drop.classList.add('hidden'); return; }

    const hits = [];
    cachedUsers.forEach((u) => {
      if (`${u.name} ${u.email} ${u.mobile}`.toLowerCase().includes(q)) {
        hits.push({ title: u.name || u.email, sub: u.email, tag: 'User', onClick: () => { switchSection('users'); openUserDetailModal(u.email); } });
      }
    });
    songsState.forEach((s) => {
      if (`${s.title} ${s.artist}`.toLowerCase().includes(q)) {
        hits.push({ title: s.title, sub: s.artist, tag: 'Song', onClick: () => { switchSection('music'); $('songFilterInput').value = s.title; renderSongsTable(); } });
      }
    });
    movieOstState.forEach((m) => {
      if (`${m.movie_name} ${m.alt_movie_name} ${m.song_name}`.toLowerCase().includes(q)) {
        hits.push({ title: `${m.movie_name} — ${m.song_name}`, sub: m.artist, tag: 'Movie OST', onClick: () => { switchSection('movies'); $('msFilterInput').value = m.movie_name; renderMovieSoundtracksSection(); } });
      }
    });
    regionalState.forEach((r) => {
      if (`${r.title} ${r.artist} ${r.language}`.toLowerCase().includes(q)) {
        hits.push({ title: r.title, sub: `${r.artist} (${r.language})`, tag: 'Regional', onClick: () => { switchSection('regional'); $('regSearchInput').value = r.title; renderRegionalSection(); } });
      }
    });
    missingState.forEach((ms) => {
      if (String(ms.sample_query || '').toLowerCase().includes(q)) {
        hits.push({ title: ms.sample_query, sub: `${ms.hit_count} searches`, tag: 'Missing', onClick: () => { switchSection('search'); $('missingSearchInput').value = ms.sample_query; renderMissingQueriesTable(); } });
      }
    });

    drop.textContent = '';
    if (!hits.length) {
      const p = document.createElement('div'); p.className = 'gs-sub'; p.textContent = `No admin records matching "${rawQ}".`;
      drop.appendChild(p);
    } else {
      hits.slice(0, 12).forEach((h) => {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'gs-item';
        const l = document.createElement('div');
        const t = document.createElement('div'); t.className = 'gs-title'; t.textContent = h.title;
        const s = document.createElement('div'); s.className = 'gs-sub'; s.textContent = h.sub;
        l.append(t, s);
        const tag = document.createElement('span'); tag.className = 'gs-tag'; tag.textContent = h.tag;
        btn.append(l, tag);
        btn.addEventListener('click', () => { drop.classList.add('hidden'); $('globalSearchInput').value = ''; h.onClick(); });
        drop.appendChild(btn);
      });
    }
    drop.classList.remove('hidden');
  }

  // ==========================================================================
  // EVENT WIRING
  // ==========================================================================
  document.addEventListener('DOMContentLoaded', () => {
    // Restore desktop sidebar collapsed preference
    if (localStorage.getItem(LS_SIDEBAR_COLLAPSED) === '1') {
      $('dashboardCard').classList.add('collapsed');
    }

    $('step1Form').addEventListener('submit', requestOtp);
    $('step2Form').addEventListener('submit', verifyOtp);
    $('btnBackStep1').addEventListener('click', () => {
      $('step2Form').classList.add('hidden');
      $('step1Form').classList.remove('hidden');
      $('authStatus').textContent = '';
    });

    // Sidebar toggle (desktop collapse + mobile drawer)
    $('btnToggleSidebar').addEventListener('click', () => {
      if (window.innerWidth <= 960) {
        const open = $('dashboardCard').classList.toggle('mobile-open');
        $('sbBackdrop').classList.toggle('hidden', !open);
      } else {
        const collapsed = $('dashboardCard').classList.toggle('collapsed');
        localStorage.setItem(LS_SIDEBAR_COLLAPSED, collapsed ? '1' : '0');
      }
    });
    $('sbBackdrop').addEventListener('click', () => {
      $('dashboardCard').classList.remove('mobile-open');
      $('sbBackdrop').classList.add('hidden');
    });

    document.querySelectorAll('.sb-nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchSection(btn.dataset.section));
    });

    // Topbar Global Search, Quick Actions & Alerts
    $('globalSearchInput').addEventListener('input', (e) => runGlobalSearch(e.target.value));
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if ($('globalSearchInput')) $('globalSearchInput').focus();
      }
      if (e.key === 'Escape') closePopovers();
    });

    $('btnQuickActions').addEventListener('click', (e) => {
      e.stopPropagation();
      $('alertsPopover').classList.add('hidden');
      $('quickActionsPop').classList.toggle('hidden');
    });
    $('btnAlertsBell').addEventListener('click', (e) => {
      e.stopPropagation();
      $('quickActionsPop').classList.add('hidden');
      $('alertsPopover').classList.toggle('hidden');
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.tb-right') && !e.target.closest('.tb-center')) closePopovers();
    });

    document.querySelectorAll('[data-qa]').forEach((btn) => {
      btn.addEventListener('click', () => {
        closePopovers();
        const act = btn.dataset.qa;
        if (act === 'add_song') { switchSection('music'); $('admSongUrl').focus(); }
        else if (act === 'add_movie_bulk') { switchSection('movies'); $('admMovieBulkModal').classList.remove('hidden'); }
        else if (act === 'add_playlist') { switchSection('content'); $('catName').focus(); }
        else if (act === 'test_notif') sendAdminBrowserTestNotification();
        else if (act === 'export_backup') exportSanitizedBackup();
      });
    });

    $('btnRefreshAdmin').addEventListener('click', loadAdminData);
    $('btnDashRefresh').addEventListener('click', loadAdminData);
    $('btnLogout').addEventListener('click', logout);

    // Users filters, saved filters & CSV export
    $('userSearchInput').addEventListener('input', () => { usersPage = 1; renderUsersTable(); });
    $('userDateFrom').addEventListener('change', () => { usersPage = 1; renderUsersTable(); });
    $('userDateTo').addEventListener('change', () => { usersPage = 1; renderUsersTable(); });
    document.querySelectorAll('[data-ufilter]').forEach((chip) => {
      chip.addEventListener('click', () => {
        activeUserFilter = chip.dataset.ufilter;
        document.querySelectorAll('[data-ufilter]').forEach((c) => c.classList.toggle('active', c === chip));
        usersPage = 1;
        renderUsersTable();
      });
    });
    $('btnClearUserFilters').addEventListener('click', () => {
      activeUserFilter = 'all';
      $('userSearchInput').value = '';
      $('userDateFrom').value = '';
      $('userDateTo').value = '';
      document.querySelectorAll('[data-ufilter]').forEach((c) => c.classList.toggle('active', c.dataset.ufilter === 'all'));
      usersPage = 1;
      renderUsersTable();
    });
    $('btnSaveUserFilter').addEventListener('click', () => {
      const label = [activeUserFilter !== 'all' ? activeUserFilter : '', $('userSearchInput').value.trim(), $('userDateFrom').value].filter(Boolean).join(' • ') || 'All Users';
      let saved = [];
      try { saved = JSON.parse(localStorage.getItem(LS_SAVED_USER_FILTERS) || '[]'); } catch { saved = []; }
      saved.unshift({ label: label.slice(0, 32), filter: activeUserFilter, q: $('userSearchInput').value.trim(), from: $('userDateFrom').value, to: $('userDateTo').value });
      localStorage.setItem(LS_SAVED_USER_FILTERS, JSON.stringify(saved.slice(0, 6)));
      renderSavedUserFilters();
      showToast(`Saved filter "${label}"`);
    });
    $('btnExportUsersCsv').addEventListener('click', async () => {
      const res = await fetch(`${API_BASE}/api/admin/users-all`, { headers: { 'X-Admin-Token': adminSessionToken } });
      const data = await res.json();
      const rows = (Array.isArray(data.users) ? data.users : cachedUsers).map((u) => [u.name, u.mobile, u.email, u.auth_provider, u.plan, u.created_at]);
      downloadCsvFile(`sandify-users-${new Date().toISOString().slice(0, 10)}.csv`, ['Name', 'Mobile', 'Email', 'Method', 'Plan', 'Joined_UTC'], rows);
      showToast(`Exported ${rows.length} users to CSV.`);
    });
    $('btnResetAllGuests').addEventListener('click', async () => {
      const conf = await showConfirmModal({ title: 'Reset All Guest Timers?', message: 'All guest devices will receive a fresh 30-minute daily trial.', confirmText: 'Reset All' });
      if (conf.confirmed) resetGuestDevice('ALL');
    });
    $('btnCloseUserDetail').addEventListener('click', () => $('admUserDetailModal').classList.add('hidden'));

    // Search Analytics & Missing Queries
    $('missingSearchInput').addEventListener('input', () => { missingPage = 1; renderMissingQueriesTable(); });
    $('btnExportMissingCsv').addEventListener('click', () => {
      const rows = missingState.map((m) => [m.sample_query, m.detected_language, m.detected_region, m.hit_count, m.status, m.last_seen_at]);
      downloadCsvFile(`sandify-missing-queries-${new Date().toISOString().slice(0, 10)}.csv`, ['Query', 'Language', 'Region', 'Hits', 'Status', 'Last_Seen'], rows);
      showToast('Exported missing queries CSV.');
    });

    // Music Library & Bulk Actions
    $('admAddSongForm').addEventListener('submit', handleAdminAddSong);
    $('admQuickSearchForm').addEventListener('submit', handleAdminQuickSearch);
    $('admEditSongForm').addEventListener('submit', saveEditSongModal);
    $('btnCloseEditSong').addEventListener('click', () => $('admEditSongModal').classList.add('hidden'));
    $('btnSaveSongOrder').addEventListener('click', saveSongOrder);
    $('songFilterInput').addEventListener('input', () => { songsPage = 1; renderSongsTable(); });
    document.querySelectorAll('[data-modfilter]').forEach((c) => c.addEventListener('click', () => {
      activeModFilter = c.dataset.modfilter;
      document.querySelectorAll('[data-modfilter]').forEach((x) => x.classList.toggle('active', x === c));
      songsPage = 1;
      renderSongsTable();
    }));
    $('chkAllSongs').addEventListener('change', (e) => {
      if (e.target.checked) songsState.forEach((s) => selectedSongIds.add(s.id));
      else selectedSongIds.clear();
      renderSongsTable();
    });
    document.querySelectorAll('[data-sbulk]').forEach((b) => b.addEventListener('click', () => runBulkSongAction(b.dataset.sbulk)));
    $('btnExportSongsCsv').addEventListener('click', () => {
      const rows = songsState.map((s) => [s.title, s.artist, s.sourcePlatform, s.moderationStatus, s.isFeatured ? 'Yes' : 'No', s.addedBy, s.createdAt]);
      downloadCsvFile(`sandify-songs-${new Date().toISOString().slice(0, 10)}.csv`, ['Title', 'Artist', 'Source', 'Status', 'Featured', 'Added_By', 'Created'], rows);
      showToast('Exported songs CSV.');
    });

    // Movie Soundtracks
    $('admMovieOstForm').addEventListener('submit', handleMovieOstFormSubmit);
    $('btnCancelMsEdit').addEventListener('click', resetMovieOstForm);
    $('msFilterInput').addEventListener('input', renderMovieSoundtracksSection);
    document.querySelectorAll('[data-msfilter]').forEach((c) => c.addEventListener('click', () => {
      activeMsFilter = c.dataset.msfilter;
      document.querySelectorAll('[data-msfilter]').forEach((x) => x.classList.toggle('active', x === c));
      renderMovieSoundtracksSection();
    }));
    $('btnOpenMovieBulkModal').addEventListener('click', () => $('admMovieBulkModal').classList.remove('hidden'));
    $('btnCloseMovieBulk').addEventListener('click', () => $('admMovieBulkModal').classList.add('hidden'));
    $('admMovieBulkForm').addEventListener('submit', handleMovieBulkSubmit);
    $('btnCloseMovieEdit').addEventListener('click', () => $('admMovieEditModal').classList.add('hidden'));
    $('admMovieEditForm').addEventListener('submit', handleMovieEditSubmit);
    $('btnExportMoviesCsv').addEventListener('click', () => {
      const rows = movieOstState.map((r) => [r.movie_name, r.alt_movie_name, r.release_year, r.language, r.track_number, r.song_name, r.artist, r.verified_source, r.verification_status]);
      downloadCsvFile(`sandify-movie-soundtracks-${new Date().toISOString().slice(0, 10)}.csv`, ['Movie', 'Alt_Names', 'Year', 'Language', 'Track', 'Song', 'Artist', 'Source', 'Status'], rows);
      showToast('Exported movie soundtracks CSV.');
    });

    // Regional Catalogue
    $('admRegionalForm').addEventListener('submit', handleRegionalFormSubmit);
    $('btnCancelRegEdit').addEventListener('click', resetRegionalForm);
    $('regSearchInput').addEventListener('input', () => { regionalPage = 1; renderRegionalSection(); });
    document.querySelectorAll('[data-regfilter]').forEach((c) => c.addEventListener('click', () => {
      activeRegFilter = c.dataset.regfilter;
      document.querySelectorAll('[data-regfilter]').forEach((x) => x.classList.toggle('active', x === c));
      regionalPage = 1;
      renderRegionalSection();
    }));

    // Playlists & Homepage
    $('admCatalogForm').addEventListener('submit', handleCatalogFormSubmit);
    $('btnCancelCatEdit').addEventListener('click', resetCatalogForm);
    document.querySelectorAll('[data-catfilter]').forEach((c) => c.addEventListener('click', () => {
      activeCatFilter = c.dataset.catfilter;
      document.querySelectorAll('[data-catfilter]').forEach((x) => x.classList.toggle('active', x === c));
      renderCatalogTable();
    }));
    $('btnSaveHomepageContent').addEventListener('click', saveHomepageContent);
    $('btnSaveSectionOrderLive').addEventListener('click', saveHomepageContent);
    if ($('btnResetSectionOrder')) {
      $('btnResetSectionOrder').addEventListener('click', () => {
        sectionOrderState = RECOMMENDED_HOME_SECTIONS.map((s) => ({ ...s }));
        renderSectionOrderList();
        showToast('Recommended layout applied! Click "Save Layout Live" to publish.');
      });
    }
    $('btnSaveHomeCatsLive').addEventListener('click', saveHomepageContent);
    $('btnPresetMainCats').addEventListener('click', () => {
      visibleHomeCategoriesState = MAIN_6_CATS.slice();
      if ($('cfgShowAllCatChip')) $('cfgShowAllCatChip').checked = false;
      if ($('cfgFilterBrowseGrid')) $('cfgFilterBrowseGrid').checked = true;
      renderHomeCategoryToggles();
      showToast('Reset to 6 Main Languages — click "Save Languages Live" to publish.');
    });
    $('btnSelectAllCats').addEventListener('click', () => {
      visibleHomeCategoriesState = HOME_CAT_OPTIONS.map(([id]) => id);
      renderHomeCategoryToggles();
      showToast('All 27 languages selected — click "Save Languages Live" to publish.');
    });

    // Notifications
    $('admNotifTplForm').addEventListener('submit', handleNotifTplFormSubmit);
    $('btnCancelNotifTpl').addEventListener('click', resetNotifTplForm);
    $('btnSaveNotifSettings').addEventListener('click', saveNotifSettingsLive);
    $('btnAdmTestNotif').addEventListener('click', sendAdminBrowserTestNotification);
    ['ntTitle', 'ntBody', 'ntTarget'].forEach((id) => $(id).addEventListener('input', updateLiveNotifPreview));

    // APK & Settings
    $('configForm').addEventListener('submit', saveConfig);

    // Security & Roles
    $('admRoleForm').addEventListener('submit', handleAddAdminRole);
    $('actLogFilterInput').addEventListener('input', () => { activityPage = 1; renderActivityLogsTable(); });
    $('btnExportActivityCsv').addEventListener('click', () => {
      const rows = activityLogsState.map((l) => [l.created_at, l.actor_email, l.actor_role, l.action, l.status, l.detail]);
      downloadCsvFile(`sandify-admin-activity-${new Date().toISOString().slice(0, 10)}.csv`, ['Time_UTC', 'Actor', 'Role', 'Action', 'Status', 'Detail'], rows);
      showToast('Exported admin activity logs CSV.');
    });

    // Backup & System
    $('btnExportBackup').addEventListener('click', exportSanitizedBackup);
    $('restoreFileInput').addEventListener('change', restoreSanitizedBackup);
    $('btnClearErrorLogs').addEventListener('click', async () => {
      const conf = await showConfirmModal({ title: 'Clear All Error Logs?', message: 'This removes all stored application error logs from D1.', confirmText: 'Clear Logs' });
      if (!conf.confirmed) return;
      const r = await fetch(`${API_BASE}/api/admin/errors/clear`, { method: 'POST', headers: { 'X-Admin-Token': adminSessionToken } });
      if (r.ok) { showToast('Error logs cleared.'); await loadAdminData(); }
    });

    ['click', 'keydown', 'mousemove'].forEach((evName) => document.addEventListener(evName, resetAdminIdleLock, { passive: true }));
  });
})();
