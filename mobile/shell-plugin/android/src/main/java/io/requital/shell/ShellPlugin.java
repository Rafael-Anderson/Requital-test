package io.requital.shell;

import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.view.Window;
import android.webkit.WebView;
import android.webkit.WebViewClient;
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
import java.util.Collections;

/**
 * What the admin's phone screens cannot do from a web page. Called from
 * admin/lib/native.ts and www/start.js. No method ever returns a token.
 */
@CapacitorPlugin(name = "RequitalShell")
public class ShellPlugin extends Plugin {

    private SessionVault vault;
    private String adminUrl;
    private WebView printing;
    private Boolean dark;
    private ScriptHandler script;

    @Override
    public void load() {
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
        bridge.executeOnMainThread(() -> {
            // Nothing of this person is one Back away for the next one.
            bridge.getWebView().clearHistory();
            bridge.getWebView().clearCache(true);
        });
        call.resolve();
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

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        // Belt and braces: whatever the page did, nothing long-lived stays in the jar.
        vault.stow();
    }
}
