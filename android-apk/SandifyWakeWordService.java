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
import android.media.AudioManager;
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
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * SandifyWakeWordService (v7.2.1) — 100% Free Native Android Background Wake-Word Service.
 * Runs as a foreground microphone service ONLY when the user explicitly toggles "Hey Sandify: ON".
 * Listens in background / minimized / screen-off mode for:
 *   "Hey Sandify", "OK Sandify", "Hey Music", "OK Music", "Hey DJ", "Gaana Badlo", "Next Song"
 * Forwards recognized commands directly to MainActivity WebView -> window.sandifyOnBackgroundWakeCommand(...)
 */
public class SandifyWakeWordService extends Service {
    public static final String CHANNEL_ID = "sandify_wake_word_channel";
    public static final int NOTIF_ID = 7201;

    public interface WakeCommandListener {
        void onWakeCommand(String spokenText);
    }

    private static volatile WakeCommandListener sListener = null;
    private static volatile boolean sRunning = false;
    private static volatile boolean sTemporarilyPaused = false;
    private static volatile SandifyWakeWordService sInstance = null;

    private static final Pattern WAKE_PATTERN = Pattern.compile(
        "(?:^|[\\s,.:;!?])(hey\\s+sandify|ok\\s+sandify|okay\\s+sandify|hello\\s+sandify|sun\\s+sandify|hey\\s+sandeep|hey\\s+sandip|hey\\s+sandy|hey\\s+sendify|hey\\s+sundify|hey\\s+spotify|sandify|sendify|sundify|hey\\s+music|ok\\s+music|okay\\s+music|hello\\s+music|sun\\s+music|hey\\s+dj|ok\\s+dj|gaana\\s+badlo|next\\s+song|हे\\s+सैंडिफाई|सैंडिफाई|हे\\s+संदीप|हे\\s+म्यूजिक|हे\\s+म्यूज़िक|हे\\s+डीजे|गाना\\s+बदलो)(?=$|[\\s,.:;!?।])",
        Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE
    );

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private SpeechRecognizer speechRecognizer = null;
    private long listenWindowUntilMs = 0L;
    private PowerManager.WakeLock wakeLock = null;

    public static void setWakeCommandListener(@Nullable WakeCommandListener listener) {
        sListener = listener;
    }

    public static boolean isServiceRunning() {
        return sRunning;
    }

