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
import android.provider.OpenableColumns;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.BufferedInputStream;
import java.io.FileInputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import android.util.Base64;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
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
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final int REQ_POST_NOTIFICATIONS = 4091;
    private static final String SITE_ORIGIN = "https://sandify-sandip2312.pages.dev";

    private boolean sandifyBridgeAttached = false;
    private boolean receiversRegistered = false;
    private ConnectivityManager.NetworkCallback networkCallback = null;
    private OnBackPressedCallback backPressedCallback = null;
    private ActivityResultLauncher<String[]> localAudioPickerLauncher = null;

    private ListenableFuture<MediaController> controllerFuture = null;
    private MediaController mediaController = null;
    private final Handler progressHandler = new Handler(Looper.getMainLooper());
    private boolean progressTickerRunning = false;
    private byte[] fallbackIconArtworkBytes = null;
    private boolean pendingOpenPlayerOnResume = false;
    private File pendingApkInstallFile = null;
    private volatile boolean apkDownloadInProgress = false;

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

    private void playNativeQueueWithRetry(String queueJson, int startIndex, String repeatMode, boolean shuffle, int attempt) {
        connectMediaController();
        MediaController ctrl = mediaController;
        if (ctrl == null) {
            if (attempt < 12) {
                progressHandler.postDelayed(
                    () -> playNativeQueueWithRetry(queueJson, startIndex, repeatMode, shuffle, attempt + 1),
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
            ctrl.setRepeatMode(mapRepeatMode(repeatMode));
            ctrl.setShuffleModeEnabled(shuffle);
            ctrl.setMediaItems(items, safeIdx, 0L);
            ctrl.prepare();
            ctrl.play();
        } catch (Exception e) {
            dispatchNativePlayerEvent("error", 0L, 0L, false, e.getMessage(), "");
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureDarkSystemBars();
        requestNotificationPermissionIfNeeded();

        localAudioPickerLauncher = registerForActivityResult(
            new ActivityResultContracts.OpenMultipleDocuments(),
            this::handlePickedLocalAudioUris
        );

        configureWebViewAndBridgeIfNeeded();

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
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && intent.getBooleanExtra(SandifyPlaybackService.EXTRA_OPEN_PLAYER, false)) {
            pendingOpenPlayerOnResume = true;
            dispatchJs("if(typeof window.sandifyOpenPlayerFromNotification==='function'){window.sandifyOpenPlayerFromNotification();}");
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
    }

    @Override
    public void onStop() {
        super.onStop();
        unregisterNetworkObserver();
        // Disconnect only Activity UI handle — SandifyPlaybackService keeps playing & showing notification!
        disconnectMediaControllerOnly();
        if (receiversRegistered) {
            try { unregisterReceiver(becomingNoisyReceiver); } catch (Exception ignored) {}
            try { unregisterReceiver(remoteControlReceiver); } catch (Exception ignored) {}
            receiversRegistered = false;
        }
    }

    private File getOfflineCacheFile(String trackId) {
        String safe = (trackId == null ? "track" : trackId).replaceAll("[^a-zA-Z0-9_-]", "_");
        if (safe.length() > 64) safe = safe.substring(0, 64);
        File dir = new File(getCacheDir(), "offline_audio");
        if (!dir.exists()) dir.mkdirs();
        return new File(dir, safe + ".mp4");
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
                        if (!"https".equalsIgnoreCase(url.getProtocol())) {
                            throw new SecurityException("Only HTTPS downloads are permitted.");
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
        public void playNativeQueue(String queueJson, int startIndex, String repeatMode, boolean shuffle) {
            if (queueJson == null || queueJson.isEmpty()) return;
            runOnUiThread(() -> {
                requestNotificationPermissionIfNeeded();
                playNativeQueueWithRetry(queueJson, startIndex, repeatMode, shuffle, 0);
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
                int gainMb = volumePct > 100 ? Math.min(1800, (volumePct - 100) * 7) : 0;
                if (mediaController != null) {
                    float linearVol = Math.max(0.0f, Math.min(1.0f, volumePct / 100.0f));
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
                obj.put("versionName", pInfo.versionName != null ? pInfo.versionName : "6.0.0");
                obj.put("versionCode", vCode);
                obj.put("sdkInt", Build.VERSION.SDK_INT);
                obj.put("online", isCurrentlyOnline());
                obj.put("media3", true);
                obj.put("selfUpdater", true);
            } catch (Exception ignored) {
            }
            return obj.toString();
        }
    }
}
