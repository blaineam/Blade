import CoreImage
import CoreImage.CIFilterBuiltins
import Foundation
import ImageIO
import Vision

/// Finds the subject of a picture: a mask the size of the picture (white where the subject is), or nil if there is none.
typealias SubjectMask = @Sendable (CIImage) throws -> CIImage?

extension FolderTools {
    static let upscaledFolderName = "Blade upscaled"
    static let cutoutsFolderName = "Blade cutouts"
    /// An enlarged picture bigger than this is skipped: it would not fit in memory on a phone.
    static let maxOutputPixels = 64_000_000
    static let imageBatchSeconds: Double = 3600

    /// Enlarges every image in the picked folder with Lanczos resampling (Core Image) and optional sharpening. Copies go into a
    /// "Blade upscaled" folder inside it; the originals are never touched. This is high-quality resampling, not generated detail.
    public func upscale(scale: Int, sharpen: Bool, format: String, overwrite: Bool) async throws -> String {
        try await rate.run("folder") {
            guard (2...4).contains(scale) else { throw ToolRefusal("Choose 2x, 3x or 4x.") }
            guard format == "png" || format == "jpeg" else { throw ToolRefusal("Choose PNG or JPEG.") }
            let url = try await pickFolder()
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            let limit = Self.imageBatchSeconds
            return try await Task.detached(priority: .utility) { try Self.upscaleImages(in: url, scale: scale, sharpen: sharpen, format: format, overwrite: overwrite, maxSeconds: limit) }.value
        }
    }

    /// Cuts the subject out of every image in the picked folder with Vision, on this device. Results are PNG files with a
    /// transparent background in a "Blade cutouts" folder inside it.
    public func removeBackground(overwrite: Bool) async throws -> String {
        try await rate.run("folder") {
            let url = try await pickFolder()
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            let limit = Self.imageBatchSeconds
            return try await Task.detached(priority: .utility) { try Self.cutoutImages(in: url, overwrite: overwrite, maxSeconds: limit, mask: Self.visionSubjectMask) }.value
        }
    }

    private func pickFolder() async throws -> URL {
        do { return try await pick() } catch let r as ToolRefusal { throw r } catch { throw ToolRefusal("No folder was chosen.") }
    }

    // MARK: Shared batch loop

    struct ImageSkip: Error { var reason: String }

    struct ImageBatch {
        var total = 0, done = 0, skipped = 0, failed = 0
        var before: Int64 = 0, after: Int64 = 0
        var stopped = false
        var lines: [String] = []
    }

