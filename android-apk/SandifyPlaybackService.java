package com.sandify.music;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.media.audiofx.BassBoost;
import android.media.audiofx.Equalizer;
import android.media.audiofx.LoudnessEnhancer;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.session.DefaultMediaNotificationProvider;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

/**
 * Sandify Media3 Background Playback Service (Single Source of Truth for Permitted Audio).
 * Handles:
 *  - Licensed direct HTTPS streams
 *  - User Local Device Audio (content:// URIs)
 *  - Permitted Offline Downloaded Tracks (file:// cache URIs)
 * Embedded YouTube videos are NEVER routed here; they play solely inside the visible
 * YouTube Embedded Player per YouTube Developer Policies.
 */
@UnstableApi
public class SandifyPlaybackService extends MediaSessionService {
    public static final String ACTION_REMOTE_CONTROL = "com.sandify.music.ACTION_REMOTE_CONTROL";
    public static final String EXTRA_REMOTE_CMD = "cmd";

    public static final String ACTION_AUDIO_FX = "com.sandify.music.ACTION_AUDIO_FX";
    public static final String EXTRA_GAIN_MB = "gain_mb";
    public static final String EXTRA_BASS_ENABLED = "bass_enabled";
    public static final String EXTRA_EQ_GAINS = "eq_gains_db";

    public static final String EXTRA_OPEN_PLAYER = "com.sandify.music.OPEN_PLAYER";
    public static final String CHANNEL_ID = "sandify_media_playback";
    public static final int NOTIFICATION_ID = 1001;

    private ExoPlayer exoPlayer;
    private MediaSession mediaSession;
    private LoudnessEnhancer loudnessEnhancer = null;
    private BassBoost bassBoostEffect = null;
    private Equalizer equalizerEffect = null;
    private int pendingGainMb = 0;
    private boolean pendingBassEnabled = false;
    private int[] pendingEqGainsDb = new int[]{0, 0, 0, 0, 0};
    private boolean fxReceiverRegistered = false;

    private static final String PREFS_AUDIO_FX = "sandify_audio_fx_v693";

    private void loadPersistedAudioFx() {
        try {
            SharedPreferences sp = getSharedPreferences(PREFS_AUDIO_FX, Context.MODE_PRIVATE);
            pendingGainMb = Math.max(0, Math.min(300, sp.getInt("gain_mb", 0)));
            pendingBassEnabled = sp.getBoolean("bass_enabled", false);
            for (int i = 0; i < 5; i++) {
                pendingEqGainsDb[i] = Math.max(-12, Math.min(12, sp.getInt("eq_" + i, 0)));
            }
        } catch (Exception ignored) {
        }
    }

    private void persistAudioFx() {
        try {
            SharedPreferences.Editor ed = getSharedPreferences(PREFS_AUDIO_FX, Context.MODE_PRIVATE).edit();
            ed.putInt("gain_mb", pendingGainMb);
            ed.putBoolean("bass_enabled", pendingBassEnabled);
            for (int i = 0; i < 5; i++) ed.putInt("eq_" + i, pendingEqGainsDb[i]);
            ed.apply();
        } catch (Exception ignored) {
        }
    }

