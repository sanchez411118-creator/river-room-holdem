package com.riverroom.holdem;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.view.WindowInsets;
import android.window.OnBackInvokedDispatcher;
import android.widget.FrameLayout;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

public final class MainActivity extends Activity {
    private static final String ASSET_HOST = "appassets.androidplatform.net";
    private static final String ENTRY = "https://" + ASSET_HOST + "/table/index.html";
    private static final String HOSTED_GAME = "river-room-holdem.cubicbride.chatgpt.site";
    private static final String WEB_GAME = "https://" + HOSTED_GAME + "/invite";
    private static final Pattern ROOM_CODE = Pattern.compile("[2-9A-HJ-NP-Z]{8}");
    private static final Pattern TABLE_ART = Pattern.compile("/table/art/[a-z][a-z0-9-]{0,31}\\.(svg|webp)");
    private static final String POLICY = "default-src 'none'; script-src 'self'; "
        + "style-src 'self'; img-src 'self' data:; "
        + "connect-src https://river-room-holdem.cubicbride.chatgpt.site https://deckofcardsapi.com https://0.peerjs.com wss://0.peerjs.com; "
        + "base-uri 'self'; form-action 'self'";
    private WebView game;
    private final Set<String> officialPortraits = new HashSet<>();

    @Override
    @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                getAssets().open("table/original-portraits.txt"), StandardCharsets.UTF_8))) {
            for (String url; (url = reader.readLine()) != null;) officialPortraits.add(url);
        } catch (IOException ignored) {
            // Offline portraits still work if native link metadata is unavailable.
        }
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.window_background));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) applySystemInsets(root);

        game = new WebView(this);
        game.setBackgroundColor(getColor(R.color.window_background));
        WebSettings settings = game.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        game.setWebViewClient(new LocalGameClient());
        game.addJavascriptInterface(new RoomSharing(), "RiverRoomAndroid");
        root.addView(game, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::backOrExit);
        }
        game.loadUrl(entryFrom(getIntent()));
    }

    private String entryFrom(Intent intent) {
        Uri link = intent == null ? null : intent.getData();
        if (link == null || !Intent.ACTION_VIEW.equals(intent.getAction()) || !"https".equals(link.getScheme())
                || !HOSTED_GAME.equals(link.getHost()) || !"/invite".equals(link.getPath())) return ENTRY;
        String code = link.getQueryParameter("room");
        return code != null && ROOM_CODE.matcher(code).matches() ? ENTRY + "?room=" + code : ENTRY;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String destination = entryFrom(intent);
        if (!ENTRY.equals(destination) && !destination.equals(game.getUrl())) game.loadUrl(destination);
    }

    private void applySystemInsets(FrameLayout root) {
        getWindow().setDecorFitsSystemWindows(false);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            int included = WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout()
                | WindowInsets.Type.ime();
            Insets area = insets.getInsets(included);
            view.setPadding(area.left, area.top, area.right, area.bottom);
            return WindowInsets.CONSUMED;
        });
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        backOrExit();
    }

    @SuppressWarnings("deprecation")
    private void backOrExit() {
        if (game == null) {
            super.onBackPressed();
            return;
        }
        game.evaluateJavascript(
            "(function(){var dialog=document.querySelector('dialog[open]');"
                + "if(!dialog)return false;dialog.close();return true;})()",
            dismissed -> {
                if (!"true".equals(dismissed)) finish();
            });
    }

    @Override
    protected void onDestroy() {
        if (game != null) {
            game.removeJavascriptInterface("RiverRoomAndroid");
            if (game.getParent() instanceof FrameLayout) {
                ((FrameLayout) game.getParent()).removeView(game);
            }
            game.destroy();
            game = null;
        }
        super.onDestroy();
    }

    private final class RoomSharing {
        @JavascriptInterface
        public void shareRoom(String code) {
            share(WEB_GAME, code);
        }

        @JavascriptInterface
        public void sharePeerRoom(String code) {
            share("https://sanchez411118-creator.github.io/river-room-holdem/", code);
        }

        private void share(String gameUrl, String code) {
            if (code == null || !ROOM_CODE.matcher(code).matches()) return;
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed()) return;
                String invite = Uri.parse(gameUrl).buildUpon().appendQueryParameter("room", code).build().toString();
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_TEXT, invite);
                startActivity(Intent.createChooser(send, getString(R.string.share_invite)));
            });
        }
    }

    private final class LocalGameClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (!request.isForMainFrame()) return false;
            Uri url = request.getUrl();
            if (("https://" + ASSET_HOST + "/table/art/CREDITS.txt").equals(url.toString())) {
                showArtCredits();
                return true;
            }
            if (request.hasGesture() && (officialPortraits.contains(url.toString())
                || "https://game-icons.net/".equals(url.toString())
                || "https://creativecommons.org/licenses/by/3.0/".equals(url.toString()))) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                } catch (ActivityNotFoundException ignored) {
                    showArtCredits();
                }
                return true;
            }
            return !isGamePage(url);
        }

        private void showArtCredits() {
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                    getAssets().open("table/art/CREDITS.txt"), StandardCharsets.UTF_8))) {
                StringBuilder text = new StringBuilder();
                String line;
                while ((line = reader.readLine()) != null) text.append(line).append('\n');
                new AlertDialog.Builder(MainActivity.this).setTitle("美术素材来源")
                    .setMessage(text.toString().trim()).setPositiveButton(android.R.string.ok, null).show();
            } catch (IOException ignored) {
                // This file ships in the APK and is checked before the release is signed.
            }
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if (!ASSET_HOST.equals(url.getHost())) return null;
            if (!"https".equals(url.getScheme()) || !"GET".equals(request.getMethod())) return missing();
            String file;
            String contentType;
            String path = url.getPath();
            if ("/table/".equals(path) || "/table/index.html".equals(path)) {
                file = "index.html";
                contentType = "text/html";
            } else if ("/table/room.css".equals(path) || "/table/motion.css".equals(path)
                || "/table/skins.css".equals(path) || "/table/journal.css".equals(path)) {
                file = path.substring("/table/".length());
                contentType = "text/css";
            } else if (path != null && TABLE_ART.matcher(path).matches()) {
                file = path.substring("/table/".length());
                contentType = path.endsWith(".webp") ? "image/webp" : "image/svg+xml";
            } else if ("/table/art/CREDITS.txt".equals(path)) {
                file = "art/CREDITS.txt";
                contentType = "text/plain";
            } else if ("/table/game.js".equals(path)) {
                file = "game.js";
                contentType = "text/javascript";
            } else if ("/table/peerjs.min.js".equals(path)) {
                file = "peerjs.min.js";
                contentType = "text/javascript";
            } else {
                return missing();
            }
            try {
                Map<String, String> headers = new HashMap<>();
                headers.put("Content-Security-Policy", POLICY);
                headers.put("Cache-Control", "no-store");
                headers.put("X-Content-Type-Options", "nosniff");
                return new WebResourceResponse(contentType, "image/webp".equals(contentType) ? null : "UTF-8", 200, "OK", headers,
                    getAssets().open("table/" + file));
            } catch (IOException ignored) {
                return missing();
            }
        }

        private boolean isGamePage(Uri url) {
            String path = url.getPath();
            return "https".equals(url.getScheme()) && ASSET_HOST.equals(url.getHost())
                && ("/table/".equals(path) || "/table/index.html".equals(path));
        }

        private WebResourceResponse missing() {
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found",
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
        }
    }
}
