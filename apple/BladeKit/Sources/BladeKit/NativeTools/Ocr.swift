import Foundation
import Vision

extension FolderTools {
    static let imageExtensions: Set<String> = ["png", "jpg", "jpeg", "heic", "heif", "tif", "tiff", "bmp", "gif", "webp"]
    static let maxImages = 500

    /// Reads the text in every image of the picked folder, on this device (Vision). Nothing is uploaded.
    public func ocr(languages: String) async throws -> String {
        try await rate.run("folder") {
            let url: URL
            do { url = try await pick() } catch let r as ToolRefusal { throw r } catch { throw ToolRefusal("No folder was chosen.") }
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            let limit = maxSeconds
            return try await Task.detached(priority: .utility) { try Self.recognizeText(in: url, languages: languages, maxSeconds: limit) }.value
        }
    }

    static func recognizeText(in root: URL, languages: String, maxSeconds: Double) throws -> String {
        let start = Date()
        let keys: [URLResourceKey] = [.isRegularFileKey, .isSymbolicLinkKey]
        guard let walker = FileManager.default.enumerator(at: root, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles, .skipsPackageDescendants]) else { throw ToolRefusal("That folder could not be read.") }
        let base = root.standardizedFileURL.path
        var images: [URL] = []
        for case let f as URL in walker where imageExtensions.contains(f.pathExtension.lowercased()) {
            guard let v = try? f.resourceValues(forKeys: Set(keys)), v.isRegularFile == true, v.isSymbolicLink != true else { continue }
            images.append(f)
            if images.count > maxImages { throw ToolRefusal("That folder has more than \(maxImages) images. Choose a smaller folder.") }
        }
        images.sort { $0.path < $1.path }
        if images.isEmpty { throw ToolRefusal("No images were found in that folder.") }
        let langs = languages.split(whereSeparator: { ", ".contains($0) }).map(String.init).filter { !$0.isEmpty }
        var out: [String] = []; var withText = 0; var unreadable = 0; var truncated = false
        for img in images {
            if Date().timeIntervalSince(start) > maxSeconds { truncated = true; break }
            let name = relative(img, base: base)
            let text: String? = autoreleasepool {
                let req = VNRecognizeTextRequest()
                req.recognitionLevel = .accurate; req.usesLanguageCorrection = true
                if langs.isEmpty { req.automaticallyDetectsLanguage = true } else { req.recognitionLanguages = langs }
                do { try VNImageRequestHandler(url: img, options: [:]).perform([req]) } catch { return nil }
                let lines = (req.results ?? []).sorted { a, b in abs(a.boundingBox.midY - b.boundingBox.midY) > 0.01 ? a.boundingBox.midY > b.boundingBox.midY : a.boundingBox.minX < b.boundingBox.minX }
                return lines.compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
            }
            out.append("== \(name) ==")
            if let text { if text.isEmpty { out.append("(no text found)") } else { withText += 1; out.append(text) } } else { unreadable += 1; out.append("(could not be read)") }
            out.append("")
        }
        var head = "Read \(images.count) images in \(root.lastPathComponent) on this device: text found in \(withText)."
        if unreadable > 0 { head += " \(unreadable) could not be read." }
        if truncated { head += " It took too long, so the rest were skipped." }
        return head + "\n\n" + out.joined(separator: "\n")
    }
}
