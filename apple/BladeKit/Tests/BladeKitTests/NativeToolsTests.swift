import Foundation
import Network
import Testing
@testable import BladeKit

private func network() -> NetworkTools { NetworkTools(rate: RateLimiter(minGap: 0)) }

@Suite("Policy") struct PolicyTests {
    @Test func hostsAreNamesOrAddressesOnly() throws {
        #expect(try Policy.host(" Example.COM. ") == "example.com")
        #expect(try Policy.host("192.168.1.10") == "192.168.1.10")
        #expect(try Policy.host("::1") == "::1")
        // Pasted addresses keep only the host: a URL, a path, a port, a user name.
        for (typed, host) in [("https://Example.com/a/b?c=1#d", "example.com"), ("example.com/path", "example.com"), ("user@example.com", "example.com"), ("example.com:8443", "example.com"),
                              ("http://93.184.216.34:8080/x", "93.184.216.34"), ("[::1]:80", "::1"), ("https://[2001:db8::1]/a", "2001:db8::1")] {
            #expect(try Policy.host(typed) == host, "\(typed)")
        }
        for bad in ["", "a b.com", "-a.com", "999.1.1.1", "exa mple", "https://", "/path"] {
            #expect(throws: ToolRefusal.self, "\(bad)") { _ = try Policy.host(bad) }
        }
    }

    @Test func localRanges() {
        for ip in ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.1", "192.168.0.5", "169.254.1.1", "100.64.0.1", "::1", "fd00::1", "fe80::1"] {
            #expect(Policy.isLocal(Policy.ipBytes(ip)!), "\(ip)")
        }
        for ip in ["8.8.8.8", "172.32.0.1", "100.128.0.1", "1.1.1.1", "2001:4860::1"] {
            #expect(!Policy.isLocal(Policy.ipBytes(ip)!), "\(ip)")
        }
    }

    @Test func portListsAreCappedByWhereTheHostIs() throws {
        #expect(try Policy.ports("22, 80,443,80", local: false) == [22, 80, 443])
        #expect(try Policy.ports("8000-8003", local: true) == [8000, 8001, 8002, 8003])
        #expect(throws: ToolRefusal.self) { _ = try Policy.ports("1-6", local: false) }
        #expect(throws: ToolRefusal.self) { _ = try Policy.ports("1-65", local: true) }
        for bad in ["", "0", "65536", "abc", "9-3", "1-2-3"] { #expect(throws: ToolRefusal.self, "\(bad)") { _ = try Policy.ports(bad, local: true) } }
    }

    @Test func rateLimiterAllowsOneAtATimeWithAGap() async throws {
        let now = Box(10_000.0)
        let limiter = RateLimiter(minGap: 1) { now.value }
        _ = try await limiter.run("a") { 1 }
        await #expect(throws: ToolRefusal.self) { _ = try await limiter.run("a") { 2 } }
        _ = try await limiter.run("b") { 3 }
        now.value += 2
        _ = try await limiter.run("a") { 4 }
    }
}

final class Box: @unchecked Sendable { var value: Double; init(_ v: Double) { value = v } }

@Suite("DNS") struct DnsTests {
    @Test func encodesAndDecodesAnAnswerWithCompression() throws {
        let q = try Dns.encodeQuery(id: 0x1234, name: "example.com", type: 15)
        #expect(Array(q.prefix(4)) == [0x12, 0x34, 0x01, 0x00])
        // response: header, question, one MX answer pointing at the question name
        var r = Array(q); r[2] = 0x81; r[3] = 0x80; r[7] = 1
        r += [0xC0, 0x0C, 0, 15, 0, 1, 0, 0, 0, 60, 0, 9, 0, 10, 4, 109, 97, 105, 108, 0xC0, 0x0C]
        let a = try Dns.decode(r)
        #expect(a.rcode == 0)
        #expect(a.records == [Dns.Record(name: "example.com", type: "MX", ttl: 60, data: "10 mail.example.com")])
    }

