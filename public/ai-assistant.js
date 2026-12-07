/* ============================================================================
 * SANDIFY AI VOICE ASSISTANT (ai-assistant.js) — v6.8.0
 * Alexa-Style Two-Way Conversational Music Experience
 *
 * Modular Architecture (Speech, AI Brain, Voice Output & Visualizer decoupled):
 *  1. WaveformVisualizer   — 60fps HTML5 Canvas real-time glowing wave (live mic RMS/Analyser)
 *  2. SpeechInputAdapter   — Native Android SpeechRecognizer (APK) + Web Speech + Web Audio RMS
 *  3. VoiceOutputAdapter   — Native Android TextToSpeech (with onDone loop) + Browser SpeechSynthesis
 *  4. AiConversationClient — Secure server-side /api/ai-assistant/chat (multi-turn context memory)
 *  5. SandifyAiAssistant   — 5-State Controller (idle | listening | thinking | speaking | playing)
 *                            connected directly to window.SandifyPlayerBridge (existing audio engine!)
 * ============================================================================ */
'use strict';

(function () {
  const Sec = window.SandifySecurity;
  const API_BASE = 'https://sandify-api.sandip2312.workers.dev';
  const LS_AI_LANG = 'sandify_ai_voice_lang_v68';
  const LS_AI_MUTE = 'sandify_ai_voice_mute_v68';
  const LS_MIC_EXPLAINED = 'sandify_ai_mic_explained_v68';

  const $ = (id) => document.getElementById(id);

  // --------------------------------------------------------------------------
  // 1. REAL-TIME AUDIO WAVEFORM VISUALIZER (60fps Canvas — Zero Heavy Overhead)
  // --------------------------------------------------------------------------
  class WaveformVisualizer {
    constructor(canvasEl) {
      this.canvas = canvasEl;
      this.ctx = canvasEl ? canvasEl.getContext('2d') : null;
      this.rafId = 0;
      this.phase = 0;
      this.targetAmp = 0.08;
      this.currentAmp = 0.08;
      this.mode = 'idle'; // idle | listening | thinking | speaking | playing
    }

    setMode(mode) {
      this.mode = mode || 'idle';
      if (this.mode === 'idle') this.targetAmp = 0.08;
      else if (this.mode === 'thinking') this.targetAmp = 0.38;
      else if (this.mode === 'speaking') this.targetAmp = 0.55;
      else if (this.mode === 'playing') this.targetAmp = 0.24;
    }

    setLiveLevel(normLevel) {
      const clamped = Math.max(0.06, Math.min(1.0, Number(normLevel) || 0.06));
      this.targetAmp = clamped;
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
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
      if (this.ctx && this.canvas) {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      }
    }

    renderFrame() {
      if (!this.ctx || !this.canvas) return;
      const w = this.canvas.width;
      const h = this.canvas.height;
      const midY = h / 2;
      const ctx = this.ctx;

      ctx.clearRect(0, 0, w, h);

      // Smooth dynamic amplitude easing
      let desired = this.targetAmp;
      if (this.mode === 'speaking') {
        desired = 0.35 + 0.42 * Math.abs(Math.sin(this.phase * 1.9)) * (0.65 + 0.35 * Math.cos(this.phase * 3.1));
      } else if (this.mode === 'thinking') {
        desired = 0.28 + 0.16 * Math.sin(this.phase * 2.4);
      } else if (this.mode === 'playing') {
        desired = 0.18 + 0.14 * Math.abs(Math.sin(this.phase * 1.3));
      }
      this.currentAmp += (desired - this.currentAmp) * 0.18;
      this.phase += (this.mode === 'listening' ? 0.11 : this.mode === 'speaking' ? 0.12 : this.mode === 'thinking' ? 0.09 : 0.045);

      const palette = this.mode === 'listening'
        ? ['#1ed760', '#1ec8ff', '#a855f7']
        : this.mode === 'thinking'
        ? ['#a855f7', '#38bdf8', '#1ed760']
        : this.mode === 'speaking'
        ? ['#1ec8ff', '#1ed760', '#818cf8']
        : ['#1ed760', '#1ec8ff', '#22d3ee'];

      // Draw 3 smooth layered luminous waves (Alexa/Siri style)
      for (let layer = 0; layer < 3; layer++) {
        ctx.beginPath();
        const freq = 0.02 + layer * 0.009;
        const speed = this.phase * (1.0 + layer * 0.38);
        const layerAmp = (h * 0.38) * this.currentAmp * (1.0 - layer * 0.24);
        for (let x = 0; x <= w; x += 3) {
          const normX = x / w;
          const envelope = Math.sin(normX * Math.PI); // Smooth tapered ends
          const y = midY + Math.sin(x * freq + speed) * layerAmp * envelope;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = palette[layer];
        ctx.globalAlpha = layer === 0 ? 0.95 : layer === 1 ? 0.62 : 0.38;
        ctx.lineWidth = layer === 0 ? 2.6 : 1.8;
        ctx.shadowColor = palette[layer];
        ctx.shadowBlur = layer === 0 ? 12 : 6;
        ctx.stroke();
      }
      ctx.globalAlpha = 1.0;
      ctx.shadowBlur = 0;
    }
  }

  // --------------------------------------------------------------------------
  // 2. SPEECH INPUT ADAPTER (Native Android SpeechRecognizer + Web Speech + Mic RMS)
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
        if (!this.isListening) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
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
          const rms = Math.sqrt(sumSq / this.micData.length);
          if (this.cb.onRms) this.cb.onRms(Math.min(1, rms * 4.5));
          this.rmsTimer = requestAnimationFrame(tick);
        };
        this.rmsTimer = requestAnimationFrame(tick);
      }).catch(() => {
        // Gracefully ignore if browser mic stream denied; SpeechRecognition still handles permission notice
      });
    }

    stopWebMicMeter() {
      if (this.rmsTimer) { cancelAnimationFrame(this.rmsTimer); this.rmsTimer = 0; }
      if (this.micStream) {
        try { this.micStream.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
        this.micStream = null;
      }
      if (this.micCtx) {
        try { this.micCtx.close(); } catch { /* ignore */ }
        this.micCtx = null;
      }
      this.micAnalyser = null;
    }

    start(langCode) {
      this.stop();
      const safeLang = (langCode && langCode !== 'auto') ? langCode : 'hi-IN';

      // Path A: Native Android SpeechRecognizer (APK v6.8.0+ with real RECORD_AUDIO!)
      if (this.hasNativeStt()) {
        if (!this.hasNativeMicPermission()) {
          if (typeof window.SandifyAndroid.requestMicPermission === 'function') {
            window.SandifyAndroid.requestMicPermission(true, safeLang);
            return true;
          }
        }
        this.isListening = true;
        try {
          window.SandifyAndroid.startNativeSpeechRecognizer(safeLang);
          return true;
        } catch {
          this.isListening = false;
          if (this.cb.onError) this.cb.onError('Could not start phone microphone.', 'audio');
          return false;
        }
      }

      // Path B: Legacy Android APK without native SpeechRecognizer (fallback to RecognizerIntent if present)
      if (window.SandifyAndroid && typeof window.SandifyAndroid.startNativeVoiceSearch === 'function') {
        this.isListening = true;
        window.SandifyAndroid.startNativeVoiceSearch(safeLang, 'Speak to Sandify AI...');
        return true;
      }

      // Path C: Desktop / Mobile Browser Web Speech API + Live Web Audio RMS Meter
      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRec) {
        if (this.cb.onError) this.cb.onError('Voice recognition is unavailable in this browser. Use the text box below to chat with Sandify AI!', 'unavailable');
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
            if (this.cb.onError) this.cb.onError('Microphone permission was denied. Allow microphone access or type your message below.', 'permission');
          } else if (code === 'no-speech') {
            if (this.cb.onError) this.cb.onError('No speech heard. Tap the Sandify logo to talk again.', 'timeout');
          } else if (code === 'network') {
            if (this.cb.onError) this.cb.onError('Internet connection required for speech recognition.', 'network');
          } else if (code !== 'aborted') {
            if (this.cb.onError) this.cb.onError('Could not hear clearly. Tap logo to speak again.', code);
          }
        };
        rec.onend = () => {
          const hadInterim = finalSpoken.trim();
          this.isListening = false;
          this.stopWebMicMeter();
          if (!delivered && hadInterim) {
            delivered = true;
            if (this.cb.onFinal) this.cb.onFinal(hadInterim);
          } else if (!delivered && this.cb.onEndSilent) {
            this.cb.onEndSilent();
          }
        };

        rec.start();
        return true;
      } catch {
        this.stop();
        if (this.cb.onError) this.cb.onError('Microphone could not start. You can type below anytime.', 'audio');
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
  // 3. VOICE OUTPUT ADAPTER (Native Android TTS with onDone + Browser SpeechSynthesis)
  // --------------------------------------------------------------------------
  class VoiceOutputAdapter {
    constructor(callbacks) {
      this.cb = callbacks || {};
      this.isSpeaking = false;
      this.muted = false;
      this.activeUtterance = null;
      this.nativeFallbackTimer = null;
    }

    setMuted(m) {
      this.muted = Boolean(m);
      if (this.muted) this.stop();
    }

    pickVoice(synth, langCode) {
      const voices = (synth && typeof synth.getVoices === 'function') ? synth.getVoices() : [];
      if (!voices.length) return null;
      const lc = String(langCode || 'hi-IN').toLowerCase();
      if (lc.startsWith('gu')) {
        const gu = voices.find((v) => /gu[-_]?in/i.test(v.lang));
        if (gu) return gu;
      }
      if (lc.startsWith('en')) {
        return (
          voices.find((v) => /en[-_]?in/i.test(v.lang) && /natural|google|neural|female/i.test(v.name || '')) ||
          voices.find((v) => /en[-_]?in/i.test(v.lang)) ||
          voices.find((v) => /^en[-_](gb|us)/i.test(v.lang)) ||
          voices[0]
        );
      }
      return (
        voices.find((v) => /hi[-_]?in/i.test(v.lang) && /natural|google|neural|swara|lekha/i.test(v.name || '')) ||
        voices.find((v) => /hi[-_]?in/i.test(v.lang)) ||
        voices.find((v) => /en[-_]?in/i.test(v.lang)) ||
        voices.find((v) => /^en[-_](gb|us)/i.test(v.lang)) ||
        voices.find((v) => v.default) ||
        voices[0]
      );
    }

    speak(text, langCode, onFinished) {
      this.stop();
      const clean = Sec.cleanUserInputText(String(text || ''), 300);
      if (!clean || this.muted) {
        if (typeof onFinished === 'function') onFinished();
        return;
      }

      this._onDoneCallback = onFinished || null;

      // Path A: Native Android TextToSpeech (APK v6.7.0+ / v6.8.0+ with UtteranceProgressListener!)
      if (window.SandifyAndroid && typeof window.SandifyAndroid.speakNativeText === 'function') {
        this.isSpeaking = true;
        if (this.cb.onStart) this.cb.onStart();
        try {
          window.SandifyAndroid.speakNativeText(clean, langCode || 'hi-IN');
        } catch {
          this.finishNow();
          return;
        }
        // Safety fallback timer in case an older v6.7.0 APK doesn't emit UtteranceProgressListener events
        const estMs = Math.min(14000, Math.max(3200, clean.length * 72));
        this.nativeFallbackTimer = setTimeout(() => {
          if (this.isSpeaking) this.finishNow();
        }, estMs);
        return;
      }

      // Path B: Browser SpeechSynthesis
      if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance !== 'function') {
        if (typeof onFinished === 'function') onFinished();
        return;
      }

      const synth = window.speechSynthesis;
      const run = () => {
        try {
          const u = new SpeechSynthesisUtterance(clean);
          this.activeUtterance = u;
          const v = this.pickVoice(synth, langCode);
          if (v) { u.voice = v; u.lang = v.lang || (langCode || 'hi-IN'); }
          else { u.lang = langCode || 'en-IN'; }
          u.volume = 1.0;
          u.rate = 0.98;
          u.pitch = 1.02;

          u.onstart = () => {
            this.isSpeaking = true;
            if (this.cb.onStart) this.cb.onStart();
          };
          u.onend = () => this.finishNow();
          u.onerror = () => this.finishNow();

          if (synth.paused) synth.resume();
          this.isSpeaking = true;
          if (this.cb.onStart) this.cb.onStart();
          synth.speak(u);
        } catch {
          this.finishNow();
        }
      };

      try {
        if (synth.speaking || synth.pending) {
          synth.cancel();
          setTimeout(run, 85);
        } else {
          const list = synth.getVoices ? synth.getVoices() : [];
          if (!list.length && 'onvoiceschanged' in synth) {
            let ran = false;
            const once = () => { if (ran) return; ran = true; synth.onvoiceschanged = null; run(); };
            synth.onvoiceschanged = once;
            setTimeout(once, 240);
          } else {
            run();
          }
        }
      } catch {
        run();
      }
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

    finishNow() {
      if (this.nativeFallbackTimer) { clearTimeout(this.nativeFallbackTimer); this.nativeFallbackTimer = null; }
      this.isSpeaking = false;
      this.activeUtterance = null;
      const doneCb = this._onDoneCallback;
      this._onDoneCallback = null;
      if (this.cb.onEnd) this.cb.onEnd();
      if (typeof doneCb === 'function') doneCb();
    }

    stop() {
      if (this.nativeFallbackTimer) { clearTimeout(this.nativeFallbackTimer); this.nativeFallbackTimer = null; }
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
  // 4. SANDIFY AI ASSISTANT CONTROLLER (5 States + Two-Way Conversation + Player)
  // --------------------------------------------------------------------------
  const Assistant = {
    isOpen: false,
    conversationActive: false,
    state: 'idle', // idle | listening | thinking | speaking | playing
    preferredLang: 'auto',
    muted: false,
    history: [], // [{ role: 'user'|'assistant', content: '...' }]
    sessionState: { mood: '', language: '', artist: '' },
    lastAiReply: '',
    lastAiReplyLang: 'hi-IN',
    lastSubmittedText: '',
    lastSubmittedAt: 0,
    inFlightCtrl: null,
    isProcessing: false,
    visualizer: null,
    speechIn: null,
    voiceOut: null,

    init() {
      const overlay = $('sandifyAiOverlay');
      if (!overlay) return;

      try {
        this.preferredLang = localStorage.getItem(LS_AI_LANG) || 'auto';
        this.muted = localStorage.getItem(LS_AI_MUTE) === '1';
      } catch { /* ignore */ }

      this.visualizer = new WaveformVisualizer($('aiWaveCanvas'));
      this.voiceOut = new VoiceOutputAdapter({
        onStart: () => {
          if (this.isOpen) this.setVisualState('speaking');
        },
        onEnd: () => {
          if (this.isOpen && this.state === 'speaking') {
            this.syncStateAfterSpeech();
          }
        }
      });
      this.voiceOut.setMuted(this.muted);

      this.speechIn = new SpeechInputAdapter({
        onReady: () => {
          if (!this.isOpen) return;
          this.setVisualState('listening');
          this.setLiveCaption('Listening... Speak naturally');
        },
        onPartial: (txt) => {
          if (!this.isOpen) return;
          this.setLiveCaption(txt);
        },
        onRms: (level) => {
          if (this.visualizer && this.state === 'listening') {
            this.visualizer.setLiveLevel(level);
          }
        },
        onFinal: (finalText) => {
          if (!this.isOpen) return;
          this.handleUserUtterance(finalText, true);
        },
        onEndSilent: () => {
          if (this.isOpen && this.state === 'listening') {
            this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
            this.setLiveCaption('Tap the Sandify logo to speak again.');
            this.restoreMusicDuck();
          }
        },
        onError: (msg, code) => {
          if (!this.isOpen) return;
          this.restoreMusicDuck();
          if (code === 'permission') {
            this.showMicPermissionBanner(msg, true);
          }
          this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
          this.setLiveCaption(msg);
        }
      });

      // Global native callbacks from MainActivity.java
      window.sandifyOnNativeSttEvent = (rawJson) => {
        try {
          const ev = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
          if (!ev || !ev.type || !this.isOpen) return;
          if (ev.type === 'ready') {
            this.setVisualState('listening');
            this.setLiveCaption('Listening... Speak naturally');
          } else if (ev.type === 'partial' && ev.text) {
            this.setLiveCaption(ev.text);
          } else if (ev.type === 'result' && ev.text) {
            this.speechIn.isListening = false;
            this.handleUserUtterance(ev.text, true);
          } else if (ev.type === 'error') {
            this.speechIn.isListening = false;
            this.restoreMusicDuck();
            if (ev.code === 'permission') this.showMicPermissionBanner(ev.text || 'Microphone permission denied.', true);
            this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
            this.setLiveCaption(ev.text || 'Tap the Sandify logo to speak again.');
          }
        } catch { /* ignore */ }
      };

      window.sandifyOnNativeSttRms = (level) => {
        if (this.visualizer && this.state === 'listening') {
          this.visualizer.setLiveLevel(level);
        }
      };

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
            ? 'Microphone permission is blocked in Android Settings. Tap "Open Settings" or use text input below.'
            : 'Microphone permission denied. Sandify AI needs mic access only when you tap to talk — or type below anytime.';
          this.showMicPermissionBanner(msg, permanentlyDenied);
          this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
        }
      };

      // Listen to live player changes from app.js
      window.addEventListener('sandify:nowplaying', () => this.refreshNowPlayingCard());

      this.bindDomEvents();
      this.syncMuteButtonUi();
      if ($('aiLangSelect')) $('aiLangSelect').value = this.preferredLang;
    },

    bindDomEvents() {
      const bind = (id, fn) => { if ($(id)) $(id).addEventListener('click', fn); };

      bind('btnFloatingAiOrb', () => this.open(true));
      bind('btnAiCloseOverlay', () => this.close());
      bind('btnAiEndConv', () => this.endConversation());
      bind('btnAiStartConv', () => this.startConversation());
      bind('btnAiStopListen', () => this.stopListeningOnly());
      bind('btnAiMuteVoice', () => this.toggleMute());
      bind('btnAiRepeatAns', () => this.repeatLastAnswer());
      bind('btnAiCenterOrb', () => this.handleCenterOrbTap());

      // Mic permission banner actions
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

      // Language Switcher
      if ($('aiLangSelect')) {
        $('aiLangSelect').addEventListener('change', (ev) => {
          this.preferredLang = ev.target.value || 'auto';
          try { localStorage.setItem(LS_AI_LANG, this.preferredLang); } catch { /* ignore */ }
          this.setLiveCaption(`Language switched to ${ev.target.options[ev.target.selectedIndex].text}`);
        });
      }

      // Text Input Alternative Form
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

      // Quick starter suggestion chips (for 1-tap convenience, still goes through real AI LLM!)
      document.querySelectorAll('[data-aiprompt]').forEach((chip) => {
        chip.addEventListener('click', () => {
          const p = chip.dataset.aiprompt || '';
          if (p) this.handleUserUtterance(p, false);
        });
      });

      // Integrated Playing-State Controls (Directly drives Sandify's Existing Smart Audio Engine!)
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

    duckMusicForVoice() {
      this.callBridge('duckForVoice', true);
    },

    restoreMusicDuck() {
      this.callBridge('duckForVoice', false);
    },

    setVisualState(nextState) {
      this.state = nextState;
      const overlay = $('sandifyAiOverlay');
      if (overlay) overlay.dataset.aistate = nextState;
      if (this.visualizer) this.visualizer.setMode(nextState);

      const badge = $('aiStateLabel');
      if (badge) {
        const map = {
          idle: 'Tap to Talk',
          listening: 'Listening...',
          thinking: 'Thinking...',
          speaking: 'Speaking — Tap logo to interrupt',
          playing: 'Now Playing • Tap logo to talk'
        };
        badge.textContent = map[nextState] || 'Tap to Talk';
      }

      if ($('aiMicPrivacyDot')) {
        $('aiMicPrivacyDot').classList.toggle('hidden', nextState !== 'listening');
      }
      if ($('btnAiStopListen')) {
        $('btnAiStopListen').classList.toggle('hidden', nextState !== 'listening');
      }
      if ($('btnAiStartConv')) {
        $('btnAiStartConv').textContent = this.conversationActive ? 'Tap to Talk' : 'Start Conversation';
      }
      this.refreshNowPlayingCard();
    },

    setLiveCaption(text) {
      if ($('aiLiveCaption')) {
        $('aiLiveCaption').textContent = Sec.cleanUserInputText(String(text || ''), 240);
      }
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

    syncMuteButtonUi() {
      const btn = $('btnAiMuteVoice');
      if (!btn) return;
      btn.classList.toggle('active', this.muted);
      btn.textContent = this.muted ? 'Voice: Muted' : 'Mute AI Voice';
    },

    toggleMute() {
      this.muted = !this.muted;
      try { localStorage.setItem(LS_AI_MUTE, this.muted ? '1' : '0'); } catch { /* ignore */ }
      if (this.voiceOut) this.voiceOut.setMuted(this.muted);
      this.syncMuteButtonUi();
      if (this.muted && this.state === 'speaking') {
        this.syncStateAfterSpeech();
      }
    },

    appendMessageBubble(role, text, providerTag = '') {
      const host = $('aiChatStream');
      if (!host || !text) return;
      const bubble = document.createElement('div');
      bubble.className = role === 'user' ? 'ai-msg-bubble user' : 'ai-msg-bubble bot';
      const txt = document.createElement('div');
      txt.textContent = Sec.cleanUserInputText(text, 300);
      bubble.appendChild(txt);
      if (providerTag && role === 'assistant') {
        const meta = document.createElement('div');
        meta.className = 'ai-msg-meta';
        meta.textContent = `Sandify AI • ${providerTag}`;
        bubble.appendChild(meta);
      }
      host.appendChild(bubble);
      while (host.children.length > 24) host.removeChild(host.firstChild);
      host.scrollTop = host.scrollHeight;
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
      if ($('btnAiPlayToggle')) $('btnAiPlayToggle').textContent = np.isPlaying ? '\u23F8' : '\u25B6';
      if ($('btnAiPlayLike')) {
        $('btnAiPlayLike').textContent = np.isLiked ? '\u2665' : '\u2661';
        $('btnAiPlayLike').classList.toggle('active', Boolean(np.isLiked));
      }
    },

    open(autoGreet = false) {
      const overlay = $('sandifyAiOverlay');
      if (!overlay) return;
      this.isOpen = true;
      overlay.classList.remove('hidden');
      if (this.visualizer) this.visualizer.start();
      this.refreshNowPlayingCard();
      this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
      if (typeof window.sandifySyncBackBridge === 'function') window.sandifySyncBackBridge();

      // Show greeting in chat stream on first open
      if (!this.history.length && $('aiChatStream') && !$('aiChatStream').children.length) {
        const userName = this.callBridge('getUserFirstName') || '';
        const greet = userName
          ? `Hello ${userName}! Welcome to Sandify. Aaj aapka mood kaisa hai?`
          : 'Hello! Welcome to Sandify. Aaj aapka mood kaisa hai?';
        this.lastAiReply = greet;
        this.lastAiReplyLang = 'hi-IN';
        this.appendMessageBubble('assistant', greet);
        this.setLiveCaption(greet);
      }

      if (autoGreet && !this.conversationActive) {
        // Stay respectful & privacy-first: never activate mic silently without explicit tap
        this.setLiveCaption('Tap the Sandify logo or "Start Conversation" to talk!');
      }
    },

    close() {
      this.isOpen = false;
      this.conversationActive = false;
      if (this.inFlightCtrl) { try { this.inFlightCtrl.abort(); } catch { /* ignore */ } this.inFlightCtrl = null; }
      this.isProcessing = false;
      if (this.speechIn) this.speechIn.stop();
      if (this.voiceOut) this.voiceOut.stop();
      if (this.visualizer) this.visualizer.stop();
      this.restoreMusicDuck();
      if ($('sandifyAiOverlay')) $('sandifyAiOverlay').classList.add('hidden');
      if (typeof window.sandifySyncBackBridge === 'function') window.sandifySyncBackBridge();
    },

    endConversation() {
      this.history = [];
      this.sessionState = { mood: '', language: '', artist: '' };
      if ($('aiChatStream')) $('aiChatStream').textContent = '';
      this.close();
    },

    handleCenterOrbTap() {
      // If AI is currently speaking -> INTERRUPT immediately & start listening!
      if (this.state === 'speaking') {
        if (this.voiceOut) this.voiceOut.stop();
        this.beginListening();
        return;
      }
      // If currently listening -> stop listening
      if (this.state === 'listening') {
        this.stopListeningOnly();
        return;
      }
      // If thinking -> cancel in-flight request and let user speak fresh
      if (this.state === 'thinking') {
        if (this.inFlightCtrl) { try { this.inFlightCtrl.abort(); } catch { /* ignore */ } this.inFlightCtrl = null; }
        this.isProcessing = false;
        this.beginListening();
        return;
      }
      // Otherwise start conversation or listen directly
      if (!this.conversationActive) {
        this.startConversation();
      } else {
        this.beginListening();
      }
    },

    startConversation() {
      this.conversationActive = true;

      // Clear privacy explanation before first microphone activation
      let explained = false;
      try { explained = localStorage.getItem(LS_MIC_EXPLAINED) === '1'; } catch { /* ignore */ }
      if (!explained && this.speechIn && this.speechIn.hasNativeStt() && !this.speechIn.hasNativeMicPermission()) {
        this.showMicPermissionBanner(
          'Sandify AI uses your microphone ONLY while you tap to talk — never in the background, and never saves raw voice recordings. Tap "Allow & Talk" to begin.',
          false
        );
        return;
      }

      if (this.history.length === 0 && !this.muted) {
        const userName = this.callBridge('getUserFirstName') || '';
        const greet = userName
          ? `Hello ${userName}! Welcome to Sandify. Aaj aapka mood kaisa hai?`
          : 'Hello! Welcome to Sandify. Aaj aapka mood kaisa hai?';
        this.lastAiReply = greet;
        this.lastAiReplyLang = this.preferredLang === 'en-IN' ? 'en-IN' : 'hi-IN';
        this.setLiveCaption(greet);
        this.duckMusicForVoice();
        this.voiceOut.speak(greet, this.lastAiReplyLang, () => {
          if (this.isOpen && this.conversationActive) {
            this.beginListening();
          }
        });
      } else {
        this.beginListening();
      }
    },

    beginListening() {
      if (!this.isOpen) return;
      this.conversationActive = true;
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
      if (this.speechIn) this.speechIn.stop();
      this.restoreMusicDuck();
      this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
      this.setLiveCaption('Stopped listening. Tap the Sandify logo anytime to talk.');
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
      if (this.hasActiveTrack()) {
        this.setVisualState('playing');
      } else {
        this.setVisualState('idle');
      }
    },

    async handleUserUtterance(rawText, fromVoice) {
      const text = Sec.cleanUserInputText(String(rawText || ''), 280);
      if (!text) return;

      // Prevent accidental repeated duplicate voice submissions within 2.5s
      const now = Date.now();
      if (text.toLowerCase() === this.lastSubmittedText.toLowerCase() && (now - this.lastSubmittedAt) < 2500) {
        return;
      }
      this.lastSubmittedText = text;
      this.lastSubmittedAt = now;

      if (this.speechIn) this.speechIn.stop();
      if (this.voiceOut) this.voiceOut.stop();

      this.conversationActive = true;
      this.appendMessageBubble('user', text);
      this.setVisualState('thinking');
      this.setLiveCaption('Sandify AI is thinking...');

      if (!navigator.onLine) {
        const offlineMsg = 'Aap abhi offline hain. Internet connect karke AI se baat karein, ya Offline & Local Music play karein.';
        this.appendMessageBubble('assistant', offlineMsg);
        this.setLiveCaption(offlineMsg);
        this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
        this.restoreMusicDuck();
        return;
      }

      if (this.inFlightCtrl) {
        try { this.inFlightCtrl.abort(); } catch { /* ignore */ }
      }
      const ctrl = new AbortController();
      this.inFlightCtrl = ctrl;
      this.isProcessing = true;

      try {
        const np = this.callBridge('getNowPlaying') || {};
        const userName = this.callBridge('getUserFirstName') || '';
        const res = await fetch(`${API_BASE}/api/ai-assistant/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            message: text,
            history: this.history.slice(-10),
            sessionState: this.sessionState,
            nowPlaying: np.track ? {
              title: np.track.title || '',
              artist: np.track.artist || '',
              isPlaying: Boolean(np.isPlaying)
            } : null,
            preferredLang: this.preferredLang,
            userName
          })
        });
        if (this.inFlightCtrl !== ctrl) return;
        const data = await res.json();

        const reply = Sec.cleanUserInputText(data.reply || 'Main aapke liye music ready kar rahi hoon.', 280);
        const replyLang = data.replyLang || (this.preferredLang !== 'auto' ? this.preferredLang : 'hi-IN');
        this.lastAiReply = reply;
        this.lastAiReplyLang = replyLang;

        // Maintain rolling session conversation history & mood context!
        this.history.push({ role: 'user', content: text });
        this.history.push({ role: 'assistant', content: reply });
        if (this.history.length > 16) this.history = this.history.slice(-16);
        if (data.sessionState && typeof data.sessionState === 'object') {
          this.sessionState = {
            mood: data.sessionState.mood || this.sessionState.mood || '',
            language: data.sessionState.language || this.sessionState.language || '',
            artist: data.sessionState.artist || this.sessionState.artist || ''
          };
        }

        const providerLabel = data.aiProvider
          ? String(data.aiProvider).split(':')[0].replace(/_/g, ' ')
          : '';
        this.appendMessageBubble('assistant', reply, providerLabel);
        this.setLiveCaption(reply);

        // Execute direct player action / real music playback AFTER AI speaks (or immediately if muted)
        const executeMusicAction = () => {
          this.restoreMusicDuck();
          if (data.intent === 'control') {
            this.executePlayerControl(data.action);
          } else if (data.intent === 'add_to_playlist') {
            this.callBridge('addCurrentToPlaylist');
          } else if (data.intent === 'play_similar') {
            if (Array.isArray(data.tracks) && data.tracks.length) {
              this.callBridge('playTracks', data.tracks, 'AI Similar Mix', {
                mood: this.sessionState.mood,
                lang: this.sessionState.language
              });
              this.setVisualState('playing');
            } else {
              this.callBridge('playSimilar');
              this.setVisualState('playing');
            }
          } else if (data.intent === 'play_music') {
            const tracks = Array.isArray(data.tracks) ? data.tracks : [];
            if (tracks.length) {
              const mixTitle = [
                data.artist || '',
                data.language ? data.language.toUpperCase() : '',
                data.mood ? data.mood.toUpperCase() : ''
              ].filter(Boolean).join(' ') || data.searchQuery || 'AI Mix';
              this.callBridge('playTracks', tracks, `AI Assistant • ${mixTitle}`, {
                mood: data.mood || this.sessionState.mood,
                lang: data.language || this.sessionState.language
              });
              this.setVisualState('playing');
            } else {
              this.setLiveCaption('Is request ke liye catalogue mein song nahi mila — koi aur singer ya mood bolein!');
              this.setVisualState('idle');
            }
          } else if (data.shouldContinueListening && fromVoice && this.isOpen && this.conversationActive) {
            // Alexa-style continuous two-way loop: AI asked a follow-up -> reopen mic automatically!
            setTimeout(() => {
              if (this.isOpen && this.conversationActive && this.state !== 'listening') {
                this.beginListening();
              }
            }, 260);
          } else {
            this.syncStateAfterSpeech();
          }
        };

        // For pause/stop/volume commands, execute right away before speaking confirmation!
        if (data.intent === 'control' && ['pause', 'stop', 'volume_up', 'volume_down', 'mute'].includes(data.action)) {
          this.executePlayerControl(data.action);
          this.voiceOut.speak(reply, replyLang, () => {
            this.restoreMusicDuck();
            this.syncStateAfterSpeech();
          });
          return;
        }

        // Speak AI response naturally, then trigger playback or auto-reopen mic for follow-up!
        this.duckMusicForVoice();
        this.voiceOut.speak(reply, replyLang, () => {
          executeMusicAction();
        });
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        this.restoreMusicDuck();
        const errMsg = 'Network error — kripya dubara bolein ya neeche type karein.';
        this.appendMessageBubble('assistant', errMsg);
        this.setLiveCaption(errMsg);
        this.setVisualState(this.hasActiveTrack() ? 'playing' : 'idle');
      } finally {
        this.isProcessing = false;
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
