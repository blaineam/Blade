import BladeKit
import Foundation
import WebKit
#if os(iOS)
import UIKit
#endif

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
        attachBehindTheApp()
    }

    #if os(iOS)
    /// A web view that is not in any window is treated as hidden: the system slows its timers and stops its animation frames, so scripts that
    /// wait on them can sit forever on a phone. Placed under the app's own screen, almost invisible, it runs like a visible page.
    private func attachBehindTheApp() {
        webView.alpha = 0.01
        webView.isUserInteractionEnabled = false
        webView.accessibilityElementsHidden = true
        Task { @MainActor [weak self] in
            for _ in 0..<100 {
                guard let self else { return }
                if let window = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first {
                    window.insertSubview(self.webView, at: 0)
                    return
                }
                try? await Task.sleep(for: .milliseconds(100))
            }
        }
    }
    #else
    private func attachBehindTheApp() {}   // a Mac view keeps its timers while it is not on screen
    #endif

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

    /// How long a tool may take before the app stops waiting and says so: quick for text, longer for files.
    static func deadline(files: Bool, tool: String = "") -> Double {
        // Device tools wait on the person (a folder picker, a permission prompt) and carry their own limits.
        if tool.hasPrefix("native-") { return 1800 }
        if let v = ProcessInfo.processInfo.environment["BLADE_TOOL_DEADLINE"], let n = Double(v) { return n }
        return files ? 60 : 40
    }

    /// The biggest file the page's scripts take (the file is passed into the page as text, so a huge one would never arrive).
    static let scriptFileLimit = 64 * 1024 * 1024

    /// Runs a tool on files that are on disk. The tools that have a system framework (movies, sound, PDF pages) read the file straight
    /// from disk and take any size; the rest load it (up to a limit that is said plainly) and run in the engine.
    func runFiles(tool: String, files: [(name: String, type: String, url: URL)], options: [String: Any]) async throws -> Output {
        if FileTools.ids.contains(tool), let first = files.first {
            nonisolated(unsafe) let opts = options   // plain values from the page's option controls, only read
            let seconds: Double = ProcessInfo.processInfo.environment["BLADE_TOOL_DEADLINE"].flatMap(Double.init) ?? 1800
            return try await Self.race(seconds: seconds, message: String(localized: "This tool did not finish in \(Int(seconds)) seconds, so Blade stopped it. Try a smaller input, or another tool.")) {
                do {
                    let out = try await FileTools().run(tool: tool, file: first.url, name: first.name, options: opts)
                    return Output(text: out.text, files: try out.files.map { Output.File(name: $0.name, type: $0.type, data: try Data(contentsOf: $0.url, options: .mappedIfSafe)) })
                } catch let r as ToolRefusal { throw IntentFailure.failed(r.message) }
            }
        }
        var loaded: [(name: String, type: String, data: Data)] = []
        for f in files {
            let size = (try? f.url.resourceValues(forKeys: [.fileSizeKey]).fileSize).flatMap { $0 } ?? 0
            if size > Self.scriptFileLimit {
                let have = ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file), limit = ByteCountFormatter.string(fromByteCount: Int64(Self.scriptFileLimit), countStyle: .file)
                throw IntentFailure.failed(String(localized: "This file is \(have). This tool can open files up to \(limit) in the app."))
            }
            loaded.append((f.name, f.type, try Data(contentsOf: f.url, options: .mappedIfSafe)))
        }
        return try await runNative(tool: tool, input: "", files: loaded, options: options)
    }

    /// Runs `work` off the main actor and gives up after `seconds` with `message`, even if the work never returns.
    static func race(seconds: Double, message: String, _ work: @escaping @Sendable () async throws -> Output) async throws -> Output {
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Output, any Error>) in
            let once = Once(cont)
            let task = Task.detached { do { once.resume(.success(try await work())) } catch { once.resume(.failure(error)) } }
            Task.detached {
                try? await Task.sleep(for: .seconds(seconds))
                if once.resume(.failure(IntentFailure.failed(message))) { task.cancel() }
            }
        }
    }

    /// Runs any tool the native screens offer: text in, or files in, text and/or files out. A tool that never answers (a page script
    /// that waits for something this hidden view cannot give it) ends with a clear message instead of spinning, and the engine starts over.
    func runNative(tool: String, input: String, files: [(name: String, type: String, data: Data)], options: [String: Any]) async throws -> Output {
        try await waitUntilReady()
        let payload = files.map { ["name": $0.name, "type": $0.type, "b64": $0.data.base64EncodedString()] }
        let seconds = Self.deadline(files: !files.isEmpty, tool: tool)
        let call = Task { @MainActor () throws -> Output in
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
        let timer = Task { @MainActor in
            try await Task.sleep(for: .seconds(seconds))
            call.cancel()
            reload()   // the stuck script goes with the old page
        }
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Output, any Error>) in
                let once = Once(cont)
                Task { @MainActor in
                    let r = await call.result
                    timer.cancel()
                    once.resume(r.mapError { $0 })
                }
                Task { @MainActor in
                    _ = await timer.result
                    if !timer.isCancelled { once.resume(.failure(IntentFailure.failed(String(localized: "This tool did not finish in \(Int(seconds)) seconds, so Blade stopped it. Try a smaller input, or another tool.")))) }
                }
            }
        } onCancel: { call.cancel(); timer.cancel() }
    }

    /// Resumes a continuation once, from whichever of the run and its timer finishes first.
    fileprivate final class Once: @unchecked Sendable {
        private var cont: CheckedContinuation<Output, any Error>?
        private let lock = NSLock()
        init(_ c: CheckedContinuation<Output, any Error>) { cont = c }
        @discardableResult func resume(_ result: Result<Output, any Error>) -> Bool {
            lock.lock(); let c = cont; cont = nil; lock.unlock()
            c?.resume(with: result)
            return c != nil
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