    @Test func rejectsTruncatedAndLoopingMessages() {
        #expect(throws: ToolRefusal.self) { _ = try Dns.decode([1, 2, 3]) }
        var loop = [UInt8](repeating: 0, count: 12); loop[5] = 1; loop += [0xC0, 12, 0, 1, 0, 1]
        #expect(throws: ToolRefusal.self) { _ = try Dns.decode(loop) }
    }

    @Test func reverseNames() {
        #expect(Dns.reverseName([192, 0, 2, 1]) == "1.2.0.192.in-addr.arpa")
        #expect(Dns.reverseName(Policy.ipBytes("::1")!).hasPrefix("1.0.0.0.") && Dns.reverseName(Policy.ipBytes("::1")!).hasSuffix(".ip6.arpa"))
    }

    @Test func asksAResolverOnLoopback() async throws {
        let server = try UDPFakeDNS()
        defer { server.stop() }
        let out = try await network().dns(name: "example.com", type: "A", resolver: "127.0.0.1", resolverPort: server.port)
        #expect(out.contains("NOERROR"))
        #expect(out.contains("93.184.216.34"))
    }
}

/// A one-answer DNS server on a loopback UDP socket.
final class UDPFakeDNS: @unchecked Sendable {
    private let fd: Int32
    let port: Int
    private var running = true
    init() throws {
        let sock = socket(AF_INET, SOCK_DGRAM, 0)
        var a = sockaddr_in(); a.sin_family = sa_family_t(AF_INET); a.sin_addr.s_addr = inet_addr("127.0.0.1"); a.sin_port = 0
        var tv = timeval(tv_sec: 0, tv_usec: 200_000); setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
        let ok = withUnsafePointer(to: &a) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(sock, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
        guard ok == 0 else { throw ToolRefusal("bind") }
        var len = socklen_t(MemoryLayout<sockaddr_in>.size)
        withUnsafeMutablePointer(to: &a) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { _ = getsockname(sock, $0, &len) } }
        fd = sock
        port = Int(UInt16(bigEndian: a.sin_port))
        Thread.detachNewThread { [weak self] in
            var buf = [UInt8](repeating: 0, count: 512)
            while self?.running ?? false {
                var from = sockaddr_in(); var fl = socklen_t(MemoryLayout<sockaddr_in>.size)
                let n = withUnsafeMutablePointer(to: &from) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { recvfrom(sock, &buf, 512, 0, $0, &fl) } }
                guard n > 12 else { continue }
                var r = Array(buf[0..<n]); r[2] = 0x81; r[3] = 0x80; r[7] = 1
                r += [0xC0, 0x0C, 0, 1, 0, 1, 0, 0, 1, 44, 0, 4, 93, 184, 216, 34]
                _ = withUnsafePointer(to: &from) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { sendto(sock, r, r.count, 0, $0, fl) } }
            }
        }
    }
    func stop() { running = false; Thread.sleep(forTimeInterval: 0.3); close(fd) }
}

@Suite("Own network") struct OwnNetworkTests {
    @Test func privateAddressesAreRecognisedInEveryForm() throws {
        for inside in ["127.0.0.1", "10.1.2.3", "172.31.0.1", "192.168.0.5", "169.254.169.254", "100.64.0.1", "0.0.0.0", "0.1.2.3", "224.0.0.1", "255.255.255.255", "192.0.0.8",
                       "::", "::1", "fe80::1", "fec0::1", "fd00::1", "ff02::1", "::ffff:192.168.0.5", "2002:c0a8:0005::1", "64:ff9b::10.0.0.1"] {
            #expect(Policy.isPrivateNetwork(try #require(Policy.ipBytes(inside))), "\(inside)")
        }
        for open in ["8.8.8.8", "93.184.216.34", "172.32.0.1", "100.128.0.1", "198.18.0.7", "198.20.0.1", "2606:4700::1111", "64:ff9b::8.8.8.8", "2002:808:808::1"] {
            #expect(!Policy.isPrivateNetwork(try #require(Policy.ipBytes(open))), "\(open)")
        }
    }

