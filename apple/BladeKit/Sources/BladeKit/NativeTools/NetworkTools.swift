import Foundation
import Network
import Security

/// The network tools as functions from validated input to the text the page shows. Failures are `ToolRefusal`s.
public struct NetworkTools: Sendable {
    public let rate: RateLimiter
    private let sessionConfiguration: @Sendable () -> URLSessionConfiguration
    private let broadcaster: @Sendable ([UInt8], String) throws -> Void
    private let addresses: @Sendable (String) throws -> [[UInt8]]

    public init(rate: RateLimiter = RateLimiter(),
                sessionConfiguration: @escaping @Sendable () -> URLSessionConfiguration = { .ephemeral },
                broadcaster: (@Sendable ([UInt8], String) throws -> Void)? = nil,
                addresses: (@Sendable (String) throws -> [[UInt8]])? = nil) {
        self.rate = rate; self.sessionConfiguration = sessionConfiguration
        self.broadcaster = broadcaster ?? { try Transport.broadcast($0, to: $1) }
        self.addresses = addresses ?? { try Transport.addresses($0) }
    }

    // MARK: DNS

    public func dns(name: String, type: String, resolver: String, resolverPort: Int = 53) async throws -> String {
        try await rate.run("dns") {
            let host = try Policy.host(name)
            guard let t = Dns.types[type.uppercased()] else { throw ToolRefusal("Choose a record type from the list.") }
            let r = try Policy.host(resolver.isEmpty ? "1.1.1.1" : resolver)
            let isIP = Policy.ipBytes(host)
            let query = (type.uppercased() == "PTR" && isIP != nil) ? Dns.reverseName(isIP!) : host
            let id = UInt16.random(in: 0...UInt16.max)
            let q = try Dns.encodeQuery(id: id, name: query, type: t)
            var reply = [UInt8](try await Transport.udpExchange(host: r, port: resolverPort, send: q, timeout: 4))
            guard reply.count >= 2, UInt16(reply[0]) << 8 | UInt16(reply[1]) == id else { throw ToolRefusal("The resolver sent an answer to a different question.") }
            var a = try Dns.decode(reply)
            if a.truncated {
                reply = [UInt8](try await Transport.tcpDnsExchange(host: r, port: resolverPort, send: q, timeout: 4))
                a = try Dns.decode(reply)
            }
            let codes = [0: "NOERROR", 1: "FORMERR", 2: "SERVFAIL", 3: "NXDOMAIN", 4: "NOTIMP", 5: "REFUSED"]
            var out = ";; \(query) \(type.uppercased()) via \(r): \(codes[a.rcode] ?? "RCODE\(a.rcode)")\n"
            out += a.records.isEmpty ? ";; no records" : a.records.map { "\($0.name)\t\($0.ttl)\t\($0.type)\t\($0.data)" }.joined(separator: "\n")
            return out
        }
    }

    // MARK: HTTP

