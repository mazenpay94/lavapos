package autos.lavatools.pos;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.util.Base64;
import android.util.Log;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.BigInteger;
import java.security.SecureRandom;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** نقطة البيع على الهاتف: واجهة البرنامج نفسها، والكود والبيانات كلها داخل الهاتف وتعمل بلا إنترنت. */
public class MainActivity extends Activity {
    private static final int PICK = 1, SAVE = 2, MIN_WEBVIEW = 85;
    FrameLayout root; private WebView ui; private Engine engine; private String home; private boolean shown;
    private ValueCallback<Uri[]> pick; private File pendingSave; private WebView printing;
    private android.content.SharedPreferences pref; private String far; // far = عنوان الجهاز الرئيسي إن كان هذا الجهاز فرعياً

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        root = new FrameLayout(this); root.setBackgroundColor(Color.WHITE); setContentView(root);
        try {
            Matcher m = Pattern.compile("Chrome/(\\d+)").matcher(WebSettings.getDefaultUserAgent(this));
            if (m.find() && Integer.parseInt(m.group(1)) < MIN_WEBVIEW) { oldWebView(); return; }
            pref = getSharedPreferences("pos", MODE_PRIVATE); if (pref.getString("main_ip", null) != null) { openFar(); return; }
            engine = new Engine(this); String key = new BigInteger(130, new SecureRandom()).toString(32);
            engine.server = new Server(engine, key, 18686); home = "http://127.0.0.1:" + engine.server.port + "/";
            CookieManager.getInstance().setCookie(home, "lk=" + key + "; Path=/; HttpOnly; SameSite=Lax", ok -> runOnUiThread(() -> { engine.start(); makeUi(); ui.loadUrl(home); if (pref.getBoolean("share", false)) share(true); }));
        } catch (Throwable e) { Log.e("pos", "start", e); fail(String.valueOf(e.getMessage())); }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void makeUi() {
        ui = new WebView(this); WebSettings s = ui.getSettings();
        s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setTextZoom(100); s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setSupportMultipleWindows(false);
        ui.addJavascriptInterface(new App(), "APP");
        ui.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (r.getUrl().toString().startsWith(home)) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (Exception ignored) { } return true;
            }
            @Override public void onPageFinished(WebView v, String u) { if (far != null) v.evaluateJavascript(phoneJs(), null); } // نسخة الحاسبة لا تحمل ملف الطباعة
            @Override public void onReceivedError(WebView v, WebResourceRequest r, android.webkit.WebResourceError e) { if (far != null && r.isForMainFrame()) lost(); }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { if (v == ui) { if (far != null) recreate(); else revive(); } return true; }
        });
        ui.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (pick != null) pick.onReceiveValue(null); pick = cb;
                try { startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), PICK); } catch (Exception e) { pick = null; return false; } return true;
            }
        });
        root.addView(ui, new FrameLayout.LayoutParams(-1, -1));
    }

    // ===== الجهاز الرئيسي =====
    private String share(boolean on) {
        try {
            engine.server.share(on); pref.edit().putBoolean("share", on).apply(); Intent k = new Intent(this, Keep.class);
            runOnUiThread(() -> {
                if (on) { if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != 0) requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 9); try { startForegroundService(k); } catch (Exception e) { Log.e("pos", "keep", e); } getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); }
                else { stopService(k); getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); }
            });
            return "";
        } catch (Exception e) { Log.e("pos", "share", e); return "تعذّر التشغيل، أغلق البرنامج وافتحه ثم أعد المحاولة"; }
    }

    // ===== الجهاز الفرعي: يبحث عن الرئيسي على نفس الواي فاي، وكل البيانات عند الرئيسي =====
    private void find() {
        android.app.AlertDialog w = new android.app.AlertDialog.Builder(this).setMessage("جارِ البحث عن الجهاز الرئيسي…").setCancelable(false).show();
        new Thread(() -> {
            Map<String, String> m = Lan.scan(Lan.mine(), Server.LAN_PORT);
            runOnUiThread(() -> {
                if (isFinishing()) return; w.dismiss(); String[] ip = m.keySet().toArray(new String[0]);
                if (ip.length == 0) { new android.app.AlertDialog.Builder(this).setTitle("لم نجد الجهاز الرئيسي").setMessage("1. افتح البرنامج في الجهاز الرئيسي.\n2. من «الإعدادات ← النظام والتحديث» فعّل «هذا هو الجهاز الرئيسي».\n3. صِل الجهازين بنفس الواي فاي.").setPositiveButton("أعد البحث", (d, x) -> find()).setNegativeButton("إلغاء", null).show(); return; }
                new android.app.AlertDialog.Builder(this).setTitle("اختر الجهاز الرئيسي").setItems(m.values().toArray(new String[0]), (d, i) -> { pref.edit().putString("main_ip", ip[i]).putString("main_name", m.get(ip[i])).apply(); recreate(); }).setNegativeButton("إلغاء", null).show();
            });
        }).start();
    }
    private void openFar() {
        message("جارِ الاتصال بالجهاز الرئيسي…"); String ip = pref.getString("main_ip", ""), name = pref.getString("main_name", "");
        new Thread(() -> {
            String at = name.equals(Lan.shop(ip, Server.LAN_PORT)) ? ip : null; // تغيّر عنوانه؟ يُبحث عنه باسم المحل
            if (at == null) for (Map.Entry<String, String> e : Lan.scan(Lan.mine(), Server.LAN_PORT).entrySet()) if (e.getValue().equals(name)) at = e.getKey();
            String ok = at; runOnUiThread(() -> { if (isFinishing()) return; root.removeAllViews(); if (ok == null) { lost(); return; } pref.edit().putString("main_ip", ok).apply(); far = home = "http://" + ok + ":" + Server.LAN_PORT + "/"; makeUi(); ui.loadUrl(home); });
        }).start();
    }
    private void lost() {
        if (ui != null) { root.removeView(ui); WebView u = ui; ui = null; root.post(u::destroy); } root.removeAllViews();
        message("الجهاز الرئيسي غير متصل.\n\nتأكد أن البرنامج مفتوح فيه، وأن الجهازين على نفس الواي فاي.\n\nاضغط هنا لإعادة المحاولة، واضغط مطولاً لفك الربط.");
        android.view.View v = root.getChildAt(0); ((TextView) v).setTextIsSelectable(false); v.setOnClickListener(x -> recreate()); v.setOnLongClickListener(x -> { unlink(); return true; });
    }
    private void unlink() { new android.app.AlertDialog.Builder(this).setMessage("فك ربط هذا الجهاز؟ البيانات تبقى كلها عند الجهاز الرئيسي، ويصير هذا الجهاز مستقلاً ببياناته.").setPositiveButton("فك الربط", (d, i) -> { pref.edit().remove("main_ip").remove("main_name").apply(); recreate(); }).setNegativeButton("إلغاء", null).show(); }
    private String phoneJs() { try (InputStream in = getAssets().open("public/phone.js")) { java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream(); Files.pipe(in, b); return new String(b.toByteArray(), "UTF-8"); } catch (Exception e) { return ""; } }

    void engineReady() { shown = true; }

    /** أندرويد أغلق المتصفح (ذاكرة قليلة): يُفتح من جديد على نفس البيانات. */
    void revive() {
        if (isFinishing()) return; engine.ready = false;
        if (ui != null) { root.removeView(ui); ui.destroy(); ui = null; }
        root.post(() -> { if (ui != null) return; engine.start(); makeUi(); ui.loadUrl(home); });
    }

    void fail(String m) { if (shown) toast("حدث خطأ، أغلق البرنامج وافتحه"); else message("تعذّر فتح البرنامج.\n\nصوّر هذه الشاشة وأرسلها إلينا، ولا تحذف التطبيق حتى لا تضيع بياناتك.\n\n" + m); }
    private void message(String t) {
        TextView v = new TextView(this); v.setText(t); v.setTextSize(18); v.setTextColor(Color.BLACK); v.setGravity(Gravity.CENTER); v.setPadding(48, 48, 48, 48); v.setBackgroundColor(Color.WHITE); v.setTextIsSelectable(true);
        root.addView(v, new FrameLayout.LayoutParams(-1, -1));
    }
    private void oldWebView() {
        message("هاتفك يحتاج تحديث «Android System WebView» من متجر Play حتى يعمل البرنامج.\n\nاضغط هنا لفتح المتجر، وبعد التحديث افتح البرنامج من جديد.");
        root.getChildAt(0).setOnClickListener(v -> { try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.webview"))); } catch (Exception e) { toast("متجر Play غير موجود"); } });
    }
    void toast(String t) { runOnUiThread(() -> Toast.makeText(this, t, Toast.LENGTH_LONG).show()); }

    /** جسر الواجهة: طباعة وحفظ ملف فقط. */
    final class App {
        private final Map<Integer, FileOutputStream> open = new HashMap<>(); private final Map<Integer, File> file = new HashMap<>(); private int seq;
        @JavascriptInterface public String lan() throws Exception { return new org.json.JSONObject().put("far", far != null).put("on", engine != null && engine.server.shared()).put("ip", String.join(" , ", Lan.mine())).toString(); }
        @JavascriptInterface public String share(boolean on) { return far != null ? "" : MainActivity.this.share(on); }
        @JavascriptInterface public void link() { if (far == null) runOnUiThread(MainActivity.this::find); }
        @JavascriptInterface public void unlink() { if (far != null) runOnUiThread(MainActivity.this::unlink); }
        @JavascriptInterface public void print(String title, String html) { runOnUiThread(() -> doPrint(title, html)); }
        @JavascriptInterface public synchronized int saveBegin(String name) throws Exception {
            String n = name.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", "_"); File d = new File(getCacheDir(), "save/" + (++seq)); d.mkdirs(); File f = new File(d, n);
            file.put(seq, f); open.put(seq, new FileOutputStream(f)); return seq;
        }
        @JavascriptInterface public synchronized void saveChunk(int id, String b) throws Exception { open.get(id).write(Base64.decode(b, Base64.NO_WRAP)); }
        @JavascriptInterface public synchronized void saveEnd(int id) throws Exception {
            open.remove(id).close(); File f = file.remove(id);
            if (Build.VERSION.SDK_INT >= 29) { try { Engine.toDownloads(MainActivity.this, f.getName(), f); f.delete(); toast("حُفظ في «التنزيلات ← نقطة البيع»: " + f.getName()); return; } catch (Exception e) { Log.e("pos", "save", e); } }
            pendingSave = f; startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, f.getName()), SAVE);
        }
    }

    private void doPrint(String title, String html) {
        if (printing != null) { root.removeView(printing); printing.destroy(); }
        WebView w = printing = new WebView(this); w.getSettings().setTextZoom(100);
        w.setWebViewClient(new WebViewClient() {
            boolean once;
            @Override public void onPageFinished(WebView v, String u) {
                if (once) return; once = true;
                v.postDelayed(() -> { if (v != printing || isFinishing()) return; try { ((PrintManager) getSystemService(PRINT_SERVICE)).print(title, v.createPrintDocumentAdapter(title), new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build()); } catch (Exception e) { toast("تعذّر فتح الطباعة"); } }, 400);
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { if (v == printing) printing = null; root.removeView(v); return true; }
        });
        root.addView(w, 0, new FrameLayout.LayoutParams(-1, -1)); w.loadDataWithBaseURL(home, html, "text/html", "UTF-8", null);
    }

    @Override protected void onActivityResult(int code, int res, Intent d) {
        super.onActivityResult(code, res, d); Uri u = res == RESULT_OK && d != null ? d.getData() : null;
        if (code == PICK && pick != null) { pick.onReceiveValue(u == null ? null : new Uri[]{u}); pick = null; }
        if (code == SAVE && pendingSave != null) {
            File f = pendingSave; pendingSave = null; if (u == null) { f.delete(); return; }
            new Thread(() -> { try (InputStream in = new FileInputStream(f); OutputStream o = getContentResolver().openOutputStream(u)) { Files.pipe(in, o); toast("حُفظ الملف"); } catch (Exception e) { toast("تعذّر حفظ الملف"); } f.delete(); }).start();
        }
    }
    @Override protected void onResume() { super.onResume(); if (engine != null) engine.resumed(); }
    @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }
    @Override protected void onDestroy() {
        super.onDestroy(); if (engine != null) { stopService(new Intent(this, Keep.class)); if (engine.server != null) engine.server.stop(); if (engine.web != null) engine.web.destroy(); engine.files.closeAll(); } if (ui != null) ui.destroy();
    }
    @SuppressLint("GestureBackNavigation") @Override public void onBackPressed() {
        if (ui == null) { super.onBackPressed(); return; }
        ui.evaluateJavascript("window.__back?__back():false", r -> { if ("true".equals(r)) return; if (ui.canGoBack()) ui.goBack(); else moveTaskToBack(true); });
    }
}
