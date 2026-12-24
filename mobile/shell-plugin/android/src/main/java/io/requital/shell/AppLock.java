package io.requital.shell;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.view.WindowManager;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

/**
 * The person's own choice: fingerprint or face before the app shows anything. It guards a
 * phone that is lying around; the server's sign-in is what protects the shop. The page
 * draws the lock and offers the password instead (admin/components/AppLock.tsx).
 */
final class AppLock {

    private static final int KIND = BiometricManager.Authenticators.BIOMETRIC_WEAK;
    private static final long AWAY_MS = 5 * 60_000;

    interface Answer {
        /** "ok", "password" (they want that instead), "cancel" or "locked" (too many tries). */
        void is(String result);
    }

    private final SharedPreferences prefs;
    // The app was just started.
    private boolean locked = true;
    private long leftAt;

    AppLock(Context context) {
        prefs = context.getSharedPreferences("requital_lock", Context.MODE_PRIVATE);
    }

    boolean on() {
        return prefs.getBoolean("on", false);
    }

    boolean locked() {
        return on() && locked;
    }

    void open() {
        locked = false;
    }

    void set(boolean on, FragmentActivity activity) {
        prefs.edit().putBoolean("on", on).commit();
        locked = false;
        hidePreview(activity);
    }

    /** "yes", "none" (the phone can, but nothing is set up) or "no". */
    static String can(Context context) {
        int answer = BiometricManager.from(context).canAuthenticate(KIND);
        if (answer == BiometricManager.BIOMETRIC_SUCCESS) return "yes";
        return answer == BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED ? "none" : "no";
    }

    void left() {
        leftAt = SystemClock.elapsedRealtime();
    }

    /** True when the page has to ask again. */
    boolean back() {
        if (on() && leftAt > 0 && SystemClock.elapsedRealtime() - leftAt > AWAY_MS) locked = true;
        return locked();
    }

    /** The list of open apps shows no orders of a locked app. */
    void hidePreview(FragmentActivity activity) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) activity.setRecentsScreenshotEnabled(!on());
        else if (on()) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    void ask(FragmentActivity activity, String title, String other, Answer answer) {
        BiometricPrompt prompt = new BiometricPrompt(
            activity,
            ContextCompat.getMainExecutor(activity),
            new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                    answer.is("ok");
                }

                @Override
                public void onAuthenticationError(int code, @NonNull CharSequence text) {
                    if (code == BiometricPrompt.ERROR_NEGATIVE_BUTTON) answer.is("password");
                    else if (code == BiometricPrompt.ERROR_LOCKOUT || code == BiometricPrompt.ERROR_LOCKOUT_PERMANENT) answer.is("locked");
                    else answer.is("cancel");
                }
            }
        );
        prompt.authenticate(new BiometricPrompt.PromptInfo.Builder().setTitle(title).setNegativeButtonText(other).setAllowedAuthenticators(KIND).setConfirmationRequired(false).build());
    }
}