    /// Synchronous on purpose: directory enumerators cannot be iterated from async code.
    static func imageFiles(in root: URL, skipping: [String]) throws -> [URL] {
        let keys: [URLResourceKey] = [.isRegularFileKey, .isSymbolicLinkKey]
        guard let walker = FileManager.default.enumerator(at: root, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles, .skipsPackageDescendants]) else { throw ToolRefusal("That folder could not be read.") }
        var files: [URL] = []
        for case let f as URL in walker where imageExtensions.contains(f.pathExtension.lowercased()) {
            let p = f.standardizedFileURL.path
            if skipping.contains(where: { p.hasPrefix($0 + "/") }) { continue }
            guard let v = try? f.resourceValues(forKeys: Set(keys)), v.isRegularFile == true, v.isSymbolicLink != true else { continue }
            files.append(f)
            if files.count > maxImages { throw ToolRefusal("That folder has more than \(maxImages) images. Choose a smaller folder.") }
        }
        files.sort { $0.path < $1.path }
        if files.isEmpty { throw ToolRefusal("No images were found in that folder.") }
        return files
    }

    /// Runs `work` for every image and writes what it returns under `outRoot`. `work` throws `ImageSkip` to leave one out.
    static func runImageBatch(root: URL, outRoot: URL, suffix: String, ext: String, overwrite: Bool, maxSeconds: Double, work: (CIImage, CIContext) throws -> Data) throws -> ImageBatch {
        let start = Date()
        let base = root.standardizedFileURL.path
        let files = try imageFiles(in: root, skipping: [upscaledFolderName, cutoutsFolderName].map { root.appendingPathComponent($0).standardizedFileURL.path })
        let context = CIContext(options: [.cacheIntermediates: false])
        var batch = ImageBatch(); batch.total = files.count
        var used = Set<String>()
        for f in files {
            if Date().timeIntervalSince(start) > maxSeconds { batch.stopped = true; break }
            let rel = relative(f, base: base)
            let stem = (rel as NSString).deletingPathExtension
            var dest = outRoot.appendingPathComponent(stem + suffix).appendingPathExtension(ext)
            if used.contains(dest.path) { dest = outRoot.appendingPathComponent(stem + "-" + f.pathExtension.lowercased() + suffix).appendingPathExtension(ext) }
            used.insert(dest.path)
            if FileManager.default.fileExists(atPath: dest.path) && !overwrite { batch.skipped += 1; batch.lines.append("\(rel): already done, skipped"); continue }
            let t0 = Date()
            let outcome: Result<Data, Error> = autoreleasepool {
                guard let image = CIImage(contentsOf: f, options: [.applyOrientationProperty: true]), !image.extent.isInfinite, image.extent.width >= 1 else { return .failure(ImageSkip(reason: "could not be read")) }
                return Result { try work(image, context) }
            }
            switch outcome {
            case .success(let data):
                do {
                    try FileManager.default.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
                    try data.write(to: dest, options: .atomic)
                    let a = (try? f.resourceValues(forKeys: [.fileSizeKey]).fileSize).flatMap { $0 } ?? 0
                    batch.before += Int64(a); batch.after += Int64(data.count); batch.done += 1
                    batch.lines.append("\(rel): \(bytes(Int64(a))) -> \(bytes(Int64(data.count))) in \(String(format: "%.1f", Date().timeIntervalSince(t0))) s")
                } catch { batch.failed += 1; batch.lines.append("\(rel): failed (\(error.localizedDescription))") }
            case .failure(let e as ImageSkip): batch.skipped += 1; batch.lines.append("\(rel): \(e.reason), skipped")
            case .failure(let e): batch.failed += 1; batch.lines.append("\(rel): failed (\(e.localizedDescription))")
            }
        }
        return batch
    }

    private static func tail(_ b: ImageBatch, root: URL) -> String {
        var s = ""
        if b.skipped > 0 { s += " Skipped \(b.skipped)." }
        if b.failed > 0 { s += " Failed \(b.failed)." }
        if b.stopped { s += " It ran out of time, so the rest were left for the next run." }
        return s
    }


    static let noSubject = "no subject was found"

    /// One picture, enlarged. Throws `ImageSkip` when it cannot be done (too large, cannot be saved).
    static func enlargeImage(_ input: CIImage, context: CIContext, scale: Int, sharpen: Bool, format: String) throws -> Data {
        let w = Int(input.extent.width.rounded()) * scale, h = Int(input.extent.height.rounded()) * scale
        if w * h > maxOutputPixels { throw ImageSkip(reason: "would be larger than \(maxOutputPixels / 1_000_000) megapixels") }
        let space = input.colorSpace ?? CGColorSpace(name: CGColorSpace.sRGB)!
        var img = input.transformed(by: CGAffineTransform(translationX: -input.extent.minX, y: -input.extent.minY))
        let f = CIFilter.lanczosScaleTransform()
        f.inputImage = img; f.scale = Float(scale); f.aspectRatio = 1
        img = (f.outputImage ?? img).cropped(to: CGRect(x: 0, y: 0, width: w, height: h))
        if sharpen { let u = CIFilter.unsharpMask(); u.inputImage = img; u.radius = 1.5; u.intensity = 0.5; img = (u.outputImage ?? img).cropped(to: img.extent) }
        if format == "png" {
            guard let d = context.pngRepresentation(of: img, format: .RGBA8, colorSpace: space) else { throw ImageSkip(reason: "could not be saved") }
            return d
        }
        let white = CIImage(color: .white).cropped(to: img.extent)
        guard let d = context.jpegRepresentation(of: img.composited(over: white), colorSpace: space, options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.92]) else { throw ImageSkip(reason: "could not be saved") }
        return d
    }

    /// One picture with its subject cut out, as PNG data with transparency.
    static func cutOutImage(_ input: CIImage, context: CIContext, mask: SubjectMask) throws -> Data {
        let e = input.extent
        let image = input.transformed(by: CGAffineTransform(translationX: -e.minX, y: -e.minY))
        guard let m = try mask(image) else { throw ImageSkip(reason: noSubject) }
        let clear = CIImage(color: .clear).cropped(to: image.extent)
        let blend = CIFilter.blendWithMask()
        blend.inputImage = image; blend.backgroundImage = clear; blend.maskImage = m.cropped(to: image.extent)
        guard let out = blend.outputImage?.cropped(to: image.extent),
              let d = context.pngRepresentation(of: out, format: .RGBA8, colorSpace: image.colorSpace ?? CGColorSpace(name: CGColorSpace.sRGB)!) else { throw ImageSkip(reason: "could not be saved") }
        return d
    }

    // MARK: Upscale

    static func upscaleImages(in root: URL, scale: Int, sharpen: Bool, format: String, overwrite: Bool, maxSeconds: Double) throws -> String {
        let outRoot = root.appendingPathComponent(upscaledFolderName)
        let ext = format == "png" ? "png" : "jpg"
        let b = try runImageBatch(root: root, outRoot: outRoot, suffix: "-\(scale)x", ext: ext, overwrite: overwrite, maxSeconds: maxSeconds) { input, context in
            try enlargeImage(input, context: context, scale: scale, sharpen: sharpen, format: format)
        }
        let head = "Enlarged \(b.done) of \(b.total) images \(scale)x with high-quality resampling into \"\(upscaledFolderName)\" inside \(root.lastPathComponent): \(bytes(b.before)) -> \(bytes(b.after))." + tail(b, root: root)
        return head + "\nYour original files were not changed.\n\n" + b.lines.joined(separator: "\n")
    }

    // MARK: Background removal

    static func cutoutImages(in root: URL, overwrite: Bool, maxSeconds: Double, mask: SubjectMask) throws -> String {
        let outRoot = root.appendingPathComponent(cutoutsFolderName)
        var none = 0
        let b = try runImageBatch(root: root, outRoot: outRoot, suffix: "", ext: "png", overwrite: overwrite, maxSeconds: maxSeconds) { input, context in
            do { return try cutOutImage(input, context: context, mask: mask) } catch let e as ImageSkip { if e.reason == noSubject { none += 1 }; throw e }
        }
        let head = "Cut out the subject in \(b.done) of \(b.total) images on this device, as PNG files with a transparent background in \"\(cutoutsFolderName)\" inside \(root.lastPathComponent)." + (none > 0 ? " No subject found in \(none)." : "") + tail(b, root: root)
        return head + "\nYour original files were not changed.\n\n" + b.lines.joined(separator: "\n")
    }

    /// Vision's foreground-instance mask: every salient subject in the picture, as one soft mask.
    static let visionSubjectMask: SubjectMask = { image in
        let handler = VNImageRequestHandler(ciImage: image, options: [:])
        let request = VNGenerateForegroundInstanceMaskRequest()
        try handler.perform([request])
        guard let result = request.results?.first, !result.allInstances.isEmpty else { return nil }
        let buffer = try result.generateScaledMaskForImage(forInstances: result.allInstances, from: handler)
        return CIImage(cvPixelBuffer: buffer)
    }
}

