package com.sandify.music;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Pure on-device 7-day notification scheduler (100% FREE, zero paid push servers,
 * zero SCHEDULE_EXACT_ALARM permission). Uses fixed IDs 2001..2007 to prevent
 * duplicate scheduling and persists JSON in SharedPreferences for boot recovery.
 */
public class SandifyDailyNotificationScheduler {
    private static final String PREFS_NAME = "sandify_daily_notifs";
    private static final String KEY_SCHEDULE_JSON = "schedule_json_v1";
    private static final int BASE_ID = 2001;
    private static final int MAX_DAYS = 7;

    public static void cancelAll(Context context, boolean clearStorage) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            for (int i = 0; i < MAX_DAYS; i++) {
                int id = BASE_ID + i;
                Intent intent = new Intent(context, SandifyDailyNotificationReceiver.class);
                PendingIntent pi = PendingIntent.getBroadcast(
                    context,
                    id,
                    intent,
                    PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE
                );
                if (pi != null) {
                    am.cancel(pi);
                    pi.cancel();
                }
            }
        }
        if (clearStorage) {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().remove(KEY_SCHEDULE_JSON).apply();
        }
    }

    public static int scheduleFromJson(Context context, String jsonArrayStr, boolean persist) {
        cancelAll(context, false);
        if (jsonArrayStr == null || jsonArrayStr.trim().isEmpty()) {
            if (persist) {
                context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit().remove(KEY_SCHEDULE_JSON).apply();
            }
            return 0;
        }

        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return 0;

        SandifyDailyNotificationReceiver.ensureChannel(context);
        long now = System.currentTimeMillis();
        int scheduledCount = 0;

        try {
            JSONArray arr = new JSONArray(jsonArrayStr);
            int limit = Math.min(MAX_DAYS, arr.length());
            for (int i = 0; i < limit; i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item == null) continue;
                long triggerAtMs = item.optLong("triggerAtMs", 0L);
                if (triggerAtMs <= now + 15000L) continue;

                int id = BASE_ID + i;
                String title = item.optString("title", "SANDIFY – Your Daily Music");
                String body = item.optString("body", "Discover something new on SANDIFY today!");
                String target = item.optString("target", "home");

                Intent intent = new Intent(context, SandifyDailyNotificationReceiver.class);
                intent.putExtra(SandifyDailyNotificationReceiver.EXTRA_NOTIF_ID, id);
                intent.putExtra(SandifyDailyNotificationReceiver.EXTRA_TITLE, title);
                intent.putExtra(SandifyDailyNotificationReceiver.EXTRA_BODY, body);
                intent.putExtra(SandifyDailyNotificationReceiver.EXTRA_TARGET, target);

                PendingIntent pi = PendingIntent.getBroadcast(
                    context,
                    id,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                );

                // Inexact battery-friendly alarm (Doze-safe, requires NO SCHEDULE_EXACT_ALARM)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
                } else {
                    am.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
                }
                scheduledCount++;
            }

            if (persist) {
                context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit().putString(KEY_SCHEDULE_JSON, jsonArrayStr).apply();
            }
        } catch (Exception ignored) {
        }
        return scheduledCount;
    }

    public static void rescheduleFromStorage(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String saved = prefs.getString(KEY_SCHEDULE_JSON, "");
        if (saved != null && !saved.isEmpty()) {
            scheduleFromJson(context, saved, false);
        }
    }
}
