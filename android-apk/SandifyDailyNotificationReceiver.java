package com.sandify.music;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

/**
 * Displays SANDIFY's daily on-device music recommendation notification on a
 * dedicated promotional channel ("sandify_daily_music"), strictly isolated from
 * Media3's persistent playback channel ("sandify_media_playback").
 */
public class SandifyDailyNotificationReceiver extends BroadcastReceiver {
    public static final String CHANNEL_ID = "sandify_daily_music_v2";
    private static final String LEGACY_CHANNEL_ID = "sandify_daily_music";
    public static final String EXTRA_NOTIF_ID = "notif_id";
    public static final String EXTRA_TITLE = "notif_title";
    public static final String EXTRA_BODY = "notif_body";
    public static final String EXTRA_TARGET = "com.sandify.music.NOTIF_TARGET";

    public static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            try {
                if (nm.getNotificationChannel(LEGACY_CHANNEL_ID) != null) {
                    nm.deleteNotificationChannel(LEGACY_CHANNEL_ID);
                }
            } catch (Exception ignored) {}
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID,
                    "Sandify Daily Music & Mood Picks",
                    NotificationManager.IMPORTANCE_HIGH
                );
                ch.setDescription("Daily personalized music & AI mood reminders from SANDIFY (max 1/day, never during quiet hours).");
                ch.enableVibration(true);
                ch.enableLights(true);
                ch.setShowBadge(true);
                nm.createNotificationChannel(ch);
            }
        }
    }

    public static void showNotification(Context context, int notifId, String title, String body, String target) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
                return;
            }
        }
        ensureChannel(context);

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        if (target != null && !target.isEmpty()) {
            openIntent.putExtra(EXTRA_TARGET, target);
        }

        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            notifId,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String safeTitle = (title != null && !title.trim().isEmpty()) ? title.trim() : "SANDIFY – Your Daily Music";
        String safeBody = (body != null && !body.trim().isEmpty()) ? body.trim() : "Your personalized music pick is waiting on SANDIFY.";

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_sandify)
            .setContentTitle(safeTitle)
            .setContentText(safeBody)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_RECOMMENDATION)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setContentIntent(contentIntent);

        try {
            NotificationManagerCompat.from(context).notify(notifId, builder.build());
        } catch (SecurityException ignored) {
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        int notifId = intent.getIntExtra(EXTRA_NOTIF_ID, 2001);
        String title = intent.getStringExtra(EXTRA_TITLE);
        String body = intent.getStringExtra(EXTRA_BODY);
        String target = intent.getStringExtra(EXTRA_TARGET);
        showNotification(context, notifId, title, body, target);
    }
}
