package com.sandify.music;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Restores upcoming 7-day SANDIFY local music notifications after device reboot
 * or app package update without requiring any server calls.
 */
public class SandifyBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
            || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            SandifyDailyNotificationScheduler.rescheduleFromStorage(context);
        }
    }
}
