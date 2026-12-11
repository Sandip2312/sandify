'use strict';

(function () {
  const API_BASE = 'https://sandify-api.sandip2312.workers.dev';
  const form = document.getElementById('dmcaForm');
  const statusEl = document.getElementById('dmcaStatus');
  const btn = document.getElementById('btnSubmitDmca');

  if (!form) return;

  // Phase 2: Prefill song details when opened from Sandify Track Menu -> Report Song
  try {
    const qp = new URLSearchParams(window.location.search);
    const qTitle = (qp.get('title') || '').trim().slice(0, 140);
    const qUrl = (qp.get('url') || '').trim().slice(0, 500);
    const titleEl = document.getElementById('dmcaSongTitle');
    const urlEl = document.getElementById('dmcaTargetUrl');
    if (qTitle && titleEl && !titleEl.value) titleEl.value = qTitle;
    if (qUrl && /^https:\/\//i.test(qUrl) && urlEl && !urlEl.value) urlEl.value = qUrl;
  } catch { /* ignore */ }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      claimantName: document.getElementById('dmcaName').value.trim(),
      claimantEmail: document.getElementById('dmcaEmail').value.trim(),
      songTitle: document.getElementById('dmcaSongTitle').value.trim(),
      targetUrl: document.getElementById('dmcaTargetUrl').value.trim(),
      workDescription: document.getElementById('dmcaDesc').value.trim(),
      goodFaithConfirmed: document.getElementById('dmcaGoodFaith').checked
    };

    btn.disabled = true;
    statusEl.textContent = 'Submitting takedown notice...';
    statusEl.className = 'dmca-status';

    try {
      const res = await fetch(`${API_BASE}/api/dmca/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Submission failed. Please email ecomsandip@gmail.com.');
      }
      form.reset();
      statusEl.textContent = data.message || `Recorded under reference ${data.claimId}.`;
      statusEl.className = 'dmca-status ok';
    } catch (err) {
      statusEl.textContent = err.message || 'Network error. Please email ecomsandip@gmail.com.';
      statusEl.className = 'dmca-status err';
    } finally {
      btn.disabled = false;
    }
  });
})();
