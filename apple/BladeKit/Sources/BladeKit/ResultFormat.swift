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

    /// nil when the text is not a report (no `# ` or `## ` heading lines).
    public static func blocks(_ text: String) -> [ResultBlock]? {
        let lines = text.components(separatedBy: "\n")
        guard lines.contains(where: { $0.hasPrefix("# ") || $0.hasPrefix("## ") }) else { return nil }
        var out: [ResultBlock] = []
        var inTable = false
        for raw in lines {
            if raw.trimmingCharacters(in: .whitespaces).isEmpty { inTable = false; continue }
            let line = tidy(raw)
            if line.hasPrefix("## ") { out.append(.heading(String(line.dropFirst(3)))); inTable = true; continue }
            if line.hasPrefix("# ") { out.append(.title(String(line.dropFirst(2)))); inTable = false; continue }
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            let indent = line.prefix(while: { $0 == " " }).count
            if indent == 0 {
                let marks: [(String, ResultBlock.Severity)] = [("✗ ", .problem), ("! ", .warning), ("i ", .note), ("✓ ", .pass)]
                if let (mark, sev) = marks.first(where: { trimmed.hasPrefix($0.0) }) { out.append(.finding(sev, String(trimmed.dropFirst(mark.count)))); continue }
            }
            if trimmed.hasPrefix("- ") { out.append(.bullet(String(trimmed.dropFirst(2)), level: indent >= 2 ? 1 : 0)); continue }
            if indent >= 2 { out.append(.detail(trimmed)); continue }
            if inTable, trimmed.contains(" | ") { out.append(.row(trimmed.components(separatedBy: " | "))); continue }
            out.append(.line(trimmed))
        }
        return out
    }
}
