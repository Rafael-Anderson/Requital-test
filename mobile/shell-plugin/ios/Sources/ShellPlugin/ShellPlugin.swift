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
        CAPPluginMethod(name: "print", returnType: CAPPluginReturnPromise)
    ]

    private var vault: SessionVault?
    private var navigation: ShellNavigation?
    private var printing: PrintJob?
    private var adminUrl = ""

    override public func load() {
        adminUrl = getConfig().getString("adminUrl") ?? ""
        let apiUrl = getConfig().getString("apiUrl") ?? ""
        MainActor.assumeIsolated {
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
    }

    /// The app's own start screen: it waits for the connection, then opens the page again.
    @MainActor
    private func showStart(_ reason: String, _ failed: URL?) {
        guard let local = bridge?.config.localURL, var parts = URLComponents(url: local, resolvingAgainstBaseURL: false) else { return }
        paint(true)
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
