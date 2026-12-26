import Foundation
import Network
import Testing
@testable import BladeKit

private let rdapDomain = #"{"ldhName":"EXAMPLE.COM","handle":"H-1","status":["client delete prohibited"],"events":[{"eventAction":"registration","eventDate":"1995-08-14T04:00:00Z"},{"eventAction":"expiration","eventDate":"2027-08-13T04:00:00Z"}],"nameservers":[{"ldhName":"A.IANA-SERVERS.NET"}],"entities":[{"roles":["registrar"],"vcardArray":["vcard",[["version",{},"text","4.0"],["fn",{},"text","Example Registrar, Inc."]]]}],"secureDNS":{"delegationSigned":true}}"#

private func tools(rdap: String = "https://rdap.invalid") -> DiscoveryTools { DiscoveryTools(rate: RateLimiter(minGap: 0), rdapBase: rdap) }

/// A scripted one-connection plain TCP server: each client line is answered by `answers`, in order. The first entry is the greeting.
private final class ScriptedServer: @unchecked Sendable {
    let listener: NWListener; let port: Int
    init(_ replies: [[String]]) throws {
        listener = try NWListener(using: .tcp, on: .any)
        let queue = DispatchQueue(label: "scripted")
        listener.newConnectionHandler = { c in
            c.start(queue: queue)
            Exchange(c, replies).begin()
        }
        let ready = DispatchSemaphore(value: 0)
        listener.stateUpdateHandler = { if case .ready = $0 { ready.signal() } }
        listener.start(queue: queue)
        guard ready.wait(timeout: .now() + 5) == .success, let p = listener.port?.rawValue else { throw ToolRefusal("listener") }
        port = Int(p)
    }
    deinit { listener.cancel() }
}

private final class Exchange: @unchecked Sendable {
    let c: NWConnection; let replies: [[String]]; var step = 0
    init(_ c: NWConnection, _ r: [[String]]) { self.c = c; replies = r }
    func send(_ lines: [String]) {
        c.send(content: Data(lines.map { $0 + "\r\n" }.joined().utf8), completion: .contentProcessed { [self] _ in readNext() })
    }
    func begin() { send(replies[0]) }
    func readNext() {
        c.receive(minimumIncompleteLength: 1, maximumLength: 1024) { [self] data, _, done, _ in
            guard data != nil, !done else { c.cancel(); return }
            step += 1
            if step < replies.count { send(replies[step]) } else { c.cancel() }
        }
    }
}

@Suite("Discovery") struct DiscoveryToolsTests {
    @Test func formatsRegistrationData() throws {
        let t = try DiscoveryTools.formatRDAP(Data(rdapDomain.utf8))
        #expect(t.contains("name: EXAMPLE.COM") && t.contains("registered: 1995-08-14T04:00:00Z") && t.contains("expires: 2027-08-13"))
        #expect(t.contains("nameservers: a.iana-servers.net") && t.contains("registrar: Example Registrar, Inc.") && t.contains("dnssec: signed"))
        #expect(throws: ToolRefusal.self) { _ = try DiscoveryTools.formatRDAP(Data("nope".utf8)) }
        #expect(throws: ToolRefusal.self) { _ = try DiscoveryTools.formatRDAP(Data("{}".utf8)) }
    }

    @Test func asksTheRegistrationServiceAndMapsMissingRecords() async throws {
        let server = try ScriptedHTTP(["/domain/example.com": (200, rdapDomain), "/domain/gone.test": (404, "")])
        defer { server.stop() }
        let t = tools(rdap: "http://127.0.0.1:\(server.port)")
        #expect(try await t.whois("Example.com").contains("registrar: Example Registrar"))
        await #expect(throws: ToolRefusal.self) { _ = try await t.whois("gone.test") }
        #expect(try await t.whois("http://Example.com/some/page").contains("registrar: Example Registrar"))   // a pasted address is reduced to its host
    }

    @Test func localRangesAreOwnNetworkAndSmall() throws {
        #expect(try DiscoveryTools.localRange("192.168.1.0/24").count == 254)
        #expect(try DiscoveryTools.localRange("192.168.1.77/24").first == "192.168.1.1")
        #expect(try DiscoveryTools.localRange("10.0.0.5") == ["10.0.0.5"])
        #expect(try DiscoveryTools.localRange("10.0.0.0/30").count == 2)
        for bad in ["8.8.8.0/24", "192.168.0.0/16", "10.0.0.0/8", "127.0.0.1", "192.168.1.0/x", "1.2.3.4/5/6", "garbage", "::1"] {
            #expect(throws: ToolRefusal.self, "\(bad)") { _ = try DiscoveryTools.localRange(bad) }
        }
    }

