package autos.lavatools.pos;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * خادم صغير على 127.0.0.1 فقط: ملفات الواجهة من التطبيق، وطلبات /api تُسلَّم للكود داخل المتصفح المخفي.
 * كل طلب يحمل رمزاً سرياً (كوكي lk) يضعه التطبيق لمتصفحه، فلا يصل للبرنامج أي تطبيق آخر على الهاتف. بلا أي شيء من أندرويد ⇒ يُفحص على الحاسبة.
 */
final class Server {
    interface Host {
        InputStream asset(String path) throws IOException;
        void dispatch(int id);
        boolean ready();
    }

    static final class Req {
        String method, url; final Map<String, String> headers = new LinkedHashMap<>(); byte[] body = new byte[0];
        int status = 503; Map<String, String> out = new LinkedHashMap<>(); byte[] data; File file;
        final CountDownLatch done = new CountDownLatch(1);
    }

    static final int MAX_BODY = 200 * 1024 * 1024;
    final Map<Integer, Req> reqs = new ConcurrentHashMap<>();
    final int port; final String key;
    private final Host host; private final ServerSocket ss; private final AtomicInteger seq = new AtomicInteger();
    private final ExecutorService pool = Executors.newCachedThreadPool();

    /** منفذ ثابت حتى تبقى مسودات الواجهة (مرتبطة بالعنوان)، وبديل إن كان مشغولاً. */
    Server(Host h, String secret, int first) throws IOException {
        host = h; key = secret; ServerSocket s = null; IOException last = null;
        for (int p = first; p < first + 20 && s == null; p++) {
            ServerSocket t = new ServerSocket();
            try { t.setReuseAddress(true); t.bind(new InetSocketAddress(InetAddress.getByAddress(new byte[]{127, 0, 0, 1}), p), 64); s = t; } catch (IOException e) { last = e; t.close(); }
        }
        if (s == null) throw last;
        ss = s; port = s.getLocalPort();
        Thread t = new Thread(() -> { while (!ss.isClosed()) { try { Socket c = ss.accept(); pool.execute(() -> serve(c, false)); } catch (Throwable e) { if (ss.isClosed()) return; } } }, "pos-http");
        t.setDaemon(true); t.start();
    }

    // ===== الجهاز الرئيسي: أجهزة المحل على نفس الواي فاي (باسم مستخدم وكلمة سر البرنامج، مثل نسخة الحاسبة) =====
    static final int LAN_PORT = 8686; private volatile ServerSocket lan;
    synchronized void share(boolean on) throws IOException {
        if (!on) { ServerSocket l = lan; lan = null; if (l != null) l.close(); return; }
        if (lan != null) return;
        ServerSocket l = new ServerSocket(); l.setReuseAddress(true);
        try { l.bind(new InetSocketAddress(LAN_PORT), 64); } catch (IOException e) { l.close(); throw e; }
        lan = l;
        Thread t = new Thread(() -> { while (!l.isClosed()) { try { Socket c = l.accept(); pool.execute(() -> serve(c, true)); } catch (Throwable e) { if (l.isClosed()) return; } } }, "pos-lan");
        t.setDaemon(true); t.start();
    }
    boolean shared() { return lan != null; }

    void stop() { try { share(false); } catch (IOException ignored) { } try { ss.close(); } catch (IOException ignored) { } pool.shutdownNow(); }

    /** توقف الكود أو أُعيد تشغيله: الطلبات المعلّقة ترجع خطأً والواجهة تعيد المحاولة. */
    void failAll() { for (Req r : reqs.values()) r.done.countDown(); }

    private void serve(Socket c, boolean far) {
        try (Socket s = c) {
            s.setSoTimeout(120000); s.setTcpNoDelay(true);
            InputStream in = new BufferedInputStream(s.getInputStream(), 65536); OutputStream out = s.getOutputStream();
            while ((!far || lan != null) && one(in, out, far)) { }
        } catch (Throwable ignored) { }
    }

    private static String line(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream(); int c;
        while ((c = in.read()) != '\n') { if (c < 0) { if (b.size() == 0) return null; throw new EOFException(); } if (c != '\r') b.write(c); if (b.size() > 65536) throw new IOException("long"); }
        return new String(b.toByteArray(), "ISO-8859-1");
    }

