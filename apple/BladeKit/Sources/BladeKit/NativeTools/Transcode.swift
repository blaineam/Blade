import AVFoundation
import Foundation

extension FolderTools {
    static let outputFolderName = "Blade converted"
    static let maxMedia = 200
    private static let videoExtensions: Set<String> = ["mov", "mp4", "m4v"]
    private static let audioExtensions: Set<String> = ["m4a", "mp3", "wav", "aif", "aiff", "caf", "aac"]

    struct TranscodePreset { var avPreset: String; var type: AVFileType; var ext: String; var audioOnly: Bool }

    static let presets: [String: TranscodePreset] = [
        "h264-1080": .init(avPreset: AVAssetExportPreset1920x1080, type: .mp4, ext: "mp4", audioOnly: false),
        "h264-720": .init(avPreset: AVAssetExportPreset1280x720, type: .mp4, ext: "mp4", audioOnly: false),
        "hevc-1080": .init(avPreset: AVAssetExportPresetHEVC1920x1080, type: .mp4, ext: "mp4", audioOnly: false),
        "hevc-4k": .init(avPreset: AVAssetExportPresetHEVC3840x2160, type: .mp4, ext: "mp4", audioOnly: false),
        "audio-m4a": .init(avPreset: AVAssetExportPresetAppleM4A, type: .m4a, ext: "m4a", audioOnly: true),
    ]

    /// Converts every video (or audio file) in the picked folder with the device's hardware encoders. Results go into a
    /// "Blade converted" folder inside it; the originals are never touched.
    public func transcode(preset: String, overwrite: Bool) async throws -> String {
        try await rate.run("folder") {
            guard let p = Self.presets[preset] else { throw ToolRefusal("Choose one of the conversion presets.") }
            let url: URL
            do { url = try await pick() } catch let r as ToolRefusal { throw r } catch { throw ToolRefusal("No folder was chosen.") }
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            let limit = Self.transcodeSeconds
            return try await Task.detached(priority: .utility) { try await Self.transcodeFiles(in: url, preset: p, overwrite: overwrite, maxSeconds: limit) }.value
        }
    }

    /// A long batch is expected here, but not an endless one.
    static let transcodeSeconds: Double = 3 * 3600

    /// Synchronous on purpose: directory enumerators cannot be iterated from async code.
    static func mediaFiles(in root: URL, accepted: Set<String>, skipping outBase: String) throws -> [URL] {
        let keys: [URLResourceKey] = [.isRegularFileKey, .isSymbolicLinkKey]
        guard let walker = FileManager.default.enumerator(at: root, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles, .skipsPackageDescendants]) else { throw ToolRefusal("That folder could not be read.") }
        var files: [URL] = []
        for case let f as URL in walker where accepted.contains(f.pathExtension.lowercased()) {
            if f.standardizedFileURL.path.hasPrefix(outBase + "/") { continue }
            guard let v = try? f.resourceValues(forKeys: Set(keys)), v.isRegularFile == true, v.isSymbolicLink != true else { continue }
            files.append(f)
            if files.count > maxMedia { throw ToolRefusal("That folder has more than \(maxMedia) media files. Choose a smaller folder.") }
        }
        return files
    }

    static func transcodeFiles(in root: URL, preset: TranscodePreset, overwrite: Bool, maxSeconds: Double) async throws -> String {
        let start = Date()
        let outRoot = root.appendingPathComponent(outputFolderName)
        let base = root.standardizedFileURL.path
        let accepted = preset.audioOnly ? videoExtensions.union(audioExtensions) : videoExtensions
        var files = try mediaFiles(in: root, accepted: accepted, skipping: outRoot.standardizedFileURL.path)
        files.sort { $0.path < $1.path }
        if files.isEmpty { throw ToolRefusal(preset.audioOnly ? "No audio or video files were found in that folder." : "No video files were found in that folder.") }

        var lines: [String] = []; var converted = 0, skipped = 0, failed = 0; var before: Int64 = 0, after: Int64 = 0; var stopped = false
        for f in files {
            if Date().timeIntervalSince(start) > maxSeconds { stopped = true; break }
            let rel = relative(f, base: base)
            let dest = outRoot.appendingPathComponent(rel).deletingPathExtension().appendingPathExtension(preset.ext)
            if FileManager.default.fileExists(atPath: dest.path) && !overwrite { skipped += 1; lines.append("\(rel): already converted, skipped"); continue }
            let t0 = Date()
            do {
                try FileManager.default.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
                try? FileManager.default.removeItem(at: dest)
                let asset = AVURLAsset(url: f)
                guard await AVAssetExportSession.compatibility(ofExportPreset: preset.avPreset, with: asset, outputFileType: preset.type) else {
                    skipped += 1; lines.append("\(rel): this preset cannot be used for this file, skipped"); continue
                }
                guard let session = AVAssetExportSession(asset: asset, presetName: preset.avPreset) else {
                    skipped += 1; lines.append("\(rel): could not start the converter, skipped"); continue
                }
                try await session.export(to: dest, as: preset.type)
                let a = (try? f.resourceValues(forKeys: [.fileSizeKey]).fileSize).flatMap { $0 } ?? 0
                let b = (try? dest.resourceValues(forKeys: [.fileSizeKey]).fileSize).flatMap { $0 } ?? 0
                before += Int64(a); after += Int64(b); converted += 1
                lines.append("\(rel): \(bytes(Int64(a))) -> \(bytes(Int64(b))) in \(Int(Date().timeIntervalSince(t0).rounded())) s")
            } catch {
                try? FileManager.default.removeItem(at: dest)
                failed += 1; lines.append("\(rel): failed (\(error.localizedDescription))")
            }
        }
        var head = "Converted \(converted) of \(files.count) files with the hardware encoder into \"\(outputFolderName)\" inside \(root.lastPathComponent): \(bytes(before)) -> \(bytes(after))."
        if skipped > 0 { head += " Skipped \(skipped)." }
        if failed > 0 { head += " Failed \(failed)." }
        if stopped { head += " It ran out of time, so the rest were left for the next run." }
        return head + "\nYour original files were not changed.\n\n" + lines.joined(separator: "\n")
    }
}
