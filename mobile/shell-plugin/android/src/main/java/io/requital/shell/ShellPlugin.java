package io.requital.shell;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.Settings;
import android.view.View;
import android.view.Window;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.location.LocationManagerCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.ScriptHandler;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSExport;
import com.getcapacitor.JSExportException;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.lang.ref.WeakReference;
import java.util.Collections;
import org.json.JSONObject;

/**
 * What the admin's phone screens cannot do from a web page. Called from
 * admin/lib/native.ts and www/start.js. No method ever returns a token.
 */
@CapacitorPlugin(
    name = "RequitalShell",
    permissions = {
        @Permission(alias = "alerts", strings = { "android.permission.POST_NOTIFICATIONS" }),
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION })
    }
)
public class ShellPlugin extends Plugin {

    // The app on the screen right now, if there is one.
    private static WeakReference<ShellPlugin> open = new WeakReference<>(null);

    private SessionVault vault;
    private String adminUrl;
    private WebView printing;
    private Boolean dark;
    private ScriptHandler script;
    private AppLock lock;
    // The admin is open and somebody is signed in: it shows new orders and rings by itself.
    private volatile boolean listening;

    @Override
    public void load() {
        lock = new AppLock(getContext());
        lock.hidePreview(getActivity());
        adminUrl = getConfig().getString("adminUrl");
        vault = new SessionVault(getContext(), getConfig().getString("apiUrl"));
        bridge.setWebViewClient(new ShellWebViewClient(bridge, this));
        openToAdmin();
        dark = true;
        bridge.getWebView().post(this::paint);
    }

    /**
     * Capacitor puts its half of the bridge only into pages stored in the app. The admin
     * is a website, so without this it would find no phone to talk to and act as in a
     * browser. The script runs on the admin's own address and nowhere else.
     */
    private void openToAdmin() {
        // An older web view: Capacitor writes the script into the page itself.
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;
        try {
            if (script != null) script.remove();
            String js = JSExport.getGlobalJS(getContext(), false, false) + "\n" + JSExport.getBridgeJS(getContext()) + "\n" + nightJs();
            script = WebViewCompat.addDocumentStartJavaScript(bridge.getWebView(), js, Collections.singleton(adminUrl));
        } catch (JSExportException e) {
            throw new IllegalStateException("The bridge script is missing from the app", e);
        }
    }

    /** Android's web view does not reliably tell a page that the phone went dark, so the app does. */
    private String nightJs() {
        int mode = getContext().getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return "window.requitalNight=" + (mode == Configuration.UI_MODE_NIGHT_YES) + ";";
    }

    /** The app's own start screen: it waits for the connection, then opens the page again. */
    void showStart(String reason, Uri failed) {
        String to = "/";
        if (failed != null && failed.toString().startsWith(adminUrl + "/")) to = failed.toString().substring(adminUrl.length());
        String start = bridge.getLocalUrl() + "/index.html?reason=" + reason + "&to=" + Uri.encode(to);
        listening = false;
        bridge.executeOnMainThread(() -> {
            dark = true;
            paint();
            bridge.getWebView().loadUrl(start);
        });
    }