    private boolean one(InputStream in, OutputStream out, boolean far) throws Exception {
        String l = line(in); if (l == null) return false;
        String[] p = l.split(" "); if (p.length < 3) return false;
        Req r = new Req(); r.method = p[0]; r.url = p[1];
        while ((l = line(in)) != null && !l.isEmpty()) { int i = l.indexOf(':'); if (i > 0) r.headers.put(l.substring(0, i).trim().toLowerCase(java.util.Locale.ROOT), l.substring(i + 1).trim()); }
        String cl = r.headers.get("content-length"); int n = cl == null ? 0 : Integer.parseInt(cl);
        if (r.headers.containsKey("transfer-encoding") || n < 0 || n > (far ? 60 * 1024 * 1024 : MAX_BODY)) { send(out, 413, new LinkedHashMap<>(), new byte[0], null); return false; }
        r.body = new byte[n]; int o = 0; while (o < n) { int k = in.read(r.body, o, n - o); if (k < 0) throw new EOFException(); o += k; }
        if (far ? !String.valueOf(r.headers.get("host")).matches("\\d{1,3}(\\.\\d{1,3}){3}:" + LAN_PORT) : !allowed(r)) { send(out, 403, new LinkedHashMap<>(), new byte[0], null); return false; }
        String path = r.url; int q = path.indexOf('?'); if (q >= 0) path = path.substring(0, q); path = URLDecoder.decode(path, "UTF-8");
        if (path.startsWith("/api/")) api(r); else file(r, path);
        send(out, r.status, r.out, r.data == null ? new byte[0] : r.data, r.file);
        return !"close".equalsIgnoreCase(r.headers.get("connection"));
    }

    private boolean allowed(Req r) {
        if (!("127.0.0.1:" + port).equals(r.headers.get("host"))) return false;
        String c = r.headers.get("cookie"); if (c == null) return false;
        for (String x : c.split(";")) if (x.trim().equals("lk=" + key)) return true;
        return false;
    }

    private void api(Req r) throws InterruptedException {
        for (int i = 0; i < 600 && !host.ready(); i++) Thread.sleep(50); // أثناء الفتح أو إعادة التشغيل بعد الاسترجاع
        if (host.ready()) {
            int id = seq.incrementAndGet(); reqs.put(id, r);
            try { host.dispatch(id); r.done.await(180, TimeUnit.SECONDS); } finally { reqs.remove(id); }
        }
        if (r.status == 503 && r.data == null) { r.out.put("Content-Type", "application/json; charset=utf-8"); r.data = "{\"error\":\"البرنامج يُعاد تشغيله، أعد المحاولة\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8); }
    }

    private void file(Req r, String path) throws IOException {
        String f = path.equals("/") || path.lastIndexOf('.') < path.lastIndexOf('/') ? "/index.html" : path;
        if (f.contains("..") || f.contains("\\")) { r.status = 403; return; }
        try (InputStream in = host.asset("public" + f)) {
            ByteArrayOutputStream b = new ByteArrayOutputStream(); byte[] x = new byte[65536]; int k; while ((k = in.read(x)) > 0) b.write(x, 0, k);
            r.data = b.toByteArray(); r.status = 200; r.out.put("Content-Type", mime(f)); r.out.put("Cache-Control", "no-cache");
        } catch (IOException e) { r.status = 404; }
    }

    static String mime(String f) {
        if (f.endsWith(".html")) return "text/html; charset=utf-8"; if (f.endsWith(".js")) return "text/javascript; charset=utf-8";
        if (f.endsWith(".css")) return "text/css; charset=utf-8"; if (f.endsWith(".svg")) return "image/svg+xml"; if (f.endsWith(".png")) return "image/png";
        if (f.endsWith(".woff2")) return "font/woff2"; if (f.endsWith(".ico")) return "image/x-icon"; return "application/octet-stream";
    }

    private static void send(OutputStream out, int status, Map<String, String> h, byte[] data, File file) throws IOException {
        long len = file == null ? data.length : file.length();
        StringBuilder b = new StringBuilder("HTTP/1.1 ").append(status).append(" X\r\n");
        for (Map.Entry<String, String> e : h.entrySet()) if (!e.getKey().equalsIgnoreCase("content-length")) b.append(e.getKey()).append(": ").append(e.getValue().replaceAll("[\\r\\n]", " ")).append("\r\n");
        b.append("Content-Length: ").append(len).append("\r\n\r\n");
        out.write(b.toString().getBytes("ISO-8859-1"));
        if (file == null) out.write(data);
        else try (InputStream in = new FileInputStream(file)) { byte[] x = new byte[65536]; int k; while (len > 0 && (k = in.read(x, 0, (int) Math.min(x.length, len))) > 0) { out.write(x, 0, k); len -= k; } }
        out.flush();
    }
}
