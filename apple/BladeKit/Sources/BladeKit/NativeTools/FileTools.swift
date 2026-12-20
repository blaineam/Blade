import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import PDFKit
import UniformTypeIdentifiers

/// File tools that run on the system's own frameworks instead of the page's scripts: nothing is loaded whole into memory or
/// passed through the web view, so a 300 MB movie is read from disk as it is needed. The tools take the picked file's address
/// (a temporary copy the app made) and give back the files they wrote.
public struct FileTools: Sendable {
    /// The tools handled here. Everything else goes to the page's engine (with a size limit).
    public static let ids: Set<String> = ["media-info", "video-frame", "video-to-gif", "remove-audio", "extract-audio", "trim-media", "video-converter", "video-compressor", "audio-converter", "pdf-info", "pdf-to-png", "pdf-to-jpg"]

    public struct Output: Sendable {
        public var text: String?
        public var files: [(name: String, type: String, url: URL)]
    }

    public init() {}

    public func run(tool: String, file: URL, name: String, options o: [String: Any], progress: (@Sendable (Double) -> Void)? = nil) async throws -> Output {
        func s(_ k: String, _ d: String = "") -> String { (o[k] as? String) ?? (o[k] as? Double).map { String($0) } ?? d }
        func d(_ k: String, _ def: Double) -> Double { (o[k] as? Double) ?? (o[k] as? Int).map(Double.init) ?? (o[k] as? String).flatMap(Double.init) ?? def }
        let base = (name as NSString).deletingPathExtension
        switch tool {
        case "media-info": return .init(text: try await mediaInfo(file, name: name), files: [])
        case "video-frame": return try await frames(file, base: base, start: d("time", 0), count: Int(d("count", 1)), format: s("format", "png"), width: Int(d("width", 0)), quality: d("quality", 90) / 100)
        case "video-to-gif": return try await animation(file, base: base, format: s("format", "gif"), start: d("start", 0), length: d("length", 5), fps: Int(d("fps", 10)), width: Int(d("width", 480)), loop: Int(d("loop", 0)))
        case "remove-audio": return try await export(file, base: base, preset: AVAssetExportPresetPassthrough, type: s("format", "same") == "mov" || name.lowercased().hasSuffix(".mov") && s("format", "same") == "same" ? .mov : .mp4, ext: s("format", "same") == "mov" || name.lowercased().hasSuffix(".mov") && s("format", "same") == "same" ? "mov" : "mp4", suffix: "-silent", dropAudio: true, progress: progress)
        case "extract-audio": return try await audio(file, base: base, format: s("format", "same"), progress: progress)
        case "trim-media": return try await trim(file, name: name, start: s("start", "0"), end: s("end"), progress: progress)
        case "video-converter": return try await convertVideo(file, base: base, format: s("format", "mp4"), height: Int(d("height", 0)), quality: s("quality", "auto"), dropAudio: s("audio", "keep") == "remove", progress: progress)
        case "video-compressor": return try await convertVideo(file, base: base, format: "mp4", height: Int(d("height", 720)), quality: s("quality", "low"), dropAudio: s("audio", "keep") == "remove", progress: progress)
        case "audio-converter": return try await audio(file, base: base, format: s("format", "m4a"), progress: progress)
        case "pdf-info": return .init(text: try pdfInfo(file), files: [])
        case "pdf-to-png", "pdf-to-jpg": return try pdfPages(file, base: base, pages: s("pages"), dpi: Int(d("dpi", 150)), jpeg: tool == "pdf-to-jpg")
        default: throw ToolRefusal("This tool is not available here.")
        }
    }

    // MARK: Info

    static func clock(_ seconds: Double) -> String {
        guard seconds.isFinite, seconds >= 0 else { return "?" }
        let total = Int(seconds), h = total / 3600, m = (total % 3600) / 60, sec = seconds - Double(h * 3600 + m * 60)
        let secText = String(format: sec < 10 ? "0%.1f" : "%.1f", sec)
        return h > 0 ? String(format: "%d:%02d:%@", h, m, secText) : String(format: "%d:%@", m, secText)
    }

