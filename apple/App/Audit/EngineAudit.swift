#if DEBUG && os(iOS)
import AVFoundation
import ImageIO
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// QA only (DEBUG, iPhone/iPad builds): runs every tool in the real engine with its example, or a generated sample file for the
/// file tools, with a time limit, and writes one JSON line per tool. Started by the UI test `testAuditEveryTool` through the
/// environment (BLADE_AUDIT_CASES = the cases file `build/audit-cases.mjs` wrote, BLADE_AUDIT_OUT = where the lines go).
enum EngineAudit {
    struct Case: Decodable { let id: String; let `in`: String; let accept: String; let browser: Bool; let text: String; let opts: [String: ToolInfo.Scalar]; let out: String?; let match: String?; let node: Bool }

    static func start(engine: HeadlessEngine) {
        let env = ProcessInfo.processInfo.environment
        guard let casesPath = env["BLADE_AUDIT_CASES"], let outPath = env["BLADE_AUDIT_OUT"],
              let data = FileManager.default.contents(atPath: casesPath), let cases = try? JSONDecoder().decode([Case].self, from: data) else { return }
        let only = env["BLADE_AUDIT_ONLY"].map { Set($0.split(separator: ",").map(String.init)) }
        Task { @MainActor in
            FileManager.default.createFile(atPath: outPath, contents: nil)
            let handle = FileHandle(forWritingAtPath: outPath)
            func write(_ obj: [String: Any]) { if let d = try? JSONSerialization.data(withJSONObject: obj) { handle?.write(d); handle?.write(Data("\n".utf8)) } }
            var fixtures = await Fixtures.make()
            if env["BLADE_AUDIT_BIG"] != nil {
                // A real movie with 310 MB of padding (a `free` box after the movie data, which every reader skips), and a 100 MB "picture".
                func padded(_ base: Data, _ megabytes: Int) -> Data { var d = base; var size = UInt32(megabytes * 1_048_576).bigEndian; d.append(Data(bytes: &size, count: 4)); d.append(Data("free".utf8)); d.append(Data(count: megabytes * 1_048_576 - 8)); return d }
                fixtures.mp4 = padded(fixtures.mp4, 310); fixtures.png = padded(fixtures.png, 100)
            }
            for c in cases where only == nil || only!.contains(c.id) {
                let started = Date()
                var status = "pass", detail = ""
                do {
                    var files: [(name: String, type: String, url: URL)] = []
                    var input = c.text
                    if c.in == "file" || c.in == "files" {
                        guard let f = ((["extract-audio", "audio-converter"].contains(c.id)) ? ("sample.wav", "audio/wav", fixtures.wav) : fixtures.pick(accept: c.accept, text: c.text)).map({ f -> (name: String, type: String, url: URL) in
                            let dir = FileManager.default.temporaryDirectory.appendingPathComponent("audit-\(UUID().uuidString)", isDirectory: true)
                            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                            let url = dir.appendingPathComponent(f.name); try? f.data.write(to: url)
                            return (f.name, f.type, url)
                        }) else { write(["id": c.id, "status": "skip", "ms": 0, "detail": "no sample file for \(c.accept.isEmpty ? "any file" : c.accept)", "browser": c.browser]); continue }
                        files = [f]; input = ""
                    }
                    var options: [String: Any] = [:]
                    for (k, v) in c.opts { switch v { case .bool(let b): options[k] = b; case .number(let n): options[k] = n; case .string(let s): options[k] = s } }
                    let (runInput, runFiles, runOptions) = (c.in == "none" ? "" : input, files, options)
                    let out = runFiles.isEmpty ? try await engine.runNative(tool: c.id, input: runInput, files: [], options: runOptions)
                                               : try await engine.runFiles(tool: c.id, files: runFiles, options: runOptions)
                    for f in runFiles { try? FileManager.default.removeItem(at: f.url.deletingLastPathComponent()) }
                    let text = out.text ?? ""
                    if out.text == nil && out.files.isEmpty { status = "fail"; detail = "no output" }
                    else if let want = c.out, c.node, files.isEmpty, text != want { status = "fail"; detail = "output differs: \(text.prefix(120))" }
                    else if let m = c.match, c.node, files.isEmpty, let re = try? NSRegularExpression(pattern: m, options: [.dotMatchesLineSeparators]),
                            re.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) == nil { status = "fail"; detail = "output does not match: \(text.prefix(120))" }
                } catch { let text = ToolView.message(error); status = text.contains("did not finish") ? "timeout" : "fail"; detail = String(text.prefix(300)) }
                write(["id": c.id, "status": status, "ms": Int(Date().timeIntervalSince(started) * 1000), "detail": detail, "browser": c.browser])
            }
            write(["id": "__done__", "status": "done", "ms": 0, "detail": ""])
            try? handle?.close()
        }
    }

    /// Small generated sample files, one per kind, so every file tool gets realistic input without bundling any.
    struct Fixtures {
        var png = Data(), jpg = Data(), gif = Data(), bmp = Data(), tiff = Data(), heic = Data(), pdf = Data(), wav = Data(), mp4 = Data(), svg = Data()

        static func make() async -> Fixtures {
            var f = Fixtures()
            let image = UIGraphicsImageRenderer(size: CGSize(width: 96, height: 64)).image { ctx in
                UIColor.systemTeal.setFill(); ctx.fill(CGRect(x: 0, y: 0, width: 96, height: 64))
                UIColor.white.setFill(); ctx.fill(CGRect(x: 12, y: 12, width: 40, height: 24))
            }
            func encode(_ type: UTType) -> Data {
                let data = NSMutableData()
                guard let cg = image.cgImage, let dest = CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil) else { return Data() }
                CGImageDestinationAddImage(dest, cg, nil); CGImageDestinationFinalize(dest); return data as Data
            }
            f.png = image.pngData() ?? Data(); f.jpg = image.jpegData(compressionQuality: 0.8) ?? Data()
            f.gif = encode(.gif); f.bmp = encode(.bmp); f.tiff = encode(.tiff); f.heic = encode(.heic)
            f.svg = Data("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"96\" height=\"64\" viewBox=\"0 0 96 64\"><rect width=\"96\" height=\"64\" fill=\"teal\"/><circle cx=\"48\" cy=\"32\" r=\"14\" fill=\"white\"/></svg>".utf8)
            f.pdf = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 300, height: 400)).pdfData { ctx in
                ctx.beginPage(); ("Blade audit page one" as NSString).draw(at: CGPoint(x: 30, y: 40), withAttributes: [.font: UIFont.systemFont(ofSize: 20)])
                ctx.beginPage(); ("Page two" as NSString).draw(at: CGPoint(x: 30, y: 40), withAttributes: [.font: UIFont.systemFont(ofSize: 20)])
            }
            f.wav = wav()
            f.mp4 = await mp4(image: image)
            return f
        }

        static func wav() -> Data {
            let rate = 22050, count = rate   // one second, a 440 Hz tone
            var pcm = Data(capacity: count * 2)
            for i in 0..<count { var s = Int16(sin(Double(i) * 2 * .pi * 440 / Double(rate)) * 12000).littleEndian; withUnsafeBytes(of: &s) { pcm.append(contentsOf: $0) } }
            func le32(_ v: Int) -> [UInt8] { (0..<4).map { UInt8((v >> ($0 * 8)) & 255) } }
            func le16(_ v: Int) -> [UInt8] { (0..<2).map { UInt8((v >> ($0 * 8)) & 255) } }
            var d = Data("RIFF".utf8); d.append(contentsOf: le32(36 + pcm.count)); d.append(Data("WAVEfmt ".utf8)); d.append(contentsOf: le32(16)); d.append(contentsOf: le16(1)); d.append(contentsOf: le16(1))
            d.append(contentsOf: le32(rate)); d.append(contentsOf: le32(rate * 2)); d.append(contentsOf: le16(2)); d.append(contentsOf: le16(16)); d.append(Data("data".utf8)); d.append(contentsOf: le32(pcm.count)); d.append(pcm)
            return d
        }

        static func mp4(image: UIImage) async -> Data {
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("audit-\(UUID().uuidString).mp4")
            guard let writer = try? AVAssetWriter(outputURL: url, fileType: .mp4) else { return Data() }
            let input = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 96, AVVideoHeightKey: 64])
            let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32ARGB, kCVPixelBufferWidthKey as String: 96, kCVPixelBufferHeightKey as String: 64])
            writer.add(input); writer.startWriting(); writer.startSession(atSourceTime: .zero)
            for frame in 0..<20 {
                while !input.isReadyForMoreMediaData { try? await Task.sleep(for: .milliseconds(10)) }
                var buffer: CVPixelBuffer?
                CVPixelBufferCreate(nil, 96, 64, kCVPixelFormatType_32ARGB, nil, &buffer)
                guard let pb = buffer else { continue }
                CVPixelBufferLockBaseAddress(pb, [])
                if let ctx = CGContext(data: CVPixelBufferGetBaseAddress(pb), width: 96, height: 64, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(pb), space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue) {
                    ctx.setFillColor(UIColor(hue: CGFloat(frame) / 20, saturation: 0.6, brightness: 0.9, alpha: 1).cgColor); ctx.fill(CGRect(x: 0, y: 0, width: 96, height: 64))
                }
                CVPixelBufferUnlockBaseAddress(pb, [])
                adaptor.append(pb, withPresentationTime: CMTime(value: CMTimeValue(frame), timescale: 10))
            }
            input.markAsFinished()
            await writer.finishWriting()
            defer { try? FileManager.default.removeItem(at: url) }
            return (try? Data(contentsOf: url)) ?? Data()
        }

        /// The sample for a tool's `accept` list (extensions and MIME types), or the example text saved as a file of the right kind.
        func pick(accept: String, text: String) -> (name: String, type: String, data: Data)? {
            let a = accept.lowercased()
            func has(_ s: String...) -> Bool { s.contains { a.contains($0) } }
            if has(".heic", ".heif") { return ("sample.heic", "image/heic", heic) }
            if has(".tif") { return ("sample.tiff", "image/tiff", tiff) }
            if has("image/gif", "image/webp", "image/apng") { return ("sample.gif", "image/gif", gif) }
            if has(".svg") && !has("image/*") { return ("sample.svg", "image/svg+xml", svg) }
            if has("image/*", ".png", ".jxl", ".qoi") { return ("sample.png", "image/png", png) }
            if has(".pdf") { return ("sample.pdf", "application/pdf", pdf) }
            if has("video/*") { return ("sample.mp4", "video/mp4", mp4) }
            if has("audio/*") { return ("sample.wav", "audio/wav", wav) }
            let ext = has(".srt") ? "srt" : has(".vtt") ? "vtt" : has(".ass") ? "ass" : has(".sbv") ? "sbv" : has(".lrc") ? "lrc" : has(".ttml") ? "ttml" : has(".geojson") ? "geojson" : has(".json") ? "json" : has(".gpx") ? "gpx" : has(".kml") ? "kml" : has(".html") ? "html" : has(".md") ? "md" : has(".csv") ? "csv" : has(".txt") ? "txt" : accept.isEmpty ? "txt" : ""
            if !ext.isEmpty && !text.isEmpty { return ("sample.\(ext)", "text/plain", Data(text.utf8)) }
            if accept.isEmpty { return ("sample.txt", "text/plain", Data("Blade audit sample text.\nSecond line.\n".utf8)) }
            return nil
        }
    }
}
#endif
