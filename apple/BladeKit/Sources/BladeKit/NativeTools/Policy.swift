import Foundation

/// A refusal the person should see: bad input or a rule the tools keep (never a crash).
public struct ToolRefusal: Error, LocalizedError, Equatable, Sendable {
    public let message: String
    public init(_ message: String) { self.message = message }
    public var errorDescription: String? { message }
}

/// Safety rules shared by the network tools. A tool only ever acts on the host the person typed, never scans beyond the
/// local network by default, and is rate limited so a mistake or a stranger's link cannot turn it into a flood.
public enum Policy {
    public static let maxPortsPublic = 5
    public static let maxPortsLAN = 64
    public static let maxPingCount = 10
    public static let maxBodyBytes = 1_000_000
    public static let maxResponseBytes = 1_000_000
    public static let maxRedirects = 5

    /// A DNS name or an IP literal, no scheme, path, port or credentials. Returns it lowercased.
    public static func host(_ text: String) throws -> String {
        var h = bareHost(text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased())
        while h.hasSuffix(".") { h.removeLast() }
        guard !h.isEmpty, h.count <= 253 else { throw ToolRefusal("Enter a host name or an IP address.") }
        if h.contains(":") || h.allSatisfy({ $0.isNumber || $0 == "." }) {
            guard ipBytes(h) != nil else { throw ToolRefusal("That is not a valid IP address.") }
            return h
        }
        let ok = h.split(separator: ".", omittingEmptySubsequences: false).allSatisfy { label in
            guard (1...63).contains(label.count), label.first != "-", label.last != "-" else { return false }
            return label.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
        }
        guard ok else { throw ToolRefusal("That is not a valid host name.") }
        return h
    }

    /// People paste what they have: `https://user@example.com:8443/a?b#c`, `example.com/a`, `[::1]:80`. Only the host is kept.
    static func bareHost(_ text: String) -> String {
        var h = text
        if let r = h.range(of: "://") { h = String(h[r.upperBound...]) }
        if let end = h.firstIndex(where: { "/?#".contains($0) }) { h = String(h[..<end]) }
        if let at = h.lastIndex(of: "@") { h = String(h[h.index(after: at)...]) }
        if h.hasPrefix("["), let close = h.firstIndex(of: "]") { return String(h[h.index(after: h.startIndex)..<close]) }
        let colons = h.filter { $0 == ":" }.count
        if colons == 1, let c = h.firstIndex(of: ":"), h[h.index(after: c)...].allSatisfy(\.isNumber) { h = String(h[..<c]) }
        return h
    }

    /// The raw 4 or 16 address bytes of an IP literal, or nil.
    public static func ipBytes(_ text: String) -> [UInt8]? {
        var v4 = in_addr(); var v6 = in6_addr()
        if inet_pton(AF_INET, text, &v4) == 1 { return withUnsafeBytes(of: &v4) { Array($0) } }
        if inet_pton(AF_INET6, text, &v6) == 1 { return withUnsafeBytes(of: &v6) { Array($0) } }
        return nil
    }

    /// Loopback, link-local, private and carrier-grade ranges: the person's own network.
    public static func isLocal(_ b: [UInt8]) -> Bool {
        if b.count == 4 {
            return b[0] == 127 || b[0] == 10 || (b[0] == 172 && (16...31).contains(b[1])) || (b[0] == 192 && b[1] == 168)
                || (b[0] == 169 && b[1] == 254) || (b[0] == 100 && (64...127).contains(b[1]))
        }
        guard b.count == 16 else { return false }
        if b.dropLast().allSatisfy({ $0 == 0 }) && b[15] == 1 { return true }          // ::1
        return b[0] & 0xFE == 0xFC || (b[0] == 0xFE && b[1] & 0xC0 == 0x80)             // fc00::/7, fe80::/10
    }

