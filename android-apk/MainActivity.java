package com.sandify.music;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.media.AudioManager;
import android.media.MediaMetadataRetriever;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.content.SharedPreferences;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.content.pm.ResolveInfo;
import android.speech.RecognitionListener;
import android.speech.RecognitionService;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.List;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.webkit.PermissionRequest;
import java.util.Locale;
import java.util.Set;
import androidx.core.content.FileProvider;
import java.io.BufferedInputStream;
import java.io.FileInputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import android.util.Base64;
import android.view.Window;
import android.graphics.drawable.GradientDrawable;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import androidx.core.splashscreen.SplashScreen;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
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
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final int REQ_POST_NOTIFICATIONS = 4091;
    private static final int REQ_RECORD_AUDIO = 4092;
    private volatile boolean pendingStartWakeWordAfterPerm = false;
    private static final String SITE_ORIGIN = "https://sandify.in";

    private boolean sandifyBridgeAttached = false;
    private boolean receiversRegistered = false;
    private ConnectivityManager.NetworkCallback networkCallback = null;
    private OnBackPressedCallback backPressedCallback = null;
    private static final String PREFS_MAIN = "sandify_main_prefs";
    private static final String KEY_NOTIF_PROMPTED = "notif_prompted_v67";
    private ActivityResultLauncher<String[]> localAudioPickerLauncher = null;
    private boolean receiversDestroyed = false;
    private TextToSpeech nativeTts = null;
    private boolean nativeTtsReady = false;
    private String pendingTtsText = "";
    private String pendingTtsLang = "hi-IN";
    private String pendingTtsGender = "female";
    private SpeechRecognizer nativeSpeechRecognizer = null;
    private boolean nativeSttActive = false;
    private long lastRmsDispatchMs = 0L;
    private boolean pendingStartSttAfterPerm = false;
    private String pendingSttLang = "hi-IN";
    private PermissionRequest pendingWebAudioPermRequest = null;

    private ListenableFuture<MediaController> controllerFuture = null;
    private MediaController mediaController = null;
    private final Handler progressHandler = new Handler(Looper.getMainLooper());
    private boolean progressTickerRunning = false;
    private byte[] fallbackIconArtworkBytes = null;
    private boolean pendingOpenPlayerOnResume = false;
    private String pendingNotifTarget = "";
    private File pendingApkInstallFile = null;
    private volatile boolean apkDownloadInProgress = false;
    private FrameLayout splashOverlay = null;
    private ProgressBar splashSpinner = null;
    private TextView splashOfflineMsg = null;
    private Button splashRetryBtn = null;
    private Button splashOfflineBtn = null;
    private boolean splashDismissed = false;
    private final Runnable splashTimeoutRunnable = () -> {
        if (splashDismissed) return;
        if (!isCurrentlyOnline()) {
            showSplashOfflineState();
        } else {
            dismissBrandedSplashOverlay();
        }
    };

    private final Runnable progressTicker = new Runnable() {
        @Override
        public void run() {
            if (!progressTickerRunning) return;
            MediaController ctrl = mediaController;
            if (ctrl != null && ctrl.isPlaying()) {
                long pos = Math.max(0L, ctrl.getCurrentPosition());
                long dur = Math.max(0L, ctrl.getDuration());
                String mediaId = getCurrentMediaId(ctrl);
                dispatchNativePlayerEvent("progress", pos, dur, true, "", mediaId);
                progressHandler.postDelayed(this, 850);
            } else {
                progressTickerRunning = false;
            }
        }
    };

    private String getCurrentMediaId(@Nullable MediaController ctrl) {
        if (ctrl == null) return "";
        MediaItem cur = ctrl.getCurrentMediaItem();
        return (cur != null && cur.mediaId != null) ? cur.mediaId : "";
    }

    private byte[] getFallbackArtworkBytes() {
        if (fallbackIconArtworkBytes != null) return fallbackIconArtworkBytes;
        try {
            Bitmap bmp = BitmapFactory.decodeResource(getResources(), R.mipmap.ic_launcher);
            if (bmp != null) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                bmp.compress(Bitmap.CompressFormat.PNG, 95, out);
                fallbackIconArtworkBytes = out.toByteArray();
            }
        } catch (Exception ignored) {
        }
        return fallbackIconArtworkBytes;
    }

    private final Player.Listener mediaControllerListener = new Player.Listener() {
        @Override
        public void onIsPlayingChanged(boolean isPlaying) {
            MediaController ctrl = mediaController;
            long pos = ctrl != null ? Math.max(0L, ctrl.getCurrentPosition()) : 0L;
            long dur = ctrl != null ? Math.max(0L, ctrl.getDuration()) : 0L;
            dispatchNativePlayerEvent(isPlaying ? "play" : "pause", pos, dur, isPlaying, "", getCurrentMediaId(ctrl));
            if (isPlaying) startProgressTicker();
            else stopProgressTicker();
        }

        @Override
        public void onMediaItemTransition(@Nullable MediaItem mediaItem, int reason) {
            MediaController ctrl = mediaController;
            String mediaId = (mediaItem != null && mediaItem.mediaId != null) ? mediaItem.mediaId : getCurrentMediaId(ctrl);
            long pos = ctrl != null ? Math.max(0L, ctrl.getCurrentPosition()) : 0L;
            long dur = ctrl != null ? Math.max(0L, ctrl.getDuration()) : 0L;
            boolean playing = ctrl != null && ctrl.isPlaying();
            dispatchNativePlayerEvent("track_changed", pos, dur, playing, "", mediaId);
        }

        @Override
        public void onPlaybackStateChanged(int playbackState) {
            if (playbackState == Player.STATE_ENDED) {
                stopProgressTicker();
                dispatchNativePlayerEvent("ended", 0L, 0L, false, "", getCurrentMediaId(mediaController));
            }
        }

        @Override
        public void onPlayerError(@NonNull PlaybackException error) {
            stopProgressTicker();
            String msg = error.getMessage() != null ? error.getMessage() : "Native playback error";
            dispatchNativePlayerEvent("error", 0L, 0L, false, msg, getCurrentMediaId(mediaController));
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
                    dispatchNativePlayerEvent(cmd, 0L, 0L, false, "", getCurrentMediaId(mediaController));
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

    private void dispatchNativePlayerEvent(String type, long posMs, long durMs, boolean playing, String errorMsg, String mediaId) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("type", type);
            obj.put("positionMs", posMs);
            obj.put("durationMs", durMs);
            obj.put("playing", playing);
            obj.put("error", errorMsg != null ? errorMsg : "");
            obj.put("mediaId", mediaId != null ? mediaId : "");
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
                    String curId = getCurrentMediaId(ctrl);
                    if (!curId.isEmpty()) {
                        dispatchNativePlayerEvent(
                            "sync",
                            Math.max(0L, ctrl.getCurrentPosition()),
                            Math.max(0L, ctrl.getDuration()),
                            ctrl.isPlaying(),
                            "",
                            curId
                        );
                    }
                    if (ctrl.isPlaying()) startProgressTicker();
                } catch (Exception ignored) {
                    controllerFuture = null;
                }
            }, ContextCompat.getMainExecutor(this));
        } catch (Exception ignored) {
            controllerFuture = null;
        }
    }

    private void disconnectMediaControllerOnly() {
        // Release ONLY Activity UI handle — NEVER stop SandifyPlaybackService!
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
        if (getBridge() == null || getBridge().getWebView() == null) return;
        WebView webView = getBridge().getWebView();
        if (sandifyBridgeAttached) return;
        webView.setBackgroundColor(Color.BLACK);

        WebSettings settings = webView.getSettings();
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        webView.addJavascriptInterface(new SandifyAndroidBridge(), "SandifyAndroid");
        webView.setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    if (request == null) return;
                    Uri reqOrigin = request.getOrigin();
                    String host = (reqOrigin != null && reqOrigin.getHost() != null)
                        ? reqOrigin.getHost().toLowerCase(Locale.US) : "";
                    boolean trustedOrigin = host.equals("sandify.in")
                        || host.equals("www.sandify.in")
                        || host.equals("sandify-sandip2312.pages.dev")
                        || host.equals("localhost");
                    if (!trustedOrigin) {
                        request.deny();
                        return;
                    }
                    boolean wantsAudio = false;
                    String[] resources = request.getResources();
                    if (resources != null) {
                        for (String res : resources) {
                            if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                                wantsAudio = true;
                                break;
                            }
                        }
                    }
                    // Grant ONLY audio capture (reject camera/video/MIDI) and never create competing mic sessions
                    if (!wantsAudio || nativeSttActive) {
                        request.deny();
                        return;
                    }
                    if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                        == PackageManager.PERMISSION_GRANTED) {
                        request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                    } else {
                        if (pendingWebAudioPermRequest != null) {
                            try { pendingWebAudioPermRequest.deny(); } catch (Exception ignored) {}
                        }
                        pendingWebAudioPermRequest = request;
                        ActivityCompat.requestPermissions(
                            MainActivity.this,
                            new String[]{Manifest.permission.RECORD_AUDIO},
                            REQ_RECORD_AUDIO
                        );
                    }
                });
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pendingWebAudioPermRequest == request) {
                    pendingWebAudioPermRequest = null;
                }
                super.onPermissionRequestCanceled(request);
            }
        });
        sandifyBridgeAttached = true;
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

    private void performCleanSystemBackOrExit() {
        // Never kill background playback service; minimize cleanly if music is playing!
        if (mediaController != null && mediaController.isPlaying()) {
            moveTaskToBack(true);
            return;
        }
        if (backPressedCallback != null) {
            backPressedCallback.setEnabled(false);
        }
        finish();
    }

    private void handleUnifiedBackNavigation() {
        WebView webView = (getBridge() != null) ? getBridge().getWebView() : null;
        if (webView == null) {
            performCleanSystemBackOrExit();
            return;
        }

        // Ask the SPA single source of truth whether an internal overlay/page handled Back
        webView.evaluateJavascript(
            "(function(){ try { if (typeof window.sandifyHandleBack === 'function') { return String(window.sandifyHandleBack() || 'CONSUMED'); } return 'NO_SPA'; } catch(e) { return 'NO_SPA'; } })();",
            rawResult -> runOnUiThread(() -> {
                String res = rawResult == null ? "NO_SPA" : rawResult.replace("\"", "").trim();
                if ("CONSUMED".equals(res)) {
                    return;
                }
                if ("MINIMIZE_BG".equals(res)) {
                    moveTaskToBack(true);
                    return;
                }
                if ("EXIT_SYSTEM".equals(res)) {
                    performCleanSystemBackOrExit();
                    return;
                }
                // Static legal sub-page (/privacy.html, /terms.html, /about.html, /dmca.html)
                if (webView.canGoBack()) {
                    webView.goBack();
                } else {
                    performCleanSystemBackOrExit();
                }
            })
        );
    }

    private String queryDisplayName(Uri uri) {
        Cursor cursor = null;
        try {
            cursor = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null);
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) {
                    String name = cursor.getString(idx);
                    if (name != null && !name.trim().isEmpty()) {
                        return name.replaceFirst("\\.[^.]+$", "");
                    }
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (cursor != null) cursor.close();
        }
        return "Local Audio";
    }

    private void handlePickedLocalAudioUris(@Nullable List<Uri> uris) {
        if (uris == null || uris.isEmpty()) return;
        new Thread(() -> {
            JSONArray outArr = new JSONArray();
            File artDir = new File(getCacheDir(), "local_art");
            if (!artDir.exists()) artDir.mkdirs();

            for (int i = 0; i < uris.size(); i++) {
                Uri uri = uris.get(i);
                if (uri == null) continue;
                try {
                    getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                } catch (Exception ignored) {
                }

                String id = "nloc_" + Math.abs(uri.toString().hashCode()) + "_" + i;
                String title = queryDisplayName(uri);
                String artist = "Local Device Audio";
                String album = "";
                String artFileUri = "";
                String coverDataUrl = "";

                MediaMetadataRetriever mmr = new MediaMetadataRetriever();
                try {
                    mmr.setDataSource(this, uri);
                    String metaTitle = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE);
                    String metaArtist = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST);
                    String metaAlbum = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM);
                    if (metaTitle != null && !metaTitle.trim().isEmpty()) title = metaTitle.trim();
                    if (metaArtist != null && !metaArtist.trim().isEmpty()) artist = metaArtist.trim();
                    if (metaAlbum != null && !metaAlbum.trim().isEmpty()) album = metaAlbum.trim();

                    byte[] pic = mmr.getEmbeddedPicture();
                    if (pic != null && pic.length > 100) {
                        File artFile = new File(artDir, id + ".jpg");
                        try (FileOutputStream fos = new FileOutputStream(artFile)) {
                            fos.write(pic);
                        }
                        artFileUri = Uri.fromFile(artFile).toString();
                        // Compact thumbnail data URI for WebView UI preview
                        Bitmap rawBmp = BitmapFactory.decodeByteArray(pic, 0, pic.length);
                        if (rawBmp != null) {
                            Bitmap scaled = Bitmap.createScaledBitmap(rawBmp, 240, 240, true);
                            ByteArrayOutputStream baos = new ByteArrayOutputStream();
                            scaled.compress(Bitmap.CompressFormat.JPEG, 78, baos);
                            coverDataUrl = "data:image/jpeg;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                            if (scaled != rawBmp) scaled.recycle();
                            rawBmp.recycle();
                        }
                    }
                } catch (Exception ignored) {
                } finally {
                    try { mmr.release(); } catch (Exception ignored) {}
                }

                try {
                    JSONObject obj = new JSONObject();
                    obj.put("id", id);
                    obj.put("title", title);
                    obj.put("artist", artist);
                    obj.put("album", album);
                    obj.put("audioUrl", uri.toString());
                    obj.put("artworkUri", artFileUri);
                    obj.put("cover", coverDataUrl);
                    obj.put("source", "local");
                    obj.put("sourcePlatform", "local");
                    outArr.put(obj);
                } catch (Exception ignored) {
                }
            }

            if (outArr.length() > 0) {
                String quoted = JSONObject.quote(outArr.toString());
                runOnUiThread(() ->
                    dispatchJs("if(typeof window.sandifyOnNativeLocalFilesPicked==='function'){window.sandifyOnNativeLocalFilesPicked(" + quoted + ");}")
                );
            }
        }).start();
    }

    private int mapRepeatMode(String mode) {
        if ("one".equals(mode)) return Player.REPEAT_MODE_ONE;
        if ("all".equals(mode)) return Player.REPEAT_MODE_ALL;
        return Player.REPEAT_MODE_OFF;
    }

    private boolean isAllowedNativeAudioUri(String raw) {
        if (raw == null || raw.isEmpty()) return false;
        return raw.startsWith("https://") || raw.startsWith("content://") || raw.startsWith("file://");
    }

    private MediaItem buildMediaItemFromJson(JSONObject o, int fallbackIndex) {
        String streamUrl = o.optString("url", "");
        if (!isAllowedNativeAudioUri(streamUrl)) return null;
        String id = o.optString("id", String.valueOf(fallbackIndex));
        String title = o.optString("title", "Sandify");
        String artist = o.optString("artist", "Sandify Artist");
        String album = o.optString("album", "Sandify Music");
        String artworkUrl = o.optString("artworkUri", "");
        if (artworkUrl.isEmpty()) artworkUrl = o.optString("cover", "");

        MediaMetadata.Builder meta = new MediaMetadata.Builder()
            .setTitle(title)
            .setArtist(artist)
            .setAlbumTitle(album.isEmpty() ? "Sandify Music" : album);

        boolean artSet = false;
        if (artworkUrl.startsWith("file://")) {
            try {
                File f = new File(Uri.parse(artworkUrl).getPath());
                if (f.exists() && f.length() > 100 && f.length() < 4 * 1024 * 1024) {
                    byte[] bytes = new byte[(int) f.length()];
                    try (FileInputStream fis = new FileInputStream(f)) {
                        int read = fis.read(bytes);
                        if (read > 100) {
                            meta.setArtworkData(bytes, MediaMetadata.PICTURE_TYPE_FRONT_COVER);
                            artSet = true;
                        }
                    }
                }
            } catch (Exception ignored) {
            }
        }
        if (!artSet) {
            if (artworkUrl.startsWith("https://") || artworkUrl.startsWith("content://")) {
                meta.setArtworkUri(Uri.parse(artworkUrl));
            } else if (artworkUrl.startsWith("/")) {
                meta.setArtworkUri(Uri.parse(SITE_ORIGIN + artworkUrl));
            } else {
                byte[] fallbackArt = getFallbackArtworkBytes();
                if (fallbackArt != null) {
                    meta.setArtworkData(fallbackArt, MediaMetadata.PICTURE_TYPE_FRONT_COVER);
                }
            }
        }

        return new MediaItem.Builder()
            .setMediaId(id)
            .setUri(Uri.parse(streamUrl))
            .setMediaMetadata(meta.build())
            .build();
    }

    private void playNativeQueueWithRetry(String queueJson, int startIndex, String repeatMode, boolean shuffle, long startPositionMs, int attempt) {
        connectMediaController();
        MediaController ctrl = mediaController;
        if (ctrl == null) {
            if (attempt < 12) {
                progressHandler.postDelayed(
                    () -> playNativeQueueWithRetry(queueJson, startIndex, repeatMode, shuffle, startPositionMs, attempt + 1),
                    250
                );
            } else {
                dispatchNativePlayerEvent("error", 0L, 0L, false, "Media service timed out connecting.", "");
            }
            return;
        }
        try {
            JSONArray arr = new JSONArray(queueJson);
            List<MediaItem> items = new ArrayList<>();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                MediaItem mi = buildMediaItemFromJson(o, i);
                if (mi != null) items.add(mi);
            }
            if (items.isEmpty()) return;
            int safeIdx = Math.max(0, Math.min(items.size() - 1, startIndex));
            long safeStartPos = Math.max(0L, startPositionMs);
            ctrl.setRepeatMode(mapRepeatMode(repeatMode));
            ctrl.setShuffleModeEnabled(shuffle);
            ctrl.setMediaItems(items, safeIdx, safeStartPos);
            ctrl.prepare();
            ctrl.play();
        } catch (Exception e) {
            dispatchNativePlayerEvent("error", 0L, 0L, false, e.getMessage(), "");
        }
    }

    private void appendNativeQueueWithRetry(String queueJson, int attempt) {
        connectMediaController();
        MediaController ctrl = mediaController;
        if (ctrl == null) {
            if (attempt < 8) {
                progressHandler.postDelayed(() -> appendNativeQueueWithRetry(queueJson, attempt + 1), 300);
            }
            return;
        }
        try {
            JSONArray arr = new JSONArray(queueJson);
            if (arr.length() == 0) return;
            java.util.HashSet<String> existingIds = new java.util.HashSet<>();
            int count = ctrl.getMediaItemCount();
            for (int i = 0; i < count; i++) {
                MediaItem existing = ctrl.getMediaItemAt(i);
                if (existing != null && existing.mediaId != null && !existing.mediaId.isEmpty()) {
                    existingIds.add(existing.mediaId);
                }
            }
            List<MediaItem> toAdd = new ArrayList<>();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                String mid = o.optString("id", "");
                if (!mid.isEmpty() && existingIds.contains(mid)) continue;
                MediaItem mi = buildMediaItemFromJson(o, count + i);
                if (mi != null) {
                    toAdd.add(mi);
                    if (!mid.isEmpty()) existingIds.add(mid);
                }
            }
            if (!toAdd.isEmpty()) {
                ctrl.addMediaItems(toAdd);
            }
        } catch (Exception ignored) {
        }
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()
        ));
    }

    private void attachBrandedSplashOverlay() {
        if (splashOverlay != null) return;
        splashDismissed = false;

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        root.setClickable(true);
        root.setFocusable(true);

        LinearLayout centerBox = new LinearLayout(this);
        centerBox.setOrientation(LinearLayout.VERTICAL);
        centerBox.setGravity(Gravity.CENTER);
        centerBox.setPadding(dp(28), dp(28), dp(28), dp(28));

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.sandify_splash_logo);
        logo.setScaleType(ImageView.ScaleType.FIT_CENTER);
        logo.setContentDescription("Sandify");
        LinearLayout.LayoutParams logoLp = new LinearLayout.LayoutParams(dp(124), dp(124));
        centerBox.addView(logo, logoLp);

        ProgressBar spinner = new ProgressBar(this);
        spinner.setIndeterminate(true);
        if (spinner.getIndeterminateDrawable() != null) {
            spinner.getIndeterminateDrawable().setTint(Color.parseColor("#1ED760"));
        }
        LinearLayout.LayoutParams spinLp = new LinearLayout.LayoutParams(dp(28), dp(28));
        spinLp.topMargin = dp(24);
        centerBox.addView(spinner, spinLp);
        splashSpinner = spinner;

        TextView offText = new TextView(this);
        offText.setText("No internet connection.\nConnect to Wi-Fi or mobile data and tap Retry.");
        offText.setTextColor(Color.parseColor("#B3B3B3"));
        offText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        offText.setGravity(Gravity.CENTER);
        offText.setVisibility(View.GONE);
        LinearLayout.LayoutParams txtLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        txtLp.topMargin = dp(18);
        centerBox.addView(offText, txtLp);
        splashOfflineMsg = offText;

        Button retryBtn = new Button(this);
        retryBtn.setText("Retry");
        retryBtn.setAllCaps(false);
        retryBtn.setTextColor(Color.BLACK);
        retryBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        GradientDrawable btnBg = new GradientDrawable();
        btnBg.setColor(Color.parseColor("#1ED760"));
        btnBg.setCornerRadius(dp(24));
        retryBtn.setBackground(btnBg);
        retryBtn.setPadding(dp(28), dp(10), dp(28), dp(10));
        retryBtn.setVisibility(View.GONE);
        retryBtn.setOnClickListener(v -> {
            if (splashOfflineMsg != null) splashOfflineMsg.setVisibility(View.GONE);
            if (splashRetryBtn != null) splashRetryBtn.setVisibility(View.GONE);
            if (splashOfflineBtn != null) splashOfflineBtn.setVisibility(View.GONE);
            if (splashSpinner != null) splashSpinner.setVisibility(View.VISIBLE);
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().loadUrl(SITE_ORIGIN + "/?source=apk");
            }
            progressHandler.removeCallbacks(splashTimeoutRunnable);
            progressHandler.postDelayed(splashTimeoutRunnable, 5500);
        });
        LinearLayout.LayoutParams btnLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        btnLp.topMargin = dp(16);
        centerBox.addView(retryBtn, btnLp);
        splashRetryBtn = retryBtn;

        Button offlineBtn = new Button(this);
        offlineBtn.setText("Open Downloads");
        offlineBtn.setAllCaps(false);
        offlineBtn.setTextColor(Color.WHITE);
        offlineBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        GradientDrawable offBg = new GradientDrawable();
        offBg.setColor(Color.parseColor("#242424"));
        offBg.setStroke(dp(1), Color.parseColor("#3E3E3E"));
        offBg.setCornerRadius(dp(24));
        offlineBtn.setBackground(offBg);
        offlineBtn.setPadding(dp(22), dp(10), dp(22), dp(10));
        offlineBtn.setVisibility(View.GONE);
        offlineBtn.setOnClickListener(v -> {
            dismissBrandedSplashOverlay();
            dispatchJs("if(typeof window.sandifyOpenOfflineFromSplash==='function'){window.sandifyOpenOfflineFromSplash();}");
        });
        LinearLayout.LayoutParams offBtnLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT
        );
        offBtnLp.topMargin = dp(10);
        centerBox.addView(offlineBtn, offBtnLp);
        splashOfflineBtn = offlineBtn;

        FrameLayout.LayoutParams centerLp = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER
        );
        root.addView(centerBox, centerLp);

        ViewGroup decorContent = findViewById(android.R.id.content);
        if (decorContent != null) {
            decorContent.addView(root, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
            ));
            splashOverlay = root;
            progressHandler.removeCallbacks(splashTimeoutRunnable);
            progressHandler.postDelayed(splashTimeoutRunnable, isCurrentlyOnline() ? 6500 : 3500);
        }
    }

    private void showSplashOfflineState() {
        runOnUiThread(() -> {
            if (splashDismissed || splashOverlay == null) return;
            if (splashSpinner != null) splashSpinner.setVisibility(View.GONE);
            if (splashOfflineMsg != null) splashOfflineMsg.setVisibility(View.VISIBLE);
            if (splashRetryBtn != null) splashRetryBtn.setVisibility(View.VISIBLE);
            if (splashOfflineBtn != null) splashOfflineBtn.setVisibility(View.VISIBLE);
        });
    }

    private void dismissBrandedSplashOverlay() {
        runOnUiThread(() -> {
            if (splashDismissed) return;
            splashDismissed = true;
            progressHandler.removeCallbacks(splashTimeoutRunnable);
            final FrameLayout overlay = splashOverlay;
            if (overlay == null) return;
            overlay.animate()
                .alpha(0f)
                .setDuration(260)
                .withEndAction(() -> {
                    ViewGroup parent = (ViewGroup) overlay.getParent();
                    if (parent != null) parent.removeView(overlay);
                    splashOverlay = null;
                })
                .start();
        });
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen.installSplashScreen(this);
        super.onCreate(savedInstanceState);
        configureDarkSystemBars();
        attachBrandedSplashOverlay();

        localAudioPickerLauncher = registerForActivityResult(
            new ActivityResultContracts.OpenMultipleDocuments(),
            this::handlePickedLocalAudioUris
        );

        // v7.0.0: External Google Voice Activity launcher completely removed.
        // All voice input runs headlessly inside Sandify's own in-app microphone UI.
        configureWebViewAndBridgeIfNeeded();

        SandifyWakeWordService.setWakeCommandListener(spokenText -> runOnUiThread(() -> {
            String safeSpoken = JSONObject.quote(spokenText != null ? spokenText : "");
            dispatchJs("if(typeof window.sandifyOnBackgroundWakeCommand==='function'){window.sandifyOnBackgroundWakeCommand(" + safeSpoken + ");}");
        }));
        SandifyWakeWordService.setWakeStatusListener((st, msg) -> runOnUiThread(() -> {
            String safeSt = JSONObject.quote(st != null ? st : "");
            String safeMsg = JSONObject.quote(msg != null ? msg : "");
            dispatchJs("if(typeof window.sandifyOnWakeStatusEvent==='function'){window.sandifyOnWakeStatusEvent(" + safeSt + "," + safeMsg + ");}");
        }));

        SandifyDailyNotificationReceiver.ensureChannel(this);
        SandifyDailyNotificationScheduler.rescheduleFromStorage(this);
        SharedPreferences mainPrefs = getSharedPreferences(PREFS_MAIN, Context.MODE_PRIVATE);
        if (!mainPrefs.getBoolean(KEY_NOTIF_PROMPTED, false)) {
            mainPrefs.edit().putBoolean(KEY_NOTIF_PROMPTED, true).apply();
            progressHandler.postDelayed(this::requestNotificationPermissionIfNeeded, 1800);
        }

        backPressedCallback = new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                handleUnifiedBackNavigation();
            }
        };
        getOnBackPressedDispatcher().addCallback(this, backPressedCallback);

        if (getIntent() != null && getIntent().getBooleanExtra(SandifyPlaybackService.EXTRA_OPEN_PLAYER, false)) {
            pendingOpenPlayerOnResume = true;
        }
        if (getIntent() != null && getIntent().hasExtra(SandifyDailyNotificationReceiver.EXTRA_TARGET)) {
            String t = getIntent().getStringExtra(SandifyDailyNotificationReceiver.EXTRA_TARGET);
            if (t != null && !t.isEmpty()) pendingNotifTarget = t;
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && intent.getBooleanExtra(SandifyPlaybackService.EXTRA_OPEN_PLAYER, false)) {
            pendingOpenPlayerOnResume = true;
            dispatchJs("if(typeof window.sandifyOpenPlayerFromNotification==='function'){window.sandifyOpenPlayerFromNotification();}");
        }
        if (intent != null && intent.hasExtra(SandifyDailyNotificationReceiver.EXTRA_TARGET)) {
            String t = intent.getStringExtra(SandifyDailyNotificationReceiver.EXTRA_TARGET);
            if (t != null && !t.isEmpty()) {
                pendingNotifTarget = "";
                String quoted = JSONObject.quote(t);
                dispatchJs("if(typeof window.sandifyHandleNotifTarget==='function'){window.sandifyHandleNotifTarget(" + quoted + ");}");
            }
        }
    }

    @Override
    public void onStart() {
        super.onStart();
        configureWebViewAndBridgeIfNeeded();
        if (backPressedCallback != null) backPressedCallback.setEnabled(true);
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

    private void dispatchApkUpdateProgress(String state, int percent, String message) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("state", state);
            obj.put("percent", percent);
            obj.put("message", message != null ? message : "");
            String quoted = JSONObject.quote(obj.toString());
            dispatchJs("if(typeof window.sandifyOnApkUpdateProgress==='function'){window.sandifyOnApkUpdateProgress(" + quoted + ");}");
        } catch (Exception ignored) {
        }
    }

    private void launchApkPackageInstaller(File apkFile) {
        if (apkFile == null || !apkFile.exists() || apkFile.length() < 100_000) {
            dispatchApkUpdateProgress("error", 0, "Downloaded APK file is incomplete. Please retry.");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
            pendingApkInstallFile = apkFile;
            dispatchApkUpdateProgress("permission", 100, "Allow 'Install unknown apps' for Sandify, then press Back to finish updating.");
            try {
                Intent permIntent = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getPackageName())
                );
                startActivity(permIntent);
            } catch (Exception e) {
                dispatchApkUpdateProgress("error", 0, "Please allow app installation in Settings for Sandify.");
            }
            return;
        }
        try {
            Uri apkUri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", apkFile);
            Intent installIntent = new Intent(Intent.ACTION_VIEW);
            installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
            installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            pendingApkInstallFile = null;
            dispatchApkUpdateProgress("installing", 100, "Opening Android installer — tap Update to finish.");
            startActivity(installIntent);
        } catch (Exception e) {
            dispatchApkUpdateProgress("error", 0, "Could not launch installer: " + e.getMessage());
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        dispatchJs("if(typeof window.sandifyOnBatteryOptStatusChanged==='function'){window.sandifyOnBatteryOptStatusChanged(" + (isBatteryOptimizationIgnoredInternal() ? "true" : "false") + ");}");
        if (pendingApkInstallFile != null && pendingApkInstallFile.exists()) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getPackageManager().canRequestPackageInstalls()) {
                File toInstall = pendingApkInstallFile;
                pendingApkInstallFile = null;
                progressHandler.postDelayed(() -> launchApkPackageInstaller(toInstall), 250);
            }
        }
        if (pendingOpenPlayerOnResume) {
            pendingOpenPlayerOnResume = false;
            progressHandler.postDelayed(
                () -> dispatchJs("if(typeof window.sandifyOpenPlayerFromNotification==='function'){window.sandifyOpenPlayerFromNotification();}"),
                300
            );
        }
        if (pendingNotifTarget != null && !pendingNotifTarget.isEmpty()) {
            final String targetToOpen = pendingNotifTarget;
            pendingNotifTarget = "";
            progressHandler.postDelayed(() -> {
                String quoted = JSONObject.quote(targetToOpen);
                dispatchJs("if(typeof window.sandifyHandleNotifTarget==='function'){window.sandifyHandleNotifTarget(" + quoted + ");}");
            }, 650);
        }
        connectMediaController();
        MediaController ctrl = mediaController;
        if (ctrl != null) {
            String curId = getCurrentMediaId(ctrl);
            if (!curId.isEmpty()) {
                boolean playingNow = ctrl.isPlaying();
                dispatchNativePlayerEvent(
                    "sync",
                    Math.max(0L, ctrl.getCurrentPosition()),
                    Math.max(0L, ctrl.getDuration()),
                    playingNow,
                    "",
                    curId
                );
                if (playingNow) startProgressTicker();
            }
        }
    }


    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_POST_NOTIFICATIONS) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            dispatchJs("if(typeof window.sandifyOnNotifPermissionResult==='function'){window.sandifyOnNotifPermissionResult(" + (granted ? "true" : "false") + ");}");
        } else if (requestCode == REQ_RECORD_AUDIO) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            boolean permDenied = !granted && !ActivityCompat.shouldShowRequestPermissionRationale(this, Manifest.permission.RECORD_AUDIO);
            if (pendingWebAudioPermRequest != null) {
                PermissionRequest webReq = pendingWebAudioPermRequest;
                pendingWebAudioPermRequest = null;
                try {
                    if (granted && !nativeSttActive) {
                        webReq.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                    } else {
                        webReq.deny();
                    }
                } catch (Exception ignored) {}
            }
            dispatchJs("if(typeof window.sandifyOnMicPermissionResult==='function'){window.sandifyOnMicPermissionResult(" + (granted ? "true" : "false") + "," + (permDenied ? "true" : "false") + ");}");
            if (granted && pendingStartSttAfterPerm) {
                pendingStartSttAfterPerm = false;
                String langToUse = pendingSttLang;
                progressHandler.postDelayed(() -> startNativeSpeechInternal(langToUse), 150);
            } else {
                pendingStartSttAfterPerm = false;
            }
            if (granted && pendingStartWakeWordAfterPerm) {
                pendingStartWakeWordAfterPerm = false;
                startWakeWordServiceInternal();
            } else {
                pendingStartWakeWordAfterPerm = false;
            }
        }
    }

    @Override
    public void onPause() {
        // Privacy guarantee: NEVER keep microphone active when app moves to background
        teardownNativeSpeechRecognizer();
        super.onPause();
    }

    @Override
    public void onStop() {
        super.onStop();
        stopProgressTicker();
        teardownNativeSpeechRecognizer();
    }

    @Override
    public void onDestroy() {
        if (!receiversDestroyed) {
            receiversDestroyed = true;
            unregisterNetworkObserver();
            disconnectMediaControllerOnly();
            if (receiversRegistered) {
                try { unregisterReceiver(becomingNoisyReceiver); } catch (Exception ignored) {}
                try { unregisterReceiver(remoteControlReceiver); } catch (Exception ignored) {}
                receiversRegistered = false;
            }
        }
        if (pendingWebAudioPermRequest != null) {
            try { pendingWebAudioPermRequest.deny(); } catch (Exception ignored) {}
            pendingWebAudioPermRequest = null;
        }
        teardownNativeSpeechRecognizer();
        if (nativeTts != null) {
            try { nativeTts.stop(); nativeTts.shutdown(); } catch (Exception ignored) {}
            nativeTts = null;
            nativeTtsReady = false;
        }
        SandifyWakeWordService.setWakeCommandListener(null);
        SandifyWakeWordService.setWakeStatusListener(null);
        super.onDestroy();
    }

    private File getOfflineCacheFile(String trackId) {
        String safe = (trackId == null ? "track" : trackId).replaceAll("[^a-zA-Z0-9_-]", "_");
        if (safe.length() > 64) safe = safe.substring(0, 64);
        File dir = new File(getCacheDir(), "offline_audio");
        if (!dir.exists()) dir.mkdirs();
        return new File(dir, safe + ".mp4");
    }

    private void dispatchSttEvent(String type, String text, String code) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("type", type);
            obj.put("text", text != null ? text : "");
            obj.put("code", code != null ? code : "");
            String quoted = JSONObject.quote(obj.toString());
            dispatchJs("if(typeof window.sandifyOnNativeSttEvent==='function'){window.sandifyOnNativeSttEvent(" + quoted + ");}");
        } catch (Exception ignored) {
        }
    }

    private void dispatchTtsEvent(String type, String utteranceId) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("type", type);
            obj.put("id", utteranceId != null ? utteranceId : "");
            String quoted = JSONObject.quote(obj.toString());
            dispatchJs("if(typeof window.sandifyOnNativeTtsEvent==='function'){window.sandifyOnNativeTtsEvent(" + quoted + ");}");
        } catch (Exception ignored) {
        }
    }

    private void teardownNativeSpeechRecognizer() {
        nativeSttActive = false;
        if (nativeSpeechRecognizer != null) {
            try { nativeSpeechRecognizer.stopListening(); } catch (Exception ignored) {}
            try { nativeSpeechRecognizer.cancel(); } catch (Exception ignored) {}
            try { nativeSpeechRecognizer.destroy(); } catch (Exception ignored) {}
            nativeSpeechRecognizer = null;
        }
        SandifyWakeWordService.setTemporarilyPaused(false);
    }

    private void startWakeWordServiceInternal() {
        try {
            Intent svc = new Intent(MainActivity.this, SandifyWakeWordService.class);
            svc.setAction(SandifyWakeWordService.ACTION_START_WAKE);
            ContextCompat.startForegroundService(MainActivity.this, svc);
        } catch (Exception ignored) {}
    }

    private void triggerBackgroundVoiceOnceInternal() {
        try {
            Intent svc = new Intent(MainActivity.this, SandifyWakeWordService.class);
            svc.setAction(SandifyWakeWordService.ACTION_LISTEN_ONCE);
            ContextCompat.startForegroundService(MainActivity.this, svc);
        } catch (Exception ignored) {}
    }

    private void stopWakeWordServiceInternal() {
        try {
            stopService(new Intent(MainActivity.this, SandifyWakeWordService.class));
        } catch (Exception ignored) {}
    }

    private boolean isBatteryOptimizationIgnoredInternal() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            return pm == null || pm.isIgnoringBatteryOptimizations(getPackageName());
        } catch (Exception ignored) {
            return false;
        }
    }

    private void requestBatteryUnrestrictedInternal() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            dispatchJs("if(typeof window.sandifyOnBatteryOptStatusChanged==='function'){window.sandifyOnBatteryOptStatusChanged(true);}");
            return;
        }
        if (isBatteryOptimizationIgnoredInternal()) {
            dispatchJs("if(typeof window.sandifyOnBatteryOptStatusChanged==='function'){window.sandifyOnBatteryOptStatusChanged(true);}");
            return;
        }
        // 1. Direct 1-tap Android system popup ("Allow Sandify to always run in background?")
        try {
            Intent direct = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            direct.setData(Uri.parse("package:" + getPackageName()));
            startActivity(direct);
            return;
        } catch (Exception ignored) {}
        // 2. Fallback: Android Battery Optimization list
        try {
            Intent listIntent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            startActivity(listIntent);
            return;
        } catch (Exception ignored) {}
        // 3. Final fallback: Sandify App Info -> Battery -> Unrestricted
        try {
            Intent appInfo = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            appInfo.setData(Uri.parse("package:" + getPackageName()));
            startActivity(appInfo);
        } catch (Exception ignored) {}
    }

    private ComponentName findRecognitionServiceComponent() {
        try {
            Intent query = new Intent(RecognitionService.SERVICE_INTERFACE);
            List<ResolveInfo> services = getPackageManager().queryIntentServices(query, 0);
            if (services == null || services.isEmpty()) return null;
            ResolveInfo fallback = null;
            for (ResolveInfo ri : services) {
                if (ri == null || ri.serviceInfo == null) continue;
                String pkg = ri.serviceInfo.packageName != null ? ri.serviceInfo.packageName : "";
                if (pkg.equals("com.google.android.tts")
                    || pkg.equals("com.google.android.as")
                    || pkg.equals("com.google.android.googlequicksearchbox")) {
                    return new ComponentName(pkg, ri.serviceInfo.name);
                }
                if (fallback == null) fallback = ri;
            }
            return fallback != null
                ? new ComponentName(fallback.serviceInfo.packageName, fallback.serviceInfo.name)
                : null;
        } catch (Exception ignored) {
            return null;
        }
    }

    private boolean isHeadlessSpeechSupported() {
        if (SpeechRecognizer.isRecognitionAvailable(this)) return true;
        if (findRecognitionServiceComponent() != null) return true;
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
            && SpeechRecognizer.isOnDeviceRecognitionAvailable(this);
    }

    private SpeechRecognizer createBestSpeechRecognizer() {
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
        return null;
    }

    private void startNativeSpeechInternal(String langCode) {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            dispatchSttEvent("error", "Microphone permission required.", "permission");
            return;
        }
        if (!isHeadlessSpeechSupported()) {
            dispatchSttEvent("error", "Speech recognition service unavailable on this device. Enable Speech Recognition & Synthesis or type below.", "unavailable");
            return;
        }
        // Stop AI TTS immediately so assistant never listens to its own voice!
        if (nativeTts != null) {
            try { nativeTts.stop(); } catch (Exception ignored) {}
        }
        teardownNativeSpeechRecognizer();
        SandifyWakeWordService.setTemporarilyPaused(true);

        try {
            nativeSpeechRecognizer = createBestSpeechRecognizer();
            if (nativeSpeechRecognizer == null) {
                dispatchSttEvent("error", "Speech recognizer unavailable on this device.", "unavailable");
                return;
            }
            nativeSpeechRecognizer.setRecognitionListener(new RecognitionListener() {
                @Override
                public void onReadyForSpeech(Bundle params) {
                    nativeSttActive = true;
                    dispatchSttEvent("ready", "", "");
                }

                @Override
                public void onBeginningOfSpeech() {
                    dispatchSttEvent("speech_start", "", "");
                }

                @Override
                public void onRmsChanged(float rmsdB) {
                    long now = System.currentTimeMillis();
                    if (now - lastRmsDispatchMs < 45L) return;
                    lastRmsDispatchMs = now;
                    float norm = Math.max(0.0f, Math.min(1.0f, (rmsdB + 2.0f) / 12.0f));
                    dispatchJs("if(typeof window.sandifyOnNativeSttRms==='function'){window.sandifyOnNativeSttRms(" + String.format(Locale.US, "%.3f", norm) + ");}");
                }

                @Override public void onBufferReceived(byte[] buffer) {}

                @Override
                public void onEndOfSpeech() {
                    nativeSttActive = false;
                    dispatchSttEvent("speech_end", "", "");
                }

                @Override
                public void onError(int error) {
                    nativeSttActive = false;
                    String code = "unknown";
                    String msg = "Could not hear clearly. Tap logo to speak again.";
                    if (error == SpeechRecognizer.ERROR_NO_MATCH) {
                        code = "no_match";
                        msg = "Didn't catch that. Tap to speak again.";
                    } else if (error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                        code = "timeout";
                        msg = "No speech heard. Tap logo to talk.";
                    } else if (error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT) {
                        code = "network";
                        msg = "Internet required for speech recognition.";
                    } else if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) {
                        code = "permission";
                        msg = "Microphone permission denied.";
                    } else if (error == SpeechRecognizer.ERROR_AUDIO) {
                        code = "audio";
                        msg = "Microphone audio busy. Please retry.";
                    } else if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) {
                        code = "busy";
                        msg = "Speech recognizer busy. Retrying...";
                    }
                    teardownNativeSpeechRecognizer();
                    dispatchSttEvent("error", msg, code);
                }

                @Override
                public void onResults(Bundle results) {
                    nativeSttActive = false;
                    ArrayList<String> matches = results != null ? results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) : null;
                    String finalTxt = (matches != null && !matches.isEmpty() && matches.get(0) != null) ? matches.get(0).trim() : "";
                    teardownNativeSpeechRecognizer();
                    if (!finalTxt.isEmpty()) {
                        dispatchSttEvent("result", finalTxt, "");
                    } else {
                        dispatchSttEvent("error", "Didn't catch that.", "no_match");
                    }
                }

                @Override
                public void onPartialResults(Bundle partialResults) {
                    ArrayList<String> partial = partialResults != null ? partialResults.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) : null;
                    String partialTxt = (partial != null && !partial.isEmpty() && partial.get(0) != null) ? partial.get(0).trim() : "";
                    if (!partialTxt.isEmpty()) {
                        dispatchSttEvent("partial", partialTxt, "");
                    }
                }

                @Override public void onEvent(int eventType, Bundle params) {}
            });

            String safeLang = (langCode != null && !langCode.trim().isEmpty()) ? langCode.trim() : "hi-IN";
            Intent sttIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            sttIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            sttIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, safeLang);
            sttIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, safeLang);
            sttIntent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            sttIntent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            sttIntent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName());
            sttIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1600L);
            sttIntent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1300L);
            nativeSttActive = true;
            nativeSpeechRecognizer.startListening(sttIntent);
        } catch (Exception e) {
            teardownNativeSpeechRecognizer();
            dispatchSttEvent("error", "Could not start microphone.", "audio");
        }
    }

    private Locale resolveBestLocale(String langCode) {
        String lc = langCode == null ? "hi-IN" : langCode.trim().toLowerCase(Locale.US);
        if (lc.startsWith("en")) return new Locale("en", "IN");
        if (lc.startsWith("gu")) return new Locale("gu", "IN");
        if (lc.startsWith("pa")) return new Locale("pa", "IN");
        if (lc.startsWith("mr")) return new Locale("mr", "IN");
        if (lc.startsWith("bn")) return new Locale("bn", "IN");
        if (lc.startsWith("ta")) return new Locale("ta", "IN");
        if (lc.startsWith("te")) return new Locale("te", "IN");
        return new Locale("hi", "IN");
    }

    private void pickNaturalTtsVoice(Locale targetLocale, String voiceGender) {
        if (nativeTts == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP) return;
        try {
            Set<Voice> voices = nativeTts.getVoices();
            if (voices == null || voices.isEmpty()) return;
            String g = (voiceGender == null) ? "female" : voiceGender.trim().toLowerCase(Locale.US);
            if (!"male".equals(g) && !"neutral".equals(g)) g = "female";

            Voice best = null;
            int bestScore = -10000;
            String wantLang = targetLocale.getLanguage();
            for (Voice v : voices) {
                if (v == null || v.getLocale() == null) continue;
                if (!wantLang.equalsIgnoreCase(v.getLocale().getLanguage())) continue;
                String vName = v.getName() != null ? v.getName().toLowerCase(Locale.US) : "";
                int score = 10;
                if ("IN".equalsIgnoreCase(v.getLocale().getCountry())) score += 20;
                if (v.getQuality() >= Voice.QUALITY_HIGH) score += 20;
                if (vName.contains("network")) score += 8;
                else if (!v.isNetworkConnectionRequired()) score += 4;

                // Accurate Google Android Speech Services Indian Female vs Male voice IDs
                boolean isKnownFemale = vName.contains("-hia") || vName.contains("-hic") || vName.contains("-cfn")
                    || vName.contains("-ena") || vName.contains("-enc") || vName.contains("-ahp") || vName.contains("-cxx")
                    || vName.contains("female") || vName.contains("swara") || vName.contains("neerja");
                boolean isKnownMale = vName.contains("-hid") || vName.contains("-hie")
                    || vName.contains("-end") || vName.contains("-ene")
                    || (vName.contains("male") && !vName.contains("female"));

                if ("female".equals(g)) {
                    if (isKnownFemale) score += 120;
                    if (isKnownMale) score -= 180;
                } else if ("male".equals(g)) {
                    if (isKnownMale) score += 120;
                    if (isKnownFemale) score -= 180;
                }

                if (score > bestScore) {
                    bestScore = score;
                    best = v;
                }
            }
            if (best != null) {
                nativeTts.setVoice(best);
            }
        } catch (Exception ignored) {
        }
    }

    private void attachTtsProgressListener() {
        if (nativeTts == null) return;
        nativeTts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override
            public void onStart(String utteranceId) {
                dispatchTtsEvent("start", utteranceId);
            }

            @Override
            public void onDone(String utteranceId) {
                dispatchTtsEvent("done", utteranceId);
            }

            @Override
            public void onError(String utteranceId) {
                dispatchTtsEvent("error", utteranceId);
            }

            @Override
            public void onError(String utteranceId, int errorCode) {
                dispatchTtsEvent("error", utteranceId);
            }
        });
    }

    private void applyTtsLocaleAndSpeak(String text, String langCode, String voiceGender) {
        if (nativeTts == null || !nativeTtsReady || text == null || text.isEmpty()) return;
        try {
            // Never speak while mic is listening (prevents feedback echo)
            teardownNativeSpeechRecognizer();
            Locale target = resolveBestLocale(langCode);
            int res = nativeTts.setLanguage(target);
            if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                target = new Locale("hi", "IN");
                res = nativeTts.setLanguage(target);
            }
            if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                target = new Locale("en", "IN");
                res = nativeTts.setLanguage(target);
            }
            if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                target = Locale.US;
                nativeTts.setLanguage(target);
            }
            String g = (voiceGender == null) ? "female" : voiceGender.trim().toLowerCase(Locale.US);
            pickNaturalTtsVoice(target, g);
            nativeTts.setSpeechRate("male".equals(g) ? 0.95f : 0.97f);
            nativeTts.setPitch("male".equals(g) ? 0.96f : ("neutral".equals(g) ? 1.0f : 1.04f));
            String uttId = "sandify_ai_" + System.currentTimeMillis();
            nativeTts.speak(text, TextToSpeech.QUEUE_FLUSH, null, uttId);
        } catch (Exception ignored) {
            dispatchTtsEvent("error", "");
        }
    }

    public class SandifyAndroidBridge {
        @JavascriptInterface
        public boolean hasNativeMedia3() {
            return true;
        }

        @JavascriptInterface
        public boolean hasNativeBackBridge() {
            return true;
        }

        @JavascriptInterface
        public boolean hasNativeLocalPicker() {
            return true;
        }

        @JavascriptInterface
        public boolean hasNativeSelfUpdater() {
            return true;
        }

        @JavascriptInterface
        public boolean hasNativeDailyNotifications() {
            return true;
        }

        @JavascriptInterface
        public boolean hasNotificationPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                return ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED;
            }
            return NotificationManagerCompat.from(MainActivity.this).areNotificationsEnabled();
        }

        @JavascriptInterface
        public void requestNotificationPermission() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
                        ActivityCompat.requestPermissions(
                            MainActivity.this,
                            new String[]{Manifest.permission.POST_NOTIFICATIONS},
                            REQ_POST_NOTIFICATIONS
                        );
                    } else {
                        dispatchJs("if(typeof window.sandifyOnNotifPermissionResult==='function'){window.sandifyOnNotifPermissionResult(true);}");
                    }
                } else {
                    boolean ok = NotificationManagerCompat.from(MainActivity.this).areNotificationsEnabled();
                    dispatchJs("if(typeof window.sandifyOnNotifPermissionResult==='function'){window.sandifyOnNotifPermissionResult(" + (ok ? "true" : "false") + ");}");
                }
            });
        }

        @JavascriptInterface
        public int scheduleDailyNotifications(String scheduleJson) {
            return SandifyDailyNotificationScheduler.scheduleFromJson(MainActivity.this, scheduleJson, true);
        }

        @JavascriptInterface
        public void cancelDailyNotifications() {
            SandifyDailyNotificationScheduler.cancelAll(MainActivity.this, true);
        }

        @JavascriptInterface
        public void sendTestDailyNotification(String title, String body, String target) {
            runOnUiThread(() -> SandifyDailyNotificationReceiver.showNotification(
                MainActivity.this, 2099, title, body, target
            ));
        }

        @JavascriptInterface
        public void notifyAppReady() {
            dismissBrandedSplashOverlay();
        }

        @JavascriptInterface
        public void downloadAndInstallUpdate(String apkUrl, String expectedSha256) {
            if (apkUrl == null || !apkUrl.startsWith("https://")) {
                dispatchApkUpdateProgress("error", 0, "Invalid HTTPS update URL.");
                return;
            }
            if (apkDownloadInProgress) {
                dispatchApkUpdateProgress("downloading", 10, "Update download already in progress...");
                return;
            }
            apkDownloadInProgress = true;
            dispatchApkUpdateProgress("downloading", 2, "Connecting to Sandify release server...");

            new Thread(() -> {
                HttpURLConnection conn = null;
                try {
                    String currentUrl = apkUrl.trim();
                    int redirects = 0;
                    while (redirects < 6) {
                        URL url = new URL(currentUrl);
                        String host = url.getHost() != null ? url.getHost().toLowerCase() : "";
                        boolean trustedHost =
                            host.equals("github.com")
                            || host.endsWith(".githubusercontent.com")
                            || host.equals("sandify.in")
                            || host.equals("www.sandify.in")
                            || host.equals("sandify-sandip2312.pages.dev")
                            || host.equals("sandify-api.sandip2312.workers.dev");
                        if (!"https".equalsIgnoreCase(url.getProtocol()) || !trustedHost) {
                            throw new SecurityException("Blocked untrusted update host: " + host);
                        }
                        conn = (HttpURLConnection) url.openConnection();
                        conn.setInstanceFollowRedirects(false);
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(30000);
                        conn.setRequestProperty("User-Agent", "Sandify-Android-Updater/6.0");
                        int code = conn.getResponseCode();
                        if (code == HttpURLConnection.HTTP_MOVED_TEMP
                            || code == HttpURLConnection.HTTP_MOVED_PERM
                            || code == HttpURLConnection.HTTP_SEE_OTHER
                            || code == 307
                            || code == 308) {
                            String loc = conn.getHeaderField("Location");
                            conn.disconnect();
                            if (loc == null || !loc.startsWith("https://")) {
                                throw new SecurityException("Blocked non-HTTPS redirect.");
                            }
                            currentUrl = loc;
                            redirects++;
                            continue;
                        }
                        if (code != HttpURLConnection.HTTP_OK) {
                            throw new Exception("Server returned HTTP " + code);
                        }
                        break;
                    }
                    if (conn == null) throw new Exception("Unable to connect.");

                    long totalLen = conn.getContentLengthLong();
                    File updateDir = new File(getCacheDir(), "apk_updates");
                    if (!updateDir.exists()) updateDir.mkdirs();
                    File outFile = new File(updateDir, "Sandify-update.apk");
                    if (outFile.exists()) outFile.delete();

                    MessageDigest sha = MessageDigest.getInstance("SHA-256");
                    byte[] buffer = new byte[16384];
                    long downloaded = 0;
                    int lastPct = 2;

                    try (InputStream is = new BufferedInputStream(conn.getInputStream());
                         FileOutputStream fos = new FileOutputStream(outFile)) {
                        int n;
                        while ((n = is.read(buffer)) != -1) {
                            fos.write(buffer, 0, n);
                            sha.update(buffer, 0, n);
                            downloaded += n;
                            if (totalLen > 0) {
                                int pct = (int) Math.min(99, (downloaded * 100L) / totalLen);
                                if (pct >= lastPct + 3) {
                                    lastPct = pct;
                                    dispatchApkUpdateProgress("downloading", pct, "Downloading update... " + pct + "%");
                                }
                            } else if (downloaded % (256 * 1024) < 16384) {
                                int mb = (int) Math.max(1, downloaded / (1024 * 1024));
                                dispatchApkUpdateProgress("downloading", Math.min(90, 10 + mb * 5), "Downloading update (" + mb + " MB)...");
                            }
                        }
                    }

                    if (expectedSha256 != null && expectedSha256.trim().length() == 64) {
                        byte[] digest = sha.digest();
                        StringBuilder hex = new StringBuilder();
                        for (byte b : digest) hex.append(String.format("%02x", b));
                        if (!hex.toString().equalsIgnoreCase(expectedSha256.trim())) {
                            outFile.delete();
                            throw new SecurityException("APK SHA-256 checksum mismatch. Download aborted for safety.");
                        }
                    }

                    runOnUiThread(() -> launchApkPackageInstaller(outFile));
                } catch (Exception e) {
                    dispatchApkUpdateProgress("error", 0, e.getMessage() != null ? e.getMessage() : "Update download failed.");
                } finally {
                    if (conn != null) conn.disconnect();
                    apkDownloadInProgress = false;
                }
            }).start();
        }

        @JavascriptInterface
        public void pickLocalAudioFiles() {
            runOnUiThread(() -> {
                if (localAudioPickerLauncher != null) {
                    try {
                        localAudioPickerLauncher.launch(new String[]{"audio/*"});
                    } catch (Exception ignored) {
                    }
                }
            });
        }

        @JavascriptInterface
        public String getCachedOfflineUri(String trackId) {
            try {
                File f = getOfflineCacheFile(trackId);
                if (f.exists() && f.length() > 1024) {
                    return Uri.fromFile(f).toString();
                }
            } catch (Exception ignored) {
            }
            return "";
        }

        @JavascriptInterface
        public boolean beginOfflineCacheFile(String trackId) {
            try {
                File f = getOfflineCacheFile(trackId);
                if (f.exists()) f.delete();
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean appendOfflineCacheChunk(String trackId, String base64Chunk) {
            try {
                byte[] bytes = Base64.decode(base64Chunk, Base64.DEFAULT);
                File f = getOfflineCacheFile(trackId);
                try (FileOutputStream fos = new FileOutputStream(f, true)) {
                    fos.write(bytes);
                }
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public void clearOfflineAudioCache() {
            try {
                File dir = new File(getCacheDir(), "offline_audio");
                if (dir.exists() && dir.isDirectory()) {
                    File[] files = dir.listFiles();
                    if (files != null) {
                        for (File f : files) f.delete();
                    }
                }
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void setCanGoBack(boolean canGoBack) {
            runOnUiThread(() -> {
                if (backPressedCallback != null) {
                    backPressedCallback.setEnabled(true);
                }
            });
        }

        @JavascriptInterface
        public boolean hasNativeTts() {
            return true;
        }

        @JavascriptInterface
        public boolean hasNativeSpeechRecognizer() {
            return isHeadlessSpeechSupported();
        }

        @JavascriptInterface
        public boolean hasMicPermission() {
            return ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface
        public void requestMicPermission(boolean autoStartAfter, String langCode) {
            runOnUiThread(() -> {
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                    == PackageManager.PERMISSION_GRANTED) {
                    dispatchJs("if(typeof window.sandifyOnMicPermissionResult==='function'){window.sandifyOnMicPermissionResult(true,false);}");
                    if (autoStartAfter) startNativeSpeechInternal(langCode);
                } else {
                    pendingStartSttAfterPerm = autoStartAfter;
                    pendingSttLang = (langCode != null && !langCode.isEmpty()) ? langCode : "hi-IN";
                    ActivityCompat.requestPermissions(
                        MainActivity.this,
                        new String[]{Manifest.permission.RECORD_AUDIO},
                        REQ_RECORD_AUDIO
                    );
                }
            });
        }

        @JavascriptInterface
        public void openAppPermissionSettings() {
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                    intent.setData(Uri.parse("package:" + getPackageName()));
                    startActivity(intent);
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public void startNativeSpeechRecognizer(String langCode) {
            runOnUiThread(() -> startNativeSpeechInternal(langCode));
        }

        @JavascriptInterface
        public void stopNativeSpeechRecognizer() {
            runOnUiThread(MainActivity.this::teardownNativeSpeechRecognizer);
        }

        @JavascriptInterface
        public boolean hasBackgroundWakeWord() {
            return true;
        }

        @JavascriptInterface
        public boolean hasOfflineWakeWord() {
            return true;
        }

        @JavascriptInterface
        public boolean isBackgroundWakeWordRunning() {
            return SandifyWakeWordService.isServiceRunning();
        }

        @JavascriptInterface
        public void startBackgroundWakeWord() {
            runOnUiThread(() -> {
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                    == PackageManager.PERMISSION_GRANTED) {
                    startWakeWordServiceInternal();
                } else {
                    pendingStartWakeWordAfterPerm = true;
                    ActivityCompat.requestPermissions(
                        MainActivity.this,
                        new String[]{Manifest.permission.RECORD_AUDIO},
                        REQ_RECORD_AUDIO
                    );
                }
            });
        }

        @JavascriptInterface
        public void stopBackgroundWakeWord() {
            runOnUiThread(MainActivity.this::stopWakeWordServiceInternal);
        }

        @JavascriptInterface
        public void triggerBackgroundVoiceOnce() {
            runOnUiThread(() -> {
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                    == PackageManager.PERMISSION_GRANTED) {
                    triggerBackgroundVoiceOnceInternal();
                } else {
                    pendingStartWakeWordAfterPerm = true;
                    ActivityCompat.requestPermissions(
                        MainActivity.this,
                        new String[]{Manifest.permission.RECORD_AUDIO},
                        REQ_RECORD_AUDIO
                    );
                }
            });
        }

        @JavascriptInterface
        public boolean isBatteryOptimizationIgnored() {
            return isBatteryOptimizationIgnoredInternal();
        }

        @JavascriptInterface
        public void requestBatteryUnrestricted() {
            runOnUiThread(MainActivity.this::requestBatteryUnrestrictedInternal);
        }

        @JavascriptInterface
        public void speakNativeText(String text, String langCode) {
            speakNativeTextWithGender(text, langCode, "female");
        }

        @JavascriptInterface
        public void speakNativeTextWithGender(String text, String langCode, String voiceGender) {
            if (text == null || text.trim().isEmpty()) return;
            final String safeText = text.trim().length() > 320 ? text.trim().substring(0, 320) : text.trim();
            final String safeLang = (langCode != null && !langCode.trim().isEmpty()) ? langCode.trim() : "hi-IN";
            final String safeGender = (voiceGender != null && !voiceGender.trim().isEmpty()) ? voiceGender.trim().toLowerCase(Locale.US) : "female";
            runOnUiThread(() -> {
                try {
                    if (nativeTts == null) {
                        pendingTtsText = safeText;
                        pendingTtsLang = safeLang;
                        pendingTtsGender = safeGender;
                        nativeTts = new TextToSpeech(MainActivity.this, status -> {
                            if (status == TextToSpeech.SUCCESS && nativeTts != null) {
                                nativeTtsReady = true;
                                attachTtsProgressListener();
                                String toSpeak = pendingTtsText;
                                String langToUse = pendingTtsLang;
                                String genderToUse = pendingTtsGender;
                                pendingTtsText = "";
                                if (toSpeak != null && !toSpeak.isEmpty()) {
                                    applyTtsLocaleAndSpeak(toSpeak, langToUse, genderToUse);
                                }
                            }
                        });
                    } else if (nativeTtsReady) {
                        applyTtsLocaleAndSpeak(safeText, safeLang, safeGender);
                    } else {
                        pendingTtsText = safeText;
                        pendingTtsLang = safeLang;
                        pendingTtsGender = safeGender;
                    }
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public void stopNativeSpeech() {
            runOnUiThread(() -> {
                pendingTtsText = "";
                if (nativeTts != null) {
                    try { nativeTts.stop(); } catch (Exception ignored) {}
                }
            });
        }

        @JavascriptInterface
        public boolean hasNativeVoiceSearch() {
            // v7.0.0: External Google Voice Typing popup is permanently disabled.
            return false;
        }

        @JavascriptInterface
        public void startNativeVoiceSearch(String langCode, String promptText) {
            // v7.0.0 Fail-safe: Even if an older cached page calls this, NEVER open Google Voice Typing!
            // Route strictly to headless in-app SpeechRecognizer.
            final String safeLang = (langCode != null && !langCode.trim().isEmpty()) ? langCode.trim() : "hi-IN";
            requestMicPermission(true, safeLang);
        }

        @JavascriptInterface
        public void openNotificationSettings() {
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent();
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        intent.setAction(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                        intent.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
                    } else {
                        intent.setAction(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                        intent.setData(Uri.parse("package:" + getPackageName()));
                    }
                    startActivity(intent);
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public void playNativeQueue(String queueJson, int startIndex, String repeatMode, boolean shuffle) {
            playNativeQueueAt(queueJson, startIndex, repeatMode, shuffle, 0L);
        }

        @JavascriptInterface
        public void playNativeQueueAt(String queueJson, int startIndex, String repeatMode, boolean shuffle, long startPositionMs) {
            if (queueJson == null || queueJson.isEmpty()) return;
            runOnUiThread(() -> {
                requestNotificationPermissionIfNeeded();
                playNativeQueueWithRetry(queueJson, startIndex, repeatMode, shuffle, Math.max(0L, startPositionMs), 0);
            });
        }

        @JavascriptInterface
        public void appendNativeQueue(String queueJson) {
            if (queueJson == null || queueJson.isEmpty()) return;
            runOnUiThread(() -> appendNativeQueueWithRetry(queueJson, 0));
        }

        @JavascriptInterface
        public void setNativeEqGains(String gainsJson) {
            if (gainsJson == null || gainsJson.isEmpty()) return;
            runOnUiThread(() -> {
                try {
                    JSONArray arr = new JSONArray(gainsJson);
                    int[] gains = new int[5];
                    for (int i = 0; i < 5; i++) {
                        int v = (i < arr.length()) ? arr.optInt(i, 0) : 0;
                        gains[i] = Math.max(-12, Math.min(12, v));
                    }
                    Intent fxIntent = new Intent(SandifyPlaybackService.ACTION_AUDIO_FX);
                    fxIntent.setPackage(getPackageName());
                    fxIntent.putExtra(SandifyPlaybackService.EXTRA_EQ_GAINS, gains);
                    sendBroadcast(fxIntent);
                } catch (Exception ignored) {
                }
            });
        }

        @JavascriptInterface
        public void playNativeTrack(String streamUrl, String title, String artist, String artworkUrl) {
            if (!isAllowedNativeAudioUri(streamUrl)) return;
            try {
                JSONArray arr = new JSONArray();
                JSONObject obj = new JSONObject();
                obj.put("id", title != null ? title : "track");
                obj.put("url", streamUrl);
                obj.put("title", title != null ? title : "Sandify");
                obj.put("artist", artist != null ? artist : "Sandify Artist");
                obj.put("cover", artworkUrl != null ? artworkUrl : "");
                arr.put(obj);
                playNativeQueue(arr.toString(), 0, "off", false);
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void setNativeAudioFx(int volumePct, boolean bassEnabled) {
            runOnUiThread(() -> {
                // Phase 2 Audio Safety: safe modest gain cap (max 300 mB = +3 dB at 150%, zero gain at <=100%)
                int clampedPct = Math.max(0, Math.min(150, volumePct));
                int gainMb = clampedPct > 100 ? Math.min(300, (clampedPct - 100) * 6) : 0;
                try {
                    getSharedPreferences("sandify_audio_fx_v693", Context.MODE_PRIVATE)
                        .edit()
                        .putInt("gain_mb", gainMb)
                        .putBoolean("bass_enabled", bassEnabled)
                        .apply();
                } catch (Exception ignored) {}
                if (mediaController != null) {
                    float linearVol = Math.max(0.0f, Math.min(1.0f, clampedPct / 100.0f));
                    mediaController.setVolume(linearVol);
                }
                Intent fxIntent = new Intent(SandifyPlaybackService.ACTION_AUDIO_FX);
                fxIntent.setPackage(getPackageName());
                fxIntent.putExtra(SandifyPlaybackService.EXTRA_GAIN_MB, gainMb);
                fxIntent.putExtra(SandifyPlaybackService.EXTRA_BASS_ENABLED, bassEnabled);
                sendBroadcast(fxIntent);
            });
        }

        @JavascriptInterface
        public void setNativeRepeatShuffle(String repeatMode, boolean shuffle) {
            runOnUiThread(() -> {
                if (mediaController != null) {
                    mediaController.setRepeatMode(mapRepeatMode(repeatMode));
                    mediaController.setShuffleModeEnabled(shuffle);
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
                obj.put("mediaId", getCurrentMediaId(ctrl));
            } catch (Exception ignored) {
            }
            return obj.toString();
        }

        @JavascriptInterface
        public void minimizeApp() {
            runOnUiThread(() -> moveTaskToBack(true));
        }

        @JavascriptInterface
        public void exitApp() {
            runOnUiThread(() -> {
                if (mediaController != null && mediaController.isPlaying()) {
                    moveTaskToBack(true);
                    return;
                }
                finish();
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
                obj.put("versionName", pInfo.versionName != null ? pInfo.versionName : "7.0.0");
                obj.put("versionCode", vCode);
                obj.put("sdkInt", Build.VERSION.SDK_INT);
                obj.put("online", isCurrentlyOnline());
                obj.put("media3", true);
                obj.put("selfUpdater", true);
                obj.put("nativeVoice", true);
                obj.put("nativeStt", SpeechRecognizer.isRecognitionAvailable(MainActivity.this));
                obj.put("nativeTts", true);
                obj.put("micPermission", ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED);
                obj.put("nativeEq", true);
                obj.put("appendQueue", true);
                obj.put("backgroundWakeWord", true);
                obj.put("batteryUnrestricted", isBatteryOptimizationIgnoredInternal());
            } catch (Exception ignored) {
            }
            return obj.toString();
        }
    }
}