/// One picture in, one picture out: what Siri and Shortcuts use (they hand over files, not folders). The caller checks Pro first.
public enum SingleImage {
    private static let maxBytes = 60_000_000

    private static func load(_ data: Data) throws -> CIImage {
        guard data.count <= maxBytes else { throw ToolRefusal("That picture is too large to work on here.") }
        guard let image = CIImage(data: data, options: [.applyOrientationProperty: true]), !image.extent.isInfinite, image.extent.width >= 1 else { throw ToolRefusal("That file is not a picture Blade can read.") }
        return image
    }

    private static func refusal(_ e: Error) -> Error {
        guard let skip = e as? FolderTools.ImageSkip else { return e }
        return ToolRefusal(skip.reason == FolderTools.noSubject ? "No subject was found in this picture." : "This picture " + skip.reason + ".")
    }

    /// The picture enlarged 2x, 3x or 4x with Lanczos resampling and a light sharpen, as PNG.
    public static func enlarge(_ data: Data, scale: Int) throws -> Data {
        guard (2...4).contains(scale) else { throw ToolRefusal("Choose 2x, 3x or 4x.") }
        let image = try load(data)
        do { return try autoreleasepool { try FolderTools.enlargeImage(image, context: CIContext(options: [.cacheIntermediates: false]), scale: scale, sharpen: true, format: "png") } } catch { throw refusal(error) }
    }

    /// The picture's subject on a transparent background, as PNG.
    public static func removeBackground(_ data: Data) throws -> Data {
        let image = try load(data)
        do { return try autoreleasepool { try FolderTools.cutOutImage(image, context: CIContext(options: [.cacheIntermediates: false]), mask: FolderTools.visionSubjectMask) } } catch { throw refusal(error) }
    }
}
