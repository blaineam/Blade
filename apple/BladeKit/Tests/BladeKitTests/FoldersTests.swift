import Foundation
import Testing
@testable import BladeKit

@Suite("Folder tools")
struct FoldersTests {
    private func makeFolder(_ files: [String: Data]) throws -> URL {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("blade-dup-\(UUID().uuidString)")
        for (path, data) in files {
            let u = root.appendingPathComponent(path)
            try FileManager.default.createDirectory(at: u.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: u)
        }
        return root
    }
    private func tools(_ url: URL, maxFiles: Int = 1000) -> FolderTools { FolderTools(rate: RateLimiter(minGap: 0), maxFiles: maxFiles) { url } }

    @Test func findsIdenticalFilesAndIgnoresLookAlikes() async throws {
        let big = Data(repeating: 7, count: 300_000)
        var sameHeadDifferentTail = big; sameHeadDifferentTail[299_999] = 8   // same size, same first 64 KB, different content
        let root = try makeFolder([
            "a/photo.jpg": big, "b/copy of photo.jpg": big, "c/deep/photo again.jpg": big,
            "d/lookalike.bin": sameHeadDifferentTail,
            "notes.txt": Data("hello hello hello".utf8), "x/notes copy.txt": Data("hello hello hello".utf8),
            "unique.txt": Data("only one of me".utf8),
            ".hidden/skip.bin": big,
        ])
        defer { try? FileManager.default.removeItem(at: root) }
        let out = try await tools(root).duplicates(minKB: 0)
        #expect(out.contains("2 sets of identical files"))
        #expect(out.contains("3 copies"))
        #expect(out.contains("a/photo.jpg") && out.contains("b/copy of photo.jpg") && out.contains("c/deep/photo again.jpg"))
        #expect(out.contains("2 copies") && out.contains("notes.txt") && out.contains("x/notes copy.txt"))
        #expect(!out.contains("lookalike") && !out.contains("unique.txt") && !out.contains("skip.bin"))
        #expect(out.hasSuffix("Nothing was changed or deleted."))
        // Nothing was touched.
        #expect(FileManager.default.fileExists(atPath: root.appendingPathComponent("b/copy of photo.jpg").path))
    }

    @Test func minimumSizeSkipsSmallFiles() async throws {
        let root = try makeFolder(["a.txt": Data("same".utf8), "b.txt": Data("same".utf8)])
        defer { try? FileManager.default.removeItem(at: root) }
        let out = try await tools(root).duplicates(minKB: 1)
        #expect(out.contains("0 sets of identical files"))
    }

    @Test func partialAnswerWhenTheFolderIsTooBig() async throws {
        let root = try makeFolder(Dictionary(uniqueKeysWithValues: (0..<20).map { ("f\($0).txt", Data("x\($0)".utf8)) }))
        defer { try? FileManager.default.removeItem(at: root) }
        let out = try await tools(root, maxFiles: 5).duplicates(minKB: 0)
        #expect(out.contains("too big to finish"))
    }

    @Test func cancelledPickerIsAFriendlyRefusal() async {
        struct Cancel: Error {}
        let t = FolderTools(rate: RateLimiter(minGap: 0)) { throw Cancel() }
        await #expect(throws: ToolRefusal.self) { try await t.duplicates(minKB: 1) }
        let none = FolderTools(rate: RateLimiter(minGap: 0))
        await #expect(throws: ToolRefusal.self) { try await none.duplicates(minKB: 1) }
    }

    // MARK: rename

    @Test func planFindReplacePrefixSuffixAndKeepsExtensions() {
        let r = FolderTools.RenameRules(find: "IMG", replace: "Holiday", prefix: "2026-", suffix: "-final")
        let plan = FolderTools.planRename(["IMG_001.jpg", "sub/IMG_002.JPG", "readme"], rules: r)
        #expect(plan.moves.map { $0.to } == ["2026-Holiday_001-final.jpg", "2026-readme-final", "sub/2026-Holiday_002-final.JPG"].sorted())
        #expect(plan.skipped.isEmpty)
    }

    @Test func numberingIsPerFolderAndPadded() {
        let plan = FolderTools.planRename(["a/x.txt", "a/y.txt", "b/z.txt"], rules: .init(number: true))
        #expect(plan.moves.map { $0.to } == ["a/001-x.txt", "a/002-y.txt", "b/001-z.txt"])
    }