    @Test func aTypedAddressCanNameTheOwnNetwork() {
        for own in ["192.168.1.1", "fd00::1", "localhost", "nas", "nas.local", "printer.lan", "hub.home.arpa"] { #expect(Policy.namesOwnNetwork(own), "\(own)") }
        for other in ["example.com", "8.8.8.8", "local.example.com", "2606:4700::1111"] { #expect(!Policy.namesOwnNetwork(other), "\(other)") }
    }
}

// Serialized: two URLSession requests in flight at once can leave one that never opens its connection and times out
// (seen on macOS 27.3, with a plain socket server too, so neither the loopback server below nor NetworkTools causes it).
@Suite("Ports, ping, wake, HTTP", .serialized) struct SocketToolTests {
    private func listener() throws -> (NWListener, Int) {
        let l = try NWListener(using: .tcp, on: .any)
        l.newConnectionHandler = { c in
            c.start(queue: .global())
            c.receive(minimumIncompleteLength: 1, maximumLength: 4096) { data, _, _, _ in
                let req = String(decoding: data ?? Data(), as: UTF8.self)
                let target = req.split(separator: " ").dropFirst().first.map(String.init) ?? "/"
                var resp: String
                if target == "/old" { resp = "HTTP/1.1 302 Found\r\nLocation: /new\r\nContent-Length: 0\r\nConnection: close\r\n\r\n" }
                else if target.hasPrefix("/to/") { resp = "HTTP/1.1 302 Found\r\nLocation: http://\(target.dropFirst(4))\r\nContent-Length: 0\r\nConnection: close\r\n\r\n" }
                else { let body = "hello \(req.hasPrefix("POST") ? "POST" : "GET")"; resp = "HTTP/1.1 200 OK\r\nX-Test: yes\r\nContent-Length: \(body.utf8.count)\r\nConnection: close\r\n\r\n\(body)" }
                c.send(content: Data(resp.utf8), contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in c.cancel() })
            }
        }
        let ready = DispatchSemaphore(value: 0)
        l.stateUpdateHandler = { if case .ready = $0 { ready.signal() } }
        l.start(queue: .global())
        guard ready.wait(timeout: .now() + 5) == .success, let p = l.port?.rawValue else { throw ToolRefusal("listener") }
        return (l, Int(p))
    }

    @Test func portCheckSeesOpenAndClosed() async throws {
        let (l, port) = try listener(); defer { l.cancel() }
        let out = try await network().ports(host: "127.0.0.1", ports: "\(port),1")
        #expect(out.contains("\(port)/tcp  open"))
        #expect(out.contains("1/tcp  closed or filtered"))
    }

    @Test func portCheckRefusesTooManyPortsOutsideTheLocalNetwork() async {
        await #expect(throws: ToolRefusal.self) { _ = try await network().ports(host: "8.8.8.8", ports: "1-6") }
    }

    @Test func pingReportsLoss() async throws {
        let (l, port) = try listener(); defer { l.cancel() }
        let out = try await network().ping(host: "127.0.0.1", port: port, count: 3)
        #expect(out.contains("3 sent, 3 received, 0% loss"))
        let none = try await network().ping(host: "127.0.0.1", port: 1, count: 2)
        #expect(none.contains("2 sent, 0 received, 100% loss"))
    }

    @Test func httpRequestFollowsRedirectsAndShowsHeaders() async throws {
        let (l, port) = try listener(); defer { l.cancel() }
        let out = try await network().http(url: "http://127.0.0.1:\(port)/old", method: "GET", headers: "X-A: 1", body: "", followRedirects: true)
        #expect(out.contains("-> 302"))
        #expect(out.contains("/new -> 200"))
        #expect(out.lowercased().contains("x-test: yes"))
        #expect(out.hasSuffix("hello GET"))
        let (l2, port2) = try listener(); defer { l2.cancel() }
        let post = try await network().http(url: "http://127.0.0.1:\(port2)/", method: "post", headers: "", body: "x=1", followRedirects: false)
        #expect(post.hasSuffix("hello POST"))
    }

    @Test func fetchGivesTheFinalPageStatusHeadersAndBody() async throws {
        let (l, port) = try listener(); defer { l.cancel() }
        let json = try await network().fetch(url: "http://127.0.0.1:\(port)/old")
        let page = try #require(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        #expect((page["url"] as? String)?.hasSuffix("/new") == true)
        #expect(page["status"] as? Int == 200)
        #expect(page["body"] as? String == "hello GET")
        #expect((page["headers"] as? String)?.lowercased().contains("x-test: yes") == true)
    }

    @Test func fetchIsNotRedirectedToAnotherAddressOnTheOwnNetwork() async throws {
        let (l, port) = try listener(); defer { l.cancel() }
        await #expect(throws: Self.ownNetwork) { _ = try await network().fetch(url: "http://127.0.0.1:\(port)/to/localhost:\(port)/new") }
    }

    @Test func fetchRefusesANameThatLeadsToTheOwnNetwork() async {
        let tools = NetworkTools(rate: RateLimiter(minGap: 0), addresses: { $0 == "page.test" ? [[93, 184, 216, 34], [192, 168, 1, 1]] : [] })
        await #expect(throws: Self.ownNetwork) { _ = try await tools.fetch(url: "https://page.test/") }
    }

    private static let ownNetwork = ToolRefusal("This tool only reads pages on the public internet, not addresses on your own network.")

    @Test func aBareHostMeansHttps() throws {
        #expect(try NetworkTools.parseURL("example.com/a?b=1").absoluteString == "https://example.com/a?b=1")
        #expect(try NetworkTools.parseURL("93.184.216.34").absoluteString == "https://93.184.216.34")
        #expect(try NetworkTools.parseURL(" http://example.com ").absoluteString == "http://example.com")
    }

    @Test func httpRefusesUnsafeInput() async {
        for url in ["ftp://example.com", "http://user:pw@example.com", "not a url", "file:///etc/passwd"] {
            await #expect(throws: ToolRefusal.self, "\(url)") { _ = try await network().http(url: url, method: "GET", headers: "", body: "", followRedirects: true) }
        }
        await #expect(throws: ToolRefusal.self) { _ = try await network().http(url: "http://127.0.0.1:1/", method: "TRACE", headers: "", body: "", followRedirects: true) }
        await #expect(throws: ToolRefusal.self) { _ = try await network().http(url: "http://127.0.0.1:1/", method: "GET", headers: "Host: evil", body: "", followRedirects: true) }
    }

    @Test func wakeBuildsTheMagicPacketAndStaysLocal() async throws {
        let sent = Packets()
        let tools = NetworkTools(rate: RateLimiter(minGap: 0), broadcaster: { p, to in sent.add(p, to) })
        let out = try await tools.wake(mac: "00-11-22-33-44-55", broadcast: "192.168.1.255")
        #expect(out.contains("00:11:22:33:44:55"))
        let (p, to) = sent.last!
        #expect(p.count == 102 && p.prefix(6).allSatisfy { $0 == 0xFF } && Array(p[6..<12]) == [0, 0x11, 0x22, 0x33, 0x44, 0x55] && to == "192.168.1.255")
        await #expect(throws: ToolRefusal.self) { _ = try await tools.wake(mac: "00:11:22:33:44:55", broadcast: "8.8.8.8") }
        await #expect(throws: ToolRefusal.self) { _ = try await tools.wake(mac: "zz", broadcast: "") }
    }
}

final class Packets: @unchecked Sendable {
    private let lock = NSLock(); private var items: [([UInt8], String)] = []
    func add(_ p: [UInt8], _ to: String) { lock.lock(); items.append((p, to)); lock.unlock() }
    var last: ([UInt8], String)? { lock.lock(); defer { lock.unlock() }; return items.last }
}

@Suite("Certificates") struct CertificateTests {
    // A throwaway self-signed certificate made for these tests (CN=blade.test, SAN blade.test + 127.0.0.1).
    static let pem = """
    -----BEGIN CERTIFICATE-----
    MIIDBzCCAe+gAwIBAgIUXqyXCnkDjG3y4HidyPKMXPOyqAowDQYJKoZIhvcNAQEL
    BQAwFTETMBEGA1UEAwwKYmxhZGUudGVzdDAeFw0yNjEyMTUwMTEwMjRaFw0zNjEy
    MTIwMTEwMjRaMBUxEzARBgNVBAMMCmJsYWRlLnRlc3QwggEiMA0GCSqGSIb3DQEB
    AQUAA4IBDwAwggEKAoIBAQCzMVUJYaLTq3uaEqmm90avwm3VFMu5wQefUex0V4Yz
    lQe9lXG0tff166hcbzeuCJhg4DYD2WDjUfBPR6TNc8e5/LsH3Bjhd5CCiXuchT8P
    76RbJAVCYrhMHxzH0kTwHbrqxgtFu0pXXPTf/xIxfq/KwbYpnoqcg9GT8GbR/QNE
    PeCdouC4bPolt0RIz/+hYNZFaxpn5vcXANTu9/gOHsHkD37FC0eYRPeJ0SkumyB4
    n271lqgi8Zg+jQz2pQtREOKItRGVb6RrZ3zyBkOl4oxl04wiNrqfpG36GxeUm0pD
    LgzveC7YuqyZm1Lq/DtkBhddPbiyOtvl1eJkAZtyrL9BAgMBAAGjTzBNMB0GA1Ud
    DgQWBBQGiXo2HUVwDJSR951KLhbdK/DhpjAPBgNVHRMBAf8EBTADAQH/MBsGA1Ud
    EQQUMBKCCmJsYWRlLnRlc3SHBH8AAAEwDQYJKoZIhvcNAQELBQADggEBAKpSacx6
    vKERWYh8Mmm37ZltoEBDPqhRPvOrIPOFhHmDmYBwIN/yZou41WfuwNtuJTcTyF15
    tzjWpxvI/sW9pBSFuGWtx397+/WJ6N/uXxF3hp50Rx2TbOQNVr62UiR7a6z3Pziv
    Esl1o8tdTZD03UxbHygqPSXGzX2XxFFxB9CW6sTnudo6K8ToZDI65F6z7bI2k+Jq
    P0mjxX5P2tf29p5NZomtLzJ7W00N3t5ahIdprifkvv9yyhl5gpfU3TJps0bvVo5Q
    yzC26eDnMrFba/djzmAsmrB6Ou/aRcmmAysWu4JoUqbr5JyJhzSoMEtpBRkypSc1
    A8YyFcMo5LJQnhY=
    -----END CERTIFICATE-----
    """

