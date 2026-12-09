package com.sandify.music;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.pm.ServiceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.media.audiofx.AcousticEchoCanceler;
import android.media.audiofx.NoiseSuppressor;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.speech.RecognitionListener;
import android.speech.RecognitionService;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONObject;
import org.vosk.LibVosk;
import org.vosk.LogLevel;
import org.vosk.Model;
import org.vosk.Recognizer;

/**
 * SandifyWakeWordService (v7.2.7) — 100% Free, Zero-Pause, Offline "Hey Music / Hey Sandify" Engine.
 *
 * Architecture:
 *  1. Uses Android AudioRecord (VOICE_RECOGNITION) + Offline Vosk Grammar Spotting (~36MB en-in model
 *     downloaded ONCE on first activation). NEVER requests AudioFocus while listening for the wake word,
 *     so ExoPlayer music NEVER pauses and NEVER beeps!
 *  2. Strict closed grammar maps all song lyrics, TV noise, and background chatter to "[unk]" (ignored!).
 *  3. ONLY when the user says "Hey Music", "OK Music", "Hey Sandify", "Hey Sandy", or "Hey Sandeep":
 *       - Stops AudioRecord cleanly
 *       - Ducks music briefly & notifies UI ("Sun rahi hoon...")
 *       - Runs Android SpeechRecognizer STRICTLY ONCE (max 7.5s) to capture ANY Hindi/Hinglish/English
 *         song request or control ("Next song", "Arijit Singh ka song lagao", "Pause", "Volume badhao")
 *       - Sends command to MainActivity -> Sandify AI changes the song
 *       - Releases SpeechRecognizer & silently resumes zero-pause Vosk wake-word listening!
 */
public class SandifyWakeWordService extends Service {
    public static final String CHANNEL_ID = "sandify_wake_word_channel";
    public static final int NOTIF_ID = 7201;

    public static final String ACTION_START_WAKE    = "com.sandify.music.WAKE_START_VOSK";
    public static final String ACTION_LISTEN_ONCE   = "com.sandify.music.WAKE_LISTEN_ONCE";
    public static final String ACTION_STOP_SERVICE  = "com.sandify.music.WAKE_STOP";

    private static final String MODEL_DIR_NAME = "vosk-model-small-en-in-0.4";
    private static final String MODEL_ZIP_URL  = "https://alphacephei.com/vosk/models/vosk-model-small-en-in-0.4.zip";
    private static final int SAMPLE_RATE = 16000;

    // Closed Vosk grammar: every non-wake sound/lyric collapses into "[unk]"!
    // Includes both direct & phonetic Indian-English matches for "Hey Music" and "Hey Sandify".
    private static final String WAKE_GRAMMAR_JSON =
        "[\"hey music\", \"okay music\", \"ok music\", \"hello music\", " +
        "\"hey sandify\", \"okay sandify\", \"hey sandy\", \"okay sandy\", " +
        "\"hey sandeep\", \"okay sandeep\", \"hey sandy five\", \"hey sandy fly\", \"[unk]\"]";

    private static final Pattern STRICT_WAKE_MATCH = Pattern.compile(
        "^(hey\\s+music|okay\\s+music|ok\\s+music|hello\\s+music|hey\\s+sandify|okay\\s+sandify|hey\\s+sandy|okay\\s+sandy|hey\\s+sandeep|okay\\s+sandeep|hey\\s+sandy\\s+five|hey\\s+sandy\\s+fly)$",
        Pattern.CASE_INSENSITIVE
    );

    public interface WakeCommandListener {
        void onWakeCommand(String spokenText);
    }

    public interface WakeStatusListener {
        void onWakeStatus(String state, String message);
    }

    private static volatile WakeCommandListener sCommandListener = null;
    private static volatile WakeStatusListener sStatusListener = null;
    private static volatile boolean sRunning = false;
    private static volatile boolean sTemporarilyPaused = false;
    private static volatile boolean sCommandListening = false;
    private static volatile boolean sModelDownloading = false;
    private static volatile SandifyWakeWordService sInstance = null;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private volatile boolean voskThreadShouldRun = false;
    private Thread voskThread = null;
    private volatile AudioRecord activeAudioRecord = null;
    private volatile Model voskModel = null;
    private SpeechRecognizer commandRecognizer = null;
    private PowerManager.WakeLock wakeLock = null;
    private volatile long wakeCooldownUntilMs = 0L;

