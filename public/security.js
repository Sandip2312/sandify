/* ============================================================================
 * Sandify v2 Frontend Security Utility Module (security.js)
 *  - escHtml() strict XSS escaping
 *  - safeUrl() protocol & path traversal protection
 *  - safeHexColor() strict #RRGGBB validation
 *  - cleanUserInputText() XSS & Sheets/CSV formula injection sanitizer
 *  - sanitizeCsvCell() Excel/Google Sheets CSV export protection
 *  - isValidIndianMobile() & isValidEmail() strict validators
 *  - validateUploadedFile() MIME + size + real Magic Bytes verification
 *  - InFlightLockManager duplicate submit / spam-click prevention
 * ============================================================================ */
'use strict';

(function (global) {
  const HTML_ESCAPE_MAP = Object.freeze({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
    '/': '&#x2F;'
  });

  function escHtml(input) {
    if (input === null || input === undefined) return '';
    return String(input).replace(/[&<>"'/]/g, (ch) => HTML_ESCAPE_MAP[ch]);
  }

  function safeUrl(rawUrl, allowedHttpsHosts) {
    if (typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.length > 2048) return '';

    const lower = trimmed.replace(/[\u0000-\u001F\s]+/g, '').toLowerCase();
    if (
      lower.startsWith('javascript:') ||
      lower.startsWith('vbscript:') ||
      lower.startsWith('data:text/html') ||
      lower.startsWith('data:application/') ||
      lower.startsWith('file:') ||
      trimmed.includes('..') ||
      trimmed.includes('\\')
    ) {
      return '';
    }

    if (/^(\.\/|\/)?[a-zA-Z0-9_\-/]+\.(png|jpg|jpeg|webp|svg|html|apk|mp3|m4a)$/i.test(trimmed)) {
      return trimmed;
    }

    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') return '';
      if (Array.isArray(allowedHttpsHosts) && allowedHttpsHosts.length > 0) {
        const hostAllowed = allowedHttpsHosts.some(
          (h) => parsed.hostname === h || parsed.hostname.endsWith('.' + h)
        );
        if (!hostAllowed) return '';
      }
      return parsed.href;
    } catch {
      return '';
    }
  }

  function safeHexColor(color, fallback = '#22e58b') {
    if (typeof color !== 'string') return fallback;
    const trimmed = color.trim();
    return /^#[0-9A-Fa-f]{6}$/.test(trimmed) ? trimmed : fallback;
  }

  function cleanUserInputText(input, maxLen = 120) {
    if (input === null || input === undefined) return '';
    let s = String(input)
      .replace(/[<>\u0000-\u001F\u007F]/g, '')
      .trim();

    while (/^[=+\-@\t\r]/.test(s)) {
      s = s.slice(1).trim();
    }

    if (s.length > maxLen) {
      s = s.slice(0, maxLen);
    }
    return s;
  }

  function sanitizeCsvCell(val) {
    let s = String(val === null || val === undefined ? '' : val).replace(/[\r\n]+/g, ' ').trim();
    if (/^[=+\-@\t]/.test(s)) {
      s = "'" + s;
    }
    return '"' + s.replace(/"/g, '""') + '"';
  }

  function isValidIndianMobile(raw) {
    const digits = String(raw || '').replace(/\D/g, '');
    return /^[6-9][0-9]{9}$/.test(digits) ? digits : '';
  }

  function isValidEmail(raw) {
    const s = String(raw || '').trim().toLowerCase();
    return s.length <= 160 && /^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(s) ? s : '';
  }

  const MAGIC_SIGNATURES = {
    'image/png': [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
    'image/jpeg': [[0xff, 0xd8, 0xff]],
    'image/webp': [[0x52, 0x49, 0x46, 0x46]],
    'audio/mpeg': [[0x49, 0x44, 0x33], [0xff, 0xfb], [0xff, 0xf3], [0xff, 0xf2]]
  };

  async function validateUploadedFile(file, allowedMimes, maxBytes) {
    if (!(file instanceof File)) return { ok: false, reason: 'Invalid file object.' };
    if (!allowedMimes.includes(file.type)) return { ok: false, reason: 'Unsupported file type.' };
    if (file.size <= 0 || file.size > maxBytes) {
      return { ok: false, reason: `File size must be under ${Math.round(maxBytes / 1024)} KB.` };
    }

    const buffer = await file.slice(0, 12).arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const sigs = MAGIC_SIGNATURES[file.type] || [];
    const matched = sigs.some((sig) => sig.every((val, idx) => bytes[idx] === val));
    if (!matched) {
      return { ok: false, reason: 'File signature (Magic Bytes) does not match its MIME type.' };
    }
    if (file.type === 'image/webp') {
      const webpTag = [0x57, 0x45, 0x42, 0x50];
      if (!webpTag.every((val, idx) => bytes[8 + idx] === val)) {
        return { ok: false, reason: 'Invalid WebP container signature.' };
      }
    }
    return { ok: true, reason: '' };
  }

  class InFlightLockManager {
    constructor() { this._locks = new Set(); }
    async run(key, asyncFn) {
      if (this._locks.has(key)) return { skipped: true };
      this._locks.add(key);
      try {
        const result = await asyncFn();
        return { skipped: false, result };
      } finally {
        this._locks.delete(key);
      }
    }
  }


  // Production Network Resilience: HTTP 429 (Retry-After) + 5xx Exponential Backoff + Timeout
  async function resilientFetch(url, options = {}, cfg = {}) {
    const maxRetries = Number.isInteger(cfg.retries) ? Math.min(3, Math.max(0, cfg.retries)) : 2;
    const timeoutMs = Number(cfg.timeoutMs) > 0 ? Number(cfg.timeoutMs) : 12000;
    const fetchImpl = typeof cfg.fetchImpl === 'function' ? cfg.fetchImpl : global.fetch.bind(global);
    const baseDelayMs = Number(cfg.baseDelayMs) > 0 ? Number(cfg.baseDelayMs) : 500;

    let lastErr = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const externalSignal = options && options.signal;
      if (externalSignal && externalSignal.aborted) {
        const abortErr = new Error('Request aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const onExtAbort = () => { if (ctrl) ctrl.abort(); };
      if (externalSignal && ctrl) externalSignal.addEventListener('abort', onExtAbort, { once: true });
      const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;

      try {
        const reqOpts = ctrl ? Object.assign({}, options, { signal: ctrl.signal }) : options;
        const resp = await fetchImpl(url, reqOpts);
        if (timer) clearTimeout(timer);
        if (externalSignal && ctrl) externalSignal.removeEventListener('abort', onExtAbort);

        // Respect Rate Limiting (429) & Transient Server Errors (502/503/504)
        if ((resp.status === 429 || resp.status === 502 || resp.status === 503 || resp.status === 504) && attempt < maxRetries) {
          let waitMs = baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 180);
          if (resp.status === 429 && resp.headers && typeof resp.headers.get === 'function') {
            const ra = Number(resp.headers.get('Retry-After'));
            if (Number.isFinite(ra) && ra > 0 && ra <= 15) waitMs = ra * 1000;
          }
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
        return resp;
      } catch (err) {
        if (timer) clearTimeout(timer);
        if (externalSignal && ctrl) externalSignal.removeEventListener('abort', onExtAbort);
        lastErr = err;
        if (externalSignal && externalSignal.aborted) throw err;
        if (attempt < maxRetries) {
          const waitMs = baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 150);
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
      }
    }
    throw lastErr || new Error('Network request failed after retries.');
  }

  // Persistent Offline Background Job Queue (auto-flushes queued telemetry/events when back online)
  class OfflineBackgroundQueue {
    constructor(storageKey = 'sandify_bg_queue_v1', maxItems = 25) {
      this._key = storageKey;
      this._max = maxItems;
      this._flushing = false;
    }
    _read() {
      try {
        if (!global.localStorage) return [];
        const raw = global.localStorage.getItem(this._key);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
      } catch {
        return [];
      }
    }
    _write(arr) {
      try {
        if (global.localStorage) {
          global.localStorage.setItem(this._key, JSON.stringify(arr.slice(-this._max)));
        }
      } catch { /* quota ignore */ }
    }
    size() {
      return this._read().length;
    }
    enqueue(job) {
      if (!job || typeof job.url !== 'string' || !job.url.startsWith('https://')) return false;
      const items = this._read();
      items.push({
        url: job.url,
        method: job.method || 'POST',
        body: job.body || {},
        ts: Date.now()
      });
      this._write(items);
      return true;
    }
    async flush(fetchImpl) {
      if (this._flushing) return 0;
      if (global.navigator && global.navigator.onLine === false) return 0;
      const items = this._read();
      if (!items.length) return 0;
      this._flushing = true;
      let sent = 0;
      const remaining = [];
      const doFetch = typeof fetchImpl === 'function' ? fetchImpl : global.fetch.bind(global);
      try {
        for (const item of items) {
          // Drop stale jobs older than 48h
          if (Date.now() - Number(item.ts || 0) > 48 * 3600 * 1000) continue;
          try {
            const res = await doFetch(item.url, {
              method: item.method || 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(item.body || {}),
              keepalive: true
            });
            if (res && (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 429))) {
              sent++;
            } else {
              remaining.push(item);
            }
          } catch {
            remaining.push(item);
          }
        }
        this._write(remaining);
        return sent;
      } finally {
        this._flushing = false;
      }
    }
  }


  // Verified GitHub Releases API Parser (Phase 2: Real Version, Size, Date & SHA-256 — Zero Fake Data)
  function formatBytesToMb(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return '';
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatIsoReleaseDate(isoStr) {
    if (!isoStr || typeof isoStr !== 'string') return '';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${String(d.getUTCDate()).padStart(2, '0')} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  }

  function extractSha256FromDigestOrBody(assetDigest, releaseBody) {
    if (typeof assetDigest === 'string') {
      const m = assetDigest.trim().match(/^sha256:([a-f0-9]{64})$/i);
      if (m) return { sha256: m[1].toLowerCase(), source: 'github_digest' };
    }
    if (typeof releaseBody === 'string') {
      const m = releaseBody.match(/SHA-?256[^\n`]*?`?([a-f0-9]{64})`?/i);
      if (m) return { sha256: m[1].toLowerCase(), source: 'release_notes' };
    }
    return { sha256: '', source: 'none' };
  }

  function parseGithubReleaseMeta(rel) {
    if (!rel || typeof rel !== 'object' || rel.draft) return null;
    const assets = Array.isArray(rel.assets) ? rel.assets : [];
    const apkAssets = assets.filter((a) => a && typeof a.name === 'string' && /\.apk$/i.test(a.name));
    const preferred =
      apkAssets.find((a) => /^sandify\.apk$/i.test(a.name)) ||
      apkAssets.find((a) => !/debug/i.test(a.name) && !/amazon/i.test(a.name)) ||
      apkAssets.find((a) => !/debug/i.test(a.name)) ||
      apkAssets[0] ||
      null;

    const rawUrl = preferred && typeof preferred.browser_download_url === 'string' ? preferred.browser_download_url : '';
    const downloadUrl = safeUrl(rawUrl, ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
    const shaInfo = extractSha256FromDigestOrBody(preferred && preferred.digest, rel.body || '');

    const rawLines = String(rel.body || '')
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*[-*•]\s*/, '').replace(/[`*_#]/g, '').trim())
      .filter((l) => l && !/^SHA-?256/i.test(l) && !/^File Size/i.test(l) && !/^Minimum Android/i.test(l));

    return {
      tag: cleanUserInputText(rel.tag_name || '', 32),
      title: cleanUserInputText(rel.name || rel.tag_name || '', 120),
      releaseDate: formatIsoReleaseDate(rel.published_at || rel.created_at || ''),
      assetName: preferred ? cleanUserInputText(preferred.name || '', 80) : '',
      sizeBytes: preferred && Number.isFinite(Number(preferred.size)) ? Number(preferred.size) : 0,
      sizeLabel: preferred ? formatBytesToMb(preferred.size) : '',
      downloadUrl,
      htmlUrl: safeUrl(rel.html_url || '', ['github.com']),
      sha256: shaInfo.sha256,
      shaSource: shaInfo.source,
      whatsNew: rawLines.slice(0, 6).map((l) => cleanUserInputText(l, 160)),
      prerelease: Boolean(rel.prerelease)
    };
  }

  global.SandifySecurity = Object.freeze({
    escHtml,
    safeUrl,
    safeHexColor,
    cleanUserInputText,
    sanitizeCsvCell,
    isValidIndianMobile,
    isValidEmail,
    validateUploadedFile,
    resilientFetch,
    parseGithubReleaseMeta,
    formatBytesToMb,
    offlineQueue: new OfflineBackgroundQueue(),
    locks: new InFlightLockManager()
  });
})(window);
