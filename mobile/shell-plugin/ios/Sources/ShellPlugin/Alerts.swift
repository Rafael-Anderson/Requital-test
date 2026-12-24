import Capacitor
import Foundation
import UIKit
import UserNotifications

/// New orders and offers, ringing with the app closed. The backend writes to Apple, and
/// Apple to this phone. What an alert says never names a customer.
final class Alerts: NSObject, NotificationHandlerProtocol {
    static let gotToken = Notification.Name("requitalPushToken")
    static let noToken = Notification.Name("requitalPushFailed")
    private static let wanted = "requital_alerts_on"

    /// An alert for a page that is on the screen, which shows and rings by itself.
    var tellPage: ((_ url: String, _ topic: String) -> Void)?
    /// The page is there to be told (not the "no connection" screen or the sign-in page).
    var listening = false

    private var waiting: [(String?, String?) -> Void] = []

    override init() {
        super.init()
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(token(_:)), name: Alerts.gotToken, object: nil)
        center.addObserver(self, selector: #selector(refused(_:)), name: Alerts.noToken, object: nil)
    }

    var isOn: Bool { UserDefaults.standard.bool(forKey: Alerts.wanted) }

    func state(_ done: @escaping ([String: Any]) -> Void) {
        let on = isOn
        UNUserNotificationCenter.current().getNotificationSettings { s in
            let permission: String
            switch s.authorizationStatus {
            case .notDetermined: permission = "ask"
            case .denied: permission = "blocked"
            default: permission = "on"
            }
            done(["permission": permission, "loud": s.soundSetting != .disabled, "on": on])
        }
    }

    func ask(_ done: @escaping ([String: Any]) -> Void) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in self.state(done) }
    }

    /// Answers with this phone's address, or with what went wrong.
    @MainActor
    func turnOn(_ done: @escaping (String?, String?) -> Void) {
        UserDefaults.standard.set(true, forKey: Alerts.wanted)
        waiting.append(done)
        UIApplication.shared.registerForRemoteNotifications()
    }

    @MainActor
    func turnOff() {
        UserDefaults.standard.set(false, forKey: Alerts.wanted)
        listening = false
        clear()
        UIApplication.shared.unregisterForRemoteNotifications()
    }

    func clear() {
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
    }

    @objc private func token(_ note: Notification) {
        let text = (note.object as? Data)?.map { String(format: "%02x", $0) }.joined()
        answer(text, text == nil ? "no address" : nil)
    }

    @objc private func refused(_ note: Notification) {
        answer(nil, "refused")
    }

    private func answer(_ address: String?, _ error: String?) {
        let all = waiting
        waiting = []
        all.forEach { $0(address, error) }
    }

    func willPresent(notification: UNNotification) -> UNNotificationPresentationOptions {
        let data = notification.request.content.userInfo
        guard isOn, let url = data["url"] as? String else { return [] }
        guard listening else { return [.banner, .list, .sound] }
        tellPage?(url, "")
        return []
    }

    /// Tapped: the same way in as any link (www/start.js, AppBridge.tsx).
    func didReceive(response: UNNotificationResponse) {
        guard let path = response.notification.request.content.userInfo["url"] as? String,
              path.hasPrefix("/"), !path.hasPrefix("//"),
              let url = URL(string: "requital://" + path) else { return }
        DispatchQueue.main.async { UIApplication.shared.open(url) }
    }
}
