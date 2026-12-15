import Foundation
import Network

/// One device or service found on the local network by Bonjour.
public struct FoundService: Sendable, Equatable {
    public var name: String
    public var type: String
    public var address: String?
    public var port: Int?
    public var txt: [String: String]
    public init(name: String, type: String, address: String? = nil, port: Int? = nil, txt: [String: String] = [:]) {
        self.name = name; self.type = type; self.address = address; self.port = port; self.txt = txt
    }
}

/// Bonjour service browser. mDNS never leaves the local link, so this can only ever see the person's own network.
public struct MdnsTools: Sendable {
    public typealias Browse = @Sendable (_ types: [String], _ seconds: Double) async -> [FoundService]

    /// Types browsed when the input is empty. The Apple app declares the same list in `NSBonjourServices`.
    public static let commonTypes = ["_http._tcp", "_https._tcp", "_ssh._tcp", "_sftp-ssh._tcp", "_smb._tcp", "_afpovertcp._tcp", "_airplay._tcp", "_raop._tcp",
                                     "_ipp._tcp", "_printer._tcp", "_googlecast._tcp", "_hap._tcp", "_matter._tcp", "_companion-link._tcp", "_workstation._tcp", "_device-info._tcp"]

    public let rate: RateLimiter
    private let browse: Browse
    public init(rate: RateLimiter = RateLimiter(), browse: @escaping Browse = MdnsTools.systemBrowse) { self.rate = rate; self.browse = browse }

    public func run(type text: String, seconds: Int) async throws -> String {
        try await rate.run("mdns") {
            let types = try Self.types(text)
            let secs = Double(min(max(seconds, 1), 8))
            let found = await browse(types, secs)
            return Self.format(found, types: types, seconds: Int(secs))
        }
    }

    /// Empty means the common set. Otherwise one `_name._tcp` or `_name._udp` service type.
    static func types(_ text: String) throws -> [String] {
        let t = text.trimmingCharacters(in: .whitespaces).lowercased().replacingOccurrences(of: ".local.", with: "").replacingOccurrences(of: ".local", with: "")
        if t.isEmpty { return commonTypes }
        guard t.range(of: #"^_[a-z0-9][a-z0-9-]{0,14}\._(tcp|udp)$"#, options: .regularExpression) != nil else {
            throw ToolRefusal("Enter a service type like _http._tcp, or leave it empty to look for common ones.")
        }
        return [t]
    }

    static func format(_ found: [FoundService], types: [String], seconds: Int) -> String {
        let label = types.count == 1 ? types[0] : "\(types.count) common service types"
        if found.isEmpty { return "Looked for \(label) for \(seconds) s: nothing answered. Devices can take a few seconds to announce; try a longer wait, or check that you are on the same network." }
        var out = ["Looked for \(label) for \(seconds) s: \(found.count) found"]
        for f in found.sorted(by: { ($0.type, $0.name) < ($1.type, $1.name) }) {
            var line = "\(f.name)  \(f.type)"
            if let a = f.address { line += "  \(a)" + (f.port.map { ":\($0)" } ?? "") } else if let p = f.port { line += "  port \(p)" }
            out.append(line)
            let keys = f.txt.keys.sorted().prefix(12)
            if !keys.isEmpty { out.append("    " + keys.map { "\($0)=\(String(f.txt[$0]!.prefix(80)))" }.joined(separator: "  ")) }
        }
        return out.joined(separator: "\n")
    }

    // MARK: Network.framework

    private final class Box: @unchecked Sendable {
        private let lock = NSLock(); private var items: [String: FoundService] = [:]
        func add(_ s: FoundService) { lock.withLock { items["\(s.type)|\(s.name)"] = s } }
        func all() -> [FoundService] { lock.withLock { Array(items.values) } }
    }

    @Sendable public static func systemBrowse(types: [String], seconds: Double) async -> [FoundService] {
        let box = Box()
        let browsers = types.map { type -> NWBrowser in
            let b = NWBrowser(for: .bonjourWithTXTRecord(type: type, domain: nil), using: .tcp)
            b.browseResultsChangedHandler = { results, _ in
                for r in results {
                    guard case let .service(name, t, _, _) = r.endpoint else { continue }
                    var txt: [String: String] = [:]
                    if case let .bonjour(record) = r.metadata { for (k, v) in record.dictionary { txt[k] = v } }
                    box.add(FoundService(name: name, type: t.isEmpty ? type : t, txt: txt))
                }
            }
            b.start(queue: .global())
            return b
        }
        try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
        browsers.forEach { $0.cancel() }
        // Ask each found service where it lives. Capped so a busy network cannot make this long.
        var found = Array(box.all().sorted { ($0.type, $0.name) < ($1.type, $1.name) }.prefix(40))
        await withTaskGroup(of: (Int, String?, Int?).self) { group in
            for (i, f) in found.enumerated() {
                group.addTask { let r = await resolve(f); return (i, r.0, r.1) }
            }
            for await (i, a, p) in group { found[i].address = a; found[i].port = p }
        }
        return found
    }

    private static func resolve(_ f: FoundService) async -> (String?, Int?) {
        await withCheckedContinuation { (cont: CheckedContinuation<(String?, Int?), Never>) in
            let c = NWConnection(to: .service(name: f.name, type: f.type, domain: "local", interface: nil), using: f.type.hasSuffix("._udp") ? .udp : .tcp)
            let once = Once()
            let finish: @Sendable (String?, Int?) -> Void = { a, p in once { c.cancel(); cont.resume(returning: (a, p)) } }
            c.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    if case let .hostPort(host, port)? = c.currentPath?.remoteEndpoint {
                        finish("\(host)".split(separator: "%").first.map(String.init), Int(port.rawValue))
                    } else { finish(nil, nil) }
                case .failed, .cancelled: finish(nil, nil)
                default: break
                }
            }
            c.start(queue: .global())
            DispatchQueue.global().asyncAfter(deadline: .now() + 1.5) { finish(nil, nil) }
        }
    }
}
