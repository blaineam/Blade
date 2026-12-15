import CryptoKit
import Foundation

/// Tools that work on a folder the person picks. They read the folder and report; nothing here changes or deletes a file.
public struct FolderTools: Sendable {
    /// Shows the system folder picker and returns what the person chose (nil or a throw if they cancel).
    public typealias Pick = @Sendable () async throws -> URL

    public let rate: RateLimiter
    private let pick: Pick
    /// Caps so a huge or hostile folder tree cannot run away: files looked at and wall time.
    let maxFiles: Int
    let maxSeconds: Double

    public init(rate: RateLimiter = RateLimiter(), maxFiles: Int = 250_000, maxSeconds: Double = 300, pick: @escaping Pick = { throw ToolRefusal("Choosing a folder is not available here.") }) {
        self.rate = rate; self.pick = pick; self.maxFiles = maxFiles; self.maxSeconds = maxSeconds
    }

    // MARK: Duplicate finder

    public func duplicates(minKB: Int) async throws -> String {
        try await rate.run("folder") {
            let url: URL
            do { url = try await pick() } catch let r as ToolRefusal { throw r } catch { throw ToolRefusal("No folder was chosen.") }
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            return try await Task.detached(priority: .utility) { try Self.findDuplicates(in: url, minBytes: max(minKB, 0) * 1024, maxFiles: maxFiles, maxSeconds: maxSeconds) }.value
        }
    }

    struct Group { var size: Int64; var paths: [String] }

    static func findDuplicates(in root: URL, minBytes: Int, maxFiles: Int, maxSeconds: Double) throws -> String {
        let start = Date()
        let keys: [URLResourceKey] = [.isRegularFileKey, .fileSizeKey, .isSymbolicLinkKey]
        guard let walker = FileManager.default.enumerator(at: root, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles, .skipsPackageDescendants]) else {
            throw ToolRefusal("That folder could not be read.")
        }
        var bySize: [Int64: [URL]] = [:]; var seen = 0; var total: Int64 = 0; var truncated = false
        for case let f as URL in walker {
            if seen >= maxFiles || Date().timeIntervalSince(start) > maxSeconds { truncated = true; break }
            guard let v = try? f.resourceValues(forKeys: Set(keys)), v.isRegularFile == true, v.isSymbolicLink != true, let size = v.fileSize else { continue }
            seen += 1; total += Int64(size)
            if size > 0 && size >= minBytes { bySize[Int64(size), default: []].append(f) }
        }
        var groups: [Group] = []
        let basePath = root.standardizedFileURL.path
        for (size, files) in bySize where files.count > 1 {
            if Date().timeIntervalSince(start) > maxSeconds { truncated = true; break }
            // Cheap check first: the first 64 KB. Only files that still match are read in full.
            var byHead: [String: [URL]] = [:]
            for f in files { if let h = hash(f, limit: 65_536) { byHead[h, default: []].append(f) } }
            for (_, same) in byHead where same.count > 1 {
                var byFull: [String: [URL]] = [:]
                for f in same { if let h = hash(f, limit: nil) { byFull[h, default: []].append(f) } }
                for (_, dup) in byFull where dup.count > 1 {
                    groups.append(Group(size: size, paths: dup.map { relative($0, base: basePath) }.sorted()))
                }
            }
        }
        groups.sort { ($0.size * Int64($0.paths.count - 1), $1.paths[0]) > ($1.size * Int64($1.paths.count - 1), $0.paths[0]) }
        let reclaim = groups.reduce(Int64(0)) { $0 + $1.size * Int64($1.paths.count - 1) }
        var out = ["Looked at \(seen) files (\(bytes(total))) in \(root.lastPathComponent): \(groups.count) sets of identical files, \(bytes(reclaim)) could be freed by keeping one of each."]
        if truncated { out.append("The folder was too big to finish, so this is a partial answer.") }
        for (i, g) in groups.prefix(200).enumerated() {
            out.append("")
            out.append("\(i + 1). \(g.paths.count) copies, \(bytes(g.size)) each")
            out += g.paths.prefix(20).map { "   \($0)" }
            if g.paths.count > 20 { out.append("   and \(g.paths.count - 20) more") }
        }
        if groups.count > 200 { out.append(""); out.append("Showing the 200 largest of \(groups.count) sets.") }
        out.append(""); out.append("Nothing was changed or deleted.")
        return out.joined(separator: "\n")
    }

    static func relative(_ u: URL, base: String) -> String {
        let p = u.standardizedFileURL.path
        return p.hasPrefix(base + "/") ? String(p.dropFirst(base.count + 1)) : p
    }

    /// SHA-256 of a file, or of its first `limit` bytes. Nil if it cannot be read.
    static func hash(_ url: URL, limit: Int?) -> String? {
        guard let h = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? h.close() }
        var sha = SHA256(); var left = limit ?? Int.max
        while left > 0 {
            guard let chunk = try? h.read(upToCount: min(1 << 20, left)), !chunk.isEmpty else { break }
            sha.update(data: chunk); left -= chunk.count
        }
        return sha.finalize().map { String(format: "%02x", $0) }.joined()
    }

    static func bytes(_ n: Int64) -> String {
        let f = ByteCountFormatter(); f.countStyle = .file; f.allowedUnits = [.useBytes, .useKB, .useMB, .useGB, .useTB]
        return f.string(fromByteCount: n)
    }
}
