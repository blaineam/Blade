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

    // MARK: Bulk rename

    public struct RenameRules: Sendable, Equatable {
        public var find = "", replace = "", prefix = "", suffix = "", caseMode = "none"
        public var number = false, apply = false
        public init(find: String = "", replace: String = "", prefix: String = "", suffix: String = "", caseMode: String = "none", number: Bool = false, apply: Bool = false) {
            self.find = find; self.replace = replace; self.prefix = prefix; self.suffix = suffix; self.caseMode = caseMode; self.number = number; self.apply = apply
        }
        var isEmpty: Bool { find.isEmpty && prefix.isEmpty && suffix.isEmpty && caseMode == "none" && !number }
    }

    static let maxRename = 5_000

    public func rename(_ rules: RenameRules) async throws -> String {
        try await rate.run("folder") {
            guard !rules.isEmpty else { throw ToolRefusal("Choose at least one change: text to find, a prefix or suffix, numbering or a case change.") }
            let url: URL
            do { url = try await pick() } catch let r as ToolRefusal { throw r } catch { throw ToolRefusal("No folder was chosen.") }
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            return try await Task.detached(priority: .utility) { try Self.renameFiles(in: url, rules: rules) }.value
        }
    }

    struct RenamePlan { var moves: [(from: String, to: String)] = []; var skipped: [(path: String, why: String)] = [] }

    /// Pure planning step: which files get which names, and which are skipped and why. Paths are relative to the folder.
    static func planRename(_ paths: [String], rules: RenameRules) -> RenamePlan {
        var plan = RenamePlan()
        let sorted = paths.sorted()
        let taken = Set(sorted.map { $0.lowercased() })
        var counters: [String: Int] = [:]
        var targets: Set<String> = []
        let perFolder = Dictionary(grouping: sorted) { ($0 as NSString).deletingLastPathComponent }.mapValues { $0.count }
        for p in sorted {
            let ns = p as NSString; let dir = ns.deletingLastPathComponent; let file = ns.lastPathComponent
            let ext = (file as NSString).pathExtension
            var stem = ext.isEmpty ? file : String(file.dropLast(ext.count + 1))
            if stem.isEmpty { stem = file }
            if !rules.find.isEmpty { stem = stem.replacingOccurrences(of: rules.find, with: rules.replace) }
            switch rules.caseMode { case "lower": stem = stem.lowercased(); case "upper": stem = stem.uppercased(); default: break }
            var numberText = ""
            if rules.number {
                let n = (counters[dir] ?? 0) + 1; counters[dir] = n
                numberText = String(format: "%0\(max(3, String(perFolder[dir] ?? 1).count))d-", n)
            }
            let newFile = rules.prefix + numberText + stem + rules.suffix + (ext.isEmpty ? "" : "." + ext)
            if newFile == file { continue }
            if newFile.isEmpty || newFile == "." || newFile == ".." || newFile.contains("/") || newFile.contains(":") || newFile.utf8.count > 255 {
                plan.skipped.append((p, "the new name is not allowed")); continue
            }
            let to = dir.isEmpty ? newFile : dir + "/" + newFile
            let caseOnly = to.lowercased() == p.lowercased()
            if !caseOnly && taken.contains(to.lowercased()) { plan.skipped.append((p, "a file named \(newFile) already exists")); continue }
            if !targets.insert(to.lowercased()).inserted { plan.skipped.append((p, "another file would get the same name")); continue }
            plan.moves.append((p, to))
        }
        return plan
    }

    static func renameFiles(in root: URL, rules: RenameRules) throws -> String {
        let keys: [URLResourceKey] = [.isRegularFileKey, .isSymbolicLinkKey]
        guard let walker = FileManager.default.enumerator(at: root, includingPropertiesForKeys: keys, options: [.skipsHiddenFiles, .skipsPackageDescendants]) else { throw ToolRefusal("That folder could not be read.") }
        let base = root.standardizedFileURL.path
        var paths: [String] = []
        for case let f as URL in walker {
            guard let v = try? f.resourceValues(forKeys: Set(keys)), v.isRegularFile == true, v.isSymbolicLink != true else { continue }
            paths.append(relative(f, base: base))
            if paths.count > maxRename { throw ToolRefusal("That folder has more than \(maxRename) files. Choose a smaller folder.") }
        }
        let plan = planRename(paths, rules: rules)
        var out: [String] = []
        var done = 0; var failed: [(String, String)] = []
        if rules.apply {
            for m in plan.moves {
                let from = root.appendingPathComponent(m.from), to = root.appendingPathComponent(m.to)
                do {
                    if m.from.lowercased() == m.to.lowercased() {   // a case-only change on a case-insensitive disk goes through a temporary name
                        let tmp = from.deletingLastPathComponent().appendingPathComponent(".blade-\(UUID().uuidString)")
                        try FileManager.default.moveItem(at: from, to: tmp); try FileManager.default.moveItem(at: tmp, to: to)
                    } else { try FileManager.default.moveItem(at: from, to: to) }
                    done += 1
                } catch { failed.append((m.from, error.localizedDescription)) }
            }
            out.append("Renamed \(done) of \(paths.count) files in \(root.lastPathComponent).")
        } else {
            out.append("Preview for \(root.lastPathComponent): \(plan.moves.count) of \(paths.count) files would be renamed. Nothing has been changed. Turn on Apply to rename them.")
        }
        for m in plan.moves.prefix(500) { out.append("\(m.from)  ->  \(m.to)") }
        if plan.moves.count > 500 { out.append("and \(plan.moves.count - 500) more") }
        if !plan.skipped.isEmpty { out.append(""); out.append("Skipped \(plan.skipped.count):"); for s in plan.skipped.prefix(100) { out.append("\(s.path): \(s.why)") } }
        if !failed.isEmpty { out.append(""); out.append("Could not rename \(failed.count):"); for f in failed.prefix(100) { out.append("\(f.0): \(f.1)") } }
        if rules.apply && done > 0 { out.append(""); out.append("To undo, rename each file in the list above from its new name back to its old name.") }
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
