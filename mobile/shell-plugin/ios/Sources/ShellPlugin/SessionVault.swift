import Foundation
import Security
import WebKit

/// Keeps the 30-day refresh token out of the browser's cookie store. At rest it is in
/// the iPhone's Keychain, for this device only and never in a backup. It is put back in
/// the cookie store only for the moment the page renews its session, and taken out again.
///
/// The page never sees the token, and nothing here writes it to a log.
@MainActor
final class SessionVault {
    private let account = "session"
    private let service = "io.requital.app.session"
    private let path = "/auth/refresh"
    private let host: String
    private let secure: Bool
    private let name: String
    private let store: WKHTTPCookieStore

    init(apiUrl: String, store: WKHTTPCookieStore) {
        let url = URL(string: apiUrl)
        host = url?.host ?? ""
        secure = url?.scheme == "https"
        // Mirrors STAFF_REFRESH_COOKIE in backend/src/auth/auth.constants.ts.
        name = (secure ? "__Secure-" : "") + "req-staff-rt"
        self.store = store
        // The Keychain outlives the app. Somebody who deletes the app and installs it
        // again (or a new owner of the phone) starts signed out.
        if !UserDefaults.standard.bool(forKey: "requital_installed") {
            erase()
            UserDefaults.standard.set(true, forKey: "requital_installed")
        }
    }

    /// Puts the token where the next renewal request will send it.
    func arm() async {
        // A token already in the store is newer: the app was closed between a renewal
        // and stow(). Keep that one, or the server would see an old token used twice.
        await stow()
        guard let token = read() else { return }
        var properties: [HTTPCookiePropertyKey: Any] = [
            .name: name,
            .value: token,
            .domain: host,
            .path: path,
            .expires: Date().addingTimeInterval(60),
            .sameSitePolicy: HTTPCookieStringPolicy.sameSiteStrict.rawValue,
            HTTPCookiePropertyKey("HttpOnly"): "TRUE"
        ]
        if secure { properties[.secure] = "TRUE" }
        if let cookie = HTTPCookie(properties: properties) { await store.setCookie(cookie) }
    }

    /// Takes the token out of the store and locks it away.
    func stow() async {
        for cookie in await store.allCookies() where cookie.name == name && cookie.domain == host && !cookie.value.isEmpty {
            // If the Keychain refuses, the token stays: signed in, as in a browser.
            if write(cookie.value) { await store.deleteCookie(cookie) }
        }
    }

    func forget() async {
        erase()
        for cookie in await store.allCookies() { await store.deleteCookie(cookie) }
    }

    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    private func write(_ token: String) -> Bool {
        let value: [String: Any] = [
            kSecValueData as String: Data(token.utf8),
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        ]
        let updated = SecItemUpdate(query as CFDictionary, value as CFDictionary)
        if updated == errSecSuccess { return true }
        guard updated == errSecItemNotFound else { return false }
        return SecItemAdd(query.merging(value) { $1 } as CFDictionary, nil) == errSecSuccess
    }

    private func read() -> String? {
        var found: CFTypeRef?
        let ask = query.merging([kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]) { $1 }
        guard SecItemCopyMatching(ask as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private func erase() {
        SecItemDelete(query as CFDictionary)
    }
}
