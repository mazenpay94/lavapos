package autos.lavatools.pos;

import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageInstaller;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Iterator;

/** المتصفح المخفي الذي يعمل فيه كود البرنامج، وجسره «N». */
final class Engine implements Server.Host {
    static final String DIR = Environment.DIRECTORY_DOWNLOADS + "/نقطة البيع";
    private static final String STATUS = "autos.lavatools.pos.INSTALL";
    final MainActivity act; final Files files; final File apk; Server server; WebView web; volatile boolean ready;

    Engine(MainActivity a) throws Exception { act = a; files = new Files(new File(a.getFilesDir(), "data")); apk = new File(a.getCacheDir(), "update.apk"); }

    @SuppressLint("SetJavaScriptEnabled")
    void start() {
        ready = false;
        if (web != null) { act.root.removeView(web); web.destroy(); }
        files.closeAll(); server.failAll();
        web = new WebView(act); web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false); web.getSettings().setJavaScriptEnabled(true); web.addJavascriptInterface(new Bridge(), "N");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { if (v == web) act.revive(); return true; }
        });
        act.root.addView(web, 0, new android.widget.FrameLayout.LayoutParams(-1, -1));
        web.loadUrl("file:///android_asset/srv/index.html");
    }

    @Override public InputStream asset(String p) throws java.io.IOException { return act.getAssets().open(p); }
    @Override public boolean ready() { return ready; }
    @Override public void dispatch(int id) { js("__req(" + id + ")"); }
    void js(String s) { act.runOnUiThread(() -> { if (web != null) web.evaluateJavascript(s, null); }); }

    static String b64(byte[] b) { return Base64.encodeToString(b, Base64.NO_WRAP); }

    final class Bridge {
        @JavascriptInterface public int port() { return server.port; }
        @JavascriptInterface public String stat(String p) { return files.stat(p); }
        @JavascriptInterface public int open(String p, String f) { return files.open(p, f); }
        @JavascriptInterface public int close(int fd) { return files.close(fd); }
        @JavascriptInterface public double size(int fd) { return files.size(fd); }
        @JavascriptInterface public String read(int fd, double pos, int len) { byte[] b = files.read(fd, (long) pos, len); return b == null ? "!" : b64(b); } // «!» يرمي خطأ قراءة
        @JavascriptInterface public int write(int fd, double pos, String b) { return files.write(fd, (long) pos, Base64.decode(b, Base64.NO_WRAP)); }
        @JavascriptInterface public int sync(int fd) { return files.sync(fd); }
        @JavascriptInterface public int truncate(int fd, double n) { return files.truncate(fd, (long) n); }
        @JavascriptInterface public String list(String p) { return new JSONArray(java.util.Arrays.asList(files.list(p))).toString(); }
        @JavascriptInterface public int mkdir(String p) { return files.mkdir(p); }
        @JavascriptInterface public int rm(String p) { return files.rm(p); }
        @JavascriptInterface public int rename(String a, String b) { return files.rename(a, b); }
        @JavascriptInterface public int copy(String a, String b) { return files.copy(a, b); }

        @JavascriptInterface public void ready() { ready = true; act.runOnUiThread(act::engineReady); }
        @JavascriptInterface public void failed(String m) { Log.e("pos", m); act.runOnUiThread(() -> act.fail(m)); }
        @JavascriptInterface public void restart() { ready = false; act.runOnUiThread(Engine.this::start); }

        @JavascriptInterface public String request(int id) throws Exception {
            Server.Req r = server.reqs.get(id); if (r == null) return "null";
            return new JSONObject().put("method", r.method).put("url", r.url).put("len", r.body.length).put("headers", new JSONObject(r.headers)).toString();
        }
        @JavascriptInterface public String body(int id, int off, int len) { byte[] b = server.reqs.get(id).body; return Base64.encodeToString(b, off, Math.min(len, b.length - off), Base64.NO_WRAP); }
        @JavascriptInterface public void respond(int id, int status, String headers, String data) throws Exception { finish(id, status, headers, Base64.decode(data, Base64.NO_WRAP), null); }
        @JavascriptInterface public void respondFile(int id, int status, String headers, String path) throws Exception { finish(id, status, headers, null, files.at(path)); }

        @JavascriptInterface public void net(int id, String url, String method, String body) { new Thread(() -> call(id, url, method, body)).start(); }
        @JavascriptInterface public void apk(int id, String url, String sha) { new Thread(() -> download(id, url, sha)).start(); }
        @JavascriptInterface public void install() { act.runOnUiThread(Engine.this::install); }
        @JavascriptInterface public boolean publish(String p) { try { return keepCopy(files.at(p)); } catch (Exception e) { return false; } }
    }

    private void finish(int id, int status, String headers, byte[] data, File file) throws Exception {
        Server.Req r = server.reqs.get(id); if (r == null) return;
        JSONObject h = new JSONObject(headers); for (Iterator<String> i = h.keys(); i.hasNext(); ) { String k = i.next(); r.out.put(k, h.getString(k)); }
        r.data = data; r.file = file; r.status = status; r.done.countDown();
    }

    // ===== الإنترنت: موقع التحديث وحده، ولا تتبع لعنوان آخر =====
    private static HttpURLConnection open(String url) throws Exception {
        URL u = new URL(url); if (!"https".equals(u.getProtocol()) || !"lavapos.pages.dev".equals(u.getHost())) throw new Exception("host");
        HttpURLConnection c = (HttpURLConnection) u.openConnection(); c.setInstanceFollowRedirects(false); c.setConnectTimeout(15000); c.setReadTimeout(30000); c.setUseCaches(false); c.setRequestProperty("User-Agent", "LavaPOS-Android"); return c;
    }
    private void call(int id, String url, String method, String body) {
        int s = 0; String out = "";
        try {
            HttpURLConnection c = open(url); c.setRequestMethod(method);
            if (method.equals("POST")) { c.setDoOutput(true); c.setRequestProperty("Content-Type", "application/json"); try (OutputStream o = c.getOutputStream()) { o.write(body.getBytes("UTF-8")); } }
            s = c.getResponseCode(); InputStream in = s < 400 ? c.getInputStream() : c.getErrorStream();
            java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream(); if (in != null) Files.pipe(in, b); out = b64(b.toByteArray()); c.disconnect();
        } catch (Throwable e) { s = 0; }
        js("__net(" + id + "," + s + ",'" + out + "')");
    }
    private void download(int id, String url, String sha) {
        int s = 0;
        try {
            HttpURLConnection c = open(url); if (c.getResponseCode() != 200) throw new Exception("http");
            MessageDigest d = MessageDigest.getInstance("SHA-256");
            try (InputStream in = c.getInputStream(); OutputStream o = new FileOutputStream(apk)) { byte[] x = new byte[65536]; int k; while ((k = in.read(x)) > 0) { d.update(x, 0, k); o.write(x, 0, k); } }
            StringBuilder h = new StringBuilder(); for (byte b : d.digest()) h.append(String.format("%02x", b)); if (h.toString().equals(sha)) s = 200; else apk.delete();
        } catch (Throwable e) { s = 0; }
        js("__net(" + id + "," + s + ",'')");
    }

    // ===== تثبيت التحديث: شاشة أندرويد تسأل، والنظام يرفض أي ملف بتوقيع غير توقيعنا =====
    private boolean waitPerm;
    void resumed() { if (waitPerm && act.getPackageManager().canRequestPackageInstalls()) { waitPerm = false; install(); } }
    void install() {
        if (!act.getPackageManager().canRequestPackageInstalls()) {
            waitPerm = true; act.toast("اسمح للبرنامج بتثبيت التحديث، ثم ارجع"); act.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + act.getPackageName()))); return;
        }
        new Thread(() -> {
            try {
                PackageInstaller pi = act.getPackageManager().getPackageInstaller(); PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL); p.setAppPackageName(act.getPackageName());
                IntentFilter f = new IntentFilter(STATUS); BroadcastReceiver rx = new BroadcastReceiver() {
                    @Override public void onReceive(Context c, Intent i) {
                        int st = i.getIntExtra(PackageInstaller.EXTRA_STATUS, -1);
                        if (st == PackageInstaller.STATUS_PENDING_USER_ACTION) { Intent ask = i.getParcelableExtra(Intent.EXTRA_INTENT); if (ask != null) act.startActivity(ask); return; }
                        try { act.unregisterReceiver(this); } catch (Exception ignored) { }
                        if (st != PackageInstaller.STATUS_SUCCESS) act.toast("لم يُثبَّت التحديث");
                    }
                };
                if (Build.VERSION.SDK_INT >= 33) act.registerReceiver(rx, f, Context.RECEIVER_NOT_EXPORTED); else act.registerReceiver(rx, f);
                try (PackageInstaller.Session s = pi.openSession(pi.createSession(p))) {
                    try (InputStream in = new FileInputStream(apk); OutputStream o = s.openWrite("apk", 0, apk.length())) { Files.pipe(in, o); s.fsync(o); }
                    s.commit(PendingIntent.getBroadcast(act, 1, new Intent(STATUS).setPackage(act.getPackageName()), PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0)).getIntentSender());
                }
            } catch (Throwable e) { Log.e("pos", "install", e); act.toast("تعذّر تثبيت التحديث"); }
        }).start();
    }

    // ===== التنزيلات (أندرويد 10 فأحدث بلا أي صلاحية) =====
    static Uri toDownloads(Context c, String name, File f) throws Exception {
        ContentResolver r = c.getContentResolver(); ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, name); v.put(MediaStore.MediaColumns.MIME_TYPE, "application/octet-stream"); v.put(MediaStore.MediaColumns.RELATIVE_PATH, DIR); v.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri u = r.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v); if (u == null) throw new Exception("insert");
        try (InputStream in = new FileInputStream(f); OutputStream o = r.openOutputStream(u)) { Files.pipe(in, o); } catch (Exception e) { r.delete(u, null, null); throw e; }
        v.clear(); v.put(MediaStore.MediaColumns.IS_PENDING, 0); r.update(u, v, null, null); return u;
    }
    /** النسخة اليومية في التنزيلات: يبقى آخر 7، ولا يُحذف إلا ما أنشأه البرنامج باسم النسخ اليومية. */
    private boolean keepCopy(File f) throws Exception {
        if (Build.VERSION.SDK_INT < 29 || !f.getName().matches("lava-\\d{4}-\\d{2}-\\d{2}\\.db")) return false;
        toDownloads(act, f.getName(), f); ContentResolver r = act.getContentResolver();
        try (Cursor c = r.query(MediaStore.Downloads.EXTERNAL_CONTENT_URI, new String[]{"_id", MediaStore.MediaColumns.DISPLAY_NAME}, MediaStore.MediaColumns.OWNER_PACKAGE_NAME + "=? AND " + MediaStore.MediaColumns.DISPLAY_NAME + " LIKE 'lava-20%'", new String[]{act.getPackageName()}, MediaStore.MediaColumns.DATE_ADDED + " DESC")) {
            int n = 0; while (c != null && c.moveToNext()) if (c.getString(1).matches("lava-\\d{4}-\\d{2}-\\d{2}.*\\.db") && ++n > 7) r.delete(android.content.ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, c.getLong(0)), null, null);
        }
        return true;
    }
}
