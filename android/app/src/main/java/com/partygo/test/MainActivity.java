package com.partygo.test;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import java.util.Arrays;

public class MainActivity extends Activity {
    private static final String HOME = "https://mobilya-pazari-v2.onrender.com/";
    private static final String HOST = "mobilya-pazari-v2.onrender.com";
    private static final int MICROPHONE_REQUEST = 1;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private WebView web;
    private PermissionRequest pendingMic;
    private boolean visible;
    private boolean audioServiceRunning;
    private boolean serviceWithMic;

    private final Runnable monitor = new Runnable() {
        @Override public void run() {
            if (!visible) return;
            if (trusted(Uri.parse(web.getUrl() == null ? "" : web.getUrl()))) {
                web.evaluateJavascript("Boolean(document.body?.classList.contains('in-room'))", result -> {
                    if (visible) updateAudioService("true".equals(result));
                });
            }
            handler.postDelayed(this, 300);
        }
    };

    private static boolean trusted(Uri uri) {
        return "https".equals(uri.getScheme()) && HOST.equals(uri.getHost())
                && (uri.getPort() == -1 || uri.getPort() == 443);
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        setContentView(web);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!request.isForMainFrame() || trusted(uri)) return false;
                if ("https".equals(uri.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
                    catch (android.content.ActivityNotFoundException ignored) {}
                }
                return true;
            }

            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                if (pendingMic != null) {
                    pendingMic.deny();
                    pendingMic = null;
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                if (!visible || !trusted(request.getOrigin()) || pendingMic != null
                        || !Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                    request.deny();
                    return;
                }
                if (micAllowed()) request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                else {
                    pendingMic = request;
                    requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MICROPHONE_REQUEST);
                }
            }

            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pendingMic == request) pendingMic = null;
            }
        });
        web.loadUrl(HOME);
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 2);
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != MICROPHONE_REQUEST || pendingMic == null) return;
        PermissionRequest request = pendingMic;
        pendingMic = null;
        if (micAllowed()) request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        else request.deny();
    }

    private boolean micAllowed() {
        return checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    private void updateAudioService(boolean inRoom) {
        Intent service = new Intent(this, RoomAudioService.class);
        if (!inRoom) {
            if (audioServiceRunning) stopService(service);
            audioServiceRunning = false;
            return;
        }
        boolean mic = micAllowed();
        if (audioServiceRunning && serviceWithMic == mic) return;
        try {
            startForegroundService(service);
            audioServiceRunning = true;
            serviceWithMic = mic;
        } catch (IllegalStateException | SecurityException error) {
            Toast.makeText(this, "Arka plan ses servisi başlatılamadı.", Toast.LENGTH_SHORT).show();
        }
    }

    @Override protected void onStart() {
        super.onStart();
        visible = true;
        handler.post(monitor);
    }

    @Override protected void onStop() {
        visible = false;
        handler.removeCallbacks(monitor);
        super.onStop();
    }

    @Override protected void onDestroy() {
        handler.removeCallbacks(monitor);
        updateAudioService(false);
        web.destroy();
        super.onDestroy();
    }
}
