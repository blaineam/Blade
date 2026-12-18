import BladeKit
import SwiftUI
import WebKit

#if os(iOS)
import UIKit
typealias PlatformRepresentable = UIViewRepresentable
#else
import AppKit
typealias PlatformRepresentable = NSViewRepresentable
#endif

/// Owns the web view and the store, so SwiftUI can recreate its view without losing the page.
@MainActor
@Observable
final class WebModel {
    let webView: WKWebView
    private let bridge: NativeBridge
    let store: StoreEntitlements
    let paywall = PaywallModel()
    let delegate = WebDelegate()
    private var observer: (any NSObjectProtocol)?
    private var titleObservation: NSKeyValueObservation?
    /// The page's title (the tool name), shown as the Mac window title.
    var title = "Blade"

    init() {
        let webRoot = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(WebBundleSchemeHandler(root: webRoot), forURLScheme: BladeOrigin.scheme)
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        let reloadBox = ReloadBox()
        let paywall = self.paywall
        #if canImport(MillerSuite)
        store = StoreEntitlements(onChange: { Task { @MainActor in reloadBox.reload() } }, presentPaywall: { await paywall.present() },
                                  suiteCovers: { await BladeSuite.shared.covers() })
        BladeSuite.shared.start { reloadBox.reload() }
        #else
        store = StoreEntitlements(onChange: { Task { @MainActor in reloadBox.reload() } }, presentPaywall: { await paywall.present() })
        #endif
        bridge = NativeBridge(provider: store)
        bridge.install(in: config.userContentController)
        webView = WKWebView(frame: .zero, configuration: config)
        reloadBox.webView = webView
        #if DEBUG
        webView.isInspectable = true
        #endif
        webView.navigationDelegate = delegate
        webView.uiDelegate = delegate
        webView.allowsBackForwardNavigationGestures = true
        #if os(iOS)
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.isOpaque = false
        webView.backgroundColor = .clear
        #endif
        titleObservation = webView.observe(\.title, options: [.new]) { [weak self] view, _ in
            MainActor.assumeIsolated {
                let title = view.title
                self?.title = (title?.isEmpty == false ? title : nil) ?? "Blade"
            }
        }
        Task { await store.start() }
        webView.load(URLRequest(url: Self.startURL()))
        observer = NotificationCenter.default.addObserver(forName: WebCommands.name, object: nil, queue: .main) { [weak self] note in
            guard let command = note.userInfo?["command"] as? WebCommand else { return }
            MainActor.assumeIsolated { self?.perform(command) }
        }
    }

    /// The home page, or in test builds a path given as `-BladeStartPath /slugify/` so QA can open a tool directly.
    private static func startURL() -> URL {
        #if DEBUG
        if let path = UserDefaults.standard.string(forKey: "BladeStartPath"), path.hasPrefix("/"),
           let url = URL(string: path, relativeTo: BladeOrigin.home)?.absoluteURL {
            return url
        }
        #endif
        return BladeOrigin.home
    }

    func perform(_ command: WebCommand) {
        switch command {
        case .home: webView.load(URLRequest(url: BladeOrigin.home))
        case .back: webView.goBack()
        case .forward: webView.goForward()
        case .reload: webView.reload()
        }
    }
}

/// Lets the store's change callback (which is not main-actor) reload the page it does not own.
@MainActor
private final class ReloadBox {
    weak var webView: WKWebView?
    func reload() { webView?.reload() }
}

struct BladeWebView: PlatformRepresentable {
    let model: WebModel

    #if os(iOS)
    func makeUIView(context: Context) -> WKWebView { model.webView }
    func updateUIView(_ view: WKWebView, context: Context) {}
    #else
    func makeNSView(context: Context) -> WKWebView { model.webView }
    func updateNSView(_ view: WKWebView, context: Context) {}
    #endif
}
