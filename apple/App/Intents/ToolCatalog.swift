import Foundation

/// The tools Blade offers to Siri, Shortcuts and Spotlight, read from the manifest the web build writes next to the site.
struct ToolInfo: Codable, Sendable, Hashable {
    struct Option: Codable, Sendable, Hashable { let id: String; let label: String; let type: String; let choices: [String]? }
    let id: String
    let name: String
    let desc: String
    let tags: [String]
    let category: String
    let input: String
    let pro: Bool
    let options: [Option]
}

enum ToolCatalog {
    static let all: [ToolInfo] = {
        guard let url = Bundle.main.url(forResource: "tools-manifest", withExtension: "json", subdirectory: "web"),
              let data = try? Data(contentsOf: url), let list = try? JSONDecoder().decode([ToolInfo].self, from: data) else { return [] }
        return list
    }()
    private static let byID: [String: ToolInfo] = Dictionary(all.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })

    static func tool(_ id: String) -> ToolInfo? { byID[id] }

    /// Name matches rank first, then tags, then description; every word must appear somewhere.
    static func search(_ text: String, limit: Int = 25) -> [ToolInfo] {
        let words = text.lowercased().split(whereSeparator: { !$0.isLetter && !$0.isNumber }).map(String.init)
        guard !words.isEmpty else { return [] }
        let scored: [(ToolInfo, Int)] = all.compactMap { t in
            let name = t.name.lowercased(), tags = t.tags.joined(separator: " ").lowercased(), desc = t.desc.lowercased(), id = t.id.lowercased()
            var score = 0
            for w in words {
                if name.contains(w) || id.contains(w) { score += name.hasPrefix(w) ? 6 : 4 } else if tags.contains(w) { score += 3 } else if desc.contains(w) { score += 1 } else { return nil }
            }
            return (t, score)
        }
        return scored.sorted { $0.1 != $1.1 ? $0.1 > $1.1 : $0.0.name < $1.0.name }.prefix(limit).map(\.0)
    }

    /// A few everyday tools to show before the person types anything.
    static let suggestedIDs = ["base64-encode", "base64-decode", "json-format", "uuid-v4", "url-encode", "slugify", "count-lines", "all-hashes", "native-dns-lookup", "native-tls-inspector"]
    static var suggested: [ToolInfo] { suggestedIDs.compactMap(tool) }

    /// `name=value` lines (or `name: value`) into an options dictionary, checked against the tool's own option list.
    static func parseOptions(_ text: String, for tool: ToolInfo) throws -> [String: Any] {
        var out: [String: Any] = [:]
        let known = Dictionary(tool.options.map { ($0.id.lowercased(), $0) }, uniquingKeysWith: { a, _ in a })
        for line in text.split(whereSeparator: \.isNewline).map({ $0.trimmingCharacters(in: .whitespaces) }) where !line.isEmpty {
            guard let i = line.firstIndex(where: { $0 == "=" || $0 == ":" }) else { throw IntentFailure.badOptions(tool.name) }
            let key = line[..<i].trimmingCharacters(in: .whitespaces).lowercased(), value = line[line.index(after: i)...].trimmingCharacters(in: .whitespaces)
            guard let option = known[key] else { throw IntentFailure.unknownOption(String(key), tool.options.map(\.id)) }
            switch option.type {
            case "bool": out[option.id] = ["true", "yes", "on", "1"].contains(value.lowercased())
            case "int", "number", "range": out[option.id] = Double(value) ?? 0
            default: out[option.id] = value
            }
        }
        return out
    }
}
