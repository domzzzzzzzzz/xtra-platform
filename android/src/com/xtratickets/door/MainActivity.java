package com.xtratickets.door;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.nfc.tech.IsoDep;
import android.nfc.tech.NfcA;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.IOException;
import org.json.JSONObject;

/**
 * XTRA Door: the Door screen of the website, plus the one thing a browser cannot do, which is
 * reading tickets out of another phone's Google Wallet. All the door rules stay on the server.
 */
public class MainActivity extends Activity implements NfcAdapter.ReaderCallback {
  private static final String TAG = "XtraDoor";
  private static final int CAMERA = 1;
  /** What the server takes for "a phone, but no ticket". */
  private static final String BARE_PHONE = "08000000";

  private WebView web;
  private NfcAdapter nfc;
  private PermissionRequest cameraAsk;
  private volatile SmartTap reader;

  @SuppressLint("SetJavaScriptEnabled")
  @Override
  protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    nfc = NfcAdapter.getDefaultAdapter(this);
    web = new WebView(this);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    web.addJavascriptInterface(new Bridge(), "XtraReader");
    web.setWebViewClient(new Pages());
    web.setWebChromeClient(new Camera());
    setContentView(web);
    if (saved == null || web.restoreState(saved) == null) web.loadUrl(home());
  }

  private String home() {
    return getString(R.string.site) + "/";
  }

  private boolean ours(Uri u) {
    Uri site = Uri.parse(home());
    return site.getScheme().equals(u.getScheme()) && u.getAuthority() != null && u.getAuthority().equals(site.getAuthority());
  }

  @Override
  protected void onSaveInstanceState(Bundle out) {
    super.onSaveInstanceState(out);
    web.saveState(out);
  }

  @Override
  protected void onResume() {
    super.onResume();
    web.onResume();
    if (nfc != null) {
      Bundle extra = new Bundle();
      // The default check for "is it still there" every 125 ms can cut a wallet off in the middle.
      extra.putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, 1000);
      nfc.enableReaderMode(this, this,
          NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_NFC_B | NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK, extra);
    }
    js("window.xtraNfcState&&xtraNfcState()");
  }

  @Override
  protected void onPause() {
    if (nfc != null) nfc.disableReaderMode(this);
    web.onPause();
    super.onPause();
  }

  @Override
  protected void onDestroy() {
    web.destroy();
    super.onDestroy();
  }

  @Override
  public void onBackPressed() {
    web.evaluateJavascript("!!(window.xtraBack&&xtraBack())", new ValueCallback<String>() {
      @Override
      public void onReceiveValue(String handled) {
        if (!"true".equals(handled)) moveTaskToBack(true);
      }
    });
  }

  /* ---------- NFC: called on its own thread ---------- */

  @Override
  public void onTagDiscovered(Tag tag) {
    final IsoDep card = IsoDep.get(tag);
    if (card != null) {
      try {
        card.connect();
        card.setTimeout(3000);
        SmartTap.Link link = new SmartTap.Link() {
          @Override
          public byte[] send(byte[] command) throws IOException {
            return card.transceive(command);
          }
        };
        SmartTap r = reader;
        if (r == null) {
          if (SmartTap.isWallet(link)) {
            tell("setup", null);
            return;
          }
        } else {
          SmartTap.Result got = r.read(link);
          switch (got.found) {
            case TICKET: tell("read", got.value); return;
            case NO_TICKET: tell("read", BARE_PHONE); return;
            case GUEST_MUST_ACT: tell("unlock", null); return;
            case REFUSED: tell("refused", null); return;
            default: break;
          }
        }
      } catch (Exception e) {
        // Never log what was read.
        Log.w(TAG, "Tap failed: " + e.getClass().getSimpleName() + " " + e.getMessage());
        tell("again", null);
        return;
      } finally {
        try {
          card.close();
        } catch (IOException ignored) {
          // Already gone.
        }
      }
    }
    // Cards and wristbands: the chip's serial number. Type B chips make a new one for every tap.
    if (NfcA.get(tag) != null) tell("read", Bytes.hex(tag.getId()));
  }

  private void tell(String what, String value) {
    js("window.xtraTap&&xtraTap(" + JSONObject.quote(what) + "," + (value == null ? "null" : JSONObject.quote(value)) + ")");
  }

  private void js(final String code) {
    runOnUiThread(new Runnable() {
      @Override
      public void run() {
        if (!isDestroyed() && web.getUrl() != null && ours(Uri.parse(web.getUrl()))) web.evaluateJavascript(code, null);
      }
    });
  }

  /** What the website can ask of the app. It never gives the reader key back. */
  private final class Bridge {
    @JavascriptInterface
    public boolean setReader(String collectorId, int keyVersion, String key) {
      try {
        reader = new SmartTap(Long.parseLong(collectorId), keyVersion, Base64.decode(key, Base64.DEFAULT));
        return true;
      } catch (Exception e) {
        Log.w(TAG, "Bad reader key: " + e.getClass().getSimpleName());
        return false;
      }
    }

    @JavascriptInterface
    public void clearReader() {
      reader = null;
    }

    /** on, off (in the phone's settings) or none (no NFC in this phone). */
    @JavascriptInterface
    public String nfc() {
      return nfc == null ? "none" : nfc.isEnabled() ? "on" : "off";
    }

    @JavascriptInterface
    public void nfcSettings() {
      startActivity(new Intent(Settings.ACTION_NFC_SETTINGS));
    }
  }

  /* ---------- the website ---------- */

  private final class Pages extends WebViewClient {
    /** Overrides the Android 7 method, which the platform jar used to compile (6) does not know yet. */
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
      return elsewhere(request.getUrl());
    }

    @Override
    public void onPageStarted(WebView view, String url, Bitmap icon) {
      if (!ours(Uri.parse(url)) && !url.startsWith("data:") && !url.startsWith("about:")) {
        view.stopLoading();
        elsewhere(Uri.parse(url));
      }
    }

    @Override
    public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
      if (!request.isForMainFrame()) return;
      view.loadDataWithBaseURL(home(), "<meta name=viewport content='width=device-width'><body style='font:18px sans-serif;display:grid;"
          + "place-content:center;height:90vh;text-align:center;gap:16px'><b>No internet</b><span>Check the connection, then try again.</span>"
          + "<a href='" + home() + "' style='background:#111;color:#fff;padding:16px;border-radius:12px;text-decoration:none'>Try again</a>",
          "text/html", "utf-8", null);
    }

    /** Links to other sites and apps (maps, WhatsApp, phone calls) open outside. */
    private boolean elsewhere(Uri u) {
      if (ours(u)) return false;
      String scheme = u.getScheme();
      if ("https".equals(scheme) || "http".equals(scheme) || "tel".equals(scheme) || "mailto".equals(scheme)) {
        try {
          startActivity(new Intent(Intent.ACTION_VIEW, u));
        } catch (RuntimeException e) {
          Log.w(TAG, "Nothing opens " + scheme);
        }
      }
      return true;
    }
  }

  private final class Camera extends WebChromeClient {
    @Override
    public void onPermissionRequest(PermissionRequest request) {
      boolean camera = false;
      for (String r : request.getResources()) camera |= PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r);
      if (!camera || !ours(request.getOrigin())) {
        request.deny();
        return;
      }
      if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) allow(request);
      else {
        cameraAsk = request;
        requestPermissions(new String[] {Manifest.permission.CAMERA}, CAMERA);
      }
    }
  }

  private static void allow(PermissionRequest request) {
    request.grant(new String[] {PermissionRequest.RESOURCE_VIDEO_CAPTURE});
  }

  @Override
  public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
    PermissionRequest ask = cameraAsk;
    cameraAsk = null;
    if (code != CAMERA || ask == null) return;
    if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED) allow(ask);
    else ask.deny();
  }
}
