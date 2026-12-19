import BladeKit
import Foundation
import WebKit

/// Runs one tool the way the page would, in a web view nobody sees. The same bundle, bridge and Pro check as the visible app, so
/// results match and a locked tool stays locked. The view lives for one run.
@MainActor
final class HeadlessEngine {
    private let webView: WKWebView
    private let store: StoreEntitlements

    /// What a run gave back: text, files, or both (a text file is shown as text and kept as a file).
    struct Output: Sendable {
        struct File: Sendable, Identifiable { let id = UUID(); let name: String; let type: String; let data: Data }
        var text: String?
        var files: [File]
    }

    /// The app passes its own store (so a purchase made in the app unlocks the engine); Siri and Shortcuts runs make their own.
    init(store given: StoreEntitlements? = nil) {
        let config = WKWebViewConfiguration()
        let webRoot = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)
        config.setURLSchemeHandler(WebBundleSchemeHandler(root: webRoot), forURLScheme: BladeOrigin.scheme)
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        store = given ?? StoreEntitlements(onChange: {})
        NativeBridge(provider: store).install(in: config.userContentController)
        webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 800, height: 600), configuration: config)
        webView.load(URLRequest(url: BladeOrigin.home))
    }

    /// Starts the engine over, so it reads the entitlements again (after a purchase, a restore or a Suite change).
    func reload() { webView.load(URLRequest(url: BladeOrigin.home)) }

    private func waitUntilReady() async throws {
        let deadline = Date().addingTimeInterval(30)
        while Date() < deadline {
            let ready = try? await webView.callAsyncJavaScript("return typeof BladeHeadless === 'object'", contentWorld: .page)
            if (ready as? Bool) == true { return }
            try await Task.sleep(for: .milliseconds(120))
        }
    }

    /// Runs any tool the native screens offer: text in, or files in, text and/or files out.
    func runNative(tool: String, input: String, files: [(name: String, type: String, data: Data)], options: [String: Any]) async throws -> Output {
        try await waitUntilReady()
        let payload = files.map { ["name": $0.name, "type": $0.type, "b64": $0.data.base64EncodedString()] }
        do {
            let value = try await webView.callAsyncJavaScript(
                "await BladeHeadless.ready; return await BladeHeadless.runNative(id, input, files, opts);",
                arguments: ["id": tool, "input": input, "files": payload, "opts": options], contentWorld: .page)
            guard let dict = value as? [String: Any] else { throw IntentFailure.failed("The tool gave no result.") }
            let out = (dict["files"] as? [[String: Any]] ?? []).compactMap { f -> Output.File? in
                guard let name = f["name"] as? String, let b64 = f["b64"] as? String, let data = Data(base64Encoded: b64) else { return nil }
                return Output.File(name: name, type: (f["type"] as? String) ?? "", data: data)
            }
            return Output(text: dict["text"] as? String, files: out)
        } catch let error as IntentFailure {
            throw error
        } catch {
            throw IntentFailure.failed(Self.message(from: error))
        }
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
