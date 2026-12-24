package autos.lavatools.pos;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/** يبقي الجهاز الرئيسي يخدم باقي الأجهزة لو انطفأت شاشته أو فُتح تطبيق آخر. */
public class Keep extends Service {
    private PowerManager.WakeLock wake; private WifiManager.WifiLock wifi;
    @Override public IBinder onBind(Intent i) { return null; }
    @Override public int onStartCommand(Intent i, int f, int id) {
        NotificationManager nm = getSystemService(NotificationManager.class); nm.createNotificationChannel(new NotificationChannel("main", "الجهاز الرئيسي", NotificationManager.IMPORTANCE_LOW));
        Notification n = new Notification.Builder(this, "main").setSmallIcon(R.drawable.ic_fg).setContentTitle("الجهاز الرئيسي يعمل").setContentText("أجهزة المحل متصلة به. لا تغلق البرنامج.").setOngoing(true)
            .setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE)).build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC); else startForeground(1, n);
        if (wake == null) {
            wake = ((PowerManager) getSystemService(Context.POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "pos:main"); wake.acquire();
            wifi = ((WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE)).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "pos:main"); wifi.acquire();
        }
        return START_NOT_STICKY;
    }
    @Override public void onTaskRemoved(Intent i) { stopSelf(); }
    @Override public void onDestroy() { if (wake != null) { wake.release(); wifi.release(); wake = null; } super.onDestroy(); }
}
