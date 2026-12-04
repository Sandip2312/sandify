package com.sandify.music;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.AudioManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;
import com.getcapacitor.BridgeActivity;
import com.google.common.util.concurrent.ListenableFuture;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final int REQ_POST_NOTIFICATIONS = 4091;

    private boolean sandifyBridgeAttached = false;
    private boolean receiversRegistered = false;
    private ConnectivityManager.NetworkCallback networkCallback = null;

    private ListenableFuture<MediaController> controllerFuture = null;
    private MediaController mediaController = null;
    private final Handler progressHandler = new Handler(Looper.getMainLooper());
    private boolean progressTickerRunning = false;

    private final Runnable progressTicker = new Runnable() {
        @Override
        public void run() {
            if (!progressTickerRunning) return;
            MediaController ctrl = mediaController;
            if (ctrl != null && ctrl.isPlaying()) {
                long pos = Math.max(0L, ctrl.getCurrentPosition());
                long dur = Math.max(0L, ctrl.getDuration());
                dispatchNativePlayerEvent("progress", pos, dur, true, "");
                progressHandler.postDelayed(this, 850);
            } else {
                progressTickerRunning = false;
            }
        }
    };

    private final Player.Listener mediaControllerListener = new Player.Listener() {
        @Override
        public void onIsPlayingChanged(boolean isPlaying) {
            MediaController ctrl = mediaController;
            long pos = ctrl != null ? Math.max(0L, ctrl.getCurrentPosition()) : 0L;
            long dur = ctrl != null ? Math.max(0L, ctrl.getDuration()) : 0L;
            dispatchNativePlayerEvent(isPlaying ? "play" : "pause", pos, dur, isPlaying, "");
            if (isPlaying) startProgressTicker();
            else stopProgressTicker();
        }

        @Override
        public void onPlaybackStateChanged(int playbackState) {
            if (playbackState == Player.STATE_ENDED) {
                stopProgressTicker();
                dispatchNativePlayerEvent("ended", 0L, 0L, false, "");
            }
        }

        @Override
        public void onPlayerError(@NonNull PlaybackException error) {
            stopProgressTicker();
            String msg = error.getMessage() != null ? error.getMessage() : "Native playback error";
            dispatchNativePlayerEvent("error", 0L, 0L, false, msg);
        }
    };

    private final BroadcastReceiver becomingNoisyReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
                dispatchJs("if(typeof window.sandifyOnAudioBecomingNoisy==='function'){window.sandifyOnAudioBecomingNoisy();}");
            }
        }
    };

    private final BroadcastReceiver remoteControlReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (SandifyPlaybackService.ACTION_REMOTE_CONTROL.equals(intent.getAction())) {
                String cmd = intent.getStringExtra(SandifyPlaybackService.EXTRA_REMOTE_CMD);
                if ("next".equals(cmd) || "prev".equals(cmd)) {
                    dispatchNativePlayerEvent(cmd, 0L, 0L, false, "");
                }
            }
        }
    };

    private void startProgressTicker() {
        if (progressTickerRunning) return;
        progressTickerRunning = true;
        progressHandler.removeCallbacks(progressTicker);
        progressHandler.postDelayed(progressTicker, 600);
    }

    private void stopProgressTicker() {
        progressTickerRunning = false;
        progressHandler.removeCallbacks(progressTicker);
    }

    private void dispatchJs(final String script) {
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.post(() -> webView.evaluateJavascript("(function(){" + script + "})();", null));
        }
    }

    private void dispatchNativePlayerEvent(String type, long posMs, long durMs, boolean playing, String errorMsg) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("type", type);
            obj.put("positionMs", posMs);
            obj.put("durationMs", durMs);
            obj.put("playing", playing);
            obj.put("error", errorMsg != null ? errorMsg : "");
            String quoted = JSONObject.quote(obj.toString());
            dispatchJs("if(typeof window.sandifyOnNativePlayerEvent==='function'){window.sandifyOnNativePlayerEvent(" + quoted + ");}");
        } catch (Exception ignored) {
        }
    }

    private void configureDarkSystemBars() {
        try {
            Window window = getWindow();
            window.setStatusBarColor(Color.BLACK);
            window.setNavigationBarColor(Color.BLACK);
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
            if (controller != null) {
                controller.setAppearanceLightStatusBars(false);
                controller.setAppearanceLightNavigationBars(false);
            }
        } catch (Exception ignored) {
        }
    }

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(
                    this,
                    new String[]{Manifest.permission.POST_NOTIFICATIONS},
                    REQ_POST_NOTIFICATIONS
                );
            }
        }
    }

    private void connectMediaController() {
        if (controllerFuture != null) return;
        try {
            SessionToken token = new SessionToken(this, new ComponentName(this, SandifyPlaybackService.class));
            controllerFuture = new MediaController.Builder(this, token).buildAsync();
            controllerFuture.addListener(() -> {
                try {
                    MediaController ctrl = controllerFuture.get();
                    mediaController = ctrl;
                    ctrl.addListener(mediaControllerListener);
                    if (ctrl.isPlaying()) startProgressTicker();
                } catch (Exception ignored) {
                }
            }, ContextCompat.getMainExecutor(this));
        } catch (Exception ignored) {
        }
    }

    private void disconnectMediaControllerOnly() {
        // Release ONLY the Activity's UI controller handle — NEVER stop SandifyPlaybackService!
        stopProgressTicker();
        if (mediaController != null) {
            try {
                mediaController.removeListener(mediaControllerListener);
            } catch (Exception ignored) {
            }
            mediaController = null;
        }
        if (controllerFuture != null) {
            MediaController.releaseFuture(controllerFuture);
            controllerFuture = null;
        }
    }

    private void configureWebViewAndBridgeIfNeeded() {
        if (sandifyBridgeAttached) return;
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.setBackgroundColor(Color.BLACK);

            WebSettings settings = webView.getSettings();
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setAllowFileAccess(false);
            settings.setAllowContentAccess(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

            webView.addJavascriptInterface(new SandifyAndroidBridge(), "SandifyAndroid");
            sandifyBridgeAttached = true;
        }
    }

    private boolean isCurrentlyOnline() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return true;
            Network active = cm.getActiveNetwork();
            if (active == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(active);
            return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        } catch (Exception e) {
            return true;
        }
    }

    private void registerNetworkObserver() {
        if (networkCallback != null) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return;
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(@NonNull Network network) {
                    dispatchJs("if(typeof window.sandifyOnNativeNetworkChange==='function'){window.sandifyOnNativeNetworkChange(true,'online');}");
                }

                @Override
                public void onLost(@NonNull Network network) {
                    if (!isCurrentlyOnline()) {
                        dispatchJs("if(typeof window.sandifyOnNativeNetworkChange==='function'){window.sandifyOnNativeNetworkChange(false,'offline');}");
                    }
                }
            };
            cm.registerDefaultNetworkCallback(networkCallback);
        } catch (Exception ignored) {
            networkCallback = null;
        }
    }

    private void unregisterNetworkObserver() {
        if (networkCallback == null) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) cm.unregisterNetworkCallback(networkCallback);
        } catch (Exception ignored) {
        } finally {
            networkCallback = null;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureDarkSystemBars();
        configureWebViewAndBridgeIfNeeded();
        requestNotificationPermissionIfNeeded();

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                dispatchJs("if(typeof window.sandifyHandleBack==='function'){window.sandifyHandleBack();}");
            }
        });
    }

    @Override
    public void onStart() {
        super.onStart();
        configureWebViewAndBridgeIfNeeded();
        connectMediaController();
        registerNetworkObserver();
        if (!receiversRegistered) {
            IntentFilter noisyFilter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
            IntentFilter remoteFilter = new IntentFilter(SandifyPlaybackService.ACTION_REMOTE_CONTROL);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(becomingNoisyReceiver, noisyFilter, Context.RECEIVER_NOT_EXPORTED);
                registerReceiver(remoteControlReceiver, remoteFilter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(becomingNoisyReceiver, noisyFilter);
                registerReceiver(remoteControlReceiver, remoteFilter);
            }
            receiversRegistered = true;
        }
    }

    @Override
    public void onStop() {
        super.onStop();
        unregisterNetworkObserver();
        // Disconnect only UI controller — licensed music continues seamlessly in SandifyPlaybackService!
        disconnectMediaControllerOnly();
        if (receiversRegistered) {
            try { unregisterReceiver(becomingNoisyReceiver); } catch (Exception ignored) {}
            try { unregisterReceiver(remoteControlReceiver); } catch (Exception ignored) {}
            receiversRegistered = false;
        }
    }

    public class SandifyAndroidBridge {
        @JavascriptInterface
        public boolean hasNativeMedia3() {
            return true;
        }

        @JavascriptInterface
        public void playNativeTrack(String streamUrl, String title, String artist, String artworkUrl) {
            if (streamUrl == null || !streamUrl.startsWith("https://")) return;
            runOnUiThread(() -> {
                connectMediaController();
                MediaController ctrl = mediaController;
                if (ctrl == null) {
                    progressHandler.postDelayed(() -> playNativeTrack(streamUrl, title, artist, artworkUrl), 250);
                    return;
                }
                try {
                    MediaMetadata.Builder meta = new MediaMetadata.Builder()
                        .setTitle(title != null ? title : "Sandify")
                        .setArtist(artist != null ? artist : "Sandify Artist");
                    if (artworkUrl != null && artworkUrl.startsWith("https://")) {
                        meta.setArtworkUri(Uri.parse(artworkUrl));
                    }
                    MediaItem item = new MediaItem.Builder()
                        .setUri(Uri.parse(streamUrl))
                        .setMediaMetadata(meta.build())
                        .build();
                    ctrl.setMediaItem(item);
                    ctrl.prepare();
                    ctrl.play();
                } catch (Exception e) {
                    dispatchNativePlayerEvent("error", 0L, 0L, false, e.getMessage());
                }
            });
        }

        @JavascriptInterface
        public void pauseNative() {
            runOnUiThread(() -> {
                if (mediaController != null) mediaController.pause();
            });
        }

        @JavascriptInterface
        public void resumeNative() {
            runOnUiThread(() -> {
                if (mediaController != null) mediaController.play();
            });
        }

        @JavascriptInterface
        public void stopNative() {
            runOnUiThread(() -> {
                stopProgressTicker();
                if (mediaController != null) {
                    mediaController.stop();
                    mediaController.clearMediaItems();
                }
            });
        }

        @JavascriptInterface
        public void seekNative(long positionMs) {
            runOnUiThread(() -> {
                if (mediaController != null && positionMs >= 0) {
                    mediaController.seekTo(positionMs);
                }
            });
        }

        @JavascriptInterface
        public void setNativeVolume(float vol) {
            runOnUiThread(() -> {
                if (mediaController != null) {
                    float clamped = Math.max(0.0f, Math.min(1.0f, vol));
                    mediaController.setVolume(clamped);
                }
            });
        }

        @JavascriptInterface
        public String getNativePlaybackState() {
            JSONObject obj = new JSONObject();
            try {
                MediaController ctrl = mediaController;
                boolean playing = ctrl != null && ctrl.isPlaying();
                long pos = ctrl != null ? Math.max(0L, ctrl.getCurrentPosition()) : 0L;
                long dur = ctrl != null ? Math.max(0L, ctrl.getDuration()) : 0L;
                obj.put("playing", playing);
                obj.put("positionMs", pos);
                obj.put("durationMs", dur);
            } catch (Exception ignored) {
            }
            return obj.toString();
        }

        @JavascriptInterface
        public void exitApp() {
            runOnUiThread(() -> {
                if (mediaController != null) {
                    mediaController.stop();
                    mediaController.clearMediaItems();
                }
                stopService(new Intent(MainActivity.this, SandifyPlaybackService.class));
                finishAffinity();
            });
        }

        @JavascriptInterface
        public void shareText(String title, String text) {
            runOnUiThread(() -> {
                try {
                    Intent sendIntent = new Intent(Intent.ACTION_SEND);
                    sendIntent.setType("text/plain");
                    sendIntent.putExtra(Intent.EXTRA_SUBJECT, title != null ? title : "Sandify");
                    sendIntent.putExtra(Intent.EXTRA_TEXT, text != null ? text : "");
                    startActivity(Intent.createChooser(sendIntent, "Share via"));
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public String getAppInfo() {
            JSONObject obj = new JSONObject();
            try {
                PackageInfo pInfo = getPackageManager().getPackageInfo(getPackageName(), 0);
                long vCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? pInfo.getLongVersionCode()
                    : (long) pInfo.versionCode;
                obj.put("versionName", pInfo.versionName != null ? pInfo.versionName : "5.7.0");
                obj.put("versionCode", vCode);
                obj.put("sdkInt", Build.VERSION.SDK_INT);
                obj.put("online", isCurrentlyOnline());
                obj.put("media3", true);
            } catch (Exception ignored) {
            }
            return obj.toString();
        }
    }
}