    public static void setWakeCommandListener(@Nullable WakeCommandListener listener) {
        sCommandListener = listener;
    }

    public static void setWakeStatusListener(@Nullable WakeStatusListener listener) {
        sStatusListener = listener;
    }

    public static boolean isServiceRunning() {
        return sRunning;
    }

    public static boolean isListeningNow() {
        return sCommandListening;
    }

    public static void setTemporarilyPaused(boolean paused) {
        sTemporarilyPaused = paused;
        SandifyWakeWordService inst = sInstance;
        if (inst != null) {
            inst.mainHandler.post(() -> {
                if (paused) {
                    inst.stopVoskAudioLoop();
                    inst.stopCommandRecognizerOnly();
                } else if (sRunning && !sCommandListening && !sModelDownloading) {
                    inst.mainHandler.postDelayed(inst::ensureModelAndStartVosk, 600L);
                }
            });
        }
    }

    private void emitStatus(String state, String message) {
        WakeStatusListener cb = sStatusListener;
        if (cb != null) {
            mainHandler.post(() -> cb.onWakeStatus(state, message));
        }
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        sInstance = this;
        createNotificationChannel();
        try {
            LibVosk.setLogLevel(LogLevel.WARNINGS);
        } catch (Throwable ignored) {}
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Sandify::OfflineWakeWord");
                wakeLock.setReferenceCounted(false);
            }
        } catch (Exception ignored) {}
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = (intent != null && intent.getAction() != null) ? intent.getAction() : ACTION_START_WAKE;
        if (ACTION_STOP_SERVICE.equals(action)) {
            sRunning = false;
            stopVoskAudioLoop();
            stopCommandRecognizerOnly();
            emitStatus("stopped", "Hey Sandify OFF");
            stopSelf();
            return START_NOT_STICKY;
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED) {
            emitStatus("error", "Microphone permission required.");
            stopSelf();
            return START_NOT_STICKY;
        }

        sRunning = true;
        sTemporarilyPaused = false;
        boolean triggerNow = ACTION_LISTEN_ONCE.equals(action);
        Notification notif = buildNotification(triggerNow ? "listening" : "live", "");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        } else {
            startForeground(NOTIF_ID, notif);
        }

        if (triggerNow) {
            mainHandler.post(() -> beginSingleVoiceCommand(false));
        } else {
            mainHandler.post(this::ensureModelAndStartVosk);
        }
        return START_STICKY;
    }

    private File getModelDir() {
        return new File(getFilesDir(), MODEL_DIR_NAME);
    }

    private boolean isModelReady() {
        File dir = getModelDir();
        return dir.isDirectory() && new File(dir, "conf/mfcc.conf").exists();
    }

    private void ensureModelAndStartVosk() {
        if (!sRunning || sTemporarilyPaused || sCommandListening) return;
        if (voskThreadShouldRun && voskThread != null && voskThread.isAlive()) {
            emitStatus("live", "Hey Music / Hey Sandify LIVE");
            return;
        }
        if (sModelDownloading) return;

        if (isModelReady()) {
            startVoskAudioLoop();
            return;
        }

        sModelDownloading = true;
        updateNotification("downloading", "Downloading offline voice engine (36 MB, once)...");
        emitStatus("downloading", "Offline voice engine download ho raha hai (36 MB, sirf 1 baar)...");

        new Thread(() -> {
            HttpURLConnection conn = null;
            File tmpZip = new File(getCacheDir(), "vosk_en_in.zip");
            try {
                URL url = new URL(MODEL_ZIP_URL);
                conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setRequestProperty("User-Agent", "Sandify-Android/7.2.7");
                int code = conn.getResponseCode();
                if (code != HttpURLConnection.HTTP_OK) {
                    throw new Exception("Model download HTTP " + code);
                }
                long total = conn.getContentLengthLong();
                long downloaded = 0L;
                int lastPct = 0;

                try (InputStream is = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream fos = new FileOutputStream(tmpZip)) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        if (!sRunning) throw new InterruptedException("Cancelled");
                        fos.write(buf, 0, n);
                        downloaded += n;
                        if (total > 0) {
                            int pct = (int) Math.min(98, (downloaded * 100L) / total);
                            if (pct >= lastPct + 8) {
                                lastPct = pct;
                                String msg = "Voice engine setup... " + pct + "% (sirf 1 baar)";
                                updateNotification("downloading", msg);
                                emitStatus("downloading", msg);
                            }
                        }
                    }
                }

                emitStatus("downloading", "Voice engine extract ho raha hai...");
                unzipSafely(tmpZip, getFilesDir());
                tmpZip.delete();

                sModelDownloading = false;
                if (sRunning && !sTemporarilyPaused && isModelReady()) {
                    mainHandler.post(this::startVoskAudioLoop);
                } else if (!isModelReady()) {
                    throw new Exception("Model files missing after extract");
                }
            } catch (Exception e) {
                sModelDownloading = false;
                if (tmpZip.exists()) tmpZip.delete();
                emitStatus("error", "Offline voice model download fail — internet check karke phir tap karein.");
                updateNotification("standby", "Model download failed — tap 'Speak' or retry in app");
            } finally {
                if (conn != null) conn.disconnect();
            }
        }, "SandifyVoskDownload").start();
    }

    private void unzipSafely(File zipFile, File destDir) throws Exception {
        String destCanonical = destDir.getCanonicalPath() + File.separator;
        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
            ZipEntry entry;
            byte[] buf = new byte[16384];
            while ((entry = zis.getNextEntry()) != null) {
                File outFile = new File(destDir, entry.getName());
                String outCanonical = outFile.getCanonicalPath();
                if (!outCanonical.startsWith(destCanonical)) {
                    throw new SecurityException("Blocked unsafe zip entry");
                }
                if (entry.isDirectory()) {
                    outFile.mkdirs();
                } else {
                    File parent = outFile.getParentFile();
                    if (parent != null && !parent.exists()) parent.mkdirs();
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        int n;
                        while ((n = zis.read(buf)) != -1) {
                            fos.write(buf, 0, n);
                        }
                    }
                }
                zis.closeEntry();
            }
        }
    }

    private String extractVoskText(String jsonStr, String field) {
        if (jsonStr == null || jsonStr.isEmpty()) return "";
        try {
            JSONObject obj = new JSONObject(jsonStr);
            return obj.optString(field, "").trim().toLowerCase(Locale.US);
        } catch (Exception ignored) {
            return "";
        }
    }

    private void startVoskAudioLoop() {
        if (!sRunning || sTemporarilyPaused || sCommandListening) return;
        stopVoskAudioLoop();

        voskThreadShouldRun = true;
        voskThread = new Thread(() -> {
            Recognizer recognizer = null;
            AudioRecord recorder = null;
            AcousticEchoCanceler aec = null;
            NoiseSuppressor ns = null;

            try {
                if (voskModel == null) {
                    emitStatus("loading", "Offline Voice Engine start ho raha hai...");
                    voskModel = new Model(getModelDir().getAbsolutePath());
                }
                if (!voskThreadShouldRun || !sRunning) return;

                recognizer = new Recognizer(voskModel, (float) SAMPLE_RATE, WAKE_GRAMMAR_JSON);

                int minBuf = AudioRecord.getMinBufferSize(
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT
                );
                int bufSize = Math.max(minBuf * 2, 8192);

                // VOICE_RECOGNITION keeps music playback in 100% HD stereo and NEVER requests AudioFocus!
                recorder = new AudioRecord(
                    MediaRecorder.AudioSource.VOICE_RECOGNITION,
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    bufSize
                );
                if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                    recorder.release();
                    recorder = new AudioRecord(
                        MediaRecorder.AudioSource.MIC,
                        SAMPLE_RATE,
                        AudioFormat.CHANNEL_IN_MONO,
                        AudioFormat.ENCODING_PCM_16BIT,
                        bufSize
                    );
                }
                if (recorder.getState() != AudioRecord.STATE_INITIALIZED) {
                    emitStatus("error", "Microphone hardware init failed.");
                    return;
                }

                activeAudioRecord = recorder;

                // Attach hardware NoiseSuppressor & AcousticEchoCanceler (without changing AudioManager mode!)
                int sessionId = recorder.getAudioSessionId();
                try {
                    if (AcousticEchoCanceler.isAvailable()) {
                        aec = AcousticEchoCanceler.create(sessionId);
                        if (aec != null) aec.setEnabled(true);
                    }
                } catch (Throwable ignored) {}
                try {
                    if (NoiseSuppressor.isAvailable()) {
                        ns = NoiseSuppressor.create(sessionId);
                        if (ns != null) ns.setEnabled(true);
                    }
                } catch (Throwable ignored) {}

                recorder.startRecording();
                updateNotification("live", "");
                emitStatus("live", "Hey Music / Hey Sandify LIVE (Zero Pause)");

                short[] pcm = new short[2048];
                String lastPartialWake = "";
                int partialHitStreak = 0;

                while (voskThreadShouldRun && sRunning && !sTemporarilyPaused && !sCommandListening) {
                    int read = recorder.read(pcm, 0, pcm.length);
                    if (read <= 0) {
                        if (read == AudioRecord.ERROR_INVALID_OPERATION || read == AudioRecord.ERROR_BAD_VALUE) {
                            break;
                        }
                        continue;
                    }

                    long now = System.currentTimeMillis();
                    boolean isFinal = recognizer.acceptWaveForm(pcm, read);
                    if (now < wakeCooldownUntilMs) {
                        if (isFinal) recognizer.getResult();
                        lastPartialWake = "";
                        partialHitStreak = 0;
                        continue;
                    }

                    boolean wakeDetected = false;
                    if (isFinal) {
                        String finalTxt = extractVoskText(recognizer.getResult(), "text");
                        if (!finalTxt.isEmpty() && STRICT_WAKE_MATCH.matcher(finalTxt).matches()) {
                            wakeDetected = true;
                        }
                        lastPartialWake = "";
                        partialHitStreak = 0;
                    } else {
                        String partialTxt = extractVoskText(recognizer.getPartialResult(), "partial");
                        if (!partialTxt.isEmpty() && STRICT_WAKE_MATCH.matcher(partialTxt).matches()) {
                            if (partialTxt.equals(lastPartialWake)) {
                                partialHitStreak++;
                            } else {
                                lastPartialWake = partialTxt;
                                partialHitStreak = 1;
                            }
                            // 2 consecutive stable frames (~260ms) confirms real wake phrase, rejects music glitches!
                            if (partialHitStreak >= 2) {
                                wakeDetected = true;
                            }
                        } else {
                            lastPartialWake = "";
                            partialHitStreak = 0;
                        }
                    }

                    if (wakeDetected) {
                        wakeCooldownUntilMs = System.currentTimeMillis() + 5000L;
                        voskThreadShouldRun = false;
                        // Trigger 1-shot SpeechRecognizer on Main thread AFTER releasing AudioRecord in finally block!
                        mainHandler.postDelayed(() -> beginSingleVoiceCommand(true), 120L);
                        break;
                    }
                }
            } catch (Throwable t) {
                emitStatus("error", "Wake-word engine error: " + (t.getMessage() != null ? t.getMessage() : "retrying"));
            } finally {
                try { if (aec != null) aec.release(); } catch (Throwable ignored) {}
                try { if (ns != null) ns.release(); } catch (Throwable ignored) {}
                if (recorder != null) {
                    try { recorder.stop(); } catch (Throwable ignored) {}
                    try { recorder.release(); } catch (Throwable ignored) {}
                }
                if (activeAudioRecord == recorder) activeAudioRecord = null;
                if (recognizer != null) {
                    try { recognizer.close(); } catch (Throwable ignored) {}
                }
            }
        }, "SandifyVoskWakeLoop");
        voskThread.start();
    }

    private void stopVoskAudioLoop() {
        voskThreadShouldRun = false;
        AudioRecord r = activeAudioRecord;
        if (r != null) {
            try { r.stop(); } catch (Throwable ignored) {}
        }
        Thread t = voskThread;
        if (t != null && t != Thread.currentThread()) {
            try { t.join(450L); } catch (InterruptedException ignored) {}
        }
        voskThread = null;
    }

    private ComponentName findRecognitionServiceComponent() {
        try {
            PackageManager pm = getPackageManager();
            List<ResolveInfo> list = pm.queryIntentServices(
                new Intent(RecognitionService.SERVICE_INTERFACE), 0
            );
            if (list == null || list.isEmpty()) return null;
            for (ResolveInfo ri : list) {
                if (ri.serviceInfo != null && ri.serviceInfo.packageName != null
                    && ri.serviceInfo.packageName.contains("google")) {
                    return new ComponentName(ri.serviceInfo.packageName, ri.serviceInfo.name);
                }
            }
            ResolveInfo first = list.get(0);
            if (first.serviceInfo != null) {
                return new ComponentName(first.serviceInfo.packageName, first.serviceInfo.name);
            }
        } catch (Exception ignored) {}
        return null;
    }

    private SpeechRecognizer createBestRecognizer() {
        try {
            if (SpeechRecognizer.isRecognitionAvailable(this)) {
                return SpeechRecognizer.createSpeechRecognizer(this);
            }
            ComponentName comp = findRecognitionServiceComponent();
            if (comp != null) {
                return SpeechRecognizer.createSpeechRecognizer(this, comp);
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                && SpeechRecognizer.isOnDeviceRecognitionAvailable(this)) {
                return SpeechRecognizer.createOnDeviceSpeechRecognizer(this);
            }
        } catch (Exception ignored) {}
        return null;
    }

    private void duckMusicBriefly(boolean duck) {
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return;
            if (duck) {
                am.requestAudioFocus(null, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
            } else {
                am.abandonAudioFocus(null);
            }
        } catch (Exception ignored) {}
    }

    private void pulseWakeLockForDispatch() {
        try {
            if (wakeLock != null) wakeLock.acquire(8500L);
        } catch (Exception ignored) {}
    }

    private void beginSingleVoiceCommand(boolean fromWakeWord) {
        if (!sRunning || sTemporarilyPaused) return;
        stopVoskAudioLoop();
        stopCommandRecognizerOnly();

        SpeechRecognizer sr = createBestRecognizer();
        if (sr == null) {
            finishCommandAndResumeVosk();
            return;
        }

        sCommandListening = true;
        pulseWakeLockForDispatch();
        duckMusicBriefly(true);
        updateNotification("listening", "");
        emitStatus("triggered", fromWakeWord
            ? "🎙 Haan boliye! (Song naam, Next, ya Pause bolein)"
            : "🎙 Sun rahi hoon... Song naam ya Next/Pause bolein");

        commandRecognizer = sr;
        sr.setRecognitionListener(new RecognitionListener() {
            @Override public void onReadyForSpeech(Bundle params) {}
            @Override public void onBeginningOfSpeech() {}
            @Override public void onRmsChanged(float rmsdB) {}
            @Override public void onBufferReceived(byte[] buffer) {}
            @Override public void onEndOfSpeech() {}
            @Override public void onPartialResults(Bundle partialResults) {}
            @Override public void onEvent(int eventType, Bundle params) {}

            @Override
            public void onResults(Bundle results) {
                ArrayList<String> matches = results != null
                    ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) : null;
                String spoken = (matches != null && !matches.isEmpty() && matches.get(0) != null)
                    ? matches.get(0).trim() : "";
                stopCommandRecognizerOnly();
                if (!spoken.isEmpty()) {
                    pulseWakeLockForDispatch();
                    WakeCommandListener cb = sCommandListener;
                    if (cb != null) cb.onWakeCommand(spoken);
                } else {
                    emitStatus("live", "Hey Music / Hey Sandify LIVE");
                }
                finishCommandAndResumeVosk();
            }

            @Override
            public void onError(int error) {
                stopCommandRecognizerOnly();
                emitStatus("live", "Hey Music / Hey Sandify LIVE");
                finishCommandAndResumeVosk();
            }
        });

        Intent sttIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        sttIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        sttIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "hi-IN");
        sttIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, new Locale("hi", "IN").toLanguageTag());
        sttIntent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        sttIntent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false);
        sttIntent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName());
        sttIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1600L);
        try {
            sr.startListening(sttIntent);
            mainHandler.postDelayed(() -> {
                if (sCommandListening) {
                    stopCommandRecognizerOnly();
                    emitStatus("live", "Hey Music / Hey Sandify LIVE");
                    finishCommandAndResumeVosk();
                }
            }, 8500L);
        } catch (Exception e) {
            stopCommandRecognizerOnly();
            finishCommandAndResumeVosk();
        }
    }

    private void stopCommandRecognizerOnly() {
        sCommandListening = false;
        mainHandler.removeCallbacksAndMessages(null);
        if (commandRecognizer != null) {
            try { commandRecognizer.stopListening(); } catch (Exception ignored) {}
            try { commandRecognizer.cancel(); } catch (Exception ignored) {}
            try { commandRecognizer.destroy(); } catch (Exception ignored) {}
            commandRecognizer = null;
        }
        duckMusicBriefly(false);
    }

    private void finishCommandAndResumeVosk() {
        wakeCooldownUntilMs = System.currentTimeMillis() + 2500L;
        if (!sRunning || sTemporarilyPaused) return;
        updateNotification("live", "");
        mainHandler.postDelayed(() -> {
            if (sRunning && !sTemporarilyPaused && !sCommandListening) {
                ensureModelAndStartVosk();
            }
        }, 1200L);
    }

    @Override
    public void onDestroy() {
        sRunning = false;
        sTemporarilyPaused = false;
        sModelDownloading = false;
        stopVoskAudioLoop();
        stopCommandRecognizerOnly();
        if (voskModel != null) {
            try { voskModel.close(); } catch (Throwable ignored) {}
            voskModel = null;
        }
        sInstance = null;
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Exception ignored) {}
        super.onDestroy();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "Sandify Hands-Free Wake Word",
                NotificationManager.IMPORTANCE_LOW
            );
            ch.setDescription("Offline zero-pause listener for Hey Music & Hey Sandify");
            ch.setShowBadge(false);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    private void updateNotification(String mode, String customBody) {
        try {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null && sRunning) {
                nm.notify(NOTIF_ID, buildNotification(mode, customBody));
            }
        } catch (Exception ignored) {}
    }

    private Notification buildNotification(String mode, String customBody) {
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(this, 7201, launchIntent, piFlags);

        Intent listenIntent = new Intent(this, SandifyWakeWordService.class);
        listenIntent.setAction(ACTION_LISTEN_ONCE);
        PendingIntent listenPi = PendingIntent.getService(this, 7202, listenIntent, piFlags);

        Intent stopIntent = new Intent(this, SandifyWakeWordService.class);
        stopIntent.setAction(ACTION_STOP_SERVICE);
        PendingIntent stopPi = PendingIntent.getService(this, 7203, stopIntent, piFlags);

        String title;
        String body;
        if ("listening".equals(mode)) {
            title = "Sandify Sun Rahi Hai...";
            body = "Ab song naam, Next song ya Pause bolein!";
        } else if ("downloading".equals(mode)) {
            title = "Sandify Voice Setup";
            body = (customBody != null && !customBody.isEmpty()) ? customBody : "Offline voice engine download ho raha hai...";
        } else {
            title = "Hey Sandify / Hey Music Active";
            body = (customBody != null && !customBody.isEmpty()) ? customBody : "Bolein \"Hey Music\" ya \"Hey Sandify\" — bina pause ke gaane badlein";
        }

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(title)
            .setContentText(body)
            .setSmallIcon(R.drawable.ic_stat_sandify)
            .setContentIntent(openPi)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .addAction(0, "listening".equals(mode) ? "Listening..." : "🎙 Speak", listenPi)
            .addAction(0, "Stop", stopPi)
            .build();
    }
}
