import Foundation
import WebKit

/// Sits in front of Capacitor's own handler: a page that cannot be reached shows the
/// app's own screen. Everything else is passed on untouched.
final class ShellNavigation: NSObject, WKNavigationDelegate {
    private let next: WKNavigationDelegate
    private let failed: (_ reason: String, _ url: URL?) -> Void

    init(next: WKNavigationDelegate, failed: @escaping (String, URL?) -> Void) {
        self.next = next
        self.failed = failed
    }

    override func responds(to selector: Selector!) -> Bool {
        super.responds(to: selector) || next.responds(to: selector)
    }

    override func forwardingTarget(for selector: Selector!) -> Any? {
        next.responds(to: selector) ? next : super.forwardingTarget(for: selector)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        next.webView?(webView, didFailProvisionalNavigation: navigation, withError: error)
        let problem = error as NSError
        // Only the network. A page that was replaced by the next one also "fails".
        guard problem.domain == NSURLErrorDomain, problem.code != NSURLErrorCancelled else { return }
        failed("offline", problem.userInfo[NSURLErrorFailingURLErrorKey] as? URL)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        // A 404 is a real page of ours; only a server that is down is not.
        if response.isForMainFrame, let http = response.response as? HTTPURLResponse, http.statusCode >= 500 {
            decisionHandler(.cancel)
            failed("server", http.url)
            return
        }
        decisionHandler(.allow)
    }
}

/// Only our own pages may talk to the phone. The theme builder shows a shop's page in a
/// frame, and a shop's page may hold somebody else's script.
final class ShellMessageGuard: NSObject, WKScriptMessageHandler {
    private let next: WKScriptMessageHandler
    private let hosts: Set<String>

    init(next: WKScriptMessageHandler, hosts: Set<String>) {
        self.next = next
        self.hosts = hosts
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, hosts.contains(message.frameInfo.securityOrigin.host) else { return }
        next.userContentController(controller, didReceive: message)
    }
}
