package io.requital.shell;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.google.android.gms.tasks.Task;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.installations.FirebaseInstallations;
import com.google.firebase.messaging.FirebaseMessaging;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

/**
 * New orders and offers, ringing with the app closed. Which Google project to listen to
 * comes from Requital when the person turns alerts on, so there is no key in the app.
 * What a message says is decided by the backend and never names a customer.
 */
final class Alerts {

    /** Loud, and long enough to be heard in the next room. */
    static final String RING = "ring1";
    /** Something to know, nothing to do. */
    static final String NOTE = "note1";
    private static final long[] SHAKE = { 0, 700, 300, 700, 300, 700, 800, 700, 300, 700, 300, 700 };
    private static final int TEAL = 0xFF008080;
    private static final int ID = 1;

    private Alerts() {}

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("requital_alerts", Context.MODE_PRIVATE);
    }

    // --- which project ---

    /** Every start of the app, before a message is looked at. */
    static void prepare(Context c) {
        SharedPreferences p = prefs(c);
        if (p.getString("project", null) != null) connect(c, p);
    }

    private static void connect(Context c, SharedPreferences p) {
        if (!FirebaseApp.getApps(c).isEmpty()) return;
        FirebaseApp.initializeApp(
            c,
            new FirebaseOptions.Builder()
                .setProjectId(p.getString("project", ""))
                .setApplicationId(p.getString("app", ""))
                .setApiKey(p.getString("key", ""))
                .setGcmSenderId(p.getString("sender", ""))
                .build()
        );
    }

    interface Done {
        void address(String address, String error);
    }

    /** Turns them on and answers with this phone's address, for the backend to write to. */
    static void on(Context c, String project, String app, String key, String sender, Done done) {
        SharedPreferences p = prefs(c);
        boolean moved = p.getString("app", null) != null && !app.equals(p.getString("app", null));
        p.edit().putString("project", project).putString("app", app).putString("key", key).putString("sender", sender).putBoolean("on", true).commit();
        if (moved) for (FirebaseApp old : FirebaseApp.getApps(c)) old.delete();
        try {
            connect(c, p);
            channels(c);
            Task<Void> listening = FirebaseMessaging.getInstance().register();
            listening.addOnCompleteListener(t -> {
                if (!t.isSuccessful()) {
                    done.address(null, reason(t));
                    return;
                }
                FirebaseInstallations.getInstance().getId().addOnCompleteListener(i -> done.address(i.isSuccessful() ? i.getResult() : null, i.isSuccessful() ? null : reason(i)));
            });
        } catch (RuntimeException e) {
            // A phone without Google's services, or a wrong key.
            done.address(null, e.getClass().getSimpleName());
        }
    }

    private static String reason(Task<?> t) {
        return t.getException() == null ? "unknown" : t.getException().getClass().getSimpleName();
    }

    static boolean isOn(Context c) {
        return prefs(c).getBoolean("on", false);
    }

    /** Off for good: signed out, or the person's own choice. Works with no signal too. */
    static void off(Context c) {
        prefs(c).edit().putBoolean("on", false).commit();
        clear(c);
        try {
            if (!FirebaseApp.getApps(c).isEmpty()) FirebaseMessaging.getInstance().unregister();
        } catch (RuntimeException e) {
            // The backend has forgotten this phone already.
        }
    }

    // --- showing one ---

    static void received(Context c, Map<String, String> data) {
        // Signed out while this one was on its way.
        if (!isOn(c)) return;
        String url = data.get("url");
        String title = data.get("title");
        if (url == null || title == null || !url.startsWith("/") || url.startsWith("//")) return;
        if (seen(c, data.get("id"))) return;
        // Open on the screen: the page shows it and rings by itself.
        if (ShellPlugin.tellPage(url, data.get("topic"))) return;
        show(c, title, data.get("body"), url, data.get("tag"), data.get("ttl"), data.get("quiet") != null);
    }

    /** The same message can come twice when an answer to the backend was lost. */
    private static synchronized boolean seen(Context c, String id) {
        if (id == null) return false;
        SharedPreferences p = prefs(c);
        List<String> last = new ArrayList<>(Arrays.asList(p.getString("seen", "").split(",")));
        if (last.contains(id)) return true;
        last.add(id);
        while (last.size() > 40) last.remove(0);
        p.edit().putString("seen", String.join(",", last)).commit();
        return false;
    }

    private static void show(Context c, String title, String body, String url, String tag, String ttl, boolean quiet) {
        channels(c);
        // Opens the app at that very order, also when it is closed (www/start.js).
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse("requital://" + url)).setPackage(c.getPackageName()).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent tap = PendingIntent.getActivity(c, url.hashCode(), open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        NotificationCompat.Builder n = new NotificationCompat.Builder(c, quiet ? NOTE : RING)
            .setSmallIcon(R.drawable.ic_alert)
            .setColor(TEAL)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(tap)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(quiet ? NotificationCompat.CATEGORY_STATUS : NotificationCompat.CATEGORY_CALL)
            // Nothing private is in it, so a locked phone may show it whole.
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC);
        // An offer that ran out takes itself away.
        long seconds = number(ttl);
        if (seconds > 0) n.setTimeoutAfter(seconds * 1000);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            if (quiet) n.setDefaults(Notification.DEFAULT_ALL);
            else n.setSound(ring(c), AudioManager.STREAM_RING).setVibrate(SHAKE);
        }
        try {
            NotificationManagerCompat.from(c).notify(tag == null ? url : tag, ID, n.build());
        } catch (SecurityException e) {
            // Blocked on this phone. The app says so when it is opened.
        }
    }

    private static long number(String s) {
        try {
            return s == null ? 0 : Long.parseLong(s);
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private static Uri ring(Context c) {
        return Uri.parse("android.resource://" + c.getPackageName() + "/" + R.raw.ring);
    }

    static void channels(Context c) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager m = c.getSystemService(NotificationManager.class);
        NotificationChannel loud = new NotificationChannel(RING, "New orders and offers", NotificationManager.IMPORTANCE_HIGH);
        loud.setDescription("Rings when a new order or a new delivery needs you.");
        loud.setSound(
            ring(c),
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        );
        loud.enableVibration(true);
        loud.setVibrationPattern(SHAKE);
        loud.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        m.createNotificationChannel(loud);
        NotificationChannel note = new NotificationChannel(NOTE, "Changes to your deliveries", NotificationManager.IMPORTANCE_HIGH);
        note.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        m.createNotificationChannel(note);
    }

    /** False when the person switched the loud ones off in the phone's own settings. */
    static boolean loud(Context c) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        channels(c);
        NotificationChannel ring = c.getSystemService(NotificationManager.class).getNotificationChannel(RING);
        return ring == null || ring.getImportance() >= NotificationManager.IMPORTANCE_DEFAULT;
    }

    /** The app is open, so what they say is on the screen. The delivery one stays. */
    static void clear(Context c) {
        NotificationManager m = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        for (StatusBarNotification n : m.getActiveNotifications()) if (n.getId() == ID) m.cancel(n.getTag(), ID);
    }
}
