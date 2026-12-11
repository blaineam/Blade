import Foundation

/// What a `blade://app/...` request resolves to inside the bundled site.
public struct ResolvedResource: Equatable, Sendable {
    public let fileURL: URL
    public let status: Int
    public let contentType: String
    /// The language from a `/<lang>/…` request that was answered with the English page, so the shell can set
    /// the document language before the first paint. Nil for English and for non-page files.
    public let language: String?

    public init(fileURL: URL, status: Int, contentType: String, language: String? = nil) {
        self.fileURL = fileURL
        self.status = status
        self.contentType = contentType
        self.language = language
    }
}

/// Maps request paths to files in the bundled `web` folder. Directories serve their `index.html`; unknown
/// paths answer with the site's `404.html` (which is the app shell, so client-side routes still render) and
/// status 404. Nothing outside the root is ever served.
public struct WebBundleResolver: Sendable {
    public let root: URL
    public let languages: Set<String>

    /// The site's non-English language codes, as used in `/<code>/…` paths.
    public static let siteLanguages: Set<String> = ["zh-Hans", "ja", "de", "fr", "es", "ko", "pt-BR", "it"]

    public init(root: URL, languages: Set<String> = WebBundleResolver.siteLanguages) {
        self.root = root.standardizedFileURL.resolvingSymlinksInPath()
        self.languages = languages
    }

    /// `urlPath` is the decoded path of the request URL, e.g. `/json-formatter/` or `/assets/app.js`.
    /// Returns nil when even the 404 page is missing.
    public func resolve(urlPath: String) -> ResolvedResource? {
        if let file = lookup(urlPath) {
            return ResolvedResource(fileURL: file, status: 200, contentType: MimeTypes.contentType(forExtension: file.pathExtension))
        }
        // /<lang>/rest with no file of its own: the English page for `rest`, rendered in <lang> by the client.
        let parts = urlPath.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
        if let code = parts.first, languages.contains(code) {
            let rest = "/" + parts.dropFirst().joined(separator: "/")
            if let file = lookup(rest), file.pathExtension == "html" {
                return ResolvedResource(fileURL: file, status: 200, contentType: MimeTypes.contentType(forExtension: "html"), language: code)
            }
            if let notFound = lookup("/404.html") {
                return ResolvedResource(fileURL: notFound, status: 404, contentType: MimeTypes.contentType(forExtension: "html"), language: code)
            }
        }
        let notFound = root.appendingPathComponent("404.html")
        guard FileManager.default.fileExists(atPath: notFound.path) else { return nil }
        return ResolvedResource(fileURL: notFound, status: 404, contentType: MimeTypes.contentType(forExtension: "html"))
    }

    private func lookup(_ urlPath: String) -> URL? {
        guard !urlPath.contains("\0") else { return nil }
        let parts = urlPath.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
        if parts.contains(where: { $0 == ".." || $0 == "." }) { return nil }
        var url = root
        for part in parts { url.appendPathComponent(part) }
        var isDirectory: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory) else { return nil }
        if isDirectory.boolValue { url.appendPathComponent("index.html") }
        let resolved = url.standardizedFileURL.resolvingSymlinksInPath()
        guard resolved.path.hasPrefix(root.path + "/") else { return nil }
        var isDir2: ObjCBool = false
        guard FileManager.default.fileExists(atPath: resolved.path, isDirectory: &isDir2), !isDir2.boolValue else { return nil }
        return resolved
    }
}