    static func codecName(_ sub: FourCharCode) -> String {
        let code = String(bytes: [UInt8((sub >> 24) & 255), UInt8((sub >> 16) & 255), UInt8((sub >> 8) & 255), UInt8(sub & 255)], encoding: .macOSRoman) ?? "?"
        switch code {
        case "avc1", "avc3": return "h264"
        case "hvc1", "hev1": return "hevc"
        case "mp4a": return "aac"
        case ".mp3", "mp3 ": return "mp3"
        case "lpcm": return "pcm"
        case "ap4h", "ap4x", "apch", "apcn", "apcs", "apco": return "prores"
        case "av01": return "av1"
        case "vp09": return "vp9"
        case "alac": return "alac"
        case "ac-3": return "ac3"
        case "ec-3": return "eac3"
        case "fLaC", "flac": return "flac"
        case "opus", "Opus": return "opus"
        default: return code.trimmingCharacters(in: .whitespaces)
        }
    }

    func mediaInfo(_ url: URL, name: String) async throws -> String {
        let asset = AVURLAsset(url: url)
        guard (try? await asset.load(.isReadable)) == true else { throw ToolRefusal("Blade cannot read this as audio or video. Try MP4, MOV, M4A, MP3, WAV, AIFF or CAF.") }
        let duration = try await asset.load(.duration).seconds
        let tracks = try await asset.load(.tracks)
        let ext = (name as NSString).pathExtension.lowercased()
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize).flatMap { $0 } ?? 0
        var lines = ["Format: \(ext.isEmpty ? "?" : ext)", "Duration: \(Self.clock(duration))", "Size: \(ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file))"]
        for track in tracks {
            let formats = try await track.load(.formatDescriptions)
            let codec = formats.first.map { Self.codecName(CMFormatDescriptionGetMediaSubType($0)) } ?? "?"
            let rate = try await track.load(.estimatedDataRate)
            let bitrate = rate > 0 ? " · \(rate >= 1_000_000 ? String(format: "%.1f Mbps", rate / 1_000_000) : "\(Int(rate / 1000)) kbps")" : ""
            switch track.mediaType {
            case .video:
                let natural = try await track.load(.naturalSize), transform = try await track.load(.preferredTransform)
                let shown = natural.applying(transform), fps = try await track.load(.nominalFrameRate)
                lines.append("Video: \(codec) · \(Int(abs(shown.width)))×\(Int(abs(shown.height)))\(fps > 0 ? " · \((fps * 100).rounded() / 100) fps" : "")\(bitrate)")
            case .audio:
                var hz = 0, channels = 0
                if let f = formats.first, let desc = CMAudioFormatDescriptionGetStreamBasicDescription(f)?.pointee { hz = Int(desc.mSampleRate); channels = Int(desc.mChannelsPerFrame) }
                lines.append("Audio: \(codec) · \(hz) Hz · \(channels) channels\(bitrate)")
            default: lines.append("Other track: \(codec)")
            }
        }
        var tags: [String] = []
        for item in (try? await asset.load(.commonMetadata)) ?? [] {
            guard let key = item.commonKey?.rawValue, ["title", "artist", "albumName", "type", "creationDate", "make", "model", "software", "location"].contains(key),
                  let v = try? await item.load(.stringValue), !v.isEmpty else { continue }
            tags.append("\(key == "albumName" ? "album" : key): \(String(v.prefix(200)))")
        }
        if !tags.isEmpty { lines.append(""); lines += tags }
        return lines.joined(separator: "\n")
    }

    // MARK: Pictures from video

    private func generator(_ asset: AVURLAsset, width: Int) -> AVAssetImageGenerator {
        let g = AVAssetImageGenerator(asset: asset)
        g.appliesPreferredTrackTransform = true
        g.requestedTimeToleranceBefore = .zero; g.requestedTimeToleranceAfter = .zero
        if width > 0 { g.maximumSize = CGSize(width: CGFloat(width), height: 0) }
        return g
    }

    private func temp(_ name: String) throws -> URL {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("blade-out-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent(name)
    }

    static func write(_ image: CGImage, to url: URL, type: UTType, quality: Double = 0.9) throws {
        guard let dest = CGImageDestinationCreateWithURL(url as CFURL, type.identifier as CFString, 1, nil) else { throw ToolRefusal("That picture format cannot be written here.") }
        CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { throw ToolRefusal("The picture could not be saved.") }
    }

    func frames(_ url: URL, base: String, start: Double, count: Int, format: String, width: Int, quality: Double) async throws -> Output {
        let asset = AVURLAsset(url: url)
        let duration = try await asset.load(.duration).seconds
        guard (try await asset.loadTracks(withMediaType: .video)).first != nil else { throw ToolRefusal("This file has no video.") }
        let n = max(1, min(count, 60)), first = max(0, min(start, max(0, duration - 0.05)))
        let step = n > 1 ? (duration - first) / Double(n) : 0
        let jpeg = format == "jpeg" || format == "jpg"
        var files: [(name: String, type: String, url: URL)] = []
        let g = generator(asset, width: width)
        for i in 0..<n {
            let t = CMTime(seconds: first + Double(i) * step, preferredTimescale: 600)
            let (image, _) = try await g.image(at: t)
            let out = try temp("\(base)-frame-\(i + 1).\(jpeg ? "jpg" : "png")")
            try Self.write(image, to: out, type: jpeg ? .jpeg : .png, quality: quality)
            files.append((out.lastPathComponent, jpeg ? "image/jpeg" : "image/png", out))
        }
        return .init(text: format == "webp" ? "WebP is not available here, so the picture was saved as PNG." : nil, files: files)
    }

    func animation(_ url: URL, base: String, format: String, start: Double, length: Double, fps: Int, width: Int, loop: Int) async throws -> Output {
        guard format != "webp" else { throw ToolRefusal("WebP output is not available here. Choose GIF or PNG.") }
        let asset = AVURLAsset(url: url)
        let duration = try await asset.load(.duration).seconds
        guard (try await asset.loadTracks(withMediaType: .video)).first != nil else { throw ToolRefusal("This file has no video.") }
        let rate = max(1, min(fps, 30)), from = max(0, min(start, duration)), span = max(0.1, min(length, duration - from, 30))
        let count = max(1, min(Int(span * Double(rate)), 300))
        let apng = format == "png"
        let out = try temp("\(base).\(apng ? "png" : "gif")")
        guard let dest = CGImageDestinationCreateWithURL(out as CFURL, (apng ? UTType.png : UTType.gif).identifier as CFString, count, nil) else { throw ToolRefusal("That format cannot be written here.") }
        let key = apng ? kCGImagePropertyPNGDictionary : kCGImagePropertyGIFDictionary
        CGImageDestinationSetProperties(dest, [key: [apng ? kCGImagePropertyAPNGLoopCount : kCGImagePropertyGIFLoopCount: loop]] as CFDictionary)
        let g = generator(asset, width: max(16, min(width, 1080)))
        g.requestedTimeToleranceBefore = CMTime(seconds: 0.05, preferredTimescale: 600); g.requestedTimeToleranceAfter = CMTime(seconds: 0.05, preferredTimescale: 600)
        for i in 0..<count {
            let (image, _) = try await g.image(at: CMTime(seconds: from + Double(i) / Double(rate), preferredTimescale: 600))
            CGImageDestinationAddImage(dest, image, [key: [apng ? kCGImagePropertyAPNGDelayTime : kCGImagePropertyGIFDelayTime: 1.0 / Double(rate)]] as CFDictionary)
        }
        guard CGImageDestinationFinalize(dest) else { throw ToolRefusal("The animation could not be saved.") }
        return .init(text: nil, files: [(out.lastPathComponent, apng ? "image/apng" : "image/gif", out)])
    }

    // MARK: Export (hardware encoders)

    func export(_ url: URL, base: String, preset: String, type: AVFileType, ext: String, suffix: String, dropAudio: Bool = false, range: CMTimeRange? = nil, progress: (@Sendable (Double) -> Void)? = nil) async throws -> Output {
        var asset: AVAsset = AVURLAsset(url: url)
        if dropAudio {
            let comp = AVMutableComposition()
            let duration = try await asset.load(.duration)
            for track in try await asset.loadTracks(withMediaType: .video) {
                guard let t = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else { continue }
                try t.insertTimeRange(CMTimeRange(start: .zero, duration: duration), of: track, at: .zero)
                t.preferredTransform = try await track.load(.preferredTransform)
            }
            guard !comp.tracks.isEmpty else { throw ToolRefusal("This file has no video.") }
            asset = comp
        }
        guard await AVAssetExportSession.compatibility(ofExportPreset: preset, with: asset, outputFileType: type) else { throw ToolRefusal("This file cannot be converted that way on this device.") }
        guard let session = AVAssetExportSession(asset: asset, presetName: preset) else { throw ToolRefusal("The converter could not start.") }
        if let range { session.timeRange = range }
        let out = try temp("\(base)\(suffix).\(ext)")
        try await session.export(to: out, as: type)
        let mime = type == .mov ? "video/quicktime" : type == .m4a ? "audio/mp4" : type == .wav ? "audio/wav" : type == .aiff ? "audio/aiff" : "video/mp4"
        let size = (try? out.resourceValues(forKeys: [.fileSizeKey]).fileSize).flatMap { $0 } ?? 0
        return .init(text: "\(out.lastPathComponent) · \(ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file))", files: [(out.lastPathComponent, mime, out)])
    }

    func convertVideo(_ url: URL, base: String, format: String, height: Int, quality: String, dropAudio: Bool, progress: (@Sendable (Double) -> Void)?) async throws -> Output {
        guard format == "mp4" || format == "mov" else { throw ToolRefusal("Choose MP4 or MOV: WebM and MKV are not available here.") }
        let preset: String
        switch height {
        case 0: preset = quality == "very-low" || quality == "low" ? AVAssetExportPresetMediumQuality : AVAssetExportPresetHighestQuality
        case 1..<360: preset = AVAssetExportPreset640x480
        case 360..<540: preset = AVAssetExportPreset640x480
        case 540..<900: preset = AVAssetExportPreset1280x720
        case 900..<1500: preset = AVAssetExportPreset1920x1080
        default: preset = AVAssetExportPreset3840x2160
        }
        return try await export(url, base: base, preset: preset, type: format == "mov" ? .mov : .mp4, ext: format, suffix: height > 0 ? "-\(height)p" : "-converted", dropAudio: dropAudio, progress: progress)
    }

    func audio(_ url: URL, base: String, format: String, progress: (@Sendable (Double) -> Void)?) async throws -> Output {
        let asset = AVURLAsset(url: url)
        guard (try await asset.loadTracks(withMediaType: .audio)).first != nil else { throw ToolRefusal("This file has no sound.") }
        switch format {
        case "wav": return try await wavOrAiff(asset, base: base, type: .wav, ext: "wav")
        case "same", "m4a": return try await export(url, base: base, preset: AVAssetExportPresetAppleM4A, type: .m4a, ext: "m4a", suffix: "", progress: progress)
        default: throw ToolRefusal("MP3, Ogg and FLAC are not available here. Choose M4A or WAV.")
        }
    }

    private func wavOrAiff(_ asset: AVURLAsset, base: String, type: AVFileType, ext: String) async throws -> Output {
        guard let track = try await asset.loadTracks(withMediaType: .audio).first else { throw ToolRefusal("This file has no sound.") }
        let reader = try AVAssetReader(asset: asset)
        let settings: [String: Any] = [AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false]
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: settings)
        reader.add(output)
        let out = try temp("\(base).\(ext)")
        let writer = try AVAssetWriter(outputURL: out, fileType: type)
        let input = AVAssetWriterInput(mediaType: .audio, outputSettings: settings)
        writer.add(input)
        guard reader.startReading(), writer.startWriting() else { throw ToolRefusal("The audio could not be read.") }
        writer.startSession(atSourceTime: .zero)
        while reader.status == .reading {
            while !input.isReadyForMoreMediaData { try await Task.sleep(for: .milliseconds(5)) }
            guard let buffer = output.copyNextSampleBuffer() else { break }
            input.append(buffer)
        }
        input.markAsFinished()
        await writer.finishWriting()
        guard writer.status == .completed else { throw ToolRefusal("The audio could not be written.") }
        return .init(text: nil, files: [(out.lastPathComponent, type == .wav ? "audio/wav" : "audio/aiff", out)])
    }

    func trim(_ url: URL, name: String, start: String, end: String, progress: (@Sendable (Double) -> Void)?) async throws -> Output {
        func seconds(_ text: String) throws -> Double? {
            let t = text.trimmingCharacters(in: .whitespaces)
            if t.isEmpty { return nil }
            guard t.range(of: #"^\d+(\.\d+)?(:\d{1,2}(\.\d+)?){0,2}$"#, options: .regularExpression) != nil else { throw ToolRefusal("Write times as seconds (90) or minutes and seconds (1:30).") }
            return t.split(separator: ":").reduce(0.0) { $0 * 60 + (Double($1) ?? 0) }
        }
        let asset = AVURLAsset(url: url)
        let duration = try await asset.load(.duration).seconds
        let from = try seconds(start) ?? 0, to = min(try seconds(end) ?? duration, duration)
        guard to > from else { throw ToolRefusal("The end must be after the start.") }
        let range = CMTimeRange(start: CMTime(seconds: from, preferredTimescale: 600), end: CMTime(seconds: to, preferredTimescale: 600))
        let hasVideo = !(try await asset.loadTracks(withMediaType: .video)).isEmpty
        let base = (name as NSString).deletingPathExtension, mov = name.lowercased().hasSuffix(".mov")
        return hasVideo
            ? try await export(url, base: base, preset: AVAssetExportPresetPassthrough, type: mov ? .mov : .mp4, ext: mov ? "mov" : "mp4", suffix: "-trimmed", range: range, progress: progress)
            : try await export(url, base: base, preset: AVAssetExportPresetAppleM4A, type: .m4a, ext: "m4a", suffix: "-trimmed", range: range, progress: progress)
    }

    // MARK: PDF

    func pdfInfo(_ url: URL) throws -> String {
        guard let doc = PDFDocument(url: url) else { throw ToolRefusal("Blade cannot read this as a PDF.") }
        var lines = ["Pages: \(doc.pageCount)"]
        if let first = doc.page(at: 0) { let r = first.bounds(for: .mediaBox); lines.append("Page size: \(Int(r.width.rounded()))×\(Int(r.height.rounded())) pt") }
        lines.append("Encrypted: \(doc.isEncrypted ? "yes" : "no")")
        let attrs = doc.documentAttributes ?? [:]
        for (key, label) in [(PDFDocumentAttribute.titleAttribute, "Title"), (.authorAttribute, "Author"), (.subjectAttribute, "Subject"), (.creatorAttribute, "Creator"), (.producerAttribute, "Producer")] {
            if let v = attrs[key] as? String, !v.isEmpty { lines.append("\(label): \(v)") }
        }
        return lines.joined(separator: "\n")
    }

    /// `1-3, 5` into zero-based page numbers within `count`; empty means every page.
    static func pageList(_ text: String, count: Int) throws -> [Int] {
        let t = text.trimmingCharacters(in: .whitespaces)
        if t.isEmpty { return Array(0..<count) }
        var out: [Int] = []
        for part in t.split(separator: ",") {
            let bounds = part.split(separator: "-").map { Int($0.trimmingCharacters(in: .whitespaces)) }
            guard bounds.count >= 1, bounds.count <= 2, !bounds.contains(where: { $0 == nil }) else { throw ToolRefusal("Write pages like 1-3, 5.") }
            let a = bounds[0]!, b = bounds.count == 2 ? bounds[1]! : a
            guard a >= 1, b >= a, b <= count else { throw ToolRefusal("This PDF has \(count) pages.") }
            out += Array((a - 1)...(b - 1))
        }
        return out
    }

    func pdfPages(_ url: URL, base: String, pages: String, dpi: Int, jpeg: Bool) throws -> Output {
        guard let doc = PDFDocument(url: url) else { throw ToolRefusal("Blade cannot read this as a PDF.") }
        guard !doc.isLocked else { throw ToolRefusal("This PDF is password protected.") }
        let list = try Self.pageList(pages, count: doc.pageCount)
        guard list.count <= 200 else { throw ToolRefusal("Choose at most 200 pages at a time.") }
        let scale = Double(max(36, min(dpi, 600))) / 72
        var files: [(name: String, type: String, url: URL)] = []
        for index in list {
            guard let page = doc.page(at: index) else { continue }
            let box = page.bounds(for: .mediaBox)
            let w = Int((box.width * scale).rounded()), h = Int((box.height * scale).rounded())
            guard w > 0, h > 0, w * h <= 100_000_000 else { throw ToolRefusal("That page is too large at \(dpi) dpi. Choose a lower dpi.") }
            guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw ToolRefusal("That page is too large at \(dpi) dpi. Choose a lower dpi.") }
            ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1)); ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
            ctx.scaleBy(x: scale, y: scale)
            ctx.translateBy(x: -box.minX, y: -box.minY)
            page.draw(with: .mediaBox, to: ctx)
            guard let image = ctx.makeImage() else { continue }
            let out = try temp("\(base)-page-\(index + 1).\(jpeg ? "jpg" : "png")")
            try Self.write(image, to: out, type: jpeg ? .jpeg : .png)
            files.append((out.lastPathComponent, jpeg ? "image/jpeg" : "image/png", out))
        }
        return .init(text: nil, files: files)
    }
}
