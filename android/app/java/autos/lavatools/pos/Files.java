package autos.lavatools.pos;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.util.HashMap;
import java.util.Map;

/** ملفات البيانات داخل مساحة التطبيق فقط (لا يصل كود الواجهة إليها). بلا أندرويد ⇒ يُفحص على الحاسبة. */
final class Files {
    final File root; private final Map<Integer, RandomAccessFile> fds = new HashMap<>(); private int seq = 10;
    Files(File r) throws IOException { root = r.getCanonicalFile(); root.mkdirs(); }

    File at(String rel) throws IOException {
        File f = new File(root, rel).getCanonicalFile();
        if (!f.equals(root) && !f.getPath().startsWith(root.getPath() + File.separator)) throw new IOException("path");
        return f;
    }
    synchronized int open(String rel, String mode) {
        try {
            File f = at(rel); boolean create = mode.startsWith("w") || mode.startsWith("a");
            if (f.isDirectory() || (!create && !f.isFile())) return -1;
            RandomAccessFile r = new RandomAccessFile(f, mode.equals("r") ? "r" : "rw");
            if (mode.startsWith("w")) r.setLength(0);
            fds.put(++seq, r); return seq;
        } catch (Exception e) { return -1; }
    }
    private RandomAccessFile fd(int n) throws IOException { RandomAccessFile r = fds.get(n); if (r == null) throw new IOException("fd"); return r; }
    synchronized int close(int n) { try { RandomAccessFile r = fds.remove(n); if (r != null) r.close(); return 0; } catch (IOException e) { return -1; } }
    synchronized void closeAll() { for (Integer n : new java.util.ArrayList<>(fds.keySet())) close(n); }
    synchronized long size(int n) { try { return fd(n).length(); } catch (IOException e) { return -1; } }
    synchronized byte[] read(int n, long pos, int len) {
        try {
            RandomAccessFile r = fd(n); long left = r.length() - pos; if (left <= 0) return new byte[0];
            byte[] b = new byte[(int) Math.min(len, left)]; r.seek(pos); r.readFully(b); return b;
        } catch (IOException e) { return null; }
    }
    synchronized int write(int n, long pos, byte[] b) { try { RandomAccessFile r = fd(n); if (pos >= 0) r.seek(pos); r.write(b); return 0; } catch (IOException e) { return -1; } }
    synchronized int sync(int n) { try { fd(n).getFD().sync(); return 0; } catch (IOException e) { return -1; } }
    synchronized int truncate(int n, long len) { try { fd(n).setLength(len); return 0; } catch (IOException e) { return -1; } }

    String stat(String rel) { try { File f = at(rel); return f.exists() ? (f.isDirectory() ? "d" : "f") + "|" + f.length() + "|" + f.lastModified() : ""; } catch (IOException e) { return ""; } }
    String[] list(String rel) { try { String[] l = at(rel).list(); return l == null ? new String[0] : l; } catch (IOException e) { return new String[0]; } }
    int mkdir(String rel) { try { File f = at(rel); return f.isDirectory() || f.mkdirs() ? 0 : -1; } catch (IOException e) { return -1; } }
    int rm(String rel) { try { File f = at(rel); return !f.equals(root) && del(f) ? 0 : -1; } catch (IOException e) { return -1; } }
    private static boolean del(File f) { File[] l = f.listFiles(); if (l != null) for (File x : l) del(x); return f.delete(); }
    int rename(String a, String b) { try { return at(a).renameTo(at(b)) ? 0 : -1; } catch (IOException e) { return -1; } }
    int copy(String a, String b) {
        try (InputStream in = new FileInputStream(at(a)); FileOutputStream out = new FileOutputStream(at(b))) { pipe(in, out); out.getFD().sync(); return 0; } catch (IOException e) { return -1; }
    }
    static void pipe(InputStream in, OutputStream out) throws IOException { byte[] x = new byte[65536]; int k; while ((k = in.read(x)) > 0) out.write(x, 0, k); }
}