    private static let methods: Set<String> = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]

    private final class NoRedirect: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
        func urlSession(_ s: URLSession, task: URLSessionTask, willPerformHTTPRedirection r: HTTPURLResponse, newRequest: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
    }

    static func parseURL(_ text: String) throws -> URL {
        var text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        // A bare host or address (`example.com/page`, `93.184.216.34`) means https.
        if !text.isEmpty, !text.contains("://") { text = "https://" + text }
        guard let u = URL(string: text), let scheme = u.scheme?.lowercased(), ["http", "https"].contains(scheme),
              let host = u.host, !host.isEmpty, u.user == nil, u.password == nil else { throw ToolRefusal("Enter an http or https URL without a user name or password.") }
        return u
    }

    /// The host in lower case, an IPv6 address without its brackets.
    static func hostName(_ url: URL) -> String { (url.host ?? "").lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]")) }

    static func headerPairs(_ text: String) throws -> [(String, String)] {
        try text.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.map { line in
            guard let i = line.firstIndex(of: ":"), i != line.startIndex else { throw ToolRefusal("Headers go one per line as Name: value.") }
            let k = line[..<i].trimmingCharacters(in: .whitespaces), v = line[line.index(after: i)...].trimmingCharacters(in: .whitespaces)
            guard k.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-") }), !["host", "content-length"].contains(k.lowercased()) else { throw ToolRefusal("That header cannot be set.") }
            return (k, v)
        }
    }

    public func http(url: String, method: String, headers: String, body: String, followRedirects: Bool) async throws -> String {
        try await rate.run("http") {
            let m = method.uppercased()
            guard Self.methods.contains(m) else { throw ToolRefusal("Choose an HTTP method from the list.") }
            guard body.utf8.count <= Policy.maxBodyBytes else { throw ToolRefusal("The request body is too large.") }
            let pairs = try Self.headerPairs(headers)
            var current = try Self.parseURL(url); var curMethod = m; var curBody: String? = body.isEmpty ? nil : body
            let session = URLSession(configuration: self.sessionConfiguration(), delegate: NoRedirect(), delegateQueue: nil)
            defer { session.finishTasksAndInvalidate() }
            var out = ""; let started = Date()
            for hop in 0...Policy.maxRedirects {
                var req = URLRequest(url: current, timeoutInterval: 20); req.httpMethod = curMethod
                for (k, v) in pairs { req.setValue(v, forHTTPHeaderField: k) }
                if let b = curBody, ["POST", "PUT", "PATCH", "DELETE"].contains(curMethod) { req.httpBody = Data(b.utf8) }
                let (bytes, response): (URLSession.AsyncBytes, URLResponse)
                do { (bytes, response) = try await session.bytes(for: req) } catch { throw ToolRefusal("The request failed: \(error.localizedDescription)") }
                guard let http = response as? HTTPURLResponse else { throw ToolRefusal("The server did not answer with HTTP.") }
                out += "\(curMethod) \(current.absoluteString) -> \(http.statusCode) \(HTTPURLResponse.localizedString(forStatusCode: http.statusCode).capitalized)\n"
                if followRedirects, (300...399).contains(http.statusCode), hop < Policy.maxRedirects,
                   let loc = http.value(forHTTPHeaderField: "Location"), let next = URL(string: loc, relativeTo: current)?.absoluteURL {
                    current = try Self.parseURL(next.absoluteString)
                    if http.statusCode != 307 && http.statusCode != 308 { curMethod = "GET"; curBody = nil }
                    continue
                }
                out += "time: \(Int(Date().timeIntervalSince(started) * 1000)) ms\n"
                for (k, v) in http.allHeaderFields { out += "\(k): \(v)\n" }
                if m != "HEAD" {
                    var data = Data(); var cut = false
                    do { for try await byte in bytes { data.append(byte); if data.count >= Policy.maxResponseBytes { cut = true; break } } } catch { throw ToolRefusal("The request failed: \(error.localizedDescription)") }
                    if cut { out = "(body cut at \(Policy.maxResponseBytes) bytes)\n" + out }
                    out += "\n" + String(decoding: data, as: UTF8.self)
                }
                return out.trimmingCharacters(in: .whitespacesAndNewlines)
            }
            return out.trimmingCharacters(in: .whitespacesAndNewlines)
        }
    }

    /// A page for the web tools (SEO audit, accessibility scan, headers, robots.txt, sitemaps): follows redirects and returns JSON with
    /// the final address, the status, the response headers (one `Name: value` per line) and the body. No browser rules apply here.
    /// Every hop is checked: a page is never read from the person's own network, unless the address they typed is there itself. (A name that
    /// changes its address between the check and the connection gains nothing: the app refuses plain http, and over https the certificate must match.)
    public func fetch(url: String) async throws -> String {
        try await rate.run("fetch") {
            var current = try Self.parseURL(url)
            let typed = Self.hostName(current)
            let session = URLSession(configuration: self.sessionConfiguration(), delegate: NoRedirect(), delegateQueue: nil)
            defer { session.finishTasksAndInvalidate() }
            for hop in 0...Policy.maxRedirects {
                let host = Self.hostName(current)
                if host != typed || !Policy.namesOwnNetwork(host), try self.addresses(host).contains(where: Policy.isPrivateNetwork) {
                    throw ToolRefusal("This tool only reads pages on the public internet, not addresses on your own network.")
                }
                var req = URLRequest(url: current, timeoutInterval: 20)
                req.setValue("text/html,application/xhtml+xml,application/xml,text/plain;q=0.9,*/*;q=0.5", forHTTPHeaderField: "Accept")
                req.setValue("Blade (+https://wemiller.com/tools/blade/)", forHTTPHeaderField: "User-Agent")
                let (bytes, response): (URLSession.AsyncBytes, URLResponse)
                do { (bytes, response) = try await session.bytes(for: req) } catch { throw ToolRefusal("The request failed: \(error.localizedDescription)") }
                guard let http = response as? HTTPURLResponse else { throw ToolRefusal("The server did not answer with HTTP.") }
                if (300...399).contains(http.statusCode), hop < Policy.maxRedirects,
                   let loc = http.value(forHTTPHeaderField: "Location"), let next = URL(string: loc, relativeTo: current)?.absoluteURL {
                    current = try Self.parseURL(next.absoluteString)
                    continue
                }
                var data = Data()
                do { for try await byte in bytes { data.append(byte); if data.count >= Policy.maxResponseBytes { break } } } catch { throw ToolRefusal("The request failed: \(error.localizedDescription)") }
                let headers = http.allHeaderFields.map { "\($0.key): \($0.value)" }.sorted().joined(separator: "\n")
                let json: [String: Any] = ["url": current.absoluteString, "status": http.statusCode, "headers": headers, "body": String(decoding: data, as: UTF8.self)]
                return String(decoding: try JSONSerialization.data(withJSONObject: json), as: UTF8.self)
            }
            throw ToolRefusal("The page redirected too many times.")
        }
    }

    // MARK: TLS

    private final class Capture: @unchecked Sendable {
        private let lock = NSLock()
        private var _chain: [[UInt8]] = []; private var _trust = "unknown"; private var _protocol = "TLS"; private var _cipher = ""
        func set(chain: [[UInt8]], trust: String, proto: String, cipher: String) { lock.lock(); _chain = chain; _trust = trust; _protocol = proto; _cipher = cipher; lock.unlock() }
        var values: (chain: [[UInt8]], trust: String, proto: String, cipher: String) { lock.lock(); defer { lock.unlock() }; return (_chain, _trust, _protocol, _cipher) }
    }

    public func tls(host hostText: String, port: Int, now: Date = Date()) async throws -> String {
        try await rate.run("tls") {
            let host = try Policy.host(hostText)
            guard (1...65535).contains(port) else { throw ToolRefusal("Ports are numbers from 1 to 65535.") }
            let capture = Capture()
            let tls = NWProtocolTLS.Options()
            if Policy.ipBytes(host) == nil { sec_protocol_options_set_tls_server_name(tls.securityProtocolOptions, host) }
            sec_protocol_options_set_verify_block(tls.securityProtocolOptions, { metadata, trust, complete in
                let ref = sec_trust_copy_ref(trust).takeRetainedValue()
                let certs = (SecTrustCopyCertificateChain(ref) as? [SecCertificate]) ?? []
                var err: CFError?
                let ok = SecTrustEvaluateWithError(ref, &err)
                let version: String
                switch sec_protocol_metadata_get_negotiated_tls_protocol_version(metadata) {
                case .TLSv13: version = "TLSv1.3"
                case .TLSv12: version = "TLSv1.2"
                case .TLSv11: version = "TLSv1.1"
                case .TLSv10: version = "TLSv1.0"
                default: version = "TLS"
                }
                capture.set(chain: certs.map { [UInt8](SecCertificateCopyData($0) as Data) },
                            trust: ok ? "trusted by the system" : "NOT trusted (\((err as Error?)?.localizedDescription ?? "validation failed"))",
                            proto: version, cipher: "")
                complete(true)   // inspection only: never reject, the result above says what the system thinks
            }, DispatchQueue.global())
            let ready: Bool = await withCheckedContinuation { cont in
                let c = NWConnection(host: NWEndpoint.Host(host), port: Transport.port(port), using: NWParameters(tls: tls, tcp: NWProtocolTCP.Options()))
                let once = Once()
                let finish: @Sendable (Bool) -> Void = { ok in once { c.cancel(); cont.resume(returning: ok) } }
                c.stateUpdateHandler = { s in switch s { case .ready: finish(true); case .failed, .waiting, .cancelled: finish(false); default: break } }
                c.start(queue: .global())
                DispatchQueue.global().asyncAfter(deadline: .now() + 10) { finish(false) }
            }
            let v = capture.values
            guard ready || !v.chain.isEmpty else { throw ToolRefusal("Could not complete a TLS handshake.") }
            return Self.formatTLS(host: host, port: port, proto: v.proto, chain: v.chain, trust: v.trust, now: now)
        }
    }

    static func formatTLS(host: String, port: Int, proto: String, chain: [[UInt8]], trust: String, now: Date) -> String {
        var out = "\(host):\(port)  \(proto)"
        for (i, der) in chain.enumerated() {
            guard let c = X509.parse(der) else { out += "\n\n[\(i)] (could not read this certificate)"; continue }
            let days = Int((c.notAfter.timeIntervalSince(now) / 86400).rounded(.down))
            out += "\n\n[\(i)] \(c.subject)\n  issuer: \(c.issuer)\n  valid: \(iso(c.notBefore)) to \(iso(c.notAfter)) (" + (days >= 0 ? "\(days) days left" : "EXPIRED \(-days) days ago") + ")"
            out += "\n  key: \(c.publicKeyAlgorithm); signature: \(c.signatureAlgorithm)"
            if !c.names.isEmpty { out += "\n  names: \(c.names.joined(separator: ", "))" }
            if c.selfSigned { out += "\n  self-signed" }
            out += "\n  sha256: \(c.sha256)"
        }
        return out + "\n\ntrust: \(trust)"
    }

    private static func iso(_ d: Date) -> String { ISO8601DateFormatter().string(from: d) }

    // MARK: Ports, ping, wake

    public func ports(host hostText: String, ports portText: String) async throws -> String {
        try await rate.run("ports") {
            let host = try Policy.host(hostText)
            let addr = try Transport.resolve(host)
            let list = try Policy.ports(portText, local: Policy.isLocal(addr.bytes))
            var lines: [Int: String] = [:]
            await withTaskGroup(of: (Int, String).self) { group in
                var iterator = list.makeIterator(); var active = 0
                func next() { if let p = iterator.next() { active += 1; group.addTask { (p, await Transport.connectTime(host: addr.text, port: p, timeout: 2).map { "open (\($0) ms)" } ?? "closed or filtered") } } }
                for _ in 0..<min(8, list.count) { next() }
                while let (p, text) = await group.next() { lines[p] = text; active -= 1; next() }
            }
            return addr.text + "\n" + list.map { "\($0)/tcp  \(lines[$0] ?? "closed or filtered")" }.joined(separator: "\n")
        }
    }

    public func ping(host hostText: String, port: Int, count: Int) async throws -> String {
        try await rate.run("ping") {
            let host = try Policy.host(hostText)
            guard (1...65535).contains(port) else { throw ToolRefusal("Ports are numbers from 1 to 65535.") }
            let n = min(max(count, 1), Policy.maxPingCount)
            let addr = try Transport.resolve(host)
            var times: [Int] = []; var lines: [String] = []
            for i in 0..<n {
                let ms = await Transport.connectTime(host: addr.text, port: port, timeout: 3)
                if let ms { times.append(ms) }
                lines.append("\(i + 1): " + (ms.map { "\($0) ms" } ?? "no answer"))
                if i < n - 1 { try? await Task.sleep(nanoseconds: 300_000_000) }
            }
            let stats = times.isEmpty ? "no replies" : String(format: "min %d / avg %.1f / max %d ms", times.min()!, Double(times.reduce(0, +)) / Double(times.count), times.max()!)
            return "TCP connect to \(addr.text):\(port)\n" + lines.joined(separator: "\n") + "\n\(n) sent, \(times.count) received, \(100 - 100 * times.count / n)% loss; \(stats)"
        }
    }

    public func wake(mac: String, broadcast: String) async throws -> String {
        try await rate.run("wake") {
            let hex = mac.filter { $0.isLetter || $0.isNumber }.lowercased()
            guard hex.count == 12, hex.allSatisfy({ $0.isHexDigit }) else { throw ToolRefusal("Enter the MAC address like 00:11:22:33:44:55.") }
            let target = try Policy.host(broadcast.isEmpty ? "255.255.255.255" : broadcast)
            guard let bytes = Policy.ipBytes(target), bytes.count == 4, target == "255.255.255.255" || Policy.isLocal(bytes) else { throw ToolRefusal("Wake-on-LAN only works on your own network.") }
            let m = stride(from: 0, to: 12, by: 2).map { UInt8(hex[hex.index(hex.startIndex, offsetBy: $0)..<hex.index(hex.startIndex, offsetBy: $0 + 2)], radix: 16)! }
            let packet = [UInt8](repeating: 0xFF, count: 6) + (0..<16).flatMap { _ in m }
            try self.broadcaster(packet, target)
            return "Magic packet for \(m.map { String(format: "%02x", $0) }.joined(separator: ":")) sent to \(target). A computer that supports Wake-on-LAN should start within a few seconds."
        }
    }
}
