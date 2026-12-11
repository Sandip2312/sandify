/* ============================================================================
 * Sandify v5.1 Unified Single PlayerController (player-controller.js)
 *  - Strictly ONE <audio id="audioEngine"> instance & ONE Web Audio DSP graph
 *  - 5-Band Graphic Equalizer (60Hz, 230Hz, 910Hz, 3.6kHz, 14kHz) + 7 Presets
 *  - Safe Audio Output Limiter (100% default, capped 150% max) + Smooth Volume Ramp
 *  - 3-State Repeat Mode: off -> all -> one
 *  - Smooth Crossfade Envelope (direct/local/offline audio only)
 *  - Queue Management helpers (move up/down, remove, clear upcoming)
 *  - Non-blocking Playback & Error Telemetry reporter (no PII)
 * ============================================================================ */
'use strict';

(function (global) {
  const LS_EQ = 'sandify_eq_v51';
  const LS_CUSTOM_EQ = 'sandify_custom_eq_presets_v1';
  const LS_REPEAT = 'sandify_repeat_v51';
  const LS_XFADE = 'sandify_xfade_v51';

  const EQ_BANDS = [
    { id: 'eq60',  freq: 60,    type: 'lowshelf',  label: '60 Hz' },
    { id: 'eq230', freq: 230,   type: 'peaking',   label: '230 Hz' },
    { id: 'eq910', freq: 910,   type: 'peaking',   label: '910 Hz' },
    { id: 'eq3k6', freq: 3600,  type: 'peaking',   label: '3.6 kHz' },
    { id: 'eq14k', freq: 14000, type: 'highshelf', label: '14 kHz' }
  ];

  const EQ_PRESETS = {
    flat:       { label: 'Flat',        gains: [0, 0, 0, 0, 0] },
    bass:       { label: 'Bass Boost',  gains: [6, 4, 0, 1, 2] },
    bollywood:  { label: 'Bollywood',   gains: [3, 2, 1, 3, 4] },
    vocal:      { label: 'Vocal Clear', gains: [-2, 0, 4, 4, 1] },
    devotional: { label: 'Devotional',  gains: [1, 2, 3, 2, 3] },
    workout:    { label: 'Workout',     gains: [5, 3, -1, 3, 5] },
    latenight:  { label: 'Late Night',  gains: [-3, 1, 2, 1, -2] }
  };

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch { /* quota */ }
  }

  function clampDb(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.max(-12, Math.min(12, Math.round(n)));
  }


  function writeJsonSafe(key, val) {
    try { global.localStorage.setItem(key, JSON.stringify(val)); return true; } catch { return false; }
  }
  function sanitizePresetName(raw) {
    return String(raw || '').replace(/[<>\u0000-\u001F\u007F]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
  }
  function validateEqGains(gains) {
    if (!Array.isArray(gains) || gains.length !== EQ_BANDS.length) return null;
    const out = [];
    for (let i = 0; i < EQ_BANDS.length; i++) {
      const n = Number(gains[i]);
      if (!Number.isFinite(n) || n < -12 || n > 12) return null;
      out.push(Math.round(n));
    }
    return out;
  }
  function loadCustomPresetsFromStorage() {
    const raw = readJson(LS_CUSTOM_EQ, []);
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const valid = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const id = String(item.id || '').trim().slice(0, 48);
      const name = sanitizePresetName(item.name);
      const gains = validateEqGains(item.gains);
      if (!id || !name || !gains || seen.has(id)) continue;
      seen.add(id);
      valid.push({ id, name, gains, updatedAt: Number(item.updatedAt) || Date.now() });
      if (valid.length >= 20) break;
    }
    return valid;
  }

  /**
   * Strict Actual-Only Audio Quality Inspector (Phase 3.5):
   * Reads ONLY verified source track metadata (format/MIME, bitrate, source sampleRate,
   * source channels, codec). NEVER substitutes AudioContext hardware output sampleRate
   * for original song sample rate, and NEVER fabricates metadata for YouTube embeds.
   */
  function extractActualAudioQuality(track) {
    if (!track || typeof track !== 'object') return null;
    if (track.youtubeId && !track.audioUrl) return null;
    const info = {};

    const rawFmt = String(track.audioFormat || track.format || '').trim().toUpperCase();
    if (rawFmt && /^[A-Z0-9]{2,8}$/.test(rawFmt)) {
      info.format = rawFmt;
    } else if (typeof track.mimeType === 'string' && track.mimeType.startsWith('audio/')) {
      const sub = track.mimeType.split('/')[1].split(';')[0].trim().toUpperCase();
      if (sub === 'MPEG') info.format = 'MP3';
      else if (sub === 'MP4' || sub === 'X-M4A') info.format = 'M4A';
      else if (sub === 'X-WAV' || sub === 'WAV') info.format = 'WAV';
      else if (sub === 'X-FLAC' || sub === 'FLAC') info.format = 'FLAC';
      else if (sub === 'OGG') info.format = 'OGG';
      else if (sub && /^[A-Z0-9]{2,8}$/.test(sub)) info.format = sub;
    }

    const br = Number(track.bitrateKbps || track.bitrate);
    if (Number.isFinite(br) && br >= 32 && br <= 10000) {
      info.bitrate = `${Math.round(br)} kbps`;
    }

    const trSr = Number(track.sampleRate);
    if (Number.isFinite(trSr) && trSr >= 8000 && trSr <= 384000) {
      const khz = trSr / 1000;
      info.sampleRate = `${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`;
    }

    const trCh = Number(track.channels);
    if (Number.isFinite(trCh) && trCh >= 1 && trCh <= 8) {
      info.channels = trCh === 1 ? 'Mono (1ch)' : (trCh === 2 ? 'Stereo (2ch)' : `${trCh}ch`);
    }

    const codec = String(track.codec || '').trim().slice(0, 24);
    if (codec) info.codec = codec;

    const parts = [info.format, info.codec, info.bitrate, info.sampleRate, info.channels].filter(Boolean);
    if (!parts.length) return null;
    info.summary = parts.join(' • ');
    return info;
  }

  function createPlayerEngine(config) {
    const audioEl = config.audioElement;
    const apiBase = config.apiBase || '';

    // Single Playback State Machine
    const state = {
      status: 'idle', // 'idle' | 'loading' | 'playing' | 'paused' | 'error'
      lastError: '',
      repeatMode: (() => {
        const saved = readJson(LS_REPEAT, 'off');
        return ['off', 'all', 'one'].includes(saved) ? saved : 'off';
      })(),
      crossfadeSec: (() => {
        const saved = Number(readJson(LS_XFADE, 0));
        return [0, 2, 4, 6, 8].includes(saved) ? saved : 0;
      })(),
      eqPreset: 'flat',
      eqGains: [0, 0, 0, 0, 0],
      boostPct: 100,
      bassBoost: false,
      muted: false,
      preMutePct: 100,
      crossfadeTriggeredForTrackId: '',
      telemetrySentForTrackId: ''
    };

    let customPresets = loadCustomPresetsFromStorage();
    const savedEq = readJson(LS_EQ, null);
    if (savedEq && Array.isArray(savedEq.gains) && savedEq.gains.length === 5) {
      state.eqGains = savedEq.gains.map(clampDb);
      const savedKey = typeof savedEq.preset === 'string' ? savedEq.preset : 'custom';
      if (savedKey.startsWith('custom:')) {
        const found = customPresets.find((p) => p.id === savedKey.slice(7));
        if (found) { state.eqPreset = savedKey; state.eqGains = found.gains.slice(); }
        else { state.eqPreset = 'custom'; }
      } else { state.eqPreset = savedKey; }
    }

    // Single Web Audio DSP Graph (lazy initialized on user gesture)
    // Phase 2 Audio Safety: Safe default 100%, gentle 150% cap, smooth ramp & -1.0 dB Brickwall Limiter
    let ctx = null;
    let sourceNode = null;
    let eqNodes = [];
    let bassNode = null;
    let loudnessLowNode = null;
    let loudnessPresenceNode = null;
    let xfadeGainNode = null;
    let masterGainNode = null;
    let softClipNode = null;
    let limiterNode = null;
    let graphReady = false;

    function buildSoftClipCurve(amount) {
      const n = 2048;
      const curve = new Float32Array(n);
      const drive = Math.max(0.01, Number(amount) || 1.0);
      const norm = Math.tanh(drive);
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / (n - 1) - 1;
        curve[i] = drive <= 1.02 ? x : (Math.tanh(x * drive) / norm);
      }
      return curve;
    }

    const SAFE_MAX_VOLUME_PCT = 150;

    function computeBoostGain(pct) {
      if (pct <= 0) return 0;
      if (pct <= 100) return pct / 100;
      // Modest, ear-safe headroom up to 150% (+3.5 dB max) protected by brickwall limiter
      const over = Math.min(0.5, (pct - 100) / 100);
      return 1.0 + over * 0.7;
    }

    function applyBoostContour(pct) {
      if (!graphReady || !ctx) return;
      const now = ctx.currentTime;
      const gainVal = state.muted ? 0 : computeBoostGain(pct);
      if (masterGainNode) {
        // Anti-startle protection: ramp up gently (80ms), lower quickly (30ms)
        const currentGain = Number(masterGainNode.gain.value) || 0;
        const rampConst = gainVal > currentGain ? 0.08 : 0.03;
        masterGainNode.gain.setTargetAtTime(gainVal, now, rampConst);
      }
      const boostRatio = pct > 100 ? Math.min(1, (pct - 100) / 50) : 0;
      if (loudnessLowNode) {
        loudnessLowNode.gain.setTargetAtTime(boostRatio * 2.0, now, 0.05);
      }
      if (loudnessPresenceNode) {
        loudnessPresenceNode.gain.setTargetAtTime(boostRatio * 1.5, now, 0.05);
      }
      if (softClipNode) {
        const satDrive = pct > 100 ? (1.0 + boostRatio * 0.45) : 1.0;
        softClipNode.curve = buildSoftClipCurve(satDrive);
      }
      if (audioEl) audioEl.volume = 1.0;
    }

    function ensureGraph() {
      if (graphReady) {
        if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
        return true;
      }
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx || !audioEl) return false;
      try {
        ctx = new AudioCtx();
        sourceNode = ctx.createMediaElementSource(audioEl);

        eqNodes = EQ_BANDS.map((band, idx) => {
          const f = ctx.createBiquadFilter();
          f.type = band.type;
          f.frequency.value = band.freq;
          if (band.type === 'peaking') f.Q.value = 1.1;
          f.gain.value = state.eqGains[idx] || 0;
          return f;
        });

        bassNode = ctx.createBiquadFilter();
        bassNode.type = 'lowshelf';
        bassNode.frequency.value = 85;
        bassNode.gain.value = state.bassBoost ? 5 : 0;

        // Perceptual Loudness Contour (active ONLY above 100% for real Bluetooth speaker loudness!)
        loudnessLowNode = ctx.createBiquadFilter();
        loudnessLowNode.type = 'lowshelf';
        loudnessLowNode.frequency.value = 100;
        loudnessLowNode.gain.value = 0;

        loudnessPresenceNode = ctx.createBiquadFilter();
        loudnessPresenceNode.type = 'peaking';
        loudnessPresenceNode.frequency.value = 2600;
        loudnessPresenceNode.Q.value = 0.85;
        loudnessPresenceNode.gain.value = 0;

        xfadeGainNode = ctx.createGain();
        xfadeGainNode.gain.value = 1.0;

        masterGainNode = ctx.createGain();
        masterGainNode.gain.value = 1.0;

        // Musical Soft-Clip Saturator prevents harsh digital crackling while maximizing loudness!
        softClipNode = ctx.createWaveShaper();
        softClipNode.oversample = '2x';
        softClipNode.curve = buildSoftClipCurve(1.0);

        // True Brickwall Output Safety Limiter (-1.0 dB ceiling prevents digital clipping & spikes)
        limiterNode = ctx.createDynamicsCompressor();
        limiterNode.threshold.value = -1.0;
        limiterNode.knee.value = 3;
        limiterNode.ratio.value = 20;
        limiterNode.attack.value = 0.002;
        limiterNode.release.value = 0.08;

        // Wire single linear DSP chain
        let prev = sourceNode;
        for (const node of eqNodes) {
          prev.connect(node);
          prev = node;
        }
        prev.connect(bassNode);
        bassNode.connect(loudnessLowNode);
        loudnessLowNode.connect(loudnessPresenceNode);
        loudnessPresenceNode.connect(xfadeGainNode);
        xfadeGainNode.connect(masterGainNode);
        masterGainNode.connect(softClipNode);
        softClipNode.connect(limiterNode);
        limiterNode.connect(ctx.destination);

        audioEl.volume = 1.0;
        graphReady = true;
        applyBoostContour(state.boostPct);
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        return true;
      } catch {
        return false;
      }
    }

    function resumeContextIfNeeded() {
      if (ctx && ctx.state === 'suspended') {
        return ctx.resume().catch(() => {});
      }
      return Promise.resolve();
    }

    function setVolumePct(pct) {
      const clamped = Math.max(0, Math.min(SAFE_MAX_VOLUME_PCT, Math.round(Number(pct) || 0)));
      state.boostPct = clamped;
      state.muted = clamped === 0;
      if (clamped > 0) state.preMutePct = clamped;
      if (clamped > 100) {
        ensureGraph();
        resumeContextIfNeeded();
      }
      if (graphReady && masterGainNode && ctx) {
        applyBoostContour(clamped);
      } else if (audioEl) {
        audioEl.volume = Math.min(1, clamped / 100);
      }
      return clamped;
    }

    function toggleMute() {
      if (state.muted || state.boostPct === 0) {
        return setVolumePct(state.preMutePct || 100);
      }
      state.preMutePct = state.boostPct || 100;
      return setVolumePct(0);
    }

    function setBassBoost(enabled) {
      state.bassBoost = Boolean(enabled);
      ensureGraph();
      if (bassNode && ctx) {
        bassNode.gain.setTargetAtTime(state.bassBoost ? 5 : 0, ctx.currentTime, 0.04);
      }
      return state.bassBoost;
    }

    function setEqBand(index, gainDb) {
      if (index < 0 || index >= EQ_BANDS.length) return state.eqGains.slice();
      ensureGraph();
      const val = clampDb(gainDb);
      state.eqGains[index] = val;
      state.eqPreset = 'custom';
      if (eqNodes[index] && ctx) {
        eqNodes[index].gain.setTargetAtTime(val, ctx.currentTime, 0.025);
      }
      writeJson(LS_EQ, { preset: state.eqPreset, gains: state.eqGains });
      return state.eqGains.slice();
    }

    function applyEqPreset(presetKey) {
      const preset = EQ_PRESETS[presetKey] || EQ_PRESETS.flat;
      ensureGraph();
      state.eqPreset = EQ_PRESETS[presetKey] ? presetKey : 'flat';
      state.eqGains = preset.gains.slice();
      eqNodes.forEach((node, idx) => {
        if (node && ctx) node.gain.setTargetAtTime(state.eqGains[idx], ctx.currentTime, 0.03);
      });
      writeJson(LS_EQ, { preset: state.eqPreset, gains: state.eqGains });
      return { preset: state.eqPreset, label: preset.label, gains: state.eqGains.slice() };
    }
    function getCustomPresets() {
      return customPresets.map((p) => ({ id: p.id, name: p.name, gains: p.gains.slice(), updatedAt: p.updatedAt }));
    }
    function saveCustomPreset(rawName, rawGains) {
      const name = sanitizePresetName(rawName);
      if (!name || name.length < 2) return { ok: false, error: 'Please enter a preset name (at least 2 characters).' };
      const lower = name.toLowerCase();
      if (Object.values(EQ_PRESETS).some((p) => p.label.toLowerCase() === lower)) {
        return { ok: false, error: 'Cannot overwrite a built-in default preset name. Choose a custom name.' };
      }
      const gains = validateEqGains(rawGains || state.eqGains);
      if (!gains) return { ok: false, error: 'Invalid equalizer band values (must be 5 bands between -12 and +12 dB).' };
      const existing = customPresets.find((p) => p.name.toLowerCase() === lower);
      let nextList, savedItem;
      if (existing) {
        savedItem = { id: existing.id, name, gains, updatedAt: Date.now() };
        nextList = customPresets.map((p) => (p.id === existing.id ? savedItem : p));
      } else {
        if (customPresets.length >= 20) return { ok: false, error: 'Maximum 20 custom presets reached. Delete one first.' };
        savedItem = { id: `ceq_${Date.now()}_${Math.floor(Math.random() * 1000)}`, name, gains, updatedAt: Date.now() };
        nextList = [savedItem, ...customPresets];
      }
      if (!writeJsonSafe(LS_CUSTOM_EQ, nextList)) return { ok: false, error: 'Storage is full or unavailable.' };
      customPresets = nextList;
      state.eqPreset = `custom:${savedItem.id}`;
      state.eqGains = savedItem.gains.slice();
      writeJsonSafe(LS_EQ, { preset: state.eqPreset, gains: state.eqGains });
      return { ok: true, preset: { id: savedItem.id, name: savedItem.name, gains: savedItem.gains.slice() }, updated: Boolean(existing) };
    }
    function applyCustomPreset(presetId) {
      const target = customPresets.find((p) => p.id === presetId);
      if (!target) return { ok: false, error: 'Custom preset not found.' };
      ensureGraph();
      state.eqPreset = `custom:${target.id}`;
      state.eqGains = target.gains.slice();
      eqNodes.forEach((node, idx) => { if (node && ctx) node.gain.setTargetAtTime(state.eqGains[idx], ctx.currentTime, 0.03); });
      writeJsonSafe(LS_EQ, { preset: state.eqPreset, gains: state.eqGains });
      return { ok: true, preset: state.eqPreset, label: target.name, gains: state.eqGains.slice() };
    }
    function renameCustomPreset(presetId, rawNewName) {
      const name = sanitizePresetName(rawNewName);
      if (!name || name.length < 2) return { ok: false, error: 'Preset name must be at least 2 characters.' };
      const lower = name.toLowerCase();
      if (Object.values(EQ_PRESETS).some((p) => p.label.toLowerCase() === lower)) return { ok: false, error: 'Cannot use a built-in default preset name.' };
      if (!customPresets.some((p) => p.id === presetId)) return { ok: false, error: 'Custom preset not found.' };
      if (customPresets.some((p) => p.id !== presetId && p.name.toLowerCase() === lower)) return { ok: false, error: 'Another custom preset already uses that name.' };
      const nextList = customPresets.map((p) => (p.id === presetId ? { ...p, name, updatedAt: Date.now() } : p));
      if (!writeJsonSafe(LS_CUSTOM_EQ, nextList)) return { ok: false, error: 'Could not save renamed preset.' };
      customPresets = nextList;
      return { ok: true, name };
    }
    function deleteCustomPreset(presetId) {
      if (!customPresets.some((p) => p.id === presetId)) return { ok: false, error: 'Custom preset not found.' };
      const nextList = customPresets.filter((p) => p.id !== presetId);
      if (!writeJsonSafe(LS_CUSTOM_EQ, nextList)) return { ok: false, error: 'Could not update preset storage.' };
      customPresets = nextList;
      if (state.eqPreset === `custom:${presetId}`) {
        state.eqPreset = 'custom';
        writeJsonSafe(LS_EQ, { preset: state.eqPreset, gains: state.eqGains });
      }
      return { ok: true };
    }
    function getActualAudioQuality(track) {
      return extractActualAudioQuality(track);
    }


    function cycleRepeatMode() {
      const order = ['off', 'all', 'one'];
      const next = order[(order.indexOf(state.repeatMode) + 1) % order.length];
      state.repeatMode = next;
      writeJson(LS_REPEAT, next);
      return next;
    }

    function setCrossfadeSec(sec) {
      const n = Number(sec);
      const valid = [0, 2, 4, 6, 8].includes(n) ? n : 0;
      state.crossfadeSec = valid;
      writeJson(LS_XFADE, valid);
      return valid;
    }

    // Smooth fade-in on start of a direct audio track when crossfade is active
    function triggerFadeInIfEnabled() {
      if (!graphReady || !xfadeGainNode || !ctx) return;
      const now = ctx.currentTime;
      xfadeGainNode.gain.cancelScheduledValues(now);
      if (state.crossfadeSec > 0) {
        const ramp = Math.min(2.5, state.crossfadeSec * 0.65);
        xfadeGainNode.gain.setValueAtTime(0.08, now);
        xfadeGainNode.gain.linearRampToValueAtTime(1.0, now + ramp);
      } else {
        xfadeGainNode.gain.setValueAtTime(1.0, now);
      }
    }

    // Smooth fade-out right before track ends; returns true when caller should advance early
    function checkCrossfadeOut(trackId, currentTime, duration, onAdvance) {
      if (!state.crossfadeSec || !trackId || state.repeatMode === 'one') return false;
      if (!Number.isFinite(duration) || duration < state.crossfadeSec * 2 + 6) return false;
      const remaining = duration - currentTime;
      if (remaining > 0.35 && remaining <= state.crossfadeSec && state.crossfadeTriggeredForTrackId !== trackId) {
        state.crossfadeTriggeredForTrackId = trackId;
        if (graphReady && xfadeGainNode && ctx) {
          const now = ctx.currentTime;
          xfadeGainNode.gain.cancelScheduledValues(now);
          xfadeGainNode.gain.setValueAtTime(xfadeGainNode.gain.value, now);
          xfadeGainNode.gain.linearRampToValueAtTime(0.04, now + Math.max(0.4, remaining - 0.2));
        }
        setTimeout(() => {
          if (state.crossfadeTriggeredForTrackId === trackId && typeof onAdvance === 'function') {
            onAdvance();
          }
        }, Math.max(300, Math.round((remaining - 0.15) * 1000)));
        return true;
      }
      return false;
    }

    function resetTrackEnvelope(trackId) {
      state.crossfadeTriggeredForTrackId = '';
      state.telemetrySentForTrackId = '';
      state.lastError = '';
      state.status = 'loading';
      if (graphReady && xfadeGainNode && ctx) {
        const now = ctx.currentTime;
        xfadeGainNode.gain.cancelScheduledValues(now);
        xfadeGainNode.gain.setValueAtTime(1.0, now);
      }
    }

    function setPlaybackState(nextStatus, errorMsg = '') {
      state.status = nextStatus;
      state.lastError = errorMsg || '';
    }

    // Queue Management Helpers (Pure & Index-Safe)
    function moveQueueItem(queue, currentIndex, fromIdx, toIdx) {
      if (!Array.isArray(queue) || fromIdx < 0 || toIdx < 0 || fromIdx >= queue.length || toIdx >= queue.length || fromIdx === toIdx) {
        return { queue, currentIndex };
      }
      const nextQ = queue.slice();
      const [moved] = nextQ.splice(fromIdx, 1);
      nextQ.splice(toIdx, 0, moved);
      let nextCur = currentIndex;
      if (currentIndex === fromIdx) nextCur = toIdx;
      else if (fromIdx < currentIndex && toIdx >= currentIndex) nextCur = currentIndex - 1;
      else if (fromIdx > currentIndex && toIdx <= currentIndex) nextCur = currentIndex + 1;
      return { queue: nextQ, currentIndex: nextCur };
    }

    function removeQueueItem(queue, currentIndex, removeIdx) {
      if (!Array.isArray(queue) || removeIdx < 0 || removeIdx >= queue.length || removeIdx === currentIndex) {
        return { queue, currentIndex };
      }
      const nextQ = queue.slice();
      nextQ.splice(removeIdx, 1);
      const nextCur = removeIdx < currentIndex ? currentIndex - 1 : currentIndex;
      return { queue: nextQ, currentIndex: nextCur };
    }

    function clearUpcomingQueue(queue, currentIndex) {
      if (!Array.isArray(queue) || currentIndex < 0 || currentIndex >= queue.length) {
        return { queue: [], currentIndex: -1 };
      }
      return { queue: [queue[currentIndex]], currentIndex: 0 };
    }

    // Non-blocking Playback Telemetry Reporter (No PII, feeds Admin Analytics in Phase 5)
    function reportTelemetry(track, userType, listenedSeconds, status, errorDetail) {
      if (!apiBase || !track || !track.id || !navigator.onLine) return;
      if (status === 'ok' && state.telemetrySentForTrackId === track.id) return;
      if (status === 'ok') state.telemetrySentForTrackId = track.id;
      const payload = JSON.stringify({
        trackId: String(track.id).slice(0, 80),
        title: String(track.title || '').slice(0, 120),
        artist: String(track.artist || '').slice(0, 120),
        sourcePlatform: String(track.sourcePlatform || track.source || 'stream').slice(0, 30),
        userType: userType === 'member' ? 'member' : 'guest',
        listenedSeconds: Math.max(0, Math.min(7200, Math.floor(Number(listenedSeconds) || 0))),
        status: status === 'error' ? 'error' : 'ok',
        errorDetail: String(errorDetail || '').slice(0, 160)
      });
      try {
        fetch(`${apiBase}/api/telemetry/playback`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          keepalive: true
        }).catch(() => {});
      } catch { /* ignore */ }
    }

    return Object.freeze({
      EQ_BANDS,
      EQ_PRESETS,
      state,
      ensureGraph,
      resumeContextIfNeeded,
      setVolumePct,
      toggleMute,
      setBassBoost,
      setEqBand,
      applyEqPreset,
      getCustomPresets,
      saveCustomPreset,
      applyCustomPreset,
      renameCustomPreset,
      deleteCustomPreset,
      getActualAudioQuality,
      cycleRepeatMode,
      setCrossfadeSec,
      triggerFadeInIfEnabled,
      checkCrossfadeOut,
      resetTrackEnvelope,
      setPlaybackState,
      moveQueueItem,
      removeQueueItem,
      clearUpcomingQueue,
      reportTelemetry
    });
  }

  global.SandifyPlayerEngine = Object.freeze({
    EQ_BANDS,
    EQ_PRESETS,
    validateEqGains,
    extractActualAudioQuality,
    create: createPlayerEngine
  });
})(window);