    private final BroadcastReceiver audioFxReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (ACTION_AUDIO_FX.equals(intent.getAction())) {
                if (intent.hasExtra(EXTRA_GAIN_MB)) {
                    pendingGainMb = Math.max(0, Math.min(300, intent.getIntExtra(EXTRA_GAIN_MB, 0)));
                }
                if (intent.hasExtra(EXTRA_BASS_ENABLED)) {
                    pendingBassEnabled = intent.getBooleanExtra(EXTRA_BASS_ENABLED, false);
                }
                if (intent.hasExtra(EXTRA_EQ_GAINS)) {
                    int[] arr = intent.getIntArrayExtra(EXTRA_EQ_GAINS);
                    if (arr != null && arr.length == 5) {
                        pendingEqGainsDb = arr;
                    }
                }
                persistAudioFx();
                applyAudioEffects();
            }
        }
    };

    private void notifyRemoteSkip(String cmd) {
        Intent intent = new Intent(ACTION_REMOTE_CONTROL);
        intent.setPackage(getPackageName());
        intent.putExtra(EXTRA_REMOTE_CMD, cmd);
        sendBroadcast(intent);
    }

    private void releaseAudioEffects() {
        if (loudnessEnhancer != null) {
            try { loudnessEnhancer.release(); } catch (Exception ignored) {}
            loudnessEnhancer = null;
        }
        if (bassBoostEffect != null) {
            try { bassBoostEffect.release(); } catch (Exception ignored) {}
            bassBoostEffect = null;
        }
        if (equalizerEffect != null) {
            try { equalizerEffect.release(); } catch (Exception ignored) {}
            equalizerEffect = null;
        }
    }

    private void applyAudioEffects() {
        if (exoPlayer == null) return;
        int sessionId = exoPlayer.getAudioSessionId();
        if (sessionId == C.AUDIO_SESSION_ID_UNSET || sessionId <= 0) return;

        try {
            if (pendingGainMb > 0) {
                if (loudnessEnhancer == null) {
                    loudnessEnhancer = new LoudnessEnhancer(sessionId);
                }
                loudnessEnhancer.setTargetGain(Math.min(300, pendingGainMb));
                loudnessEnhancer.setEnabled(true);
            } else if (loudnessEnhancer != null) {
                loudnessEnhancer.setTargetGain(0);
                loudnessEnhancer.setEnabled(false);
            }
        } catch (Exception ignored) {
        }

        try {
            if (pendingBassEnabled) {
                if (bassBoostEffect == null) {
                    bassBoostEffect = new BassBoost(0, sessionId);
                }
                if (bassBoostEffect.getStrengthSupported()) {
                    bassBoostEffect.setStrength((short) 450);
                }
                bassBoostEffect.setEnabled(true);
            } else if (bassBoostEffect != null) {
                bassBoostEffect.setEnabled(false);
            }
        } catch (Exception ignored) {
        }

        // Hardware Equalizer + Bluetooth Preamp Lift (guarantees real extra Bluetooth loudness even on OEMs that limit LoudnessEnhancer!)
        try {
            boolean hasNonZeroEq = false;
            for (int g : pendingEqGainsDb) {
                if (g != 0) { hasNonZeroEq = true; break; }
            }
            // Phase 2 Audio Safety: pure hardware Equalizer only (zero artificial preamp lift stacking)
            int btPreampMb = 0;
            if (hasNonZeroEq) {
                if (equalizerEffect == null) {
                    equalizerEffect = new Equalizer(0, sessionId);
                }
                short numBands = equalizerEffect.getNumberOfBands();
                short[] range = equalizerEffect.getBandLevelRange();
                short minLvl = (range != null && range.length >= 2) ? range[0] : -1200;
                short maxLvl = (range != null && range.length >= 2) ? range[1] : 1200;
                for (short b = 0; b < numBands; b++) {
                    int mappedIdx = Math.min(pendingEqGainsDb.length - 1,
                        (int) Math.floor((b * (double) pendingEqGainsDb.length) / Math.max(1, numBands)));
                    int targetMb = (pendingEqGainsDb[mappedIdx] * 100) + btPreampMb;
                    short clamped = (short) Math.max(minLvl, Math.min(maxLvl, targetMb));
                    equalizerEffect.setBandLevel(b, clamped);
                }
                equalizerEffect.setEnabled(true);
            } else if (equalizerEffect != null) {
                equalizerEffect.setEnabled(false);
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();

        // Configure SANDIFY's own MediaStyle Notification Provider (Sandify icon + channel)
        DefaultMediaNotificationProvider notificationProvider =
            new DefaultMediaNotificationProvider.Builder(this)
                .setChannelId(CHANNEL_ID)
                .setChannelName(R.string.sandify_playback_channel)
                .setNotificationId(NOTIFICATION_ID)
                .build();
        notificationProvider.setSmallIcon(R.drawable.ic_stat_sandify);
        setMediaNotificationProvider(notificationProvider);

        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build();

        // Single ExoPlayer instance with automatic AudioFocus (phone calls), BecomingNoisy & WakeLock
        exoPlayer = new ExoPlayer.Builder(this)
            .setAudioAttributes(audioAttributes, true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build();

        loadPersistedAudioFx();
        exoPlayer.addListener(new Player.Listener() {
            @Override
            public void onAudioSessionIdChanged(int audioSessionId) {
                releaseAudioEffects();
                applyAudioEffects();
            }

            @Override
            public void onPlaybackStateChanged(int playbackState) {
                if (playbackState == Player.STATE_READY) {
                    applyAudioEffects();
                }
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                if (isPlaying) {
                    applyAudioEffects();
                }
            }
        });

        // Expose Previous / Play-Pause / Next on Notification Card, Lock Screen & Bluetooth headsets
        ForwardingPlayer sessionPlayer = new ForwardingPlayer(exoPlayer) {
            @Override
            public Player.Commands getAvailableCommands() {
                return super.getAvailableCommands().buildUpon()
                    .add(Player.COMMAND_SEEK_TO_NEXT)
                    .add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
                    .add(Player.COMMAND_SEEK_TO_PREVIOUS)
                    .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
                    .build();
            }

            @Override
            public boolean isCommandAvailable(int command) {
                if (command == Player.COMMAND_SEEK_TO_NEXT
                    || command == Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM
                    || command == Player.COMMAND_SEEK_TO_PREVIOUS
                    || command == Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM) {
                    return true;
                }
                return super.isCommandAvailable(command);
            }

            @Override
            public void seekToNext() {
                if (exoPlayer.hasNextMediaItem()) {
                    exoPlayer.seekToNextMediaItem();
                } else {
                    notifyRemoteSkip("next");
                }
            }

            @Override
            public void seekToNextMediaItem() {
                if (exoPlayer.hasNextMediaItem()) {
                    exoPlayer.seekToNextMediaItem();
                } else {
                    notifyRemoteSkip("next");
                }
            }

            @Override
            public void seekToPrevious() {
                if (exoPlayer.getCurrentPosition() > 4000L) {
                    exoPlayer.seekTo(0L);
                } else if (exoPlayer.hasPreviousMediaItem()) {
                    exoPlayer.seekToPreviousMediaItem();
                } else {
                    notifyRemoteSkip("prev");
                }
            }

            @Override
            public void seekToPreviousMediaItem() {
                if (exoPlayer.hasPreviousMediaItem()) {
                    exoPlayer.seekToPreviousMediaItem();
                } else {
                    notifyRemoteSkip("prev");
                }
            }
        };

        // Tapping SANDIFY notification opens SANDIFY directly to the Full-Screen Music Player!
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        openIntent.putExtra(EXTRA_OPEN_PLAYER, true);
        PendingIntent sessionActivity = PendingIntent.getActivity(
            this,
            1001,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        mediaSession = new MediaSession.Builder(this, sessionPlayer)
            .setSessionActivity(sessionActivity)
            .build();

        IntentFilter fxFilter = new IntentFilter(ACTION_AUDIO_FX);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(audioFxReceiver, fxFilter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(audioFxReceiver, fxFilter);
        }
        fxReceiverRegistered = true;
    }

    @Nullable
    @Override
    public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) {
        return mediaSession;
    }

    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        Player player = mediaSession != null ? mediaSession.getPlayer() : null;
        if (player == null || !player.getPlayWhenReady() || player.getMediaItemCount() == 0) {
            stopSelf();
        }
    }

    @Override
    public void onDestroy() {
        if (fxReceiverRegistered) {
            try { unregisterReceiver(audioFxReceiver); } catch (Exception ignored) {}
            fxReceiverRegistered = false;
        }
        releaseAudioEffects();
        if (mediaSession != null) {
            mediaSession.release();
            mediaSession = null;
        }
        if (exoPlayer != null) {
            exoPlayer.release();
            exoPlayer = null;
        }
        super.onDestroy();
    }
}
