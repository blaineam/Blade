import Foundation

/// Entry point for the page's native-only tools: an id, the input text and the options in, text out.
public struct NativeTools: Sendable {
    public static let ids: Set<String> = ["native-dns-lookup", "native-http-request", "native-tls-inspector", "native-port-check", "native-ping", "native-wake-on-lan", "native-whois", "native-mail-test", "native-lan-scan", "native-mdns"]
    private let network: NetworkTools
    private let discovery: DiscoveryTools
    private let mdns: MdnsTools

    public init(network: NetworkTools = NetworkTools(), discovery: DiscoveryTools = DiscoveryTools(), mdns: MdnsTools = MdnsTools()) { self.network = network; self.discovery = discovery; self.mdns = mdns }

    public func run(tool: String, input: String, options o: [String: Any]) async throws -> String {
        func s(_ k: String, _ d: String = "") -> String { (o[k] as? String) ?? d }
        func i(_ k: String, _ d: Int) -> Int { (o[k] as? Int) ?? (o[k] as? Double).map(Int.init) ?? (o[k] as? String).flatMap(Int.init) ?? d }
        switch tool {
        case "native-dns-lookup": return try await network.dns(name: input, type: s("type", "A"), resolver: s("resolver"))
        case "native-http-request": return try await network.http(url: input, method: s("method", "GET"), headers: s("headers"), body: s("body"), followRedirects: (o["follow"] as? Bool) ?? true)
        case "native-tls-inspector": return try await network.tls(host: input, port: i("port", 443))
        case "native-port-check": return try await network.ports(host: input, ports: s("ports", "80,443"))
        case "native-ping": return try await network.ping(host: input, port: i("port", 443), count: i("count", 4))
        case "native-wake-on-lan": return try await network.wake(mac: input, broadcast: s("broadcast"))
        case "native-whois": return try await discovery.whois(input)
        case "native-mail-test": return try await discovery.mail(host: input, protocol: s("protocol", "smtp"), port: i("port", 0), security: s("security", "auto"))
        case "native-lan-scan": return try await discovery.lanScan(range: input, ports: s("ports"))
        case "native-mdns": return try await mdns.run(type: input, seconds: i("seconds", 3))
        default: throw ToolRefusal("Unknown tool.")
        }
    }
}
