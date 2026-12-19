import Foundation

/// Content types for the files the bundled site ships. Wrong types matter: WebAssembly only streams with
/// `application/wasm`, and module scripts need a JavaScript type.
public enum MimeTypes {
    private static let table: [String: String] = [
        "html": "text/html", "htm": "text/html", "js": "text/javascript", "mjs": "text/javascript",
        "css": "text/css", "json": "application/json", "webmanifest": "application/manifest+json",
        "wasm": "application/wasm", "svg": "image/svg+xml", "png": "image/png", "jpg": "image/jpeg",
        "jpeg": "image/jpeg", "gif": "image/gif", "webp": "image/webp", "avif": "image/avif",
        "ico": "image/x-icon", "txt": "text/plain", "xml": "application/xml", "woff": "font/woff",
        "woff2": "font/woff2", "ttf": "font/ttf", "otf": "font/otf", "map": "application/json",
        "mp3": "audio/mpeg", "wav": "audio/wav", "mp4": "video/mp4", "webm": "video/webm",
        "pdf": "application/pdf", "zip": "application/zip", "bin": "application/octet-stream",
    ]

    /// The MIME type for a file extension, `application/octet-stream` when unknown.
    public static func type(forExtension ext: String) -> String {
        table[ext.lowercased()] ?? "application/octet-stream"
    }

    /// The `Content-Type` header value: text types carry an explicit UTF-8 charset.
    public static func contentType(forExtension ext: String) -> String {
        let type = type(forExtension: ext)
        let textual = type.hasPrefix("text/") || type == "application/json" || type == "application/manifest+json"
            || type == "image/svg+xml" || type == "application/xml"
        return textual ? "\(type); charset=utf-8" : type
    }
}
