import CoreImage
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers
@testable import BladeKit

@Suite("Upscale and background removal")
struct ImagesTests {
    private func makeRoot() throws -> URL {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("blade-img-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        return root
    }

    /// A picture with a red left half and a blue right half.
    private func writePNG(_ url: URL, width: Int = 40, height: Int = 30) throws {
        let ctx = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        ctx.setFillColor(CGColor(red: 1, green: 0, blue: 0, alpha: 1)); ctx.fill(CGRect(x: 0, y: 0, width: width / 2, height: height))
        ctx.setFillColor(CGColor(red: 0, green: 0, blue: 1, alpha: 1)); ctx.fill(CGRect(x: width / 2, y: 0, width: width - width / 2, height: height))
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
        CGImageDestinationAddImage(dest, ctx.makeImage()!, nil); #expect(CGImageDestinationFinalize(dest))
    }

    private func size(_ url: URL) -> (Int, Int)? {
        guard let s = CGImageSourceCreateWithURL(url as CFURL, nil), let p = CGImageSourceCopyPropertiesAtIndex(s, 0, nil) as? [CFString: Any] else { return nil }
        return ((p[kCGImagePropertyPixelWidth] as? Int) ?? 0, (p[kCGImagePropertyPixelHeight] as? Int) ?? 0)
    }

    /// RGBA of one pixel (premultiplied), x from the left, y from the top.
    private func pixel(_ url: URL, _ x: Int, _ y: Int) -> [UInt8]? {
        guard let s = CGImageSourceCreateWithURL(url as CFURL, nil), let img = CGImageSourceCreateImageAtIndex(s, 0, nil) else { return nil }
        var data = [UInt8](repeating: 0, count: img.width * img.height * 4)
        let ctx = CGContext(data: &data, width: img.width, height: img.height, bitsPerComponent: 8, bytesPerRow: img.width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        ctx.draw(img, in: CGRect(x: 0, y: 0, width: img.width, height: img.height))
        let i = (y * img.width + x) * 4
        return Array(data[i..<i + 4])
    }

    @Test func enlargesByTheChosenFactorAndLeavesOriginalsAlone() async throws {
        let root = try makeRoot(); defer { try? FileManager.default.removeItem(at: root) }
        try writePNG(root.appendingPathComponent("a.png")); try writePNG(root.appendingPathComponent("sub/b.png"), width: 20, height: 10)
        try Data("text".utf8).write(to: root.appendingPathComponent("notes.txt"))
        let before = try Data(contentsOf: root.appendingPathComponent("a.png"))
        let tools = FolderTools(rate: RateLimiter(minGap: 0)) { root }
        let out = try await tools.upscale(scale: 3, sharpen: true, format: "png", overwrite: false)
        #expect(out.contains("Enlarged 2 of 2 images 3x"))
        let a = root.appendingPathComponent("Blade upscaled/a-3x.png"), b = root.appendingPathComponent("Blade upscaled/sub/b-3x.png")
        #expect(size(a)! == (120, 90)); #expect(size(b)! == (60, 30))
        let left = pixel(a, 5, 45)!, right = pixel(a, 115, 45)!
        #expect(left[0] > 200 && left[2] < 60); #expect(right[2] > 200 && right[0] < 60)
        #expect(try Data(contentsOf: root.appendingPathComponent("a.png")) == before)

        // Running again skips what is done, and never treats its own output as input.
        let again = try await tools.upscale(scale: 3, sharpen: true, format: "png", overwrite: false)
        #expect(again.contains("Enlarged 0 of 2 images")); #expect(again.contains("Skipped 2"))
    }

    @Test func jpegOutputAndRefusals() async throws {
        let root = try makeRoot(); defer { try? FileManager.default.removeItem(at: root) }
        try writePNG(root.appendingPathComponent("a.png"))
        let tools = FolderTools(rate: RateLimiter(minGap: 0)) { root }
        _ = try await tools.upscale(scale: 2, sharpen: false, format: "jpeg", overwrite: false)
        #expect(size(root.appendingPathComponent("Blade upscaled/a-2x.jpg"))! == (80, 60))
        await #expect(throws: ToolRefusal.self) { try await tools.upscale(scale: 8, sharpen: false, format: "png", overwrite: false) }
        await #expect(throws: ToolRefusal.self) { try await tools.upscale(scale: 2, sharpen: false, format: "gif", overwrite: false) }
        let empty = try makeRoot(); defer { try? FileManager.default.removeItem(at: empty) }
        await #expect(throws: ToolRefusal.self) { try await FolderTools(rate: RateLimiter(minGap: 0)) { empty }.upscale(scale: 2, sharpen: true, format: "png", overwrite: false) }
        await #expect(throws: ToolRefusal.self) { try await FolderTools(rate: RateLimiter(minGap: 0)).upscale(scale: 2, sharpen: true, format: "png", overwrite: false) }
    }

    @Test func tooLargeAnEnlargementIsSkippedNotAttempted() throws {
        let root = try makeRoot(); defer { try? FileManager.default.removeItem(at: root) }
        try writePNG(root.appendingPathComponent("big.png"), width: 4100, height: 4000)   // 16.4 MP; at 4x it is 262 MP
        let out = try FolderTools.upscaleImages(in: root, scale: 4, sharpen: false, format: "png", overwrite: false, maxSeconds: 60)
        #expect(out.contains("larger than 64 megapixels")); #expect(out.contains("Enlarged 0 of 1"))
        #expect(!FileManager.default.fileExists(atPath: root.appendingPathComponent("Blade upscaled/big-4x.png").path))
    }

    @Test func cutoutKeepsTheMaskedSubjectAndClearsTheRest() throws {
        let root = try makeRoot(); defer { try? FileManager.default.removeItem(at: root) }
        try writePNG(root.appendingPathComponent("a.png")); try writePNG(root.appendingPathComponent("none.png"), width: 10, height: 10)
        // Pretend the subject is the left half of the picture; the picture called none.png has no subject.
        let leftHalf: SubjectMask = { image in
            if image.extent.width < 20 { return nil }
            let half = CGRect(x: 0, y: 0, width: image.extent.width / 2, height: image.extent.height)
            return CIImage(color: .white).cropped(to: half).composited(over: CIImage(color: .black).cropped(to: image.extent))
        }
        let out = try FolderTools.cutoutImages(in: root, overwrite: false, maxSeconds: 60, mask: leftHalf)
        #expect(out.contains("Cut out the subject in 1 of 2 images")); #expect(out.contains("No subject found in 1"))
        let cut = root.appendingPathComponent("Blade cutouts/a.png")
        #expect(size(cut)! == (40, 30))
        let kept = pixel(cut, 5, 15)!, cleared = pixel(cut, 35, 15)!
        #expect(kept[3] == 255 && kept[0] > 200); #expect(cleared[3] == 0)
        #expect(!FileManager.default.fileExists(atPath: root.appendingPathComponent("Blade cutouts/none.png").path))
    }

    @Test func realVisionRunsAndReportsEvenWhenThereIsNothingToCut() async throws {
        let root = try makeRoot(); defer { try? FileManager.default.removeItem(at: root) }
        try writePNG(root.appendingPathComponent("flat.png"), width: 256, height: 256)
        let out = try await FolderTools(rate: RateLimiter(minGap: 0)) { root }.removeBackground(overwrite: false)
        #expect(out.contains("of 1 images on this device"))
        #expect(out.contains("Your original files were not changed."))
    }

    @Test func singlePictureForSiriEnlargesAndRefusesBadInput() throws {
        let root = try makeRoot(); defer { try? FileManager.default.removeItem(at: root) }
        let f = root.appendingPathComponent("a.png"); try writePNG(f, width: 30, height: 20)
        let big = try SingleImage.enlarge(Data(contentsOf: f), scale: 3)
        let out = root.appendingPathComponent("out.png"); try big.write(to: out)
        #expect(size(out)! == (90, 60))
        #expect(throws: ToolRefusal.self) { try SingleImage.enlarge(Data("not a picture".utf8), scale: 2) }
        #expect(throws: ToolRefusal.self) { try SingleImage.enlarge(Data(contentsOf: f), scale: 9) }
        #expect(throws: ToolRefusal.self) { try SingleImage.removeBackground(Data("nope".utf8)) }
    }
}