    @Test func readsASelfSignedCertificate() throws {
        let der = try #require(X509.derFromPEM(Self.pem))
        let c = try #require(X509.parse(der))
        #expect(c.subject.contains("CN=blade.test"))
        #expect(c.selfSigned)
        #expect(c.names.contains("blade.test") && c.names.contains("127.0.0.1"))
        #expect(c.notAfter > c.notBefore)
        #expect(c.sha256.count == 95)
        let text = NetworkTools.formatTLS(host: "blade.test", port: 443, proto: "TLSv1.3", chain: [der], trust: "NOT trusted (test)", now: c.notBefore.addingTimeInterval(86400))
        #expect(text.contains("self-signed") && text.contains("days left") && text.contains("trust: NOT trusted"))
        let expired = NetworkTools.formatTLS(host: "x", port: 1, proto: "TLS", chain: [der], trust: "", now: c.notAfter.addingTimeInterval(86400 * 3))
        #expect(expired.contains("EXPIRED 3 days ago"))
    }

    @Test func garbageIsNotACertificate() { #expect(X509.parse([1, 2, 3, 4]) == nil) }
}

@Suite("Tool dispatcher") struct DispatcherTests {
    @Test func unknownToolIsRefused() async {
        await #expect(throws: ToolRefusal.self) { _ = try await NativeTools().run(tool: "nope", input: "", options: [:]) }
    }
    @Test func wakeOptionsFlowThrough() async {
        await #expect(throws: ToolRefusal.self) { _ = try await NativeTools(network: network()).run(tool: "native-wake-on-lan", input: "00:11:22:33:44:55", options: ["broadcast": "8.8.8.8"]) }
    }
}
