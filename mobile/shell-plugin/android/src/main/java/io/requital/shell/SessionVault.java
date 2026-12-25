package io.requital.shell;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.webkit.CookieManager;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Keeps the 30-day refresh token out of the browser's cookie file. At rest it is
 * encrypted with a key that never leaves the phone's Keystore. It is put back in the
 * cookie jar only for the moment the page renews its session, and taken out again.
 *
 * The page never sees the token, and nothing here writes it to a log.
 *
 * The same key also locks away a rider's deliveries as last seen, so that they are there
 * when the app is opened with no signal. They name customers: they go with the session,
 * and after a day.
 */
final class SessionVault {

    private static final String KEY = "requital_session";
    private static final String STORE = "requital_vault";
    private static final String VALUE = "session";
    private static final String PATH = "/auth/refresh";
    private static final String RIDER = "rider";
    private static final String RIDER_AT = "riderAt";
    private static final String RIDER_OPENS = "riderOpens";
    private static final long A_DAY = 24 * 60 * 60 * 1000L;

    private final SharedPreferences prefs;
    private final CookieManager jar = CookieManager.getInstance();
    private final String url;
    private final boolean secure;
    private final String name;

    SessionVault(Context context, String apiUrl) {
        prefs = context.getSharedPreferences(STORE, Context.MODE_PRIVATE);
        url = apiUrl + PATH;
        secure = apiUrl.startsWith("https://");
        // Mirrors STAFF_REFRESH_COOKIE in backend/src/auth/auth.constants.ts.
        name = (secure ? "__Secure-" : "") + "req-staff-rt";
    }

    /** Puts the token where the next renewal request will send it. */
    synchronized void arm() {
        // A token already in the jar is newer: the app was closed between a renewal
        // and stow(). Keep that one, or the server would see an old token used twice.
        stow();
        String token = read(VALUE);
        if (token != null) jar.setCookie(url, name + "=" + token + attributes(60));
    }

    /** Takes the token out of the jar and locks it away. */
    synchronized void stow() {
        String token = inJar();
        if (token == null) return;
        // If the Keystore refuses, the token stays in the jar: signed in, as in a browser.
        if (!write(VALUE, token)) return;
        jar.setCookie(url, name + "=" + attributes(0));
        jar.flush();
    }

    synchronized void forget() {
        prefs.edit().clear().commit();
        jar.removeAllCookies(null);
        jar.flush();
    }

    /** `opens`: the app may start with these when there is no signal. Null takes them away. */
    synchronized boolean keepRider(String data, boolean opens) {
        if (data == null) return prefs.edit().remove(RIDER).remove(RIDER_AT).remove(RIDER_OPENS).commit();
        return write(RIDER, data) && prefs.edit().putLong(RIDER_AT, System.currentTimeMillis()).putBoolean(RIDER_OPENS, opens).commit();
    }

    synchronized String rider() {
        long age = System.currentTimeMillis() - prefs.getLong(RIDER_AT, 0);
        if (age < 0 || age > A_DAY) keepRider(null, false);
        return read(RIDER);
    }

    boolean riderOpens() {
        return prefs.getBoolean(RIDER_OPENS, false) && rider() != null;
    }

    private String attributes(int seconds) {
        return "; Path=" + PATH + "; Max-Age=" + seconds + "; HttpOnly; SameSite=Strict" + (secure ? "; Secure" : "");
    }

    private String inJar() {
        String all = jar.getCookie(url);
        if (all == null) return null;
        for (String pair : all.split(";")) {
            String p = pair.trim();
            if (p.startsWith(name + "=") && p.length() > name.length() + 1) return p.substring(name.length() + 1);
        }
        return null;
    }

    private SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(KEY, null);
        if (existing != null) return existing;
        KeyGenerator maker = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        maker.init(
            new KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return maker.generateKey();
    }

    private boolean write(String name, String text) {
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key());
            byte[] sealed = cipher.doFinal(text.getBytes(StandardCharsets.UTF_8));
            String value = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(sealed, Base64.NO_WRAP);
            return prefs.edit().putString(name, value).commit();
        } catch (Exception e) {
            return false;
        }
    }

    private String read(String name) {
        String value = prefs.getString(name, null);
        if (value == null) return null;
        try {
            String[] parts = value.split(":");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
            return new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception e) {
            // The key is gone (phone restored, lock screen reset): sign in again.
            prefs.edit().remove(name).commit();
            return null;
        }
    }
}
