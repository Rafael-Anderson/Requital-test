package io.requital.shell;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import org.json.JSONObject;

/**
 * Tells the shop where the rider is while a picked up delivery is under way, also with
 * the phone in a pocket. The phone shows a notification the whole time. It ends when the
 * page says the delivery is over, when the person signs out, or when the server says so.
 * Only the newest place is ever sent; nothing is kept on the phone.
 */
public class TrackService extends Service implements LocationListener {

    private static final String CHANNEL = "location1";
    private static final int ID = 2;
    /** No answer from the server for this long: nobody is listening any more. */
    private static final long GIVE_UP_MS = 2 * 60 * 60_000;

    private static volatile boolean running;

    private HandlerThread thread;
    private Handler worker;
    private String url;
    private String key;
    private long everyMs = 20_000;
    private volatile Location newest;
    private Location sent;
    private long answeredAt;

    static boolean isRunning() {
        return running;
    }

    static boolean allowed(Context c) {
        return ContextCompat.checkSelfPermission(c, android.Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    static void start(Context c, String url, String key, int seconds, String title, String text) {
        ContextCompat.startForegroundService(
            c,
            new Intent(c, TrackService.class).putExtra("url", url).putExtra("key", key).putExtra("seconds", seconds).putExtra("title", title).putExtra("text", text)
        );
    }

    static void stop(Context c) {
        c.stopService(new Intent(c, TrackService.class));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            ServiceCompat.startForeground(
                this,
                ID,
                notification(intent.getStringExtra("title"), intent.getStringExtra("text")),
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0
            );
        } catch (RuntimeException e) {
            // The person took the permission back a moment ago.
            stopSelf();
            return START_NOT_STICKY;
        }
        url = intent.getStringExtra("url");
        key = intent.getStringExtra("key");
        everyMs = Math.max(5, intent.getIntExtra("seconds", 20)) * 1000L;
        answeredAt = SystemClock.elapsedRealtime();
        running = true;
        if (thread == null) {
            thread = new HandlerThread("location");
            thread.start();
            worker = new Handler(thread.getLooper());
        }
        listen();
        worker.removeCallbacksAndMessages(null);
        worker.post(this::round);
        // If Android ends it, the page starts it again when the app is next open.
        return START_NOT_STICKY;
    }

    private void listen() {
        LocationManager m = (LocationManager) getSystemService(LOCATION_SERVICE);
        m.removeUpdates(this);
        for (String from : new String[] { "fused", LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER }) {
            try {
                if (!m.getAllProviders().contains(from)) continue;
                Location last = m.getLastKnownLocation(from);
                if (last != null && age(last) < 60_000) onLocationChanged(last);
                m.requestLocationUpdates(from, everyMs / 2, 0, this, Looper.getMainLooper());
            } catch (SecurityException e) {
                // Only the rough place is allowed: the other sources still work.
            }
        }
    }

    private static long age(Location l) {
        return (SystemClock.elapsedRealtimeNanos() - l.getElapsedRealtimeNanos()) / 1_000_000;
    }

    @Override
    public void onLocationChanged(@NonNull Location l) {
        Location old = newest;
        // A rough one does not push out a good one that is just as new.
        if (old != null && l.getAccuracy() > 2 * old.getAccuracy() && age(old) < 30_000) return;
        newest = l;
    }

    @Override
    public void onProviderEnabled(@NonNull String provider) {}

    @Override
    public void onProviderDisabled(@NonNull String provider) {}

    @Override
    public void onStatusChanged(String provider, int status, Bundle extras) {}

    private void round() {
        Location l = newest;
        if (l != null && (sent == null || l != sent)) send(l);
        if (SystemClock.elapsedRealtime() - answeredAt > GIVE_UP_MS) {
            stopSelf();
            return;
        }
        worker.postDelayed(this::round, l == null ? 2000 : everyMs);
    }

    private void send(Location l) {
        HttpURLConnection http = null;
        try {
            http = (HttpURLConnection) new URL(url).openConnection();
            http.setRequestMethod("POST");
            http.setConnectTimeout(10_000);
            http.setReadTimeout(10_000);
            http.setDoOutput(true);
            http.setRequestProperty("Content-Type", "application/json");
            http.setRequestProperty("X-Track-Key", key);
            String body = String.format(
                Locale.US,
                "{\"lat\":%.6f,\"lng\":%.6f,\"accuracy\":%d,\"agoSeconds\":%d}",
                l.getLatitude(),
                l.getLongitude(),
                Math.min(100_000, Math.round(l.getAccuracy())),
                Math.max(0, age(l) / 1000)
            );
            try (OutputStream out = http.getOutputStream()) {
                out.write(body.getBytes(StandardCharsets.UTF_8));
            }
            int status = http.getResponseCode();
            if (status >= 200 && status < 300) {
                answeredAt = SystemClock.elapsedRealtime();
                sent = l;
                if (!new JSONObject(read(http.getInputStream())).optBoolean("on", true)) stopSelf();
            } else if (status == 400 || status == 401 || status == 403 || status == 404) {
                stopSelf();
            }
        } catch (Exception e) {
            // No signal: the next round sends the place of that moment.
        } finally {
            if (http != null) http.disconnect();
        }
    }

    private static String read(InputStream in) throws java.io.IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] part = new byte[1024];
        int n;
        while ((n = in.read(part)) > 0 && out.size() < 10_000) out.write(part, 0, n);
        return out.toString("UTF-8");
    }

    private Notification notification(String title, String text) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel c = new NotificationChannel(CHANNEL, "Location during a delivery", NotificationManager.IMPORTANCE_LOW);
            getSystemService(NotificationManager.class).createNotificationChannel(c);
        }
        Intent open = getPackageManager().getLaunchIntentForPackage(getPackageName());
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_alert)
            .setColor(0xFF008080)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
            .setOngoing(true)
            .setContentIntent(open == null ? null : PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE))
            .build();
    }

    @Override
    public void onDestroy() {
        running = false;
        ((LocationManager) getSystemService(LOCATION_SERVICE)).removeUpdates(this);
        if (thread != null) thread.quitSafely();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
