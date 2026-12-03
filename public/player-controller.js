/* ============================================================================
 * Sandify v5.1 Unified Single PlayerController (player-controller.js)
 *  - Strictly ONE <audio id="audioEngine"> instance & ONE Web Audio DSP graph
 *  - 5-Band Graphic Equalizer (60Hz, 230Hz, 910Hz, 3.6kHz, 14kHz) + 7 Presets
 *  - 300%+ Bluetooth Volume Booster + Anti-Distortion DynamicsCompressor
 *  - 3-State Repeat Mode: off -> all -> one
 *  - Smooth Crossfade Envelope (direct/local/offline audio only)
 *  - Queue Management helpers (move up/down, remove, clear upcoming)
 *  - Non-blocking Playback & Error Telemetry reporter (no PII)
 * ============================================================================ */
'use strict';

(function (global) {
  const LS_EQ = 'sandify_eq_v51';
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

    const savedEq = readJson(LS_EQ, null);
    if (savedEq && Array.isArray(savedEq.gains) && savedEq.gains.length === 5) {
      state.eqGains = savedEq.gains.map(clampDb);
      state.eqPreset = typeof savedEq.preset === 'string' ? savedEq.preset : 'custom';
    }

    // Single Web Audio DSP Graph (lazy initialized on user gesture)
    let ctx = null;
    let sourceNode = null;
    let eqNodes = [];
    let bassNode = null;
    let xfadeGainNode = null;
    let masterGainNode = null;
    let limiterNode = null;
    let graphReady = false;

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
        bassNode.gain.value = state.bassBoost ? 7 : 0;

        xfadeGainNode = ctx.createGain();
        xfadeGainNode.gain.value = 1.0;

        masterGainNode = ctx.createGain();
        masterGainNode.gain.value = state.muted ? 0 : Math.max(0, Math.min(3.5, state.boostPct / 100));

        limiterNode = ctx.createDynamicsCompressor();
        limiterNode.threshold.value = -6;
        limiterNode.knee.value = 18;
        limiterNode.ratio.value = 10;
        limiterNode.attack.value = 0.003;
        limiterNode.release.value = 0.18;

        // Wire single linear DSP chain
        let prev = sourceNode;
        for (const node of eqNodes) {
          prev.connect(node);
          prev = node;
        }
        prev.connect(bassNode);
        bassNode.connect(xfadeGainNode);
        xfadeGainNode.connect(masterGainNode);
        masterGainNode.connect(limiterNode);
        limiterNode.connect(ctx.destination);

        audioEl.volume = 1.0;
        graphReady = true;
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
      const clamped = Math.max(0, Math.min(350, Math.round(Number(pct) || 0)));
      state.boostPct = clamped;
      state.muted = clamped === 0;
      if (clamped > 0) state.preMutePct = clamped;
      if (clamped > 100) ensureGraph();
      if (graphReady && masterGainNode && ctx) {
        masterGainNode.gain.setTargetAtTime(clamped / 100, ctx.currentTime, 0.02);
        audioEl.volume = 1.0;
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
        bassNode.gain.setTargetAtTime(state.bassBoost ? 7 : 0, ctx.currentTime, 0.03);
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
    create: createPlayerEngine
  });
})(window);
