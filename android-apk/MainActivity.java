package com.sandify.music;

import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private boolean sandifyBridgeAttached = false;

    private void attachSandifyBridgeIfNeeded() {
        if (sandifyBridgeAttached) return;
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.addJavascriptInterface(new SandifyAndroidBridge(), "SandifyAndroid");
            sandifyBridgeAttached = true;
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        attachSandifyBridgeIfNeeded();

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (getBridge() != null && getBridge().getWebView() != null) {
                    WebView webView = getBridge().getWebView();
                    webView.post(() -> webView.evaluateJavascript(
                        "(function(){ if(typeof window.sandifyHandleBack==='function'){ window.sandifyHandleBack(); } })();",
                        null
                    ));
                }
            }
        });
    }

    @Override
    public void onStart() {
        super.onStart();
        attachSandifyBridgeIfNeeded();
    }

    public class SandifyAndroidBridge {
        @JavascriptInterface
        public void exitApp() {
            runOnUiThread(() -> finishAffinity());
        }
    }
}
