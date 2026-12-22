import Foundation

/// Turns a tool's text result into blocks a screen can draw as headings, lists and notes. Results that are not reports
/// (hashes, code, converted data) return nil and keep the plain monospaced view.
public enum ResultBlock: Equatable, Sendable {
    case title(String)
    case heading(String)
    case finding(Severity, String)      // `✗ !  i ✓` lines
    case detail(String)                  // an indented line under a finding
    case bullet(String, level: Int)
    case row([String])                   // `a | b | c` table rows
    case line(String)
    case code(String)                    // data, code, hashes: shown in a monospaced block
    case quote(String)
    case numbered(Int, String)

    public enum Severity: Sendable { case problem, warning, note, pass }
}

public enum ResultFormat {
    /// Long web addresses and embedded data stay readable: a data address becomes a short label, other long words are cut in the middle.
    public static func tidy(_ text: String, limit: Int = 64) -> String {
        var out = text
        if let rx = try? NSRegularExpression(pattern: #"data:([A-Za-z0-9.+/-]+)?(;[A-Za-z0-9=.+-]+)*,[A-Za-z0-9+/=%_-]{40,}"#) {
            let ns = out as NSString
            for m in rx.matches(in: out, range: NSRange(location: 0, length: ns.length)).reversed() {
                let mime = m.range(at: 1).location != NSNotFound ? ns.substring(with: m.range(at: 1)) : "data"
                let kb = max(1, m.range.length * 3 / 4 / 1024)
                out = (out as NSString).replacingCharacters(in: m.range, with: "[embedded \(mime), about \(kb) KB]")
            }
        }
        return out.split(separator: " ", omittingEmptySubsequences: false).map { word -> String in
            guard word.count > limit else { return String(word) }
            let head = word.prefix(limit * 2 / 3), tail = word.suffix(limit / 3 - 1)
            return "\(head)…\(tail)"
        }.joined(separator: " ")
    }

    /// True for results that are data or code (JSON, CSS, a hash, base64, CSV): they keep a monospaced block.
    public static func looksLikeCode(_ text: String) -> Bool {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty else { return false }
        let lines = t.components(separatedBy: "\n")
        if lines.contains(where: { $0.hasPrefix("# ") || $0.hasPrefix("## ") }) { return false }
        if t.hasPrefix("```") { return false }
        if let f = t.first, "{[<".contains(f) { return true }
        if lines.count == 1, !t.contains(" ") { return true }                       // a hash, an id, base64, a URL
        let spaces = t.filter { $0 == " " }.count
        if t.count > 40, Double(spaces) / Double(t.count) < 0.06 { return true }     // long strings with hardly any words
        let punct = t.filter { "{};=<>()[]\\|".contains($0) }.count
        if t.count > 20, Double(punct) / Double(t.count) > 0.04 { return true }      // code, markup, data
        if lines.count >= 2 {
            for sep in [",", "\t"] { let counts = lines.prefix(5).map { $0.filter { String($0) == sep }.count }; if let c = counts.first, c >= 1, counts.allSatisfy({ $0 == c }) { return true } }
        }
        return false
    }

    /// Cuts a very long result for the screen: each line to `perLine` characters and the whole to `total`. `omitted` is how many characters
    /// were left out (the Copy and Share buttons still give everything).
    public static func clip(_ text: String, perLine: Int = 400, total: Int = 6000) -> (text: String, omitted: Int) {
        var omitted = 0, out: [String] = [], used = 0
        for line in text.components(separatedBy: "\n") {
            if used >= total { omitted += line.count + 1; continue }
            var l = line
            if l.count > perLine { omitted += l.count - perLine; l = String(l.prefix(perLine)) + "…" }
            used += l.count + 1
            out.append(l)
        }
        return (out.joined(separator: "\n"), omitted)
    }

    /// Any text as blocks: headings, lists, notes, quotes, fenced code, table rows and plain lines; data and code as one code block.
    public static func blocks(_ text: String) -> [ResultBlock] {
        if looksLikeCode(text) { return [.code(text)] }
        var out: [ResultBlock] = []
        var fence: [String]? = nil
        for raw in text.components(separatedBy: "\n") {
            if raw.trimmingCharacters(in: .whitespaces).hasPrefix("```") {
                if let f = fence { out.append(.code(f.joined(separator: "\n"))); fence = nil } else { fence = [] }
                continue
            }
            if fence != nil { fence!.append(raw); continue }
            if raw.trimmingCharacters(in: .whitespaces).isEmpty { continue }
            let line = tidy(raw)
            if line.hasPrefix("### ") { out.append(.heading(String(line.dropFirst(4)))); continue }
            if line.hasPrefix("## ") { out.append(.heading(String(line.dropFirst(3)))); continue }
            if line.hasPrefix("# ") { out.append(.title(String(line.dropFirst(2)))); continue }
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            let indent = line.prefix(while: { $0 == " " }).count
            if indent == 0 {
                let marks: [(String, ResultBlock.Severity)] = [("✗ ", .problem), ("! ", .warning), ("i ", .note), ("✓ ", .pass)]
                if let (mark, sev) = marks.first(where: { trimmed.hasPrefix($0.0) }) { out.append(.finding(sev, String(trimmed.dropFirst(mark.count)))); continue }
            }
            if trimmed.hasPrefix("- ") || trimmed.hasPrefix("* ") || trimmed.hasPrefix("• ") { out.append(.bullet(String(trimmed.dropFirst(2)), level: indent >= 2 ? 1 : 0)); continue }
            if trimmed.hasPrefix("> ") { out.append(.quote(String(trimmed.dropFirst(2)))); continue }
            if let dot = trimmed.firstIndex(of: "."), let n = Int(trimmed[..<dot]), trimmed[trimmed.index(after: dot)...].hasPrefix(" ") {
                out.append(.numbered(n, String(trimmed[trimmed.index(dot, offsetBy: 2)...]))); continue
            }
            if indent >= 2, !out.isEmpty { out.append(.detail(trimmed)); continue }
            if trimmed.contains(" | ") { out.append(.row(trimmed.components(separatedBy: " | ").map { $0.trimmingCharacters(in: .whitespaces) })); continue }
            out.append(.line(trimmed))
        }
        if let f = fence { out.append(.code(f.joined(separator: "\n"))) }
        return out
    }
}
