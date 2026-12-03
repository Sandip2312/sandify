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

  global.SandifySecurity = Object.freeze({
    escHtml,
    safeUrl,
    safeHexColor,
    cleanUserInputText,
    sanitizeCsvCell,
    isValidIndianMobile,
    isValidEmail,
    validateUploadedFile,
    locks: new InFlightLockManager()
  });
})(window);