    /// Everything a page fetch stays away from: `isLocal` plus "any" (0.0.0.0, ::), multicast and the reserved ranges, and IPv6 forms that
    /// carry a private IPv4 address inside (mapped, 6to4 and NAT64). The same as the Android app, except 198.18.0.0/15: proxy and VPN apps
    /// hand out those addresses for every public host, and no home network uses them.
    static func isPrivateNetwork(_ b: [UInt8]) -> Bool {
        if isLocal(b) { return true }
        if b.count == 4 { return b[0] == 0 || b[0] >= 224 || (b[0] == 192 && b[1] == 0 && b[2] == 0) }
        guard b.count == 16 else { return true }
        if b[0] == 0xFF || (b[0] == 0xFE && b[1] & 0xC0 == 0xC0) { return true }         // multicast, and the old fec0::/10
        let inside: Int
        if b.prefix(10).allSatisfy({ $0 == 0 }), b[10] == 0xFF, b[11] == 0xFF { inside = 12 }  // ::ffff:a.b.c.d
        else if b.prefix(12).allSatisfy({ $0 == 0 }) { inside = 12 }                           // ::a.b.c.d and ::
        else if b[0] == 0x20, b[1] == 0x02 { inside = 2 }                                      // 6to4
        else if b.prefix(4) == [0x00, 0x64, 0xFF, 0x9B] { inside = 12 }                        // NAT64
        else { return false }
        return isPrivateNetwork(Array(b[inside..<inside + 4]))
    }

    /// Whether someone who types this host means a device on their own network: a private address, or a name only such a network knows.
    static func namesOwnNetwork(_ host: String) -> Bool {
        if let b = ipBytes(host) { return isPrivateNetwork(b) }
        let labels = host.split(separator: ".")
        return labels.count == 1 || ["local", "localhost", "localdomain", "lan", "home", "internal"].contains(labels.last) || host.hasSuffix(".home.arpa")
    }

    /// `22,80,443` or `8000-8010`; capped by where the host is.
    public static func ports(_ text: String, local: Bool) throws -> [Int] {
        var out: [Int] = []; var seen = Set<Int>()
        let bad = ToolRefusal("Ports are numbers from 1 to 65535, like 22,80,443 or 8000-8010.")
        for part in text.split(whereSeparator: { $0 == "," || $0 == " " || $0 == "\n" }).map(String.init) {
            let r = part.split(separator: "-", omittingEmptySubsequences: false).map(String.init)
            guard r.count <= 2, let lo = Int(r[0]), let hi = r.count == 2 ? Int(r[1]) : lo, (1...65535).contains(lo), hi >= lo, hi <= 65535 else { throw bad }
            for p in lo...hi where seen.insert(p).inserted {
                out.append(p)
                if out.count > maxPortsLAN { throw ToolRefusal("At most \(maxPortsLAN) ports per check.") }
            }
        }
        guard !out.isEmpty else { throw ToolRefusal("Enter at least one port.") }
        if !local && out.count > maxPortsPublic { throw ToolRefusal("For a host outside your own network, check at most \(maxPortsPublic) ports at a time.") }
        return out
    }
}

/// One run per tool at a time and a short gap between runs.
public actor RateLimiter {
    private let minGap: TimeInterval
    private let clock: @Sendable () -> TimeInterval
    private var last: [String: TimeInterval] = [:]
    private var running: Set<String> = []

    public init(minGap: TimeInterval = 1, clock: @escaping @Sendable () -> TimeInterval = { Date().timeIntervalSince1970 }) {
        self.minGap = minGap; self.clock = clock
    }

    public func run<T: Sendable>(_ tool: String, _ block: @Sendable () async throws -> T) async throws -> T {
        guard running.insert(tool).inserted else { throw ToolRefusal("This tool is already running. Wait for it to finish.") }
        defer { running.remove(tool) }
        if let l = last[tool], clock() - l < minGap { throw ToolRefusal("Please wait a moment before running this tool again.") }
        last[tool] = clock()
        return try await block()
    }
}
