import BladeKit
import Foundation
import WebKit

/// Serves the bundled site at `blade://app/`. A custom origin keeps the site's own paths (`/json-formatter/`)
/// working unchanged, gives it real same-origin storage, and cannot be reached from any other page.
final class WebBundleSchemeHandler: NSObject, WKURLSchemeHandler {
    private let resolver: WebBundleResolver

    init(root: URL) {
        resolver = WebBundleResolver(root: root)
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: any WKURLSchemeTask) {
        let url = urlSchemeTask.request.url ?? BladeOrigin.home
        guard BladeOrigin.isTrusted(scheme: url.scheme, host: url.host),
              let resource = resolver.resolve(urlPath: url.path),
              var data = try? Data(contentsOf: resource.fileURL, options: .mappedIfSafe)
        else {
            urlSchemeTask.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        // A translated URL gets the English page; setting its language now keeps the first paint correct.
        if let language = resource.language, let html = String(data: data, encoding: .utf8),
           let range = html.range(of: "<html lang=\"en\"") {
            data = Data(html.replacingCharacters(in: range, with: "<html lang=\"\(language)\"").utf8)
        }
        let headers = [
            "Content-Type": resource.contentType,
            "Content-Length": String(data.count),
            "Cache-Control": "no-store",
            "Access-Control-Allow-Origin": "blade://app",
        ]
        guard let response = HTTPURLResponse(url: url, statusCode: resource.status, httpVersion: "HTTP/1.1", headerFields: headers) else {
            urlSchemeTask.didFailWithError(URLError(.badServerResponse))
            return
        }
        urlSchemeTask.didReceive(response)
        urlSchemeTask.didReceive(data)
        urlSchemeTask.didFinish()
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: any WKURLSchemeTask) {}
}
