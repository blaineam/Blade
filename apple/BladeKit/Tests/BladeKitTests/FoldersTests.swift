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
}
