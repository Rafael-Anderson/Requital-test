import Capacitor
import Foundation
import UIKit
import WebKit

/// What the admin's phone screens cannot do from a web page. Called from
/// admin/lib/native.ts and www/start.js. No method ever returns a token.
@objc(ShellPlugin)
public class ShellPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ShellPlugin"
    public let jsName = "RequitalShell"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "settings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "look", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "arm", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stow", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "forget", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "print", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "alertState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "alertAsk", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "alertOn", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "alertOff", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "alertListen", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "phoneSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "trackState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "trackAsk", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "trackOn", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "trackOff", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lockState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lockSet", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lockOpen", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "lockShown", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "buzz", returnType: CAPPluginReturnPromise)
    ]

    private var vault: SessionVault?
    private var navigation: ShellNavigation?
    private var printing: PrintJob?
    private var adminUrl = ""
    private var apiUrl = ""
    private let alerts = Alerts()
    private var lock: AppLock?
    private var tracker: Tracker?

    override public func load() {
        adminUrl = getConfig().getString("adminUrl") ?? ""
        apiUrl = getConfig().getString("apiUrl") ?? ""
        alerts.tellPage = { [weak self] url, topic in self?.say("requital:alert", ["url": url, "topic": topic]) }
        bridge?.notificationRouter.pushNotificationHandler = alerts
        MainActor.assumeIsolated {
            lock = AppLock()
            tracker = Tracker()
            guard let webView = bridge?.webView else { return }
            vault = SessionVault(apiUrl: apiUrl, store: webView.configuration.websiteDataStore.httpCookieStore)
            webView.allowsBackForwardNavigationGestures = true

            if let original = webView.navigationDelegate {
                let mine = ShellNavigation(next: original) { [weak self] reason, url in self?.showStart(reason, url) }
                navigation = mine
                webView.navigationDelegate = mine
                if let messages = original as? WKScriptMessageHandler {
                    let hosts = Set([URL(string: adminUrl)?.host, bridge?.config.localURL.host].compactMap { $0 })
                    let controller = webView.configuration.userContentController
                    controller.removeScriptMessageHandler(forName: "bridge")
                    controller.add(ShellMessageGuard(next: messages, hosts: hosts), name: "bridge")
                }
            }
        }
        NotificationCenter.default.addObserver(
            self, selector: #selector(leaving), name: UIApplication.willResignActiveNotification, object: nil)
        NotificationCenter.default.addObserver(
            self, selector: #selector(away), name: UIApplication.didEnterBackgroundNotification, object: nil)
        NotificationCenter.default.addObserver(
            self, selector: #selector(back), name: UIApplication.willEnterForegroundNotification, object: nil)
        NotificationCenter.default.addObserver(
            self, selector: #selector(front), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    /// The app's own start screen: it waits for the connection, then opens the page again.
    @MainActor
    private func showStart(_ reason: String, _ failed: URL?) {
        guard let local = bridge?.config.localURL, var parts = URLComponents(url: local, resolvingAgainstBaseURL: false) else { return }
        paint(true)
        alerts.listening = false
        let address = failed?.absoluteString ?? ""
        parts.path = "/index.html"
        parts.queryItems = [
            URLQueryItem(name: "reason", value: reason),
            URLQueryItem(name: "to", value: address.hasPrefix(adminUrl + "/") ? String(address.dropFirst(adminUrl.count)) : "/")
        ]
        if let url = parts.url { bridge?.webView?.load(URLRequest(url: url)) }
    }

    @objc func settings(_ call: CAPPluginCall) {
        call.resolve([
            "platform": "ios",
            "adminUrl": adminUrl,
            "apiUrl": getConfig().getString("apiUrl") ?? "",
            "version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        ])
    }

    /// The clock and battery follow the page: light on a dark page, dark on a light one.
    @objc func look(_ call: CAPPluginCall) {
        let dark = call.getBool("dark") ?? false
        Task { @MainActor in
            self.paint(dark)
            call.resolve()
        }
    }

    @MainActor
    private func paint(_ dark: Bool) {
        (bridge?.viewController as? CAPBridgeViewController)?.setStatusBarStyle(dark ? .lightContent : .darkContent)
        // Seen when a page is pulled past its end, and behind the keyboard.
        let paper = dark ? UIColor(red: 0.094, green: 0.094, blue: 0.106, alpha: 1) : .white
        bridge?.webView?.backgroundColor = paper
        bridge?.webView?.scrollView.backgroundColor = paper
    }

    @objc func start(_ call: CAPPluginCall) {
        let to = call.getString("to") ?? "/"
        let reason = call.getString("reason") ?? "offline"
        Task { @MainActor in
            self.showStart(reason, URL(string: self.adminUrl + (to.hasPrefix("/") ? to : "/")))
            call.resolve()
        }
    }

    @objc func arm(_ call: CAPPluginCall) {
        Task { @MainActor in
            await self.vault?.arm()
            call.resolve()
        }
    }

    @objc func stow(_ call: CAPPluginCall) {
        Task { @MainActor in
            await self.vault?.stow()
            call.resolve()
        }
    }

    @objc func forget(_ call: CAPPluginCall) {
        Task { @MainActor in
            await self.vault?.forget()
            // The next person on this phone gets nothing of this one.
            self.alerts.turnOff()
            self.tracker?.stop()
            self.lock?.set(false)
            call.resolve()
        }
    }

    @objc func print(_ call: CAPPluginCall) {
        let html = call.getString("html") ?? ""
        let name = call.getString("name") ?? "Requital"
        Task { @MainActor in
            self.printing = PrintJob(html: html, name: name) { [weak self] in
                self?.printing = nil
                call.resolve()
            }
        }
    }

    // MARK: alerts

    private func say(_ event: String, _ detail: [String: String] = [:]) {
        guard let data = try? JSONSerialization.data(withJSONObject: detail), let json = String(data: data, encoding: .utf8) else { return }
        DispatchQueue.main.async {
            self.bridge?.webView?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('\(event)',{detail:\(json)}))")
        }
    }

    @objc func alertState(_ call: CAPPluginCall) {
        alerts.state { call.resolve($0) }
    }

    @objc func alertAsk(_ call: CAPPluginCall) {
        alerts.ask { call.resolve($0) }
    }

    /// Turns them on for this phone and answers with its address.
    @objc func alertOn(_ call: CAPPluginCall) {
        Task { @MainActor in
            self.alerts.turnOn { address, error in
                guard let address else { return call.reject(error ?? "unknown") }
                #if DEBUG
                call.resolve(["address": address, "test": true])
                #else
                call.resolve(["address": address])
                #endif
            }
        }
    }

    @objc func alertOff(_ call: CAPPluginCall) {
        Task { @MainActor in
            self.alerts.turnOff()
            call.resolve()
        }
    }

    @objc func alertListen(_ call: CAPPluginCall) {
        alerts.listening = call.getBool("on") ?? false
        call.resolve()
    }

    /// The phone's own settings page for this app.
    @objc func phoneSettings(_ call: CAPPluginCall) {
        Task { @MainActor in
            var page = UIApplication.openSettingsURLString
            if #available(iOS 16.0, *), call.getString("page") == "alerts" { page = UIApplication.openNotificationSettingsURLString }
            if let url = URL(string: page) { await UIApplication.shared.open(url) }
            call.resolve()
        }
    }

    // MARK: a rider's place

    @MainActor
    private func track() -> [String: Any] {
        ["permission": tracker?.permission ?? "blocked", "gps": true, "on": tracker?.running ?? false]
    }

    @objc func trackState(_ call: CAPPluginCall) {
        Task { @MainActor in call.resolve(self.track()) }
    }

    @objc func trackAsk(_ call: CAPPluginCall) {
        Task { @MainActor in
            self.tracker?.ask { call.resolve(self.track()) }
        }
    }

    /// The address it reports to is the app's own backend, never one the page names.
    @objc func trackOn(_ call: CAPPluginCall) {
        let key = call.getString("key")
        let every = call.getInt("seconds") ?? 20
        Task { @MainActor in
            guard let key, let url = URL(string: self.apiUrl + "/rider-location"), let tracker = self.tracker, tracker.permission == "on" else {
                return call.reject("not allowed")
            }
            tracker.start(url: url, key: key, every: TimeInterval(every))
            call.resolve()
        }
    }

    @objc func trackOff(_ call: CAPPluginCall) {
        Task { @MainActor in
            self.tracker?.stop()
            call.resolve()
        }
    }

    // MARK: fingerprint or face

    @objc func lockState(_ call: CAPPluginCall) {
        Task { @MainActor in
            call.resolve(["can": self.lock?.can ?? "no", "on": self.lock?.on ?? false, "locked": self.lock?.isLocked ?? false])
        }
    }

    /// On only after the finger or face was seen once; off without a question.
    @objc func lockSet(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        let title = call.getString("title") ?? "Requital"
        Task { @MainActor in
            let result = on ? await self.lock?.ask(title, other: "") ?? "cancel" : "ok"
            if result == "ok" { self.lock?.set(on) }
            call.resolve(["result": result])
        }
    }

    @objc func lockOpen(_ call: CAPPluginCall) {
        // True when the page checked the password.
        let done = call.getBool("done") ?? false
        let title = call.getString("title") ?? "Open Requital"
        Task { @MainActor in
            let result = done ? "ok" : await self.lock?.ask(title, other: "Use password") ?? "cancel"
            if result == "ok" { self.lock?.open() }
            call.resolve(["result": result])
        }
    }

    /// The page has drawn its lock, so it may be seen again.
    @objc func lockShown(_ call: CAPPluginCall) {
        Task { @MainActor in
            self.bridge?.webView?.isHidden = false
            call.resolve()
        }
    }

    @objc private func away() {
        MainActor.assumeIsolated {
            lock?.left()
            // The list of open apps shows no orders of a locked app.
            if lock?.on == true { bridge?.webView?.isHidden = true }
        }
    }

    @objc private func back() {
        MainActor.assumeIsolated {
            guard lock?.back() == true else {
                bridge?.webView?.isHidden = false
                return
            }
            bridge?.webView?.isHidden = true
            say("requital:lock")
            // A page that is not the admin (no connection) draws no lock and shows nothing private.
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { self.bridge?.webView?.isHidden = false }
        }
    }

    /// What the alerts said is on the screen now.
    @objc private func front() {
        alerts.clear()
    }

    // MARK: a short buzz

    @objc func buzz(_ call: CAPPluginCall) {
        let no = call.getString("kind") == "no"
        Task { @MainActor in
            UINotificationFeedbackGenerator().notificationOccurred(no ? .error : .success)
            call.resolve()
        }
    }

    /// Belt and braces: whatever the page did, nothing long-lived stays in the store.
    @objc private func leaving() {
        Task { @MainActor in await self.vault?.stow() }
    }
}

@MainActor
private final class PrintJob: NSObject, WKNavigationDelegate {
    private let page: WKWebView
    private let name: String
    private let done: () -> Void

    init(html: String, name: String, done: @escaping () -> Void) {
        let settings = WKWebViewConfiguration()
        settings.defaultWebpagePreferences.allowsContentJavaScript = false
        page = WKWebView(frame: CGRect(x: 0, y: 0, width: 595, height: 842), configuration: settings)
        self.name = name
        self.done = done
        super.init()
        page.navigationDelegate = self
        page.loadHTMLString(html, baseURL: nil)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let info = UIPrintInfo(dictionary: nil)
        info.jobName = name
        info.outputType = .general
        let controller = UIPrintInteractionController.shared
        controller.printInfo = info
        controller.printFormatter = webView.viewPrintFormatter()
        controller.present(animated: true) { _, _, _ in self.done() }
    }
}
