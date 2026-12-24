package autos.lavatools.pos;

import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** البحث عن الجهاز الرئيسي على نفس الواي فاي: يسأل عناوين الشبكة على منفذ البرنامج. بلا أندرويد ⇒ يُفحص على الحاسبة. */
final class Lan {
    static List<String> mine() {
        List<String> out = new ArrayList<>();
        try { for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) if (n.isUp() && !n.isLoopback() && !n.getName().matches("(rmnet|ccmni|tun|ppp|pdp).*")) for (InetAddress a : Collections.list(n.getInetAddresses())) if (a instanceof Inet4Address && a.isSiteLocalAddress()) out.add(a.getHostAddress()); } catch (Exception ignored) { }
        return out;
    }
    /** اسم المحل إن كان العنوان جهازاً رئيسياً مجهّزاً، وإلا null. */
    static String shop(String ip, int port) {
        try (Socket s = new Socket()) { s.connect(new InetSocketAddress(ip, port), 1200); } catch (Exception e) { return null; }
        try {
            HttpURLConnection c = (HttpURLConnection) new URL("http://" + ip + ":" + port + "/api/auth/status").openConnection(); c.setConnectTimeout(2000); c.setReadTimeout(5000); c.setInstanceFollowRedirects(false);
            if (c.getResponseCode() != 200) return null;
            java.io.ByteArrayOutputStream b = new java.io.ByteArrayOutputStream(); Files.pipe(c.getInputStream(), b); String t = new String(b.toByteArray(), "UTF-8"); c.disconnect();
            if (!t.contains("\"needs_setup\":false")) return null;
            Matcher m = Pattern.compile("\"company_name\":\"((?:[^\"\\\\]|\\\\.)*)\"").matcher(t); return m.find() ? m.group(1).replace("\\\"", "\"").replace("\\\\", "\\") : null;
        } catch (Exception e) { return null; }
    }
    static Map<String, String> scan(List<String> own, int port) {
        Map<String, String> found = Collections.synchronizedMap(new TreeMap<>()); ExecutorService p = Executors.newFixedThreadPool(48);
        for (String me : own) { String net = me.substring(0, me.lastIndexOf('.') + 1); for (int i = 1; i < 255; i++) { String ip = net + i; if (!own.contains(ip)) p.execute(() -> { String s = shop(ip, port); if (s != null) found.put(ip, s); }); } }
        p.shutdown(); try { p.awaitTermination(25, TimeUnit.SECONDS); } catch (InterruptedException ignored) { } p.shutdownNow(); return new TreeMap<>(found);
    }
}
