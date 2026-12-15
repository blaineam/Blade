import BladeKit
import Foundation
import WebKit

/// Runs one tool the way the page would, in a web view nobody sees. The same bundle, bridge and Pro check as the visible app, so
/// results match and a locked tool stays locked. The view lives for one run.
@MainActor
final class HeadlessEngine {
    private let webView: WKWebView
    private let store: StoreEntitlements

    init() {
        let config = WKWebViewConfiguration()
        let webRoot = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)
        config.setURLSchemeHandler(WebBundleSchemeHandler(root: webRoot), forURLScheme: BladeOrigin.scheme)
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        store = StoreEntitlements(onChange: {})
        NativeBridge(provider: store).install(in: config.userContentController)
        webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 800, height: 600), configuration: config)
        webView.load(URLRequest(url: BladeOrigin.home))
    }

    /// Waits for the page to publish `BladeHeadless`, then runs the tool and returns its text.
    func run(tool: String, input: String, options: [String: Any]) async throws -> String {
        let deadline = Date().addingTimeInterval(30)
        while Date() < deadline {
            let ready = try? await webView.callAsyncJavaScript("return typeof BladeHeadless === 'object'", contentWorld: .page)
            if (ready as? Bool) == true { break }
            try await Task.sleep(for: .milliseconds(120))
        }
        do {
            let value = try await webView.callAsyncJavaScript(
                "await BladeHeadless.ready; return await BladeHeadless.run(id, input, opts);",
                arguments: ["id": tool, "input": input, "opts": options], contentWorld: .page)
            guard let text = value as? String else { throw IntentFailure.failed("The tool gave no text.") }
            return text
        } catch let error as IntentFailure {
            throw error
        } catch {
            throw IntentFailure.failed(Self.message(from: error))
        }
    }

    /// The page's error text sits in the NSError's user info under the JavaScript exception message.
    private static func message(from error: any Error) -> String {
        let ns = error as NSError
        if let m = ns.userInfo["WKJavaScriptExceptionMessage"] as? String, !m.isEmpty { return m }
        return ns.localizedDescription
    }
}