    @Test func lanScanReportsOnlyAnsweringAddresses() async throws {
        let out = try await tools().lanScan(range: "169.254.77.0/30", ports: "80", ownSubnets: { [] })
        #expect(out.hasPrefix("scanned 2 addresses (169.254.77.0/30) on ports 80: 0 answered"))
        await #expect(throws: ToolRefusal.self) { _ = try await tools().lanScan(range: "8.8.8.0/24", ports: "80", ownSubnets: { [] }) }
        await #expect(throws: ToolRefusal.self) { _ = try await tools().lanScan(range: "", ports: "80", ownSubnets: { [] }) }
    }

    @Test func mailServerGreetingsAndCapabilities() async throws {
        let smtp = try ScriptedServer([["220 plain.test ESMTP"], ["250-plain.test", "250-STARTTLS", "250 AUTH PLAIN LOGIN"], ["221 bye"]])
        let a = try await tools().mail(host: "127.0.0.1", protocol: "smtp", port: smtp.port, security: "none")
        #expect(a.contains("greeting: 220 plain.test ESMTP") && a.contains("capabilities: STARTTLS, AUTH PLAIN LOGIN") && a.contains("login methods: AUTH PLAIN LOGIN"), "\(a)")
        let imap = try ScriptedServer([["* OK IMAP ready"], ["* CAPABILITY IMAP4rev1 STARTTLS AUTH=PLAIN", "a1 OK done"], ["* BYE"]])
        let b = try await tools().mail(host: "127.0.0.1", protocol: "imap", port: imap.port, security: "none")
        #expect(b.contains("capabilities: IMAP4rev1, STARTTLS, AUTH=PLAIN"), "\(b)")
        let pop = try ScriptedServer([["+OK POP3 ready"], ["+OK Capability list follows", "USER", "STLS", "."], ["+OK bye"]])
        let c = try await tools().mail(host: "127.0.0.1", protocol: "pop3", port: pop.port, security: "none")
        #expect(c.contains("capabilities: USER, STLS"), "\(c)")
    }

    /// When the connection never opens, Foundation calls a timed out read's handler again as the session is cancelled.
    @Test func mailCheckOfAnUnreachableServerFailsOnce() async throws {
        let t = DiscoveryTools(rate: RateLimiter(minGap: 0), mailTimeout: 1)
        // 192.0.2.0/24 is reserved for documentation: nothing ever answers there.
        await #expect(throws: ToolRefusal.self) { _ = try await t.mail(host: "192.0.2.1", protocol: "smtp", port: 587, security: "none") }
        try await Task.sleep(for: .seconds(1))   // the second call arrives after the check has returned
    }

    @Test func mailChecksRefuseBadInput() async {
        for (h, p, port, s) in [("127.0.0.1", "ftp", 0, "auto"), ("127.0.0.1", "smtp", 0, "weird"), ("exa mple", "smtp", 0, "auto"), ("127.0.0.1", "smtp", 70000, "auto")] {
            await #expect(throws: ToolRefusal.self) { _ = try await tools().mail(host: h, protocol: p, port: port, security: s) }
        }
    }
}

/// A path to (status, body) HTTP server on loopback.
private final class ScriptedHTTP: @unchecked Sendable {
    let listener: NWListener; let port: Int
    init(_ routes: [String: (Int, String)]) throws {
        listener = try NWListener(using: .tcp, on: .any)
        let queue = DispatchQueue(label: "http")
        listener.newConnectionHandler = { c in
            c.start(queue: queue)
            c.receive(minimumIncompleteLength: 1, maximumLength: 4096) { data, _, _, _ in
                let path = String(decoding: data ?? Data(), as: UTF8.self).split(separator: " ").dropFirst().first.map(String.init) ?? "/"
                let (code, body) = routes[path] ?? (404, "")
                let resp = "HTTP/1.1 \(code) X\r\nContent-Type: application/rdap+json\r\nContent-Length: \(body.utf8.count)\r\nConnection: close\r\n\r\n\(body)"
                c.send(content: Data(resp.utf8), contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in c.cancel() })
            }
        }
        let ready = DispatchSemaphore(value: 0)
        listener.stateUpdateHandler = { if case .ready = $0 { ready.signal() } }
        listener.start(queue: queue)
        guard ready.wait(timeout: .now() + 5) == .success, let p = listener.port?.rawValue else { throw ToolRefusal("listener") }
        port = Int(p)
    }
    func stop() { listener.cancel() }
}