    @Test func collisionsAndBadNamesAreSkipped() {
        let plan = FolderTools.planRename(["a.txt", "b.txt", "c.txt", "bb.txt"], rules: .init(find: "a", replace: "b"))
        #expect(plan.moves.isEmpty || !plan.moves.contains { $0.to == "b.txt" })
        #expect(plan.skipped.contains { $0.path == "a.txt" && $0.why.contains("already exists") })
        let slash = FolderTools.planRename(["a.txt"], rules: .init(find: "a", replace: "x/y"))
        #expect(slash.moves.isEmpty && slash.skipped.count == 1)
        let twice = FolderTools.planRename(["x1.txt", "x2.txt"], rules: .init(find: "1", replace: "2"))   // x1 -> x2 clashes with an existing file
        #expect(twice.moves.isEmpty)
    }

    @Test func caseChange() {
        let plan = FolderTools.planRename(["Photo.JPG", "ALREADY.txt"], rules: .init(caseMode: "upper"))
        #expect(plan.moves.map { $0.to } == ["PHOTO.JPG"])
    }

    @Test func previewChangesNothingApplyRenames() async throws {
        let root = try makeFolder(["one.txt": Data("1".utf8), "two.txt": Data("2".utf8), "sub/three.txt": Data("3".utf8)])
        defer { try? FileManager.default.removeItem(at: root) }
        let preview = try await tools(root).rename(.init(prefix: "new-"))
        #expect(preview.contains("3 of 3 files would be renamed") && preview.contains("Nothing has been changed"))
        #expect(FileManager.default.fileExists(atPath: root.appendingPathComponent("one.txt").path))
        let done = try await tools(root).rename(.init(prefix: "new-", apply: true))
        #expect(done.contains("Renamed 3 of 3"))
        #expect(FileManager.default.fileExists(atPath: root.appendingPathComponent("new-one.txt").path))
        #expect(FileManager.default.fileExists(atPath: root.appendingPathComponent("sub/new-three.txt").path))
        #expect(!FileManager.default.fileExists(atPath: root.appendingPathComponent("one.txt").path))
        #expect(try String(contentsOf: root.appendingPathComponent("new-two.txt"), encoding: .utf8) == "2")
        #expect(done.contains("To undo"))
    }

    @Test func caseOnlyRenameAppliesOnDisk() async throws {
        let root = try makeFolder(["photo.txt": Data("p".utf8)])
        defer { try? FileManager.default.removeItem(at: root) }
        _ = try await tools(root).rename(.init(caseMode: "upper", apply: true))
        let names = try FileManager.default.contentsOfDirectory(atPath: root.path)
        #expect(names == ["PHOTO.txt"])
    }

    @Test func noChangesChosenIsRefused() async throws {
        let root = try makeFolder(["a.txt": Data()])
        defer { try? FileManager.default.removeItem(at: root) }
        await #expect(throws: ToolRefusal.self) { try await tools(root).rename(.init()) }
    }
}

import CoreGraphics
import CoreText
import ImageIO
import UniformTypeIdentifiers

@Suite("Text recognition")
struct OcrTests {
    private func png(_ text: String, to url: URL) throws {
        let w = 900, h = 220
        let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1)); ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
        let font = CTFontCreateWithName("Helvetica-Bold" as CFString, 90, nil)
        let attrs: [NSAttributedString.Key: Any] = [NSAttributedString.Key(kCTFontAttributeName as String): font, NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(red: 0, green: 0, blue: 0, alpha: 1)]
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attrs))
        ctx.textPosition = CGPoint(x: 30, y: 70); CTLineDraw(line, ctx)
        let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
        CGImageDestinationAddImage(dest, ctx.makeImage()!, nil); #expect(CGImageDestinationFinalize(dest))
    }

    @Test func readsTextFromImagesAndReportsTheRest() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("blade-ocr-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root.appendingPathComponent("sub"), withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        try png("BLADE READS THIS", to: root.appendingPathComponent("a.png"))
        try png("SECOND PAGE", to: root.appendingPathComponent("sub/b.png"))
        try Data("not an image".utf8).write(to: root.appendingPathComponent("c.png"))
        try Data("notes".utf8).write(to: root.appendingPathComponent("notes.txt"))
        let tools = FolderTools(rate: RateLimiter(minGap: 0)) { root }
        let out = try await tools.ocr(languages: "en-US")
        #expect(out.contains("Read 3 images"))
        #expect(out.contains("== a.png =="))
        #expect(out.uppercased().contains("BLADE READS THIS"))
        #expect(out.contains("== sub/b.png =="))
        #expect(out.uppercased().contains("SECOND PAGE"))
        #expect(out.contains("(could not be read)"))
        #expect(!out.contains("notes.txt"))
    }

    @Test func emptyFolderAndCancelAreRefused() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("blade-ocr-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        await #expect(throws: ToolRefusal.self) { try await FolderTools(rate: RateLimiter(minGap: 0)) { root }.ocr(languages: "") }
        await #expect(throws: ToolRefusal.self) { try await FolderTools(rate: RateLimiter(minGap: 0)).ocr(languages: "") }
    }
}