    @PluginMethod
    public void settings(PluginCall call) {
        JSObject out = new JSObject();
        out.put("platform", "android");
        out.put("adminUrl", adminUrl);
        out.put("apiUrl", getConfig().getString("apiUrl"));
        // With no signal the start screen opens the rider's deliveries as last saved.
        out.put("saved", vault.riderOpens());
        try {
            out.put("version", getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0).versionName);
        } catch (PackageManager.NameNotFoundException e) {
            call.reject("no version");
            return;
        }
        call.resolve(out);
    }

    /** The clock and battery follow the page: light icons on a dark page, dark on a light one. */
    @PluginMethod
    public void look(PluginCall call) {
        dark = call.getBoolean("dark", false);
        bridge.executeOnMainThread(this::paint);
        call.resolve();
    }

    private void paint() {
        if (dark == null) return;
        Window window = getActivity().getWindow();
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(window, window.getDecorView());
        bars.setAppearanceLightStatusBars(!dark);
        bars.setAppearanceLightNavigationBars(!dark);
        // Seen behind the keyboard, and behind the bars on an older phone.
        window.getDecorView().setBackgroundColor(Color.parseColor(dark ? "#18181B" : "#FFFFFF"));
    }

    @Override
    protected void handleOnConfigurationChanged(Configuration config) {
        super.handleOnConfigurationChanged(config);
        openToAdmin(); // for the next page that loads
        bridge.getWebView().evaluateJavascript(nightJs() + "window.dispatchEvent(new Event('requital:night'))", null);
        // After Capacitor's own bars, which go back to what the phone is set to.
        bridge.getWebView().post(this::paint);
    }

    @PluginMethod
    public void start(PluginCall call) {
        String to = call.getString("to", "/");
        showStart(call.getString("reason", "offline"), Uri.parse(adminUrl + (to.startsWith("/") ? to : "/")));
        call.resolve();
    }

    @PluginMethod
    public void arm(PluginCall call) {
        vault.arm();
        call.resolve();
    }

    @PluginMethod
    public void stow(PluginCall call) {
        vault.stow();
        call.resolve();
    }

    @PluginMethod
    public void forget(PluginCall call) {
        vault.forget();
        // The next person on this phone gets nothing of this one.
        listening = false;
        Alerts.off(getContext());
        TrackService.stop(getContext());
        bridge.executeOnMainThread(() -> lock.set(false, getActivity()));
        bridge.executeOnMainThread(() -> {
            // Nothing of this person is one Back away for the next one.
            bridge.getWebView().clearHistory();
            bridge.getWebView().clearCache(true);
        });
        call.resolve();
    }

    /** A rider's deliveries for an app opened with no signal: admin/lib/saved-rider.ts. */
    @PluginMethod
    public void riderKeep(PluginCall call) {
        if (vault.keepRider(call.getString("data"), Boolean.TRUE.equals(call.getBoolean("opens", false)))) call.resolve();
        else call.reject("not saved");
    }

    @PluginMethod
    public void riderKept(PluginCall call) {
        JSObject out = new JSObject();
        String data = vault.rider();
        if (data != null) out.put("data", data);
        call.resolve(out);
    }

    @PluginMethod
    public void print(PluginCall call) {
        String html = call.getString("html", "");
        String name = call.getString("name", "Requital");
        bridge.executeOnMainThread(() -> {
            printing = new WebView(getContext());
            printing.setWebViewClient(
                new WebViewClient() {
                    @Override
                    public void onPageFinished(WebView view, String url) {
                        PrintManager manager = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                        manager.print(name, view.createPrintDocumentAdapter(name), new PrintAttributes.Builder().build());
                        printing = null;
                        call.resolve();
                    }
                }
            );
            printing.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null);
        });
    }

    // --- alerts ---

    /** A message for a page that is on the screen. False when none is there to show it. */
    static boolean tellPage(String url, String topic) {
        ShellPlugin shell = open.get();
        if (shell == null || !shell.listening) return false;
        String detail = "{url:" + JSONObject.quote(url) + ",topic:" + JSONObject.quote(topic == null ? "" : topic) + "}";
        shell.say("requital:alert", detail);
        return true;
    }

    private void say(String event, String detail) {
        bridge.executeOnMainThread(() -> bridge.getWebView().evaluateJavascript("window.dispatchEvent(new CustomEvent('" + event + "',{detail:" + detail + "}))", null));
    }

    private SharedPreferences asked() {
        return getContext().getSharedPreferences("requital_asked", Context.MODE_PRIVATE);
    }

    /** "on", "ask" (the phone will show its question) or "blocked" (only its settings help). */
    private String permission(boolean granted, String alias, String name) {
        if (granted) return "on";
        boolean never = !asked().getBoolean(alias, false);
        return never || ActivityCompat.shouldShowRequestPermissionRationale(getActivity(), name) ? "ask" : "blocked";
    }

    private JSObject alerts() {
        boolean on = NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
        String state = on ? "on" : "blocked";
        // Before Android 13 there is no question: they are on until somebody turns them off.
        if (!on && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            boolean granted = ActivityCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
            if (!granted) state = permission(false, "alerts", Manifest.permission.POST_NOTIFICATIONS);
        }
        JSObject out = new JSObject();
        out.put("permission", state);
        out.put("loud", Alerts.loud(getContext()));
        out.put("on", Alerts.isOn(getContext()));
        return out;
    }

    @PluginMethod
    public void alertState(PluginCall call) {
        call.resolve(alerts());
    }

    @PluginMethod
    public void alertAsk(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || !"ask".equals(alerts().getString("permission"))) {
            call.resolve(alerts());
            return;
        }
        asked().edit().putBoolean("alerts", true).apply();
        requestPermissionForAlias("alerts", call, "alertAnswer");
    }

    @PermissionCallback
    private void alertAnswer(PluginCall call) {
        call.resolve(alerts());
    }

    /** Turns them on for this phone and answers with its address. */
    @PluginMethod
    public void alertOn(PluginCall call) {
        String project = call.getString("projectId");
        String app = call.getString("appId");
        String key = call.getString("apiKey");
        String sender = call.getString("senderId");
        if (project == null || app == null || key == null || sender == null) {
            call.reject("missing");
            return;
        }
        Alerts.on(getContext(), project, app, key, sender, (address, error) -> {
            if (address == null) {
                call.reject(error);
                return;
            }
            JSObject out = new JSObject();
            out.put("address", address);
            call.resolve(out);
        });
    }

    @PluginMethod
    public void alertOff(PluginCall call) {
        Alerts.off(getContext());
        call.resolve();
    }

    @PluginMethod
    public void alertListen(PluginCall call) {
        listening = Boolean.TRUE.equals(call.getBoolean("on", false));
        call.resolve();
    }

    /** The phone's own settings page for this app: alerts, or everything it may use. */
    @PluginMethod
    public void phoneSettings(PluginCall call) {
        Intent to;
        if ("alerts".equals(call.getString("page")) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            boolean silent = NotificationManagerCompat.from(getContext()).areNotificationsEnabled() && !Alerts.loud(getContext());
            to = new Intent(silent ? Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS : Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            if (silent) to.putExtra(Settings.EXTRA_CHANNEL_ID, Alerts.RING);
        } else if ("gps".equals(call.getString("page"))) {
            to = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
        } else {
            to = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null));
        }
        getActivity().startActivity(to);
        call.resolve();
    }

    // --- a rider's place ---

    private JSObject track() {
        LocationManager m = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        JSObject out = new JSObject();
        out.put("permission", permission(TrackService.allowed(getContext()), "location", Manifest.permission.ACCESS_COARSE_LOCATION));
        out.put("gps", LocationManagerCompat.isLocationEnabled(m));
        out.put("on", TrackService.isRunning());
        return out;
    }

    @PluginMethod
    public void trackState(PluginCall call) {
        call.resolve(track());
    }

    @PluginMethod
    public void trackAsk(PluginCall call) {
        if (!"ask".equals(track().getString("permission"))) {
            call.resolve(track());
            return;
        }
        asked().edit().putBoolean("location", true).apply();
        requestPermissionForAlias("location", call, "trackAnswer");
    }

    @PermissionCallback
    private void trackAnswer(PluginCall call) {
        call.resolve(track());
    }

    /** The address it reports to is the app's own backend, never one the page names. */
    @PluginMethod
    public void trackOn(PluginCall call) {
        String key = call.getString("key");
        if (key == null || !TrackService.allowed(getContext())) {
            call.reject("not allowed");
            return;
        }
        TrackService.start(
            getContext(),
            getConfig().getString("apiUrl") + "/rider-location",
            key,
            call.getInt("seconds", 20),
            call.getString("title", "Requital"),
            call.getString("text", "")
        );
        call.resolve();
    }

    @PluginMethod
    public void trackOff(PluginCall call) {
        TrackService.stop(getContext());
        call.resolve();
    }

    // --- fingerprint or face ---

    @PluginMethod
    public void lockState(PluginCall call) {
        JSObject out = new JSObject();
        out.put("can", AppLock.can(getContext()));
        out.put("on", lock.on());
        out.put("locked", lock.locked());
        call.resolve(out);
    }

    /** On only after the finger or face was seen once; off without a question. */
    @PluginMethod
    public void lockSet(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        bridge.executeOnMainThread(() -> {
            if (!on) {
                lock.set(false, getActivity());
                result(call, "ok");
                return;
            }
            lock.ask(getActivity(), call.getString("title", "Requital"), "Cancel", r -> {
                if ("ok".equals(r)) lock.set(true, getActivity());
                result(call, r);
            });
        });
    }

    @PluginMethod
    public void lockOpen(PluginCall call) {
        // The page checked the password.
        if (Boolean.TRUE.equals(call.getBoolean("done", false))) {
            lock.open();
            result(call, "ok");
            return;
        }
        bridge.executeOnMainThread(() ->
            lock.ask(getActivity(), call.getString("title", "Open Requital"), "Use password", r -> {
                if ("ok".equals(r)) lock.open();
                result(call, r);
            })
        );
    }

    private void result(PluginCall call, String r) {
        JSObject out = new JSObject();
        out.put("result", r);
        call.resolve(out);
    }

    /** The page has drawn its lock, so it may be seen again. */
    @PluginMethod
    public void lockShown(PluginCall call) {
        bridge.executeOnMainThread(this::reveal);
        call.resolve();
    }

    private void reveal() {
        bridge.getWebView().setVisibility(View.VISIBLE);
    }

    // --- a short buzz ---

    @PluginMethod
    public void buzz(PluginCall call) {
        Vibrator v = (Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
        if (v != null && v.hasVibrator()) {
            boolean no = "no".equals(call.getString("kind"));
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                v.vibrate(no ? VibrationEffect.createWaveform(new long[] { 0, 60, 80, 60 }, -1) : VibrationEffect.createOneShot(40, VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                v.vibrate(no ? 160 : 40);
            }
        }
        call.resolve();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        open = new WeakReference<>(this);
        // What they said is on the screen now.
        Alerts.clear(getContext());
        if (lock.back()) {
            bridge.getWebView().setVisibility(View.INVISIBLE);
            say("requital:lock", "null");
            // A page that is not the admin (no connection) draws no lock and shows nothing private.
            bridge.getWebView().postDelayed(this::reveal, 1500);
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (open.get() == this) open.clear();
        super.handleOnDestroy();
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        if (open.get() == this) open.clear();
        lock.left();
        // Belt and braces: whatever the page did, nothing long-lived stays in the jar.
        vault.stow();
    }
}
