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

/**
 * SandifyWakeWordService (v7.2.6) — Zero-Pause, Zero-False-Trigger Background Voice Service.
 *
 * Why v7.2.6 eliminates the old infinite SpeechRecognizer loop:
 *   Android's Google SpeechRecognizer steals AudioFocus on every startListening() call, which
 *   caused songs to pause every few seconds and triggered false mic activations from music/noise.
 *
 * How v7.2.6 works cleanly:
 *   - While idle, microphone stays 100% OFF (ZERO song pauses, ZERO false triggers, ZERO mic drain).
 *   - Shows a lightweight ongoing notification with a 1-tap "Speak" action button that works
 *     even when Sandify is minimized in another app or from the Lock Screen!
 *   - Tapping "Speak" (or in-app Voice Cmd) activates the mic STRICTLY ONCE for one voice command,
 *     dispatches it to Sandify AI in background, and immediately releases mic & AudioFocus.
 */
public class SandifyWakeWordService extends Service {
    public static final String CHANNEL_ID = "sandify_wake_word_channel";
    public static final int NOTIF_ID = 7201;

    public static final String ACTION_START_STANDBY = "com.sandify.music.WAKE_STANDBY";
    public static final String ACTION_LISTEN_ONCE   = "com.sandify.music.WAKE_LISTEN_ONCE";
    public static final String ACTION_STOP_SERVICE  = "com.sandify.music.WAKE_STOP";

    public interface WakeCommandListener {
        void onWakeCommand(String spokenText);
    }

    private static volatile WakeCommandListener sListener = null;
    private static volatile boolean sRunning = false;
    private static volatile boolean sListeningNow = false;
    private static volatile SandifyWakeWordService sInstance = null;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private SpeechRecognizer speechRecognizer = null;
    private PowerManager.WakeLock wakeLock = null;

    public static void setWakeCommandListener(@Nullable WakeCommandListener listener) {
        sListener = listener;
    }

    public static boolean isServiceRunning() {
        return sRunning;
    }

    public static boolean isListeningNow() {
        return sListeningNow;
    }

    public static void setTemporarilyPaused(boolean paused) {
        SandifyWakeWordService inst = sInstance;
        if (inst != null && paused) {
            inst.mainHandler.post(inst::stopSingleListenCleanly);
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
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Sandify::BgVoiceCPU");
                wakeLock.setReferenceCounted(false);
            }
        } catch (Exception ignored) {}
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = (intent != null && intent.getAction() != null) ? intent.getAction() : ACTION_START_STANDBY;
        if (ACTION_STOP_SERVICE.equals(action)) {
            stopSingleListenCleanly();
            stopSelf();
            return START_NOT_STICKY;
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED) {
            stopSelf();
            return START_NOT_STICKY;
        }

        sRunning = true;
        boolean triggerListen = ACTION_LISTEN_ONCE.equals(action);
        Notification notif = buildNotification(triggerListen);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
        } else {
            startForeground(NOTIF_ID, notif);
        }

        if (triggerListen) {
            mainHandler.post(this::startSingleCommandListen);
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
            if (wakeLock != null) wakeLock.acquire(7000L);
        } catch (Exception ignored) {}
    }

    private void updateNotificationUi(boolean listening) {
        try {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null && sRunning) {
                nm.notify(NOTIF_ID, buildNotification(listening));
            }
        } catch (Exception ignored) {}
    }

    private void startSingleCommandListen() {
        if (!sRunning) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED) {
            stopSelf();
            return;
        }
        stopSingleListenCleanly();

        SpeechRecognizer sr = createBestRecognizer();
        if (sr == null) return;

        sListeningNow = true;
        pulseWakeLockForDispatch();
        duckMusicBriefly(true);
        updateNotificationUi(true);

        speechRecognizer = sr;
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
                stopSingleListenCleanly();
                if (!spoken.isEmpty()) {
                    pulseWakeLockForDispatch();
                    WakeCommandListener cb = sListener;
                    if (cb != null) cb.onWakeCommand(spoken);
                }
            }

            @Override
            public void onError(int error) {
                stopSingleListenCleanly();
            }
        });

        Intent sttIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        sttIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        sttIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "hi-IN");
        sttIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, new Locale("hi", "IN").toLanguageTag());
        sttIntent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        sttIntent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false);
        sttIntent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName());
        sttIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1500L);
        try {
            sr.startListening(sttIntent);
            // Safety auto-stop after 9s so mic NEVER stays stuck ON!
            mainHandler.postDelayed(this::stopSingleListenCleanly, 9000L);
        } catch (Exception e) {
            stopSingleListenCleanly();
        }
    }

    private void stopSingleListenCleanly() {
        mainHandler.removeCallbacksAndMessages(null);
        sListeningNow = false;
        if (speechRecognizer != null) {
            try { speechRecognizer.stopListening(); } catch (Exception ignored) {}
            try { speechRecognizer.cancel(); } catch (Exception ignored) {}
            try { speechRecognizer.destroy(); } catch (Exception ignored) {}
            speechRecognizer = null;
        }
        duckMusicBriefly(false);
        updateNotificationUi(false);
    }

    @Override
    public void onDestroy() {
        sRunning = false;
        stopSingleListenCleanly();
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
                "Sandify Background Voice Control",
                NotificationManager.IMPORTANCE_LOW
            );
            ch.setDescription("1-tap background voice command button (mic stays OFF until tapped)");
            ch.setShowBadge(false);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    private Notification buildNotification(boolean listening) {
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

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(listening ? "Sandify Sun Rahi Hai..." : "Sandify Background Voice Ready")
            .setContentText(listening
                ? "Ab song naam, Next ya Pause bolein (mic apne aap OFF ho jayega)"
                : "Mic OFF hai (0% pause) — gaana badalne ke liye 'Speak' tap karein")
            .setSmallIcon(R.drawable.ic_stat_sandify)
            .setContentIntent(openPi)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .addAction(0, listening ? "Listening..." : "🎙 Speak", listenPi)
            .addAction(0, "Close", stopPi)
            .build();
    }
}