import AVFoundation
import CoreVideo

@Suite("Batch convert")
struct TranscodeTests {
    /// A real 1-second H.264 clip, drawn frame by frame.
    private func makeClip(at url: URL, width: Int = 640, height: Int = 360) async throws {
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height])
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height])
        writer.add(input); writer.startWriting(); writer.startSession(atSourceTime: .zero)
        for i in 0..<30 {
            while !input.isReadyForMoreMediaData { try await Task.sleep(nanoseconds: 5_000_000) }
            var pb: CVPixelBuffer?
            CVPixelBufferCreate(nil, width, height, kCVPixelFormatType_32BGRA, nil, &pb)
            let buf = pb!; CVPixelBufferLockBaseAddress(buf, [])
            memset(CVPixelBufferGetBaseAddress(buf), Int32(40 + i * 6), CVPixelBufferGetBytesPerRow(buf) * height)
            CVPixelBufferUnlockBaseAddress(buf, [])
            adaptor.append(buf, withPresentationTime: CMTime(value: Int64(i), timescale: 30))
        }
        input.markAsFinished(); await writer.finishWriting()
        #expect(writer.status == .completed)
    }

    @Test func convertsIntoASeparateFolderAndLeavesOriginals() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("blade-tc-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root.appendingPathComponent("trip"), withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let a = root.appendingPathComponent("a.mp4"), b = root.appendingPathComponent("trip/b.mp4")
        try await makeClip(at: a); try await makeClip(at: b, width: 320, height: 180)
        try Data("not media".utf8).write(to: root.appendingPathComponent("notes.txt"))
        let before = try Data(contentsOf: a)
        let tools = FolderTools(rate: RateLimiter(minGap: 0)) { root }
        let out = try await tools.transcode(preset: "h264-720", overwrite: false)
        #expect(out.contains("Converted 2 of 2 files"), Comment(rawValue: out))
        #expect(out.contains("Your original files were not changed."))
        #expect(FileManager.default.fileExists(atPath: root.appendingPathComponent("Blade converted/a.mp4").path))
        #expect(FileManager.default.fileExists(atPath: root.appendingPathComponent("Blade converted/trip/b.mp4").path))
        #expect(try Data(contentsOf: a) == before)
        let result = AVURLAsset(url: root.appendingPathComponent("Blade converted/a.mp4"))
        #expect(try await result.load(.isPlayable))
        // A second run skips what is already converted, and never re-reads its own output folder.
        let again = try await tools.transcode(preset: "h264-720", overwrite: false)
        #expect(again.contains("Converted 0 of 2 files") && again.contains("already converted"))
    }

    @Test func audioPresetExtractsSound() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("blade-tc-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        try await makeClip(at: root.appendingPathComponent("silent.mp4"))
        let out = try await FolderTools(rate: RateLimiter(minGap: 0)) { root }.transcode(preset: "audio-m4a", overwrite: false)
        #expect(out.contains("Converted") )
    }

    @Test func badPresetEmptyFolderAndCancelAreRefused() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("blade-tc-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let t = FolderTools(rate: RateLimiter(minGap: 0)) { root }
        await #expect(throws: ToolRefusal.self) { try await t.transcode(preset: "nope", overwrite: false) }
        await #expect(throws: ToolRefusal.self) { try await t.transcode(preset: "h264-720", overwrite: false) }
        await #expect(throws: ToolRefusal.self) { try await FolderTools(rate: RateLimiter(minGap: 0)).transcode(preset: "h264-720", overwrite: false) }
    }
}