    public static void setTemporarilyPaused(boolean paused) {
        sTemporarilyPaused = paused;
        SandifyWakeWordService inst = sInstance;
        if (inst != null) {
            inst.mainHandler.post(() -> {
                if (paused) {
                    inst.mainHandler.removeCallbacksAndMessages(null);
                    inst.destroyRecognizer();
                    inst.duckMusicBriefly(false);
                } else if (sRunning) {
                    inst.scheduleRestart(550L);
                }
            });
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
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Sandify::WakeWordCPU");
                wakeLock.setReferenceCounted(false);
            }
        } catch (Exception ignored) {}
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED) {
            stopSelf();
            return START_NOT_STICKY;
        }
        Notification notif = buildNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        } else {
            startForeground(NOTIF_ID, notif);
        }
        if (!sRunning) {
            sRunning = true;
            sTemporarilyPaused = false;
            mainHandler.post(this::startListeningLoop);
        }
        return START_STICKY;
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
            if (wakeLock != null) wakeLock.acquire(4000L);
        } catch (Exception ignored) {}
    }

    private void startListeningLoop() {
        if (!sRunning || sTemporarilyPaused) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED) {
            stopSelf();
            return;
        }
        destroyRecognizer();
        SpeechRecognizer sr = createBestRecognizer();
        if (sr == null) {
            scheduleRestart(3000L);
            return;
        }
        speechRecognizer = sr;
        sr.setRecognitionListener(new RecognitionListener() {
            @Override public void onReadyForSpeech(Bundle params) {}
            @Override public void onBeginningOfSpeech() {}
            @Override public void onRmsChanged(float rmsdB) {}
            @Override public void onBufferReceived(byte[] buffer) {}
            @Override public void onEndOfSpeech() {}
            @Override public void onEvent(int eventType, Bundle params) {}

            @Override
            public void onPartialResults(Bundle partialResults) {
                if (!sRunning || sTemporarilyPaused) return;
                ArrayList<String> list = partialResults != null
                    ? partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) : null;
                if (list != null && !list.isEmpty()) {
                    String partial = list.get(0);
                    if (partial != null && WAKE_PATTERN.matcher(partial).find()) {
                        duckMusicBriefly(true);
                    }
                }
            }

            @Override
            public void onResults(Bundle results) {
                if (!sRunning || sTemporarilyPaused) return;
                ArrayList<String> matches = results != null
                    ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) : null;
                String chosen = "";
                if (matches != null && !matches.isEmpty()) {
                    for (String cand : matches) {
                        if (cand != null && WAKE_PATTERN.matcher(cand).find()) {
                            chosen = cand.trim();
                            break;
                        }
                    }
                    if (chosen.isEmpty() && matches.get(0) != null) {
                        chosen = matches.get(0).trim();
                    }
                }
                if (!chosen.isEmpty()) {
                    long now = System.currentTimeMillis();
                    boolean hasWake = WAKE_PATTERN.matcher(chosen).find();
                    if (hasWake || now <= listenWindowUntilMs) {
                        String[] words = chosen.split("\\s+");
                        listenWindowUntilMs = (hasWake && words.length <= 2) ? (now + 8000L) : 0L;
                        pulseWakeLockForDispatch();
                        WakeCommandListener cb = sListener;
                        if (cb != null) cb.onWakeCommand(chosen);
                    }
                }
                mainHandler.postDelayed(() -> duckMusicBriefly(false), 950L);
                scheduleRestart(450L);
            }

            @Override
            public void onError(int error) {
                duckMusicBriefly(false);
                if (!sRunning || sTemporarilyPaused) return;
                long delay;
                if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) {
                    delay = 1200L;
                } else if (error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT) {
                    delay = 2500L;
                } else if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                    stopSelf();
                    return;
                } else {
                    delay = 650L;
                }
                scheduleRestart(delay);
            }
        });

        Intent sttIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        sttIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        sttIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-IN");
        sttIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, new Locale("en", "IN").toLanguageTag());
        sttIntent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3);
        sttIntent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        sttIntent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName());
        try {
            sr.startListening(sttIntent);
        } catch (Exception e) {
            scheduleRestart(1500L);
        }
    }

    private void scheduleRestart(long delayMs) {
        mainHandler.removeCallbacksAndMessages(null);
        if (!sRunning || sTemporarilyPaused) return;
        mainHandler.postDelayed(this::startListeningLoop, delayMs);
    }

    private void destroyRecognizer() {
        if (speechRecognizer != null) {
            try { speechRecognizer.stopListening(); } catch (Exception ignored) {}
            try { speechRecognizer.cancel(); } catch (Exception ignored) {}
            try { speechRecognizer.destroy(); } catch (Exception ignored) {}
            speechRecognizer = null;
        }
    }

    @Override
    public void onDestroy() {
        sRunning = false;
        sTemporarilyPaused = false;
        sInstance = null;
        duckMusicBriefly(false);
        mainHandler.removeCallbacksAndMessages(null);
        destroyRecognizer();
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Exception ignored) {}
        super.onDestroy();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "Sandify Hands-Free Voice",
                NotificationManager.IMPORTANCE_LOW
            );
            ch.setDescription("Listens in background for Hey Sandify / Hey Music when enabled");
            ch.setShowBadge(false);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    private Notification buildNotification() {
        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent pi = PendingIntent.getActivity(this, 7201, launchIntent, piFlags);
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Sandify Hands-Free Active")
            .setContentText("Bolein \"Hey Sandify\" ya \"Hey Music\" — background mein bhi gaane change honge")
            .setSmallIcon(R.drawable.ic_stat_sandify)
            .setContentIntent(pi)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build();
    }
}
