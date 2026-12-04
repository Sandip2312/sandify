package com.sandify.music;

import android.app.PendingIntent;
import android.content.Intent;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

/**
 * Sandify Media3 Background Playback Service (for Permitted Direct Audio Streams).
 * Note: Official YouTube videos are NEVER routed here; they play solely inside the
 * visible official YouTube Embedded Player in compliance with YouTube Terms.
 */
public class SandifyPlaybackService extends MediaSessionService {
    public static final String ACTION_REMOTE_CONTROL = "com.sandify.music.ACTION_REMOTE_CONTROL";
    public static final String EXTRA_REMOTE_CMD = "cmd";

    private ExoPlayer exoPlayer;
    private MediaSession mediaSession;

    private void notifyRemoteSkip(String cmd) {
        Intent intent = new Intent(ACTION_REMOTE_CONTROL);
        intent.setPackage(getPackageName());
        intent.putExtra(EXTRA_REMOTE_CMD, cmd);
        sendBroadcast(intent);
    }

    @Override
    public void onCreate() {
        super.onCreate();

        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build();

        // Single ExoPlayer instance with automatic AudioFocus (pauses on phone calls),
        // BecomingNoisy (pauses on headphone/BT disconnect), and Network WakeLock!
        exoPlayer = new ExoPlayer.Builder(this)
            .setAudioAttributes(audioAttributes, true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build();

        // Expose Next/Previous commands on Android Notification, Lock Screen & Bluetooth headsets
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
                notifyRemoteSkip("next");
            }

            @Override
            public void seekToNextMediaItem() {
                notifyRemoteSkip("next");
            }

            @Override
            public void seekToPrevious() {
                notifyRemoteSkip("prev");
            }

            @Override
            public void seekToPreviousMediaItem() {
                notifyRemoteSkip("prev");
            }
        };

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent sessionActivity = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        mediaSession = new MediaSession.Builder(this, sessionPlayer)
            .setSessionActivity(sessionActivity)
            .build();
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
