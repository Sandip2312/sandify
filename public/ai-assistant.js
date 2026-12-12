/* ============================================================================
 * SANDIFY AI VOICE ASSISTANT (ai-assistant.js) — v6.9.0
 *  - Large Readable Scrollable Chat UI + Compact Glowing Logo Header
 *  - Exact Voice Song Search -> Catalogue Match -> Verified Auto-Play
 *  - Strict Anti-Stale-Response Guard (monotonic requestSeq + dedupe)
 *  - Honest Playback Confirmation (NEVER claims playing unless player confirms!)
 *  - Live Compact Now Playing Bar with Real-Time Progress Bar & Status
 * ============================================================================ */
'use strict';

(function () {
  const Sec = window.SandifySecurity;
  const API_BASE = 'https://sandify-api.sandip2312.workers.dev';
  const LS_AI_LANG = 'sandify_ai_voice_lang_v68';
  const LS_AI_MUTE = 'sandify_ai_voice_mute_v68';
  const LS_MIC_EXPLAINED = 'sandify_ai_mic_explained_v68';
  const LS_AI_VOICE_GENDER = 'sandify_ai_voice_gender_v70';

  const DEFAULT_VOICE_CONFIG = {
    assistantVoiceGender: 'female',
    assistantLanguage: 'Hindi / Hinglish',
    assistantVoiceStyle: 'Sweet, Soft, Natural Indian Female',
    defaultVoice: 'Female'
  };

  function normalizeVoiceGender(raw) {
    const g = String(raw || '').trim().toLowerCase();
    if (g === 'male' || g === 'neutral') return g;
    return 'female';
  }

  function sanitizeTextForNaturalSpeech(text) {
    // Keeps exact words & grammatical gender 100% identical to displayed chat text!
    // Strips only non-verbal symbols/markdown so TTS never reads "asterisk" or "emoji".
    return String(text || '')
      .replace(/[*_`~#]+/g, ' ')
      .replace(/[•|]/g, ', ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const $ = (id) => document.getElementById(id);

  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  // --------------------------------------------------------------------------
  // 1. COMPACT 60FPS AUDIO WAVEFORM VISUALIZER
  // --------------------------------------------------------------------------
  class WaveformVisualizer {
    constructor(canvasEl) {
      this.canvas = canvasEl;
      this.ctx = canvasEl ? canvasEl.getContext('2d') : null;
      this.rafId = 0;
      this.phase = 0;
      this.targetAmp = 0.1;
      this.currentAmp = 0.1;
      this.mode = 'idle';
    }

    setMode(mode) {
      this.mode = mode || 'idle';
      if (this.mode === 'idle') this.targetAmp = 0.1;
      else if (this.mode === 'thinking') this.targetAmp = 0.42;
      else if (this.mode === 'speaking') this.targetAmp = 0.6;
      else if (this.mode === 'playing') this.targetAmp = 0.25;
    }

    setLiveLevel(normLevel) {
      this.targetAmp = Math.max(0.08, Math.min(1.0, Number(normLevel) || 0.08));
    }

    start() {
      if (!this.ctx || this.rafId) return;
      const draw = () => {
        this.rafId = requestAnimationFrame(draw);
        this.renderFrame();
      };
      this.rafId = requestAnimationFrame(draw);
    }

    stop() {
      if (this.rafId) { cancelAnimationFrame(this.rafId); this.rafId = 0; }
      if (this.ctx && this.canvas) this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }

    renderFrame() {
      if (!this.ctx || !this.canvas) return;
      const w = this.canvas.width;
      const h = this.canvas.height;
      const midY = h / 2;
      const ctx = this.ctx;
      ctx.clearRect(0, 0, w, h);

      let desired = this.targetAmp;
      if (this.mode === 'speaking') {
        desired = 0.42 + 0.46 * Math.abs(Math.sin(this.phase * 1.9)) * (0.68 + 0.32 * Math.cos(this.phase * 3.1));
      } else if (this.mode === 'thinking') {
        desired = 0.36 + 0.18 * Math.sin(this.phase * 2.8);
      } else if (this.mode === 'playing') {
        desired = 0.24 + 0.16 * Math.abs(Math.sin(this.phase * 1.5));
      } else if (this.mode === 'listening') {
        desired = Math.max(0.22, this.targetAmp);
      }
      this.currentAmp += (desired - this.currentAmp) * 0.24;
      this.phase += (this.mode === 'listening' ? 0.14 : this.mode === 'speaking' ? 0.13 : this.mode === 'thinking' ? 0.16 : 0.06);

      // Premium glowing symmetric Green / Cyan / Blue vertical sound-wave bars
      const barCount = 21;
      const gap = 4;
      const barW = Math.max(3, Math.floor((w - (barCount - 1) * gap) / barCount));
      const totalW = barCount * barW + (barCount - 1) * gap;
      const startX = Math.floor((w - totalW) / 2);

      const grad = ctx.createLinearGradient(startX, 0, startX + totalW, 0);
      if (this.mode === 'thinking') {
        grad.addColorStop(0, '#38bdf8');
        grad.addColorStop(0.5, '#60a5fa');
        grad.addColorStop(1, '#1ed760');
      } else if (this.mode === 'speaking') {
        grad.addColorStop(0, '#1ec8ff');
        grad.addColorStop(0.5, '#1ed760');
        grad.addColorStop(1, '#3b82f6');
      } else {
        grad.addColorStop(0, '#1ed760');
        grad.addColorStop(0.5, '#1ec8ff');
        grad.addColorStop(1, '#3b82f6');
      }

      ctx.fillStyle = grad;
      for (let i = 0; i < barCount; i++) {
        const normPos = (i / (barCount - 1)) * 2 - 1; // -1..1
        const bell = Math.cos(normPos * Math.PI * 0.48); // taller in center
        const ripple = this.mode === 'idle'
          ? (0.28 + 0.16 * Math.sin(this.phase + i * 0.55))
          : (0.35 + 0.65 * Math.abs(Math.sin(this.phase * 1.25 + i * 0.62)));
        const barH = Math.max(4, Math.min(h - 4, h * 0.88 * this.currentAmp * bell * ripple));
        const x = startX + i * (barW + gap);
        const y = midY - barH / 2;
        const r = Math.min(barW / 2, barH / 2);
        ctx.globalAlpha = this.mode === 'idle' ? 0.52 : (0.72 + 0.28 * bell);
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.lineTo(x + barW - r, y);
        ctx.quadraticCurveTo(x + barW, y, x + barW, y + r);
        ctx.lineTo(x + barW, y + barH - r);
        ctx.quadraticCurveTo(x + barW, y + barH, x + barW - r, y + barH);
        ctx.lineTo(x + r, y + barH);
        ctx.quadraticCurveTo(x, y + barH, x, y + barH - r);
        ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 1.0;
    }
  }

  // --------------------------------------------------------------------------
  // 2. SPEECH INPUT ADAPTER (Native Android SpeechRecognizer + Web Speech + RMS)
  // --------------------------------------------------------------------------
  class SpeechInputAdapter {
    constructor(callbacks) {
      this.cb = callbacks || {};
      this.isListening = false;
      this.webRec = null;
      this.micStream = null;
      this.micCtx = null;
      this.micAnalyser = null;
      this.micData = null;
      this.rmsTimer = 0;
    }

    hasNativeStt() {
      return Boolean(
        window.SandifyAndroid &&
        typeof window.SandifyAndroid.hasNativeSpeechRecognizer === 'function' &&
        window.SandifyAndroid.hasNativeSpeechRecognizer() === true &&
        typeof window.SandifyAndroid.startNativeSpeechRecognizer === 'function'
      );
    }

    hasNativeMicPermission() {
      if (window.SandifyAndroid && typeof window.SandifyAndroid.hasMicPermission === 'function') {
        return window.SandifyAndroid.hasMicPermission() === true;
      }
      return true;
    }

    startWebMicMeter() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
      navigator.mediaDevices.getUserMedia({ audio: true, video: false }).then((stream) => {
        if (!this.isListening) { stream.getTracks().forEach((t) => t.stop()); return; }
        this.micStream = stream;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        this.micCtx = new AudioCtx();
        const src = this.micCtx.createMediaStreamSource(stream);
        this.micAnalyser = this.micCtx.createAnalyser();
        this.micAnalyser.fftSize = 256;
        this.micData = new Uint8Array(this.micAnalyser.frequencyBinCount);
        src.connect(this.micAnalyser);
        const tick = () => {
          if (!this.isListening || !this.micAnalyser) return;
          this.micAnalyser.getByteTimeDomainData(this.micData);
          let sumSq = 0;
          for (let i = 0; i < this.micData.length; i++) {
            const v = (this.micData[i] - 128) / 128;
            sumSq += v * v;
          }
          if (this.cb.onRms) this.cb.onRms(Math.min(1, Math.sqrt(sumSq / this.micData.length) * 4.5));
          this.rmsTimer = requestAnimationFrame(tick);
        };
        this.rmsTimer = requestAnimationFrame(tick);
      }).catch(() => {});
    }

    stopWebMicMeter() {
      if (this.rmsTimer) { cancelAnimationFrame(this.rmsTimer); this.rmsTimer = 0; }
      if (this.micStream) { try { this.micStream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ } this.micStream = null; }
      if (this.micCtx) { try { this.micCtx.close(); } catch { /* ignore */ } this.micCtx = null; }
      this.micAnalyser = null;
    }

    start(langCode) {
      this.stop();
      const safeLang = (langCode && langCode !== 'auto') ? langCode : 'hi-IN';

      // Android APK Native Headless SpeechRecognizer ONLY (Zero Google Voice Typing popup!)
      if (window.SandifyAndroid) {
        if (this.hasNativeStt()) {
          if (!this.hasNativeMicPermission() && typeof window.SandifyAndroid.requestMicPermission === 'function') {
            window.SandifyAndroid.requestMicPermission(true, safeLang);
            return true;
          }
          this.isListening = true;
          try {
            window.SandifyAndroid.startNativeSpeechRecognizer(safeLang);
            return true;
          } catch {
            this.isListening = false;
            if (this.cb.onError) this.cb.onError('Could not start in-app microphone. Please try again.', 'audio');
            return false;
          }
        }
        // Never fall back to Google Voice Typing popup inside APK!
        if (this.cb.onError) {
          this.cb.onError('Speech recognition service unavailable on this Android device. Update/enable Speech Services or type below.', 'unavailable');
        }
        return false;
      }

      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRec) {
        if (this.cb.onError) this.cb.onError('Voice input unavailable in this browser. Type your message below!', 'unavailable');
        return false;
      }

      try {
        const rec = new SpeechRec();
        this.webRec = rec;
        this.isListening = true;
        rec.lang = safeLang;
        rec.interimResults = true;
        rec.maxAlternatives = 1;
        rec.continuous = false;

        let finalSpoken = '';
        let latestInterim = '';
        let delivered = false;

        rec.onstart = () => {
          this.startWebMicMeter();
          if (this.cb.onReady) this.cb.onReady();
        };
        rec.onresult = (event) => {
          let interim = '';
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const txt = event.results[i][0] ? event.results[i][0].transcript : '';
            if (event.results[i].isFinal) finalSpoken += ' ' + txt;
            else interim += txt;
          }
          latestInterim = interim.trim();
          const live = (finalSpoken || interim).trim();
          if (live && this.cb.onPartial) this.cb.onPartial(live);
          if (finalSpoken.trim() && !delivered) {
            delivered = true;
            const out = finalSpoken.trim();
            this.stop();
            if (this.cb.onFinal) this.cb.onFinal(out);
          }
        };
        rec.onerror = (ev) => {
          const code = (ev && ev.error) || 'unknown';
          this.stop();
          if (delivered) return;
          if (code === 'not-allowed' || code === 'service-not-allowed') {
            if (this.cb.onError) this.cb.onError('Microphone permission denied. Allow mic access or type below.', 'permission');
          } else if (code === 'no-speech') {
            if (this.cb.onError) this.cb.onError('No speech heard. Tap the Sandify logo to speak again.', 'timeout');
          } else if (code === 'network') {
            if (this.cb.onError) this.cb.onError('Internet required for speech recognition.', 'network');
          } else if (code !== 'aborted') {
            if (this.cb.onError) this.cb.onError('Could not hear clearly. Tap logo to talk again.', code);
          }
        };
        rec.onend = () => {
          const fallbackFinal = (finalSpoken || latestInterim).trim();
          this.isListening = false;
          this.stopWebMicMeter();
          if (!delivered && fallbackFinal) {
            delivered = true;
            if (this.cb.onFinal) this.cb.onFinal(fallbackFinal);
          } else if (!delivered && this.cb.onEndSilent) {
            this.cb.onEndSilent();
          }
        };

        rec.start();
        return true;
      } catch {
        this.stop();
        if (this.cb.onError) this.cb.onError('Microphone could not start. Type below anytime.', 'audio');
        return false;
      }
    }

    stop() {
      this.isListening = false;
      this.stopWebMicMeter();
      if (this.hasNativeStt() && window.SandifyAndroid && typeof window.SandifyAndroid.stopNativeSpeechRecognizer === 'function') {
        try { window.SandifyAndroid.stopNativeSpeechRecognizer(); } catch { /* ignore */ }
      }
      if (this.webRec) {
        try { this.webRec.abort(); } catch { /* ignore */ }
        this.webRec = null;
      }
    }
  }

  // --------------------------------------------------------------------------
  // 3. VOICE OUTPUT ADAPTER (Native Android TTS + Browser SpeechSynthesis)
  // --------------------------------------------------------------------------
  class VoiceOutputAdapter {
    constructor(callbacks) {
      this.cb = callbacks || {};
      this.isSpeaking = false;
      this.muted = false;
      this.voiceGender = DEFAULT_VOICE_CONFIG.assistantVoiceGender; // Default: 'female'
      this.activeUtterance = null;
      this.activeAudio = null;
      this.activeAudioUrl = '';
      this.webAudioCtx = null;
      this.webAudioSrc = null;
      this.ttsAbortCtrl = null;
      this.speakSeq = 0;
      this.nativeFallbackTimer = null;
      this._onDoneCallback = null;
      this.serverTtsCooldownUntil = 0;
      this.lastProvider = '';
    }

    // Call during user gesture (tap/click) so WebAudio is always unlocked on Android WebView!
    unlockAudio() {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (!this.webAudioCtx || this.webAudioCtx.state === 'closed') {
          this.webAudioCtx = new AudioCtx();
        }
        if (this.webAudioCtx.state === 'suspended') {
          this.webAudioCtx.resume().catch(() => {});
        }
      } catch { /* ignore */ }
    }

    setMuted(m) {
      this.muted = Boolean(m);
      if (this.muted) this.stop();
    }

    setVoiceGender(gender) {
      this.voiceGender = normalizeVoiceGender(gender);
      this.serverTtsCooldownUntil = 0;
    }

    // Quality-ranked Indian voice selector (never picks blindly by substring alone!)
    pickVoice(synth, langCode, voiceGender = 'female') {
      const voices = (synth && typeof synth.getVoices === 'function') ? synth.getVoices() : [];
      if (!voices.length) return null;
      const g = normalizeVoiceGender(voiceGender || this.voiceGender);
      const lc = String(langCode || 'hi-IN').toLowerCase();
      const base = lc.split(/[-_]/)[0] || 'hi';

      const femaleGoodRe = /(swara|neerja|lekha|isha|veena|dhwani|aarohi|tanishaa|pallavi|shruti|kavya|ananya|heera|kalpana|priya|aditi|kajal|google\s+हिन्दी|google\s+hindi|hi-in-x-hia|hi-in-x-hic|hi-in-x-cfn|en-in-x-ena|en-in-x-enc|en-in-x-ahp|en-in-x-cxx|female|woman)/i;
      const maleGoodRe = /(madhur|prabhat|rishi|niranjan|manohar|bashkar|valluvar|mohan|hemant|ravi|hi-in-x-hid|hi-in-x-hie|en-in-x-end|en-in-x-ene|male|man)/i;
      const naturalBoostRe = /(online\s*\(natural\)|natural|neural|wavenet|google|studio|enhanced|premium)/i;

      let best = null;
      let bestScore = -9999;

      for (const v of voices) {
        if (!v) continue;
        const name = String(v.name || '');
        const lang = String(v.lang || '').toLowerCase();
        const isIndian = /[-_]in\b/i.test(lang) || /\bindia\b/i.test(name);
        const matchesLang = lang.startsWith(base + '-') || lang === base || (base === 'hi' && /हिन्दी|hindi/i.test(name));
        const isHindiOrEnIn = /^hi([-_]|$)/i.test(lang) || /^en[-_]in/i.test(lang);

        let score = 0;
        if (matchesLang && isIndian) score += 90;
        else if (matchesLang) score += 65;
        else if (isHindiOrEnIn) score += 40;
        else if (/^en[-_](gb|us)/i.test(lang)) score += 10;
        else score -= 40;

        if (naturalBoostRe.test(name)) score += 35;
        if (/(swara|neerja|google\s+हिन्दी|lekha)/i.test(name) && g === 'female') score += 45;
        if (/(madhur|prabhat|rishi)/i.test(name) && g === 'male') score += 45;

        const looksFem = femaleGoodRe.test(name);
        const looksMale = maleGoodRe.test(name) && !looksFem;

        if (g === 'female') {
          if (looksFem) score += 50;
          if (looksMale) score -= 95;
        } else if (g === 'male') {
          if (looksMale) score += 50;
          if (looksFem) score -= 95;
        } else {
          // Neutral: prefer calm balanced Indian voice
          if (isIndian && naturalBoostRe.test(name)) score += 25;
        }

        if (score > bestScore) {
          bestScore = score;
          best = v;
        }
      }
      return best || voices[0];
    }

    speakWithBrowserOrNativeFallback(cleanSpeak, langCode, voiceGender, seq) {
      if (seq !== this.speakSeq) return;
      const g = normalizeVoiceGender(voiceGender || this.voiceGender);
      const hasWebSynth = ('speechSynthesis' in window) && typeof SpeechSynthesisUtterance === 'function';
      const webVoices = hasWebSynth && typeof window.speechSynthesis.getVoices === 'function'
        ? window.speechSynthesis.getVoices() : [];

      // Inside Android APK WebView where speechSynthesis has no voices, use Native Android TTS smoothly
      const inApk = Boolean(window.SandifyAndroid && typeof window.SandifyAndroid.speakNativeText === 'function');
      if (inApk && (!hasWebSynth || webVoices.length === 0)) {
        this.lastProvider = 'android_device_fallback';
        this.isSpeaking = true;
        if (this.cb.onStart) this.cb.onStart();
        try {
          if (typeof window.SandifyAndroid.speakNativeTextWithGender === 'function') {
            window.SandifyAndroid.speakNativeTextWithGender(cleanSpeak, langCode || 'hi-IN', g);
          } else {
            window.SandifyAndroid.speakNativeText(cleanSpeak, langCode || 'hi-IN');
          }
        } catch {
          this.finishNow();
          return;
        }
        const estMs = Math.min(16000, Math.max(3200, cleanSpeak.length * 75));
        this.nativeFallbackTimer = setTimeout(() => {
          if (this.isSpeaking && seq === this.speakSeq) this.finishNow();
        }, estMs);
        return;
      }

      if (!hasWebSynth) {
        this.finishNow();
        return;
      }

      const synth = window.speechSynthesis;
      const run = () => {
        if (seq !== this.speakSeq) return;
        try {
          const u = new SpeechSynthesisUtterance(cleanSpeak);
          this.activeUtterance = u;
          const v = this.pickVoice(synth, langCode, g);
          if (v) { u.voice = v; u.lang = v.lang || (langCode || 'hi-IN'); }
          else { u.lang = langCode || 'hi-IN'; }
          u.volume = 1.0;
          // Comfortable natural cadence — ZERO squeaky/childish pitch manipulation!
          u.rate = g === 'female' ? 0.96 : (g === 'male' ? 0.95 : 0.97);
          u.pitch = g === 'female' ? 1.03 : (g === 'male' ? 0.96 : 1.0);

          u.onstart = () => { if (seq === this.speakSeq) { this.isSpeaking = true; if (this.cb.onStart) this.cb.onStart(); } };
          u.onend = () => { if (seq === this.speakSeq) this.finishNow(); };
          u.onerror = () => { if (seq === this.speakSeq) this.finishNow(); };

          if (synth.paused) synth.resume();
          this.isSpeaking = true;
          if (this.cb.onStart) this.cb.onStart();
          synth.speak(u);
        } catch {
          if (seq === this.speakSeq) this.finishNow();
        }
      };

      try {
        if (synth.speaking || synth.pending) {
          synth.cancel();
          setTimeout(run, 80);
        } else {
          const list = synth.getVoices ? synth.getVoices() : [];
          if (!list.length && 'onvoiceschanged' in synth) {
            let ran = false;
            const once = () => { if (ran) return; ran = true; synth.onvoiceschanged = null; run(); };
            synth.onvoiceschanged = once;
            setTimeout(once, 220);
          } else {
            run();
          }
        }
      } catch {
        run();
      }
    }

    async speak(text, langCode, onFinished, overrideGender = '') {
      this.stop();
      const rawClean = Sec.cleanUserInputText(String(text || ''), 300);
      const cleanSpeak = sanitizeTextForNaturalSpeech(rawClean);
      if (!cleanSpeak || this.muted) {
        if (typeof onFinished === 'function') onFinished();
        return;
      }

      const seq = ++this.speakSeq;
      const g = normalizeVoiceGender(overrideGender || this.voiceGender);
      this._onDoneCallback = onFinished || null;

      // Priority 1: Server Natural Indian Female/Male/Neutral Audio (/api/ai-assistant/tts)
      // Works inside EXISTING installed Android APK & Web with ZERO reinstall!
      const now = Date.now();
      if (navigator.onLine && now >= this.serverTtsCooldownUntil) {
        const ctrl = new AbortController();
        this.ttsAbortCtrl = ctrl;
        const timeoutId = setTimeout(() => { try { ctrl.abort(); } catch { /* ignore */ } }, 9500);
        try {
          const res = await fetch(`${API_BASE}/api/ai-assistant/tts`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: ctrl.signal,
            body: JSON.stringify({ text: cleanSpeak, lang: langCode || 'hi-IN', voiceGender: g })
          });
          clearTimeout(timeoutId);
          if (seq !== this.speakSeq) return;
          const ct = String(res.headers.get('Content-Type') || '').toLowerCase();
          const prov = String(res.headers.get('X-Sandify-TTS-Provider') || 'server_neural');
          if (res.ok && ct.startsWith('audio/')) {
            const arrayBuf = await res.arrayBuffer();
            if (seq !== this.speakSeq) return;
            if (arrayBuf && arrayBuf.byteLength > 250) {
              this.lastProvider = prov;
              const played = await this.playAudioBufferReliably(arrayBuf, ct, seq, cleanSpeak, langCode || 'hi-IN', g);
              if (played) return;
            }
          } else if (res.status === 429) {
            this.serverTtsCooldownUntil = Date.now() + 20000;
          }
        } catch {
          clearTimeout(timeoutId);
          if (seq !== this.speakSeq) return;
        } finally {
          if (this.ttsAbortCtrl === ctrl) this.ttsAbortCtrl = null;
        }
      }

      if (seq !== this.speakSeq) return;
      this.speakWithBrowserOrNativeFallback(cleanSpeak, langCode, g, seq);
    }

    handleNativeEvent(ev) {
      if (!ev || !ev.type) return;
      if (ev.type === 'start') {
        this.isSpeaking = true;
        if (this.cb.onStart) this.cb.onStart();
      } else if (ev.type === 'done' || ev.type === 'error') {
        this.finishNow();
      }
    }

    async playAudioBufferReliably(arrayBuf, mimeType, seq, rawText = '', langCode = 'hi-IN', voiceGender = 'female') {
      // Method A: HTML5 Audio with blob URL (fast, hardware-accelerated)
      try {
        const blob = new Blob([arrayBuf], { type: mimeType || 'audio/mpeg' });
        const url = URL.createObjectURL(blob);
        this.activeAudioUrl = url;
        const aud = new Audio(url);
        this.activeAudio = aud;
        aud.preload = 'auto';
        aud.volume = 1.0;

        const startedOk = await new Promise((resolve) => {
          let settled = false;
          const done = (ok) => { if (!settled) { settled = true; resolve(ok); } };
          aud.onplay = () => {
            if (seq !== this.speakSeq) { done(false); return; }
            this.isSpeaking = true;
            if (this.cb.onStart) this.cb.onStart();
            done(true);
          };
          aud.onended = () => { if (seq === this.speakSeq) this.finishNow(); };
          aud.onerror = () => done(false);
          const p = aud.play();
          if (p && typeof p.then === 'function') {
            p.then(() => {
              if (seq === this.speakSeq) {
                this.isSpeaking = true;
                if (this.cb.onStart) this.cb.onStart();
                done(true);
              } else done(false);
            }).catch(() => done(false));
          }
          setTimeout(() => done(false), 1800);
        });
        if (startedOk) return true;
        this.cleanupAudioOnly();
      } catch {
        this.cleanupAudioOnly();
      }

      if (seq !== this.speakSeq) return false;

      // Method B: Web Audio API decodeAudioData fallback (bypasses WebView <audio> element quirks!)
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return false;
        if (!this.webAudioCtx || this.webAudioCtx.state === 'closed') {
          this.webAudioCtx = new AudioCtx();
        }
        if (this.webAudioCtx.state === 'suspended') {
          await this.webAudioCtx.resume().catch(() => {});
        }
        const decoded = await this.webAudioCtx.decodeAudioData(arrayBuf.slice(0));
        if (seq !== this.speakSeq) return false;
        const src = this.webAudioCtx.createBufferSource();
        src.buffer = decoded;
        src.connect(this.webAudioCtx.destination);
        this.webAudioSrc = src;
        src.onended = () => { if (seq === this.speakSeq) this.finishNow(); };
        this.isSpeaking = true;
        if (this.cb.onStart) this.cb.onStart();
        src.start(0);
        return true;
      } catch {
        this.cleanupAudioOnly();
      }

      if (seq !== this.speakSeq || !rawText) return false;

      // Method C: Direct HTTPS streaming URL (uses Android WebView's exact same native media path as music playback!)
      try {
        const directUrl = `${API_BASE}/api/ai-assistant/tts?t=${encodeURIComponent(rawText)}&l=${encodeURIComponent(langCode || 'hi-IN')}&g=${encodeURIComponent(voiceGender || 'female')}`;
        const aud2 = new Audio(directUrl);
        this.activeAudio = aud2;
        aud2.preload = 'auto';
        aud2.volume = 1.0;
        const okDirect = await new Promise((resolve) => {
          let settled = false;
          const done = (ok) => { if (!settled) { settled = true; resolve(ok); } };
          aud2.onplay = () => {
            if (seq !== this.speakSeq) { done(false); return; }
            this.isSpeaking = true;
            if (this.cb.onStart) this.cb.onStart();
            done(true);
          };
          aud2.onended = () => { if (seq === this.speakSeq) this.finishNow(); };
          aud2.onerror = () => done(false);
          const p = aud2.play();
          if (p && typeof p.then === 'function') {
            p.then(() => {
              if (seq === this.speakSeq) {
                this.isSpeaking = true;
                if (this.cb.onStart) this.cb.onStart();
                done(true);
              } else done(false);
            }).catch(() => done(false));
          }
          setTimeout(() => done(false), 3200);
        });
        if (okDirect) return true;
        this.cleanupAudioOnly();
      } catch {
        this.cleanupAudioOnly();
      }
      return false;
    }

    cleanupAudioOnly() {
      if (this.webAudioSrc) {
        try { this.webAudioSrc.onended = null; this.webAudioSrc.stop(); this.webAudioSrc.disconnect(); } catch { /* ignore */ }
        this.webAudioSrc = null;
      }
      if (this.activeAudio) {
        try {
          this.activeAudio.onplay = null;
          this.activeAudio.onended = null;
          this.activeAudio.onerror = null;
          this.activeAudio.pause();
          this.activeAudio.src = '';
        } catch { /* ignore */ }
        this.activeAudio = null;
      }
      if (this.activeAudioUrl) {
        try { URL.revokeObjectURL(this.activeAudioUrl); } catch { /* ignore */ }
        this.activeAudioUrl = '';
      }
    }

    finishNow() {
      if (this.nativeFallbackTimer) { clearTimeout(this.nativeFallbackTimer); this.nativeFallbackTimer = null; }
      this.cleanupAudioOnly();
      this.isSpeaking = false;
      this.activeUtterance = null;
      const doneCb = this._onDoneCallback;
      this._onDoneCallback = null;
      if (this.cb.onEnd) this.cb.onEnd();
      if (typeof doneCb === 'function') doneCb();
    }

    stop() {
      this.speakSeq++;
      if (this.ttsAbortCtrl) { try { this.ttsAbortCtrl.abort(); } catch { /* ignore */ } this.ttsAbortCtrl = null; }
      if (this.nativeFallbackTimer) { clearTimeout(this.nativeFallbackTimer); this.nativeFallbackTimer = null; }
      this.cleanupAudioOnly();
      this._onDoneCallback = null;
      this.isSpeaking = false;
      this.activeUtterance = null;
      if (window.SandifyAndroid && typeof window.SandifyAndroid.stopNativeSpeech === 'function') {
        try { window.SandifyAndroid.stopNativeSpeech(); } catch { /* ignore */ }
      }
      if ('speechSynthesis' in window) {
        try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
      }
    }
  }

  // --------------------------------------------------------------------------
  // 4. SANDIFY AI ASSISTANT CONTROLLER (v6.9.0)
  // --------------------------------------------------------------------------
  const Assistant = {
    isOpen: false,
    conversationActive: false,
    state: 'idle',
    preferredLang: 'auto',
    voiceGender: DEFAULT_VOICE_CONFIG.assistantVoiceGender,
    muted: false,
    history: [],
    playedTrackIds: [],
    playedTrackTitles: [],
    sessionState: { mood: '', language: '', artist: '', excludeKeywords: [] },
    lastAiReply: '',
    lastAiReplyLang: 'hi-IN',
    lastSubmittedText: '',
    lastSubmittedAt: 0,
    requestSeq: 0,
    inFlightCtrl: null,
    visualizer: null,
    speechIn: null,
    voiceOut: null,

    init() {
      if (!$('sandifyAiOverlay')) return;
      try {
        this.preferredLang = localStorage.getItem(LS_AI_LANG) || 'auto';
        this.voiceGender = normalizeVoiceGender(localStorage.getItem(LS_AI_VOICE_GENDER) || DEFAULT_VOICE_CONFIG.assistantVoiceGender);
        this.muted = localStorage.getItem(LS_AI_MUTE) === '1';
      } catch { /* ignore */ }

      this.visualizer = new WaveformVisualizer($('aiWaveCanvas'));
      this.voiceOut = new VoiceOutputAdapter({
        onStart: () => { if (this.isOpen) this.setVisualState('speaking'); },
        onEnd: () => { if (this.isOpen && this.state === 'speaking') this.syncStateAfterSpeech(); }
      });
      this.voiceOut.setMuted(this.muted);

      this.speechIn = new SpeechInputAdapter({
        onReady: () => {
          if (!this.isOpen) return;
          this.setVisualState('listening');
          this.setLiveCaption('Speak naturally to Sandify...');
        },
        onPartial: (txt) => {
          if (!this.isOpen) return;
          this.setLiveCaption(txt);
          this.updateLivePartialBubble(txt);
        },
        onRms: (level) => {
          if (this.state === 'listening') {
            if (this.visualizer) this.visualizer.setLiveLevel(level);
            this.setOrbVoiceLevel(level);
          }
        },
        onFinal: (finalText) => {
          if (!this.isOpen) return;
          this.clearLivePartialBubble();
          this.setOrbVoiceLevel(0);
          this.handleUserUtterance(finalText, true);
        },
        onEndSilent: () => {
          this.clearLivePartialBubble();
          this.setOrbVoiceLevel(0);
          if (this.isOpen && this.state === 'listening') {
            this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
            this.setLiveCaption('Tap the Sandify microphone to speak again.');
            this.restoreMusicDuck();
          }
        },
        onError: (msg, code) => {
          this.clearLivePartialBubble();
          this.setOrbVoiceLevel(0);
          if (!this.isOpen) return;
          this.restoreMusicDuck();
          if (code === 'permission') this.showMicPermissionBanner(msg, true);
          this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
          this.setLiveCaption(msg);
        }
      });

      window.sandifyOnNativeSttEvent = (rawJson) => {
        try {
          const ev = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
          if (!ev || !ev.type) return;
          // If Sandify AI overlay is closed, forward cleanly to App Search/Mood in-app voice modal!
          if (!this.isOpen) {
            if (typeof window.sandifyHandleAppVoiceSttEvent === 'function') {
              window.sandifyHandleAppVoiceSttEvent(ev);
            }
            return;
          }
          if (ev.type === 'ready') {
            this.setVisualState('listening');
            this.setLiveCaption('Speak naturally to Sandify...');
          } else if (ev.type === 'speech_start') {
            this.setVisualState('listening');
            this.setLiveCaption('Listening to you...');
          } else if (ev.type === 'partial' && ev.text) {
            this.setLiveCaption(ev.text);
            this.updateLivePartialBubble(ev.text);
          } else if (ev.type === 'speech_end') {
            this.speechIn.isListening = false;
            this.setOrbVoiceLevel(0);
            if (this.state === 'listening') {
              this.setVisualState('thinking');
              this.setLiveCaption('Processing what you said...');
            }
          } else if (ev.type === 'result' && ev.text) {
            this.speechIn.isListening = false;
            this.setOrbVoiceLevel(0);
            this.clearLivePartialBubble();
            this.handleUserUtterance(ev.text, true);
          } else if (ev.type === 'error') {
            this.speechIn.isListening = false;
            this.setOrbVoiceLevel(0);
            this.clearLivePartialBubble();
            this.restoreMusicDuck();
            if (ev.code === 'permission') this.showMicPermissionBanner(ev.text || 'Microphone permission denied.', true);
            this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
            this.setLiveCaption(ev.text || 'Tap the Sandify microphone to speak again.');
          }
        } catch { /* ignore */ }
      };

      window.sandifyOnNativeSttRms = (level) => {
        const norm = Math.max(0, Math.min(1, Number(level) || 0));
        if (this.isOpen && this.state === 'listening') {
          if (this.visualizer) this.visualizer.setLiveLevel(norm);
          this.setOrbVoiceLevel(norm);
        } else if (!this.isOpen && typeof window.sandifyHandleAppVoiceRms === 'function') {
          window.sandifyHandleAppVoiceRms(norm);
        }
      };

      // Strict Privacy Guard: Immediately stop microphone if app/tab goes to background!
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden' && this.isOpen && this.state === 'listening') {
          this.stopListeningOnly();
        }
      });

      window.sandifyOnNativeTtsEvent = (rawJson) => {
        try {
          const ev = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
          if (this.voiceOut) this.voiceOut.handleNativeEvent(ev);
        } catch { /* ignore */ }
      };

      window.sandifyOnMicPermissionResult = (granted, permanentlyDenied) => {
        if (!this.isOpen) return;
        if (granted) {
          this.hideMicPermissionBanner();
          this.setLiveCaption('Microphone ready! Listening...');
        } else {
          const msg = permanentlyDenied
            ? 'Microphone permission is blocked in Android Settings. Tap "Open Settings" or type below.'
            : 'Microphone permission denied. Allow mic access when tapping to talk, or type below.';
          this.showMicPermissionBanner(msg, permanentlyDenied);
          this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
        }
      };

      window.addEventListener('sandify:nowplaying', () => this.refreshNowPlayingCard());
      window.addEventListener('sandify:progress', (ev) => {
        if (!this.isOpen || !ev || !ev.detail) return;
        this.updateNowPlayingProgress(ev.detail.curSec, ev.detail.durSec);
      });

      this.voiceOut.setVoiceGender(this.voiceGender);
      this.bindDomEvents();
      this.syncMuteButtonUi();
      this.syncVoiceGenderUi();
      if ($('aiLangSelect')) $('aiLangSelect').value = this.preferredLang;
    },

    bindDomEvents() {
      const bind = (id, fn) => { if ($(id)) $(id).addEventListener('click', fn); };
      bind('btnFloatingAiOrb', () => this.open(true));
      bind('btnAiCloseOverlay', () => this.close());
      bind('btnAiEndConv', () => this.endConversation());
      bind('btnAiStartConv', () => { if (this.voiceOut) this.voiceOut.unlockAudio(); this.startConversation(); });
      bind('btnAiStopListen', () => this.stopListeningOnly());
      bind('btnAiMuteVoice', () => this.toggleMute());
      bind('btnAiStopSpeech', () => this.stopSpeakingImmediately());
      bind('btnAiClearChat', () => this.requestClearChatWithConfirm());
      bind('btnAiRepeatAns', () => { if (this.voiceOut) this.voiceOut.unlockAudio(); this.repeatLastAnswer(); });
      bind('btnAiCenterOrb', () => { if (this.voiceOut) this.voiceOut.unlockAudio(); this.handleCenterOrbTap(); });

      bind('btnAiGrantMic', () => {
        try { localStorage.setItem(LS_MIC_EXPLAINED, '1'); } catch { /* ignore */ }
        this.hideMicPermissionBanner();
        this.beginListening();
      });
      bind('btnAiOpenMicSettings', () => {
        if (window.SandifyAndroid && typeof window.SandifyAndroid.openAppPermissionSettings === 'function') {
          window.SandifyAndroid.openAppPermissionSettings();
        }
      });

      const onVoiceGenderChanged = (nextVal) => {
        this.setVoiceGender(nextVal);
      };
      if ($('aiVoiceGenderSelect')) {
        $('aiVoiceGenderSelect').addEventListener('change', (ev) => onVoiceGenderChanged(ev.target.value));
      }
      if ($('settingsAiVoiceGender')) {
        $('settingsAiVoiceGender').addEventListener('change', (ev) => onVoiceGenderChanged(ev.target.value));
      }
      if ($('btnPreviewAiVoice')) {
        $('btnPreviewAiVoice').addEventListener('click', () => {
          const sampleMap = {
            female: 'नमस्ते! मैं सैंडिफाई एआई हूँ। मैं आपका फेवरेट गाना प्ले कर रही हूँ!',
            male: 'नमस्ते! मैं सैंडिफाई एआई हूँ। मैं आपका फेवरेट गाना प्ले कर रहा हूँ!',
            neutral: 'नमस्ते! सैंडिफाई एआई तैयार है। आपका फेवरेट गाना अभी प्ले हो रहा है!'
          };
          const prevMuted = this.muted;
          const tagEl = $('settingsAiVoiceStyleTag');
          if (tagEl) tagEl.textContent = 'Testing voice...';
          if (this.voiceOut) {
            this.voiceOut.unlockAudio();
            this.voiceOut.serverTtsCooldownUntil = 0;
            this.voiceOut.setMuted(false);
            this.voiceOut.speak(sampleMap[this.voiceGender] || sampleMap.female, 'hi-IN', () => {
              if (this.voiceOut) this.voiceOut.setMuted(prevMuted);
              if (tagEl && this.voiceOut) {
                const p = this.voiceOut.lastProvider || '';
                if (p.includes('edge_neural')) tagEl.textContent = 'Active: Swara Indian Neural';
                else if (p.includes('google_neural2')) tagEl.textContent = 'Active: Google Neural2';
                else if (p.includes('gemini_tts')) tagEl.textContent = 'Active: Gemini Neural Voice';
                else if (p.includes('google_indian_female')) tagEl.textContent = 'Active: Indian Female Voice';
                else if (p === 'android_device_fallback') tagEl.textContent = 'Fallback: Phone TTS (Deploy Worker v7.0.3)';
                else this.syncVoiceGenderUi();
              }
            }, this.voiceGender);
          }
        });
      }

      if ($('aiLangSelect')) {
        $('aiLangSelect').addEventListener('change', (ev) => {
          this.preferredLang = ev.target.value || 'auto';
          try { localStorage.setItem(LS_AI_LANG, this.preferredLang); } catch { /* ignore */ }
          const lbl = ev.target.options[ev.target.selectedIndex].text;
          this.setLiveCaption(`Language switched to ${lbl}`);
          if (this.state === 'listening') {
            this.beginListening();
          }
        });
      }

      if ($('aiTextChatForm')) {
        $('aiTextChatForm').addEventListener('submit', (ev) => {
          ev.preventDefault();
          const inp = $('aiTextChatInput');
          if (!inp) return;
          const val = Sec.cleanUserInputText(inp.value, 240);
          if (!val) return;
          inp.value = '';
          this.handleUserUtterance(val, false);
        });
      }

      document.querySelectorAll('[data-aiprompt]').forEach((chip) => {
        chip.addEventListener('click', () => {
          const p = chip.dataset.aiprompt || '';
          if (p) this.handleUserUtterance(p, false);
        });
      });

      bind('btnAiPlayPrev', () => this.callBridge('previous'));
      bind('btnAiPlayToggle', () => this.callBridge('togglePlay'));
      bind('btnAiPlayNext', () => this.callBridge('next'));
      bind('btnAiPlayLike', () => this.callBridge('toggleLikeCurrent'));
      bind('btnAiPlayAddPl', () => this.callBridge('addCurrentToPlaylist'));
    },

    callBridge(method, ...args) {
      const b = window.SandifyPlayerBridge;
      if (b && typeof b[method] === 'function') return b[method](...args);
      return null;
    },

    hasActiveTrack() {
      const np = this.callBridge('getNowPlaying');
      return Boolean(np && np.track && np.track.id);
    },

    duckMusicForVoice() { this.callBridge('duckForVoice', true); },
    restoreMusicDuck() { this.callBridge('duckForVoice', false); },

    setCompactActiveChatMode(isActive) {
      const ov = $('sandifyAiOverlay');
      if (ov) ov.dataset.activeChat = isActive ? 'true' : 'false';
    },

    setOrbVoiceLevel(normLevel) {
      const orb = $('btnAiCenterOrb');
      if (!orb) return;
      const clamped = Math.max(0, Math.min(1, Number(normLevel) || 0));
      orb.style.setProperty('--mic-level', clamped.toFixed(3));
    },

    updateLivePartialBubble(rawText) {
      const host = $('aiChatStream');
      const clean = Sec.cleanUserInputText(String(rawText || ''), 240);
      if (!host || !clean) return;
      if (!this._partialBubbleEl || !this._partialBubbleEl.isConnected) {
        const bubble = document.createElement('div');
        bubble.className = 'ai-msg-bubble user partial';
        const sender = document.createElement('div');
        sender.className = 'ai-msg-sender';
        sender.textContent = 'You (Listening...)';
        const body = document.createElement('div');
        body.className = 'ai-partial-body';
        bubble.append(sender, body);
        host.appendChild(bubble);
        this._partialBubbleEl = bubble;
      }
      const bodyEl = this._partialBubbleEl.querySelector('.ai-partial-body');
      if (bodyEl) bodyEl.textContent = clean;
      this.scrollChatToBottom();
    },

    clearLivePartialBubble() {
      if (this._partialBubbleEl && this._partialBubbleEl.parentNode) {
        this._partialBubbleEl.parentNode.removeChild(this._partialBubbleEl);
      }
      this._partialBubbleEl = null;
    },

    setVisualState(nextState) {
      this.state = nextState;
      const overlay = $('sandifyAiOverlay');
      if (overlay) overlay.dataset.aistate = nextState;
      if (this.visualizer) this.visualizer.setMode(nextState);
      if (nextState !== 'listening' && nextState !== 'speaking') this.setOrbVoiceLevel(0);

      const badge = $('aiStateLabel');
      if (badge) {
        const map = {
          idle: 'Tap Mic to Speak',
          listening: 'Sandify is Listening...',
          thinking: 'Processing...',
          speaking: 'Speaking...',
          playing: 'Playing'
        };
        badge.textContent = map[nextState] || 'Tap Mic to Speak';
      }

      if ($('aiMicPrivacyDot')) $('aiMicPrivacyDot').classList.toggle('hidden', nextState !== 'listening');
      if ($('btnAiStopListen')) $('btnAiStopListen').classList.toggle('hidden', nextState !== 'listening');
      if ($('btnAiStopSpeech')) $('btnAiStopSpeech').classList.toggle('hidden', nextState !== 'speaking' && nextState !== 'thinking');
      if ($('btnAiStartConv')) $('btnAiStartConv').textContent = this.conversationActive ? 'Talk' : 'Start';
      this.refreshNowPlayingCard();
    },

    setLiveCaption(text) {
      if ($('aiLiveCaption')) $('aiLiveCaption').textContent = Sec.cleanUserInputText(String(text || ''), 240);
    },

    showMicPermissionBanner(msg, showSettingsBtn = false) {
      const box = $('aiMicPermBanner');
      if (!box) return;
      if ($('aiMicPermText')) $('aiMicPermText').textContent = msg;
      if ($('btnAiOpenMicSettings')) {
        $('btnAiOpenMicSettings').classList.toggle('hidden', !(showSettingsBtn && window.SandifyAndroid && typeof window.SandifyAndroid.openAppPermissionSettings === 'function'));
      }
      box.classList.remove('hidden');
    },

    hideMicPermissionBanner() {
      if ($('aiMicPermBanner')) $('aiMicPermBanner').classList.add('hidden');
    },

    setVoiceGender(nextGender) {
      this.voiceGender = normalizeVoiceGender(nextGender);
      try { localStorage.setItem(LS_AI_VOICE_GENDER, this.voiceGender); } catch { /* ignore */ }
      if (window.SandifyEcosystemBridge && typeof window.SandifyEcosystemBridge.isAmazonStoreMode === 'function' && window.SandifyEcosystemBridge.isAmazonStoreMode()) {
        const amzPrompts = [
          ['Play Lo-Fi Music', 'Lo-Fi Chill'],
          ['Play Acoustic Beats', 'Acoustic'],
          ['Play Electronic Music', 'Electronic'],
          ['Create My Mix playlist', 'Create Playlist'],
          ['Next song', 'Next Song'],
          ['Pause music', 'Pause']
        ];
        const chips = document.querySelectorAll('#aiQuickPromptsRow [data-aiprompt]');
        chips.forEach((chip, i) => {
          if (amzPrompts[i]) {
            chip.dataset.aiprompt = amzPrompts[i][0];
            chip.textContent = amzPrompts[i][1];
          } else {
            chip.classList.add('hidden');
          }
        });
      }
      if (this.voiceOut) this.voiceOut.setVoiceGender(this.voiceGender);
      this.syncVoiceGenderUi();
      if (this.isOpen) {
        const label = this.voiceGender === 'male' ? 'Male Voice' : (this.voiceGender === 'neutral' ? 'Neutral Voice' : 'Female Voice');
        this.setLiveCaption(`Sandify AI switched to ${label}`);
      }
    },

    syncVoiceGenderUi() {
      if ($('aiVoiceGenderSelect')) $('aiVoiceGenderSelect').value = this.voiceGender;
      if ($('settingsAiVoiceGender')) $('settingsAiVoiceGender').value = this.voiceGender;
      if ($('settingsAiVoiceStyleTag')) {
        const styleMap = {
          female: 'Sweet, Soft Indian Female',
          male: 'Warm Indian Male',
          neutral: 'Balanced Neutral (uses device voice if supported)'
        };
        $('settingsAiVoiceStyleTag').textContent = styleMap[this.voiceGender] || styleMap.female;
      }
    },

    syncMuteButtonUi() {
      const btn = $('btnAiMuteVoice');
      if (!btn) return;
      btn.classList.toggle('active', this.muted);
      btn.textContent = this.muted ? 'Muted' : 'Mute';
    },

    toggleMute() {
      this.muted = !this.muted;
      try { localStorage.setItem(LS_AI_MUTE, this.muted ? '1' : '0'); } catch { /* ignore */ }
      if (this.voiceOut) this.voiceOut.setMuted(this.muted);
      this.syncMuteButtonUi();
      if (this.muted && this.state === 'speaking') this.syncStateAfterSpeech();
    },

    scrollChatToBottom() {
      const host = $('aiChatStream');
      if (!host) return;
      requestAnimationFrame(() => { host.scrollTop = host.scrollHeight; });
    },

    appendMessageBubble(role, text, trackChoices = null) {
      const host = $('aiChatStream');
      if (!host || !text) return null;

      const bubble = document.createElement('div');
      bubble.className = role === 'user' ? 'ai-msg-bubble user' : 'ai-msg-bubble bot';

      const sender = document.createElement('div');
      sender.className = 'ai-msg-sender';
      sender.textContent = role === 'user' ? 'You' : 'Sandify AI';

      const body = document.createElement('div');
      body.textContent = Sec.cleanUserInputText(text, 320);
      bubble.append(sender, body);

      // Optional clickable verified Sandify track cards (for exact play card or clarification options!)
      if (Array.isArray(trackChoices) && trackChoices.length && role === 'assistant') {
        const list = document.createElement('div');
        list.className = 'ai-chat-track-list';
        trackChoices.slice(0, 3).forEach((tr) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'ai-chat-track-pick';

          const img = document.createElement('img');
          img.src = (tr.cover && tr.cover.startsWith('https://')) ? tr.cover : '/icons/icon-192.png';
          img.alt = tr.title || 'Song';

          const meta = document.createElement('div');
          meta.className = 'ai-chat-track-meta';
          const tt = document.createElement('div');
          tt.className = 'ai-chat-track-title';
          tt.textContent = Sec.cleanUserInputText(tr.title || 'Unknown', 90);
          const ar = document.createElement('div');
          ar.className = 'ai-chat-track-artist';
          ar.textContent = Sec.cleanUserInputText(tr.artist || 'Sandify', 90);
          meta.append(tt, ar);

          const playBadge = document.createElement('span');
          playBadge.className = 'ai-chat-track-play';
          playBadge.textContent = '\u25B6';

          btn.append(img, meta, playBadge);
          btn.addEventListener('click', () => this.playVerifiedQueueWithHonestConfirm([tr], tr.title, null, true));
          list.appendChild(btn);
        });
        bubble.appendChild(list);
      }

      host.appendChild(bubble);
      // Keep generous history (up to 60 messages) so older turns never disappear unexpectedly!
      while (host.children.length > 60) host.removeChild(host.firstChild);
      this.scrollChatToBottom();
      return bubble;
    },

    updateNowPlayingProgress(curSec, durSec) {
      const c = Math.max(0, Number(curSec) || 0);
      const d = Math.max(0, Number(durSec) || 0);
      const pct = d > 0 ? Math.min(100, Math.floor((c / d) * 100)) : 0;
      if ($('aiNpCurTime')) $('aiNpCurTime').textContent = fmtTime(c);
      if ($('aiNpTotTime')) $('aiNpTotTime').textContent = fmtTime(d);
      if ($('aiNpProgressFill')) $('aiNpProgressFill').style.width = `${pct}%`;
    },

    refreshNowPlayingCard() {
      const card = $('aiNowPlayingCard');
      if (!card) return;
      const np = this.callBridge('getNowPlaying');
      if (!np || !np.track || !np.track.id) {
        card.classList.add('hidden');
        return;
      }
      card.classList.remove('hidden');
      if ($('aiNpCover')) $('aiNpCover').src = np.track.cover || '/icons/icon-192.png';
      if ($('aiNpTitle')) $('aiNpTitle').textContent = np.track.title || 'Unknown';
      if ($('aiNpArtist')) $('aiNpArtist').textContent = np.track.artist || 'Sandify';
      if ($('aiNpStatusBadge')) $('aiNpStatusBadge').textContent = np.isPlaying ? 'Playing' : 'Paused';
      if ($('btnAiPlayToggle')) $('btnAiPlayToggle').textContent = np.isPlaying ? '\u23F8' : '\u25B6';
      if ($('btnAiPlayLike')) {
        $('btnAiPlayLike').textContent = np.isLiked ? '\u2665' : '\u2661';
        $('btnAiPlayLike').classList.toggle('active', Boolean(np.isLiked));
      }
      this.updateNowPlayingProgress(np.curSec || 0, np.durSec || 0);
    },

    open(autoGreet = false) {
      const overlay = $('sandifyAiOverlay');
      if (!overlay) return;
      this.isOpen = true;
      overlay.classList.remove('hidden');
      if (this.visualizer) this.visualizer.start();
      this.setCompactActiveChatMode(this.history.length > 0);
      this.refreshNowPlayingCard();
      this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
      if (typeof window.sandifySyncBackBridge === 'function') window.sandifySyncBackBridge();

      if (!this.history.length && $('aiChatStream') && !$('aiChatStream').children.length) {
        const userName = this.callBridge('getUserFirstName') || '';
        const verbPhrase = this.voiceGender === 'male'
          ? 'main turant play kar dunga!'
          : (this.voiceGender === 'neutral' ? 'abhi turant play kar dete hain!' : 'main turant play kar dungi!');
        const greet = userName
          ? `Hello ${userName}! Welcome to Sandify. Koi song, singer ya apna mood batayein — ${verbPhrase}`
          : `Hello! Welcome to Sandify. Koi song, singer ya apna mood batayein — ${verbPhrase}`;
        this.lastAiReply = greet;
        this.lastAiReplyLang = 'hi-IN';
        this.appendMessageBubble('assistant', greet);
        this.setLiveCaption('Tap the Sandify logo or type below to talk.');
      } else {
        this.scrollChatToBottom();
      }
    },

    close() {
      this.isOpen = false;
      this.conversationActive = false;
      this.requestSeq++;
      if (this.inFlightCtrl) { try { this.inFlightCtrl.abort(); } catch { /* ignore */ } this.inFlightCtrl = null; }
      this.clearLivePartialBubble();
      this.setOrbVoiceLevel(0);
      if (this.speechIn) this.speechIn.stop();
      if (this.voiceOut) this.voiceOut.stop();
      if (this.visualizer) this.visualizer.stop();
      this.restoreMusicDuck();
      if ($('sandifyAiOverlay')) $('sandifyAiOverlay').classList.add('hidden');
      if (typeof window.sandifySyncBackBridge === 'function') window.sandifySyncBackBridge();
      if (window.SandifyWakeWord && typeof window.SandifyWakeWord.resumeIfEnabled === 'function') {
        setTimeout(() => window.SandifyWakeWord.resumeIfEnabled(), 350);
      }
    },

    recordPlayedTrack(track) {
      if (!track || !track.id) return;
      if (!this.playedTrackIds.includes(track.id)) {
        this.playedTrackIds.push(track.id);
        if (this.playedTrackIds.length > 50) this.playedTrackIds.shift();
      }
      if (track.title && !this.playedTrackTitles.includes(track.title)) {
        this.playedTrackTitles.push(track.title);
        if (this.playedTrackTitles.length > 50) this.playedTrackTitles.shift();
      }
    },

    endConversation() {
      this.history = [];
      this.playedTrackIds = [];
      this.playedTrackTitles = [];
      this.sessionState = { mood: '', language: '', artist: '', excludeKeywords: [] };
      this.setCompactActiveChatMode(false);
      if ($('aiChatStream')) $('aiChatStream').textContent = '';
      this.close();
    },

    handleCenterOrbTap() {
      if (this.state === 'speaking') {
        if (this.voiceOut) this.voiceOut.stop();
        this.beginListening();
        return;
      }
      if (this.state === 'listening') {
        this.stopListeningOnly();
        return;
      }
      if (this.state === 'thinking') {
        this.requestSeq++;
        if (this.inFlightCtrl) { try { this.inFlightCtrl.abort(); } catch { /* ignore */ } this.inFlightCtrl = null; }
        this.beginListening();
        return;
      }
      if (!this.conversationActive) this.startConversation();
      else this.beginListening();
    },

    startConversation() {
      this.conversationActive = true;
      let explained = false;
      try { explained = localStorage.getItem(LS_MIC_EXPLAINED) === '1'; } catch { /* ignore */ }
      if (!explained && this.speechIn && this.speechIn.hasNativeStt() && !this.speechIn.hasNativeMicPermission()) {
        this.showMicPermissionBanner(
          'Sandify AI uses your microphone ONLY when you tap to talk — never in the background, and never saves voice recordings.',
          false
        );
        return;
      }
      this.beginListening();
    },

    beginListening() {
      if (!this.isOpen) return;
      this.conversationActive = true;
      if (window.SandifyWakeWord && typeof window.SandifyWakeWord.pauseTemporarily === 'function') {
        window.SandifyWakeWord.pauseTemporarily();
      }
      if (this.voiceOut) this.voiceOut.stop();
      this.duckMusicForVoice();
      this.hideMicPermissionBanner();
      const lang = this.preferredLang === 'auto' ? 'hi-IN' : this.preferredLang;
      const started = this.speechIn.start(lang);
      if (started) {
        this.setVisualState('listening');
        this.setLiveCaption('Listening... Speak naturally');
      } else {
        this.restoreMusicDuck();
      }
    },

    stopListeningOnly() {
      this.clearLivePartialBubble();
      this.setOrbVoiceLevel(0);
      if (this.speechIn) this.speechIn.stop();
      this.restoreMusicDuck();
      this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
      this.setLiveCaption('Stopped listening. Tap the Sandify microphone anytime.');
      if (window.SandifyWakeWord && typeof window.SandifyWakeWord.resumeIfEnabled === 'function') {
        setTimeout(() => window.SandifyWakeWord.resumeIfEnabled(), 350);
      }
    },


    stopSpeakingImmediately() {
      this.requestSeq++;
      if (this.inFlightCtrl) { try { this.inFlightCtrl.abort(); } catch { /* ignore */ } this.inFlightCtrl = null; }
      if (this.voiceOut) this.voiceOut.stop();
      if (this.speechIn) this.speechIn.stop();
      this.clearLivePartialBubble();
      this.restoreMusicDuck();
      this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
      this.setLiveCaption('AI speech stopped. Tap mic anytime.');
    },

    requestClearChatWithConfirm() {
      const doClear = () => {
        this.stopSpeakingImmediately();
        this.history = [];
        this.lastAiReply = '';
        if ($('aiChatStream')) $('aiChatStream').textContent = '';
        this.setCompactActiveChatMode(false);
        this.setLiveCaption('Conversation cleared. Your playlists and account remain safe.');
        if (window.SandifyEcosystemBridge) window.SandifyEcosystemBridge.showToast('AI conversation history cleared.');
      };
      if (window.SandifyEcosystemBridge && typeof window.SandifyEcosystemBridge.openConfirmDialog === 'function') {
        window.SandifyEcosystemBridge.openConfirmDialog({
          title: 'Clear AI Chat',
          message: 'Clear current conversation and chat history? Your playlists, liked songs, and account data will NOT be deleted.',
          confirmLabel: 'Clear Chat',
          onConfirm: doClear
        });
      } else {
        doClear();
      }
    },

    speakAiReplyAndLog(replyText, langCode, trackChoices = null) {
      this.lastAiReply = replyText;
      this.lastAiReplyLang = langCode || 'hi-IN';
      this.appendMessageBubble('assistant', replyText, trackChoices);
      this.setLiveCaption(replyText);
      this.history.push({ role: 'assistant', content: replyText });
      if (this.history.length > 16) this.history = this.history.slice(-16);
      if (!this.muted && this.voiceOut) {
        this.setVisualState('speaking');
        this.duckMusicForVoice();
        this.voiceOut.speak(replyText, this.lastAiReplyLang, () => {
          this.restoreMusicDuck();
          this.syncStateAfterSpeech();
        });
      } else {
        this.syncStateAfterSpeech();
      }
    },

    async tryHandleLocalPhase5VoiceIntent(text) {
      const bridge = window.SandifyEcosystemBridge;
      const lower = text.toLowerCase().trim();
      const isGujarati = /[\u0A80-\u0AFF]/.test(text) || this.preferredLang === 'gu-IN';
      const replyLang = isGujarati ? 'gu-IN' : 'hi-IN';

      if (/^(stop speaking|chup|band karo|બંધ કરો|અવાજ બંધ)/i.test(lower)) {
        this.stopSpeakingImmediately();
        return true;
      }

      if (/[\u0A80-\u0AFF]/.test(text)) {
        if (/આગળ|નેક્સ્ટ/.test(text)) {
          this.callBridge('next');
          this.speakAiReplyAndLog('ચોક્કસ! આગળનું ગીત વગાડી રહી છું.', 'gu-IN');
          return true;
        }
        if (/પાછળ/.test(text)) {
          this.callBridge('previous');
          this.speakAiReplyAndLog('ચોક્કસ! પાછળનું ગીત વગાડી રહી છું.', 'gu-IN');
          return true;
        }
        if (/રોકો|પોઝ/.test(text)) {
          this.callBridge('pause');
          this.speakAiReplyAndLog('ગીત પોઝ કર્યું છે.', 'gu-IN');
          return true;
        }
        if (/ગરબા|ગુજરાતી|ગીત|વગાડો|સાંભળવા/.test(text)) {
          const isGarba = /ગરબા/.test(text);
          const q = isGarba ? 'gujarati garba hits' : 'popular gujarati songs';
          const intro = isGarba
            ? 'ચોક્કસ! ઉપલબ્ધ ગરબા ગીતો શોધી રહી છું.'
            : 'જરૂર! તમારા માટે ગુજરાતી ગીતો શોધી રહી છું.';
          this.setLiveCaption(intro);
          try {
            const r = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(q)}&limit=15`);
            if (r.ok) {
              const d = await r.json();
              const tracks = Array.isArray(d.tracks) ? d.tracks : [];
              if (tracks.length) {
                await this.playVerifiedQueueWithHonestConfirm(tracks, isGarba ? 'Gujarati Garba' : 'Gujarati Hits', { lang: 'gujarati' }, true, intro, 'gu-IN');
                return true;
              }
            }
          } catch { /* fall through */ }
          this.speakAiReplyAndLog('માફ કરશો, અત્યારે ગુજરાતી ગીતો લોડ થઈ શક્યા નથી. કૃપા કરીને ફરી પ્રયાસ કરો.', 'gu-IN');
          return true;
        }
      }

      if (!bridge) return false;

      const mCreate = text.match(/(?:create|make|banao|બનાવો)\s+(?:a\s+)?(?:new\s+)?playlist\s+(?:named\s+|called\s+)?["']?([^"'.!?]{2,48})["']?/i)
        || text.match(/(?:mere liye|for me|મારા માટે)\s+["']?([^"'.!?]{2,48})["']?\s+(?:naam ki\s+)?playlist\s+(?:banao|create|બનાવો)/i)
        || text.match(/^["']?([^"'.!?]{2,48})["']?\s+(?:naam ki\s+)?playlist\s+(?:banao|create|બનાવો)/i);
      if (mCreate && mCreate[1]) {
        const plName = Sec.cleanUserInputText(mCreate[1].replace(/\b(naam ki|named|called)\b/gi, ''), 48);
        if (plName) {
          const res = bridge.createPlaylist(plName, []);
          this.lastVoicePlaylistName = plName;
          if (res.ok) {
            const msg = isGujarati
              ? `જરૂર! "${plName}" નામની પ્લેલિસ્ટ બનાવી દીધી છે.`
              : (res.existed ? `"${plName}" playlist pehle se bani hui hai. Ab aap ismein songs add kar sakte hain.` : `Zaroor! "${plName}" naam ki playlist bana di hai.`);
            this.speakAiReplyAndLog(msg, replyLang);
            return true;
          }
        }
      }

      const mRename = text.match(/rename\s+playlist\s+["']?([^"']+?)["']?\s+to\s+["']?([^"'.!?]{2,48})["']?/i);
      if (mRename && mRename[1] && mRename[2]) {
        const res = bridge.renamePlaylistByName(mRename[1].trim(), mRename[2].trim());
        if (res.ok) {
          this.lastVoicePlaylistName = res.playlist.name;
          this.speakAiReplyAndLog(`Playlist ka naam badalkar "${res.playlist.name}" kar diya hai.`, replyLang);
        } else {
          this.speakAiReplyAndLog(res.error || 'Playlist rename nahi ho saki.', replyLang);
        }
        return true;
      }

      const mAddMulti = text.match(/(?:ismein|is playlist mein|add)\s+(.+?)\s+(?:ke\s+(?:available\s+)?songs|songs|track|song)\s+(?:add karo|jodo|to\s+(.+?)\s*playlist|to\s+playlist\s+(.+))$/i)
        || text.match(/^add\s+(.+?)\s+to\s+(?:playlist\s+)?["']?([^"'.!?]{2,48})["']?$/i);
      if (mAddMulti) {
        const songQuery = Sec.cleanUserInputText(mAddMulti[1], 80);
        const explicitPl = Sec.cleanUserInputText((mAddMulti[2] || mAddMulti[3] || this.lastVoicePlaylistName || '').replace(/\bplaylist\b/gi, ''), 48);
        if (songQuery && explicitPl) {
          this.setLiveCaption(`Searching available songs for "${songQuery}"...`);
          try {
            const isMulti = /\bsongs\b|ke\s+/i.test(text);
            const limit = isMulti ? 8 : 1;
            const r = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(songQuery)}&limit=${limit}`);
            if (r.ok) {
              const d = await r.json();
              const found = (Array.isArray(d.tracks) ? d.tracks : []).slice(0, limit);
              if (found.length) {
                const addRes = bridge.addTracksToPlaylistByName(explicitPl, found);
                if (addRes.ok) {
                  this.lastVoicePlaylistName = addRes.playlist.name;
                  const msg = addRes.added > 0
                    ? `"${addRes.playlist.name}" playlist mein ${addRes.added} available song(s) add kar diye hain${addRes.skipped ? ` (${addRes.skipped} duplicate skip kiye)` : ''}.`
                    : `Ye songs pehle se "${addRes.playlist.name}" playlist mein maujood hain.`;
                  this.speakAiReplyAndLog(msg, replyLang, found.slice(0, 3));
                  return true;
                }
              }
            }
          } catch { /* fall through */ }
          this.speakAiReplyAndLog(`"${songQuery}" ke liye koi available song nahi mila.`, replyLang);
          return true;
        }
      }

      const mRemove = text.match(/remove\s+["']?([^"']+?)["']?\s+from\s+(?:playlist\s+)?["']?([^"'.!?]{2,48})["']?/i);
      if (mRemove && mRemove[1] && mRemove[2]) {
        const sQ = mRemove[1].trim();
        const plN = mRemove[2].replace(/\bplaylist\b/gi, '').trim();
        bridge.openConfirmDialog({
          title: 'Remove Song from Playlist',
          message: `Voice command: Remove "${sQ}" from "${plN}"?`,
          confirmLabel: 'Remove Song',
          onConfirm: () => {
            const res = bridge.removeSongFromPlaylistByName(plN, sQ);
            this.speakAiReplyAndLog(res.ok ? `"${res.removed.title}" ko "${res.playlist.name}" se hata diya hai.` : (res.error || 'Song nahi mila.'), replyLang);
          }
        });
        this.setLiveCaption(`Confirm removal of "${sQ}" from "${plN}" on screen.`);
        this.syncStateAfterSpeech();
        return true;
      }

      const mPlayPl = text.match(/^(?:play|chalao|show|open|dikhao)\s+(?:my\s+|meri\s+)?(?:playlist\s+)?["']?([^"'.!?]{2,48})["']?\s*(?:playlist)?$/i);
      if (mPlayPl && /\bplaylist\b/i.test(text)) {
        const plName = Sec.cleanUserInputText(mPlayPl[1].replace(/\bplaylist\b/gi, ''), 48);
        const foundPl = bridge.openPlaylistByName(plName);
        if (foundPl) {
          this.lastVoicePlaylistName = foundPl.name;
          if (/^(play|chalao)/i.test(lower) && foundPl.tracks && foundPl.tracks.length) {
            await this.playVerifiedQueueWithHonestConfirm(foundPl.tracks, foundPl.name, null, true, `"${foundPl.name}" playlist chala rahi hoon.`, replyLang);
          } else {
            this.speakAiReplyAndLog(`"${foundPl.name}" playlist (${(foundPl.tracks || []).length} songs) screen par khol di hai.`, replyLang);
          }
          return true;
        }
      }

      return false;
    },

    repeatLastAnswer() {
      if (!this.lastAiReply) return;
      if (this.speechIn) this.speechIn.stop();
      this.duckMusicForVoice();
      this.setLiveCaption(this.lastAiReply);
      this.voiceOut.speak(this.lastAiReply, this.lastAiReplyLang || 'hi-IN', () => {
        this.restoreMusicDuck();
        this.syncStateAfterSpeech();
      });
    },

    syncStateAfterSpeech() {
      this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
      if (window.SandifyWakeWord && typeof window.SandifyWakeWord.resumeIfEnabled === 'function') {
        setTimeout(() => window.SandifyWakeWord.resumeIfEnabled(), 400);
      }
    },

    // HONEST PLAYBACK VERIFICATION: Starts real playback FIRST, confirms success, ONLY THEN speaks/shows Playing!
    async playVerifiedQueueWithHonestConfirm(tracks, mixTitle, moodMeta, speakReply = true, customReply = '', replyLang = 'hi-IN') {
      this.restoreMusicDuck();
      const res = await this.callBridge('playTracks', tracks, mixTitle, moodMeta);
      const started = Boolean(res && res.started);
      const actualTrack = (res && res.track) || (tracks && tracks[0]) || null;

      if (started && actualTrack) {
        this.recordPlayedTrack(actualTrack);
        this.refreshNowPlayingCard();
        this.setVisualState('playing');
        const shortArtist = String(actualTrack.artist || '').split(',')[0].trim();
        const confirmedText = customReply || (shortArtist
          ? `Now Playing: "${actualTrack.title}" by ${shortArtist}. Enjoy!`
          : `Now Playing: "${actualTrack.title}". Enjoy!`);
        this.lastAiReply = confirmedText;
        this.lastAiReplyLang = replyLang || 'hi-IN';
        this.appendMessageBubble('assistant', confirmedText, [actualTrack]);
        this.setLiveCaption(`Playing: ${actualTrack.title}`);
        this.history.push({ role: 'assistant', content: confirmedText });
        if (this.history.length > 16) this.history = this.history.slice(-16);

        if (speakReply && !this.muted) {
          this.duckMusicForVoice();
          this.voiceOut.speak(confirmedText, this.lastAiReplyLang, () => {
            this.restoreMusicDuck();
            this.setVisualState('playing');
          });
        }
        return true;
      }

      // Honest failure — NEVER pretend playback succeeded!
      const errReason = (res && res.reason) || 'Audio playback start nahi ho paya.';
      const failText = `Track "${actualTrack ? actualTrack.title : mixTitle}" mila, par playback start nahi hua (${errReason}). Neeche Play par tap karein.`;
      this.appendMessageBubble('assistant', failText, actualTrack ? [actualTrack] : null);
      this.setLiveCaption(errReason);
      this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
      return false;
    },

    async handleUserUtterance(rawText, fromVoice) {
      const text = Sec.cleanUserInputText(String(rawText || ''), 280);
      if (!text) return;

      // Prevent duplicate submission of the exact same finalized utterance within 2.5s
      const now = Date.now();
      if (text.toLowerCase() === this.lastSubmittedText.toLowerCase() && (now - this.lastSubmittedAt) < 2500) {
        return;
      }
      this.lastSubmittedText = text;
      this.lastSubmittedAt = now;

      if (this.speechIn) this.speechIn.stop();
      if (this.voiceOut) this.voiceOut.stop();

      // Immediately expand chat window into active compact-orb layout!
      this.conversationActive = true;
      this.setCompactActiveChatMode(true);
      this.appendMessageBubble('user', text);
      this.setVisualState('thinking');
      this.setLiveCaption('Searching & thinking...');

      if (!navigator.onLine) {
        const offMsg = 'Aap abhi offline hain. Internet connect karke Sandify AI se baat karein, ya apne Downloads play karein.';
        this.appendMessageBubble('assistant', offMsg);
        this.setLiveCaption(offMsg);
        this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
        this.restoreMusicDuck();
        return;
      }

      try {
        const handledLocal = await this.tryHandleLocalPhase5VoiceIntent(text);
        if (handledLocal) return;
      } catch { /* fall back to AI API */ }

      // Amazon Appstore Edition: Strictly play ONLY royalty-free independent music or local playback commands
      if (window.SandifyEcosystemBridge && typeof window.SandifyEcosystemBridge.isAmazonStoreMode === 'function' && window.SandifyEcosystemBridge.isAmazonStoreMode()) {
        const low = text.toLowerCase();
        if (/\b(pause|stop|ruko)\b/.test(low)) { this.callBridge('pause'); this.speakAiReplyAndLog('Playback paused.', 'en-IN'); return; }
        if (/\b(resume|continue)\b/.test(low)) { this.callBridge('resume'); this.speakAiReplyAndLog('Resuming music.', 'en-IN'); return; }
        if (/\b(next|skip|agla)\b/.test(low)) { this.callBridge('next'); this.speakAiReplyAndLog('Playing next track.', 'en-IN'); return; }
        if (/\b(previous|back|pichla)\b/.test(low)) { this.callBridge('previous'); this.speakAiReplyAndLog('Playing previous track.', 'en-IN'); return; }
        const cleanSearch = text.replace(/\b(play|chalao|sunao|music|songs?|gaane|please)\b/gi, '').trim();
        const indieTracks = await window.SandifyEcosystemBridge.fetchAudiusIndependentTracks(cleanSearch || 'chill', 15);
        if (indieTracks.length) {
          await this.playVerifiedQueueWithHonestConfirm(indieTracks, cleanSearch ? `Independent • ${cleanSearch}` : 'Independent Mix', null, true, `Playing independent music${cleanSearch ? ` for "${cleanSearch}"` : ''}.`, 'en-IN');
        } else {
          this.speakAiReplyAndLog('No independent tracks matched right now. Try Lo-Fi, Acoustic, Electronic, or play your own device files from Downloads.', 'en-IN');
        }
        return;
      }

      // Monotonic request sequence guarantees stale responses NEVER overwrite newer turns!
      const mySeq = ++this.requestSeq;
      if (this.inFlightCtrl) { try { this.inFlightCtrl.abort(); } catch { /* ignore */ } }
      const ctrl = new AbortController();
      this.inFlightCtrl = ctrl;

      try {
        const np = this.callBridge('getNowPlaying') || {};
        const userName = this.callBridge('getUserFirstName') || '';
        const res = await fetch(`${API_BASE}/api/ai-assistant/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            message: text,
            history: this.history.slice(-14),
            sessionState: this.sessionState,
            nowPlaying: np.track ? {
              id: np.track.id || '',
              title: np.track.title || '',
              artist: np.track.artist || '',
              language: np.track.language || '',
              isPlaying: Boolean(np.isPlaying)
            } : null,
            preferredLang: this.preferredLang,
            voiceGender: this.voiceGender,
            excludeTrackIds: this.playedTrackIds.slice(-45),
            excludeTitles: this.playedTrackTitles.slice(-45),
            userName
          })
        });
        if (mySeq !== this.requestSeq) return; // Stale response discarded!
        const data = await res.json();
        if (mySeq !== this.requestSeq) return;

        // Record user turn + update confirmed session preferences
        this.history.push({ role: 'user', content: text });
        if (data.sessionState && typeof data.sessionState === 'object') {
          this.sessionState = {
            mood: typeof data.sessionState.mood === 'string' ? data.sessionState.mood : (this.sessionState.mood || ''),
            language: typeof data.sessionState.language === 'string' ? data.sessionState.language : (this.sessionState.language || ''),
            artist: typeof data.sessionState.artist === 'string' ? data.sessionState.artist : (this.sessionState.artist || ''),
            excludeKeywords: Array.isArray(data.sessionState.excludeKeywords)
              ? data.sessionState.excludeKeywords.slice(-10)
              : (this.sessionState.excludeKeywords || [])
          };
        }

        const reply = Sec.cleanUserInputText(data.reply || 'Main aapke liye music ready kar rahi hoon.', 280);
        const replyLang = data.replyLang || (this.preferredLang !== 'auto' ? this.preferredLang : 'hi-IN');

        // 1. REAL SONG / ARTIST / MOOD MIX / ANOTHER / SIMILAR PLAYBACK (Verify Playback FIRST, Never Repeat!)
        if (['play_song', 'play_artist', 'play_mood_mix', 'play_another', 'play_similar'].includes(data.intent)) {
          let tracks = Array.isArray(data.tracks) ? data.tracks : [];
          if (data.intent !== 'play_song' && tracks.length > 1) {
            const playedSet = new Set(this.playedTrackIds);
            if (np && np.track && np.track.id) playedSet.add(np.track.id);
            const unseen = tracks.filter((t) => t && t.id && !playedSet.has(t.id));
            if (unseen.length) tracks = unseen;
          }
          if (tracks.length) {
            const mixTitle = data.song_title
              ? data.song_title
              : ([data.artist || '', data.language ? data.language.toUpperCase() : '', data.mood ? data.mood.toUpperCase() : ''].filter(Boolean).join(' ') || data.search_query || 'Sandify Mix');
            const moodMeta = data.intent === 'play_song'
              ? null
              : { mood: data.mood || this.sessionState.mood, lang: data.language || this.sessionState.language };
            await this.playVerifiedQueueWithHonestConfirm(tracks, mixTitle, moodMeta, true, reply, replyLang);
            return;
          }
          // Honest fallback if backend returned zero tracks
          const noTrMsg = 'Maaf kijiye, Sandify catalogue mein is request ka playable track abhi nahi mila. Kripya koi aur song ya singer bolein.';
          this.lastAiReply = noTrMsg;
          this.lastAiReplyLang = replyLang;
          this.appendMessageBubble('assistant', noTrMsg);
          this.history.push({ role: 'assistant', content: noTrMsg });
          this.setLiveCaption(noTrMsg);
          this.voiceOut.speak(noTrMsg, replyLang, () => { this.restoreMusicDuck(); this.syncStateAfterSpeech(); });
          return;
        }

        // 2. CLARIFICATION / SIMILAR SUGGESTIONS (Show Clickable Real Track Cards!)
        if (data.intent === 'clarify') {
          const opts = Array.isArray(data.ambiguousOptions) ? data.ambiguousOptions : [];
          this.lastAiReply = reply;
          this.lastAiReplyLang = replyLang;
          this.appendMessageBubble('assistant', reply, opts);
          this.history.push({ role: 'assistant', content: reply });
          this.setLiveCaption(reply);
          this.duckMusicForVoice();
          this.voiceOut.speak(reply, replyLang, () => {
            this.restoreMusicDuck();
            const npNow = this.callBridge('getNowPlaying');
            const musicPlayingNow = Boolean(npNow && npNow.isPlaying);
            if (data.shouldContinueListening && fromVoice && this.isOpen && this.conversationActive && !musicPlayingNow) {
              setTimeout(() => { if (this.isOpen && this.conversationActive) this.beginListening(); }, 260);
            } else {
              this.syncStateAfterSpeech();
            }
          });
          return;
        }

        // 3. REPEAT LAST SONG
        if (data.intent === 'repeat_last' || data.action === 'repeat_last') {
          this.restoreMusicDuck();
          const rep = await this.callBridge('repeatLast');
          const repMsg = (rep && rep.started && rep.track)
            ? `Bilkul! "${rep.track.title}" phir se play kar rahi hoon.`
            : 'Abhi koi recently played gaana nahi mila. Kisi song ka naam bolein!';
          this.lastAiReply = repMsg;
          this.lastAiReplyLang = replyLang;
          this.appendMessageBubble('assistant', repMsg, (rep && rep.started && rep.track) ? [rep.track] : null);
          this.history.push({ role: 'assistant', content: repMsg });
          this.setLiveCaption(repMsg);
          this.refreshNowPlayingCard();
          this.voiceOut.speak(repMsg, replyLang, () => this.syncStateAfterSpeech());
          return;
        }

        // 4. DIRECT PLAYER CONTROLS (Pause, Resume, Next, Previous, Stop, Volume, Playlist)
        if (data.intent === 'control' || data.intent === 'add_to_playlist') {
          if (data.intent === 'add_to_playlist') {
            this.callBridge('addCurrentToPlaylist');
          } else {
            this.executePlayerControl(data.action);
          }
          this.lastAiReply = reply;
          this.lastAiReplyLang = replyLang;
          this.appendMessageBubble('assistant', reply);
          this.history.push({ role: 'assistant', content: reply });
          this.setLiveCaption(reply);
          this.voiceOut.speak(reply, replyLang, () => {
            this.restoreMusicDuck();
            this.refreshNowPlayingCard();
            this.syncStateAfterSpeech();
          });
          return;
        }

        // 5. NORMAL TWO-WAY CONVERSATION / FOLLOW-UP QUESTION / NOW PLAYING INFO
        this.lastAiReply = reply;
        this.lastAiReplyLang = replyLang;
        this.appendMessageBubble('assistant', reply);
        this.history.push({ role: 'assistant', content: reply });
        if (this.history.length > 16) this.history = this.history.slice(-16);
        this.setLiveCaption(reply);

        this.duckMusicForVoice();
        this.voiceOut.speak(reply, replyLang, () => {
          this.restoreMusicDuck();
          const npNow = this.callBridge('getNowPlaying');
            const musicPlayingNow = Boolean(npNow && npNow.isPlaying);
            if (data.shouldContinueListening && fromVoice && this.isOpen && this.conversationActive && !musicPlayingNow) {
            setTimeout(() => {
              if (this.isOpen && this.conversationActive && this.state !== 'listening') {
                this.beginListening();
              }
            }, 260);
          } else {
            this.syncStateAfterSpeech();
          }
        });
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        if (mySeq !== this.requestSeq) return;
        this.restoreMusicDuck();
        const errMsg = 'Network error — kripya dubara bolein ya neeche type karein.';
        this.appendMessageBubble('assistant', errMsg);
        this.setLiveCaption(errMsg);
        this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
      } finally {
        if (this.inFlightCtrl === ctrl) this.inFlightCtrl = null;
      }
    },

    executePlayerControl(action) {
      if (action === 'pause') this.callBridge('pause');
      else if (action === 'resume' || action === 'play') this.callBridge('resume');
      else if (action === 'next') this.callBridge('next');
      else if (action === 'previous') this.callBridge('previous');
      else if (action === 'stop') this.callBridge('stop');
      else if (action === 'volume_up') this.callBridge('volumeUp');
      else if (action === 'volume_down') this.callBridge('volumeDown');
      else if (action === 'mute') this.callBridge('toggleMute');
      setTimeout(() => this.refreshNowPlayingCard(), 200);
    }
  };

  window.SandifyAiAssistant = Assistant;
  document.addEventListener('DOMContentLoaded', () => Assistant.init());
})();
