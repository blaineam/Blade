import Foundation

/// The tools Blade offers to Siri, Shortcuts and Spotlight, read from the manifest the web build writes next to the site.
struct ToolInfo: Codable, Sendable, Hashable, Identifiable {
    /// An option's default as the manifest writes it: a string, a number or a bool.
    enum Scalar: Codable, Sendable, Hashable {
        case string(String), number(Double), bool(Bool)
        init(from decoder: any Decoder) throws {
            let c = try decoder.singleValueContainer()
            if let b = try? c.decode(Bool.self) { self = .bool(b) } else if let n = try? c.decode(Double.self) { self = .number(n) } else { self = .string(try c.decode(String.self)) }
        }
        func encode(to encoder: any Encoder) throws {
            var c = encoder.singleValueContainer()
            switch self { case .string(let s): try c.encode(s); case .number(let n): try c.encode(n); case .bool(let b): try c.encode(b) }
        }
    }
    struct Option: Codable, Sendable, Hashable, Identifiable {
        let id: String; let label: String; let type: String; let choices: [String]?
        let `default`: Scalar?; let min: Double?; let max: Double?; let step: Double?; let placeholder: String?
    }
    let id: String
    let name: String
    let desc: String
    let tags: [String]
    let category: String
    let input: String
    let accept: String?
    let folder: Bool
    let pro: Bool
    /// A tool that reads a page, headers, robots.txt or a sitemap: type an address, host or IP and the app fetches it.
    let web: String?
    let options: [Option]

    /// Siri, Shortcuts and Spotlight pass text only, so tools that take files or a folder are not offered there.
    var runsFromText: Bool { (input == "text" || input == "none") && !folder }
}

enum ToolCatalog {
    /// The language the manifest is read in: the app's own best match among the nine, else English.
    static let language: String? = {
        let have: Set<String> = ["de", "es", "fr", "it", "ja", "ko", "pt-BR", "zh-Hans"]
        for code in Bundle.main.preferredLocalizations where have.contains(code) { return code }
        return nil
    }()

    static func resource(_ name: String) -> URL? {
        if let language, let url = Bundle.main.url(forResource: "\(name).\(language)", withExtension: "json", subdirectory: "web") { return url }
        return Bundle.main.url(forResource: name, withExtension: "json", subdirectory: "web")
    }

    struct Category: Codable, Sendable, Hashable, Identifiable { let id: String; let name: String; let desc: String; let icon: String; let hue: Double }
    static let categories: [Category] = {
        guard let url = resource("categories"), let data = try? Data(contentsOf: url), let list = try? JSONDecoder().decode([Category].self, from: data) else { return [] }
        return list
    }()

    static let all: [ToolInfo] = {
        guard let url = resource("tools-manifest"),
              let data = try? Data(contentsOf: url), let list = try? JSONDecoder().decode([ToolInfo].self, from: data) else { return [] }
        return list
    }()
    private static let byID: [String: ToolInfo] = Dictionary(all.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })

    static func tool(_ id: String) -> ToolInfo? { byID[id] }
    static var intentTools: [ToolInfo] { all.filter(\.runsFromText) }

    /// Name matches rank first, then tags, then description; every word must appear somewhere.
    static func search(_ text: String, limit: Int = 25, in pool: [ToolInfo]? = nil) -> [ToolInfo] {
        let words = text.lowercased().split(whereSeparator: { !$0.isLetter && !$0.isNumber }).map(String.init)
        guard !words.isEmpty else { return [] }
        let scored: [(ToolInfo, Int)] = (pool ?? intentTools).compactMap { t in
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
    static let byCategory: [String: [ToolInfo]] = Dictionary(grouping: all, by: \.category)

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
