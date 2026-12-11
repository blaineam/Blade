import BladeKit
import Foundation
import WebKit

#if os(iOS)
import UIKit
#else
import AppKit
#endif

/// Navigation, dialogs and file downloads. The site never leaves `blade://app/`; any other link opens
/// in the system browser, and files the tools produce go through the system save or share UI.
@MainActor
final class WebDelegate: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private var destinations: [ObjectIdentifier: URL] = [:]

    // MARK: Navigation

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = navigationAction.request.url else { return .cancel }
        if navigationAction.shouldPerformDownload { return .download }
        if BladeOrigin.isTrusted(scheme: url.scheme, host: url.host) { return .allow }
        if ["blob", "data", "about"].contains(url.scheme ?? "") { return .allow }
        if ["http", "https", "mailto"].contains(url.scheme ?? "") { open(url) }
        return .cancel
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse) async -> WKNavigationResponsePolicy {
        navigationResponse.canShowMIMEType ? .allow : .download
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

    /// `target="_blank"` links: external ones go to the browser, and nothing opens a second web view.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, !BladeOrigin.isTrusted(scheme: url.scheme, host: url.host) { open(url) }
        else if let url = navigationAction.request.url { webView.load(URLRequest(url: url)) }
        return nil
    }

    private func open(_ url: URL) {
        #if os(iOS)
        UIApplication.shared.open(url)
        #else
        NSWorkspace.shared.open(url)
        #endif
    }

    // MARK: Downloads

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping @MainActor @Sendable (URL?) -> Void) {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let safeName = suggestedFilename.replacingOccurrences(of: "/", with: "-").isEmpty ? "download" : suggestedFilename.replacingOccurrences(of: "/", with: "-")
        let destination = directory.appendingPathComponent(safeName)
        destinations[ObjectIdentifier(download)] = destination
        completionHandler(destination)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = destinations.removeValue(forKey: ObjectIdentifier(download)) else { return }
        deliver(file)
    }

    func download(_ download: WKDownload, didFailWithError error: any Error, resumeData: Data?) {
        if let file = destinations.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        }
    }

    private func deliver(_ file: URL) {
        #if os(iOS)
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first(where: { $0.activationState == .foregroundActive }),
              var top = scene.keyWindow?.rootViewController else { return }
        while let presented = top.presentedViewController { top = presented }
        let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
        top.present(picker, animated: true)
        #else
        let panel = NSSavePanel()
        panel.nameFieldStringValue = file.lastPathComponent
        panel.canCreateDirectories = true
        panel.begin { response in
            if response == .OK, let target = panel.url {
                try? FileManager.default.removeItem(at: target)
                try? FileManager.default.copyItem(at: file, to: target)
            }
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        }
        #endif
    }

    // MARK: JavaScript dialogs (alert, confirm, prompt would otherwise be silently ignored)

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
        _ = await present(message: message, confirm: false)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
        await present(message: message, confirm: true)
    }

    private func present(message: String, confirm: Bool) async -> Bool {
        #if os(iOS)
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first,
              var top = scene.keyWindow?.rootViewController else { return false }
        while let presented = top.presentedViewController { top = presented }
        return await withCheckedContinuation { continuation in
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: String(localized: "OK"), style: .default) { _ in continuation.resume(returning: true) })
            if confirm { alert.addAction(UIAlertAction(title: String(localized: "Cancel"), style: .cancel) { _ in continuation.resume(returning: false) }) }
            top.present(alert, animated: true)
        }
        #else
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: String(localized: "OK"))
        if confirm { alert.addButton(withTitle: String(localized: "Cancel")) }
        return alert.runModal() == .alertFirstButtonReturn
        #endif
    }
}
