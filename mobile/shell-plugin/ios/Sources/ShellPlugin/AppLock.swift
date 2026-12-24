import Foundation
import LocalAuthentication

/// The person's own choice: fingerprint or face before the app shows anything. It guards a
/// phone that is lying around; the server's sign-in is what protects the shop. The page
/// draws the lock and offers the password instead (admin/components/AppLock.tsx).
@MainActor
final class AppLock {
    private static let key = "requital_lock_on"
    private static let away: TimeInterval = 5 * 60
    // The app was just started.
    private var locked = true
    private var leftAt: Date?

    var on: Bool { UserDefaults.standard.bool(forKey: AppLock.key) }
    var isLocked: Bool { on && locked }

    /// "yes", "none" (the phone can, but nothing is set up) or "no".
    var can: String {
        var error: NSError?
        if LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) { return "yes" }
        return error?.code == LAError.biometryNotEnrolled.rawValue ? "none" : "no"
    }

    func set(_ value: Bool) {
        UserDefaults.standard.set(value, forKey: AppLock.key)
        locked = false
    }

    func open() { locked = false }
    func left() { leftAt = Date() }

    /// True when the page has to ask again.
    func back() -> Bool {
        if on, let at = leftAt, Date().timeIntervalSince(at) > AppLock.away { locked = true }
        return isLocked
    }

    /// "ok", "password" (they want that instead), "cancel" or "locked" (too many tries).
    func ask(_ title: String, other: String) async -> String {
        let context = LAContext()
        context.localizedFallbackTitle = other
        do {
            return try await context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: title) ? "ok" : "cancel"
        } catch let error as LAError {
            switch error.code {
            case .userFallback: return "password"
            case .biometryLockout: return "locked"
            default: return "cancel"
            }
        } catch {
            return "cancel"
        }
    }
}
