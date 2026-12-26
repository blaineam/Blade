import Foundation
import Network
import Security

/// Registration lookup, mail server check and a local network sweep. Same rules as `NetworkTools`.
public struct DiscoveryTools: Sendable {
    public let rate: RateLimiter
    /// The RDAP bootstrap service; tests point it at a local server.
    private let rdapBase: String

    /// Seconds each mail server read or write may take; tests shorten it.
    private let mailTimeout: TimeInterval

    public init(rate: RateLimiter = RateLimiter(), rdapBase: String = "https://rdap.org", mailTimeout: TimeInterval = 10) {
        self.rate = rate; self.rdapBase = rdapBase; self.mailTimeout = mailTimeout
    }

    // MARK: RDAP

    public func whois(_ query: String) async throws -> String {
        try await rate.run("whois") {
            let q = try Policy.host(query)
            let path = Policy.ipBytes(q) != nil ? "ip/\(q)" : "domain/\(q)"
            guard let url = URL(string: "\(rdapBase)/\(path)") else { throw ToolRefusal("That is not a valid host name.") }
            var req = URLRequest(url: url, timeoutInterval: 20); req.setValue("application/rdap+json, application/json", forHTTPHeaderField: "Accept")
            let (data, response): (Data, URLResponse)
            do { (data, response) = try await URLSession(configuration: .ephemeral).data(for: req) } catch { throw ToolRefusal("The registration lookup failed: \(error.localizedDescription)") }
            let code = (response as? HTTPURLResponse)?.statusCode ?? 0
            if code == 404 { throw ToolRefusal("No registration record was found for \(q).") }
            guard (200...299).contains(code) else { throw ToolRefusal("The registration service answered \(code).") }
            return try Self.formatRDAP(data.prefix(Policy.maxResponseBytes))
        }
    }

    static func formatRDAP(_ data: Data) throws -> String {
        guard let j = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { throw ToolRefusal("The registration service sent an answer that is not RDAP.") }
        var out: [String] = []
        func add(_ k: String, _ v: String?) { if let v, !v.isEmpty { out.append("\(k): \(v)") } }
        add("name", (j["ldhName"] as? String) ?? (j["name"] as? String))
        add("handle", j["handle"] as? String)
        if let s = j["startAddress"] as? String { add("range", "\(s) - \(j["endAddress"] as? String ?? "")") }
        add("type", j["type"] as? String); add("country", j["country"] as? String)
        add("status", (j["status"] as? [String])?.joined(separator: ", "))
        let labels = ["registration": "registered", "expiration": "expires", "last changed": "changed", "transfer": "transferred"]
        for e in (j["events"] as? [[String: Any]]) ?? [] { if let a = e["eventAction"] as? String, let l = labels[a] { add(l, e["eventDate"] as? String) } }
        add("nameservers", ((j["nameservers"] as? [[String: Any]]) ?? []).compactMap { ($0["ldhName"] as? String)?.lowercased() }.joined(separator: ", "))
        let roles: Set<String> = ["registrar", "registrant", "abuse", "technical", "administrative"]
        for e in (j["entities"] as? [[String: Any]]) ?? [] {
            guard let role = (e["roles"] as? [String])?.first, roles.contains(role) else { continue }
            let rows = ((e["vcardArray"] as? [Any])?.dropFirst().first as? [[Any]]) ?? []
            let fn = rows.first { ($0.first as? String) == "fn" }.flatMap { $0.count > 3 ? $0[3] as? String : nil }
            add(role, fn ?? (e["handle"] as? String))
        }
        if let s = j["secureDNS"] as? [String: Any] { add("dnssec", (s["delegationSigned"] as? Bool) == true ? "signed" : "unsigned") }
        add("whois server", j["port43"] as? String)
        guard !out.isEmpty else { throw ToolRefusal("The registration service sent no usable data.") }
        return out.joined(separator: "\n")
    }

    // MARK: Mail server check

    private static let defaults: [String: (plain: Int, implicit: Int)] = ["smtp": (587, 465), "imap": (143, 993), "pop3": (110, 995)]

    private final class TrustRecorder: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
        private let lock = NSLock(); private var _chain: [[UInt8]] = []; private var _trust = "unknown"
        var values: (chain: [[UInt8]], trust: String) { lock.withLock { (_chain, _trust) } }
        private func record(_ c: [[UInt8]], _ t: String) { lock.withLock { _chain = c; _trust = t } }
        func urlSession(_ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge) async -> (URLSession.AuthChallengeDisposition, URLCredential?) {
            guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust, let trust = challenge.protectionSpace.serverTrust else { return (.performDefaultHandling, nil) }
            var err: CFError?
            let ok = SecTrustEvaluateWithError(trust, &err)
            let chain = ((SecTrustCopyCertificateChain(trust) as? [SecCertificate]) ?? []).map { [UInt8](SecCertificateCopyData($0) as Data) }
            record(chain, ok ? "trusted by the system" : "NOT trusted (\((err as Error?)?.localizedDescription ?? "validation failed"))")
            return (.useCredential, URLCredential(trust: trust))   // inspection only: the result above says what the system thinks
        }
    }

    /// Reads reply lines from a stream task until `done` says the reply is complete.
    private final class Lines: @unchecked Sendable {
        let task: URLSessionStreamTask; let timeout: TimeInterval; var buffer = Data()
        init(_ t: URLSessionStreamTask, timeout: TimeInterval) { task = t; self.timeout = timeout }
        // Not the async forms of `write` and `readData`: a timed out call stays pending, so cancelling the session
        // runs its handler a second time (NSURLErrorCancelled), which would resume the continuation twice.
        private static func firstResult<T: Sendable>(_ start: (@escaping @Sendable (Result<T, any Error>) -> Void) -> Void) async throws -> T {
            try await withCheckedThrowingContinuation { cont in
                let once = Once()
                start { result in once { cont.resume(with: result) } }
            }
        }
        func send(_ line: String) async throws {
            try await Self.firstResult { done in
                task.write(Data("\(line)\r\n".utf8), timeout: timeout) { error in done(error.map { .failure($0) } ?? .success(())) }
            }
        }
        private func read() async throws -> (Data?, Bool) {
            try await Self.firstResult { done in
                task.readData(ofMinLength: 1, maxLength: 4096, timeout: timeout) { data, eof, error in done(error.map { .failure($0) } ?? .success((data, eof))) }
            }
        }
        func line() async throws -> String {
            while true {
                if let i = buffer.firstIndex(of: 0x0A) {
                    let l = String(decoding: buffer[buffer.startIndex..<i], as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
                    buffer.removeSubrange(buffer.startIndex...i); return String(l.prefix(300))
                }
                guard buffer.count < 65_536 else { throw ToolRefusal("The server sent too much data.") }
                let (d, eof) = try await read()
                if let d { buffer.append(d) }
                if eof && d == nil { throw ToolRefusal("The server closed the connection.") }
            }
        }
        func reply(_ proto: String, tag: String? = nil, multiline: Bool = false) async throws -> [String] {
            var lines: [String] = []
            while lines.count < 60 {
                let l = try await line(); lines.append(l)
                switch proto {
                case "smtp": if l.count < 4 || l[l.index(l.startIndex, offsetBy: 3)] != "-" { return lines }
                case "imap": if tag == nil ? l.hasPrefix("* ") : l.hasPrefix("\(tag!) ") { return lines }
                default: if !multiline || !(lines.first ?? "").hasPrefix("+OK") || l == "." { return lines }
                }
            }
            return lines
        }
    }

    public func mail(host hostText: String, protocol proto: String, port portOpt: Int, security: String) async throws -> String {
        try await rate.run("mail") {
            let host = try Policy.host(hostText)
            let p = proto.lowercased()
            guard let d = Self.defaults[p] else { throw ToolRefusal("Choose SMTP, IMAP or POP3.") }
            let sec = security.isEmpty ? "auto" : security.lowercased()
            guard ["auto", "tls", "starttls", "none"].contains(sec) else { throw ToolRefusal("Choose a connection security from the list.") }
            let port = portOpt > 0 ? portOpt : (sec == "tls" ? d.implicit : d.plain)
            guard (1...65535).contains(port) else { throw ToolRefusal("Ports are numbers from 1 to 65535.") }
            let tlsFirst = sec == "tls" || (sec == "auto" && port == d.implicit)
            let recorder = TrustRecorder()
            let session = URLSession(configuration: .ephemeral, delegate: recorder, delegateQueue: nil)
            defer { session.invalidateAndCancel() }
            let task = session.streamTask(withHostName: host, port: port)
            task.resume()
            let io = Lines(task, timeout: mailTimeout)
            var out: [String] = ["\(host):\(port)  \(p.uppercased())  " + (tlsFirst ? "TLS from the first byte" : "plain connection")]
            var secured = false
            do {
                if tlsFirst { task.startSecureConnection(); secured = true }
                out.append("greeting: \(try await io.reply(p).first ?? "")")
                var caps = try await Self.capabilities(p, io, &out, "capabilities")
                let offers = caps.contains { $0.caseInsensitiveCompare("STARTTLS") == .orderedSame || $0.caseInsensitiveCompare("STLS") == .orderedSame }
                if !tlsFirst && sec != "none" {
                    if offers {
                        try await io.send(p == "smtp" ? "STARTTLS" : p == "imap" ? "a9 STARTTLS" : "STLS")
                        let answer = try await io.reply(p, tag: p == "imap" ? "a9" : nil).last ?? ""
                        let ready = p == "smtp" ? answer.hasPrefix("220") : p == "imap" ? answer.localizedCaseInsensitiveContains(" OK") : answer.hasPrefix("+OK")
                        if !ready { out.append("STARTTLS refused: \(answer)") } else {
                            io.buffer.removeAll(); task.startSecureConnection(); secured = true
                            out.append("upgraded to TLS with STARTTLS")
                            caps = try await Self.capabilities(p, io, &out, "capabilities after TLS")
                        }
                    } else if sec == "starttls" { out.append("STARTTLS is NOT offered by this server") }
                    else { out.append("STARTTLS is not offered: this connection stays unencrypted") }
                }
                let auth = caps.filter { $0.uppercased().hasPrefix("AUTH") || $0.uppercased().hasPrefix("SASL") }
                if !auth.isEmpty { out.append("login methods: " + auth.joined(separator: " ")) }
                if secured {
                    let v = recorder.values
                    if let first = v.chain.first { out.append(""); out.append(NetworkTools.formatTLS(host: host, port: port, proto: "TLS", chain: [first], trust: v.trust, now: Date())) }
                }
                try? await io.send(p == "imap" ? "a99 LOGOUT" : "QUIT")
            } catch let e as ToolRefusal { throw e } catch { throw ToolRefusal("The mail server check failed: \(error.localizedDescription)") }
            return out.joined(separator: "\n")
        }
    }

    private static func capabilities(_ p: String, _ io: Lines, _ out: inout [String], _ label: String) async throws -> [String] {
        let lines: [String]
        switch p {
        case "smtp": try await io.send("EHLO blade.invalid"); lines = try await io.reply(p).dropFirst().map { String($0.dropFirst(4)).trimmingCharacters(in: .whitespaces) }
        case "imap":
            try await io.send("a1 CAPABILITY")
            lines = try await io.reply(p, tag: "a1").filter { $0.uppercased().hasPrefix("* CAPABILITY") }.flatMap { $0.dropFirst(12).split(separator: " ").map(String.init) }
        default: try await io.send("CAPA"); lines = try await io.reply(p, multiline: true).dropFirst().filter { $0 != "." }
        }
        out.append("\(label): " + (lines.isEmpty ? "none listed" : lines.joined(separator: ", ")))
        return lines
    }

    // MARK: Local network sweep

    public func lanScan(range: String, ports portText: String, ownSubnets: @Sendable () -> [String] = DiscoveryTools.currentSubnets) async throws -> String {
        try await rate.run("lan") {
            let text = range.trimmingCharacters(in: .whitespaces)
            guard let r = text.isEmpty ? ownSubnets().first : text else { throw ToolRefusal("This device is not on a local network.") }
            let addresses = try Self.localRange(r)
            let ports = Array(try Policy.ports(portText.isEmpty ? "22,80,443,445" : portText, local: true).prefix(16))
            var found: [(String, [Int])] = []
            await withTaskGroup(of: (String, [Int]).self) { group in
                var it = addresses.makeIterator(); var active = 0
                func next() { if let a = it.next() { active += 1; group.addTask { var open: [Int] = []; for p in ports where await Transport.connectTime(host: a, port: p, timeout: 0.4) != nil { open.append(p) }; return (a, open) } } }
                for _ in 0..<48 { next() }
                while let (a, open) = await group.next() { active -= 1; if !open.isEmpty { found.append((a, open)) }; next() }
            }
            found.sort { $0.0.split(separator: ".").compactMap { Int($0) }.lexicographicallyPrecedes($1.0.split(separator: ".").compactMap { Int($0) }) }
            return (["scanned \(addresses.count) addresses (\(r)) on ports \(ports.map(String.init).joined(separator: ",")): \(found.count) answered"]
                + found.map { "\($0.0)  open: \($0.1.map(String.init).joined(separator: ", "))" }).joined(separator: "\n")
        }
    }

    /// `192.168.1.0/24` or one local address: the hosts of a local range of at most 256 addresses.
    static func localRange(_ text: String) throws -> [String] {
        let bad = ToolRefusal("Enter a range on your own network, like 192.168.1.0/24.")
        let parts = text.trimmingCharacters(in: .whitespaces).split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard parts.count <= 2, let b = Policy.ipBytes(parts[0]), b.count == 4, Policy.isLocal(b), b[0] != 127 else { throw bad }
        let bits = parts.count == 1 ? 32 : (Int(parts[1]) ?? -1)
        guard (24...32).contains(bits) else { throw bad }
        let base = b.reduce(UInt32(0)) { $0 << 8 | UInt32($1) } & (bits == 0 ? 0 : ~UInt32(0) << UInt32(32 - bits))
        let count = 1 << (32 - bits)
        return (0..<count).filter { count <= 2 || ($0 != 0 && $0 != count - 1) }.map { i in
            let v = base + UInt32(i); return "\(v >> 24).\((v >> 16) & 255).\((v >> 8) & 255).\(v & 255)"
        }
    }

    /// The device's own private IPv4 networks, never wider than a /24.
    public static func currentSubnets() -> [String] {
        var out: [String] = []; var ifap: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifap) == 0, let first = ifap else { return [] }
        defer { freeifaddrs(ifap) }
        var cur: UnsafeMutablePointer<ifaddrs>? = first
        while let p = cur {
            let i = p.pointee
            if let a = i.ifa_addr, a.pointee.sa_family == UInt8(AF_INET), i.ifa_flags & UInt32(IFF_LOOPBACK) == 0, i.ifa_flags & UInt32(IFF_UP) != 0 {
                let ip = a.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr.s_addr.bigEndian }
                let bytes = [UInt8(ip >> 24), UInt8((ip >> 16) & 255), UInt8((ip >> 8) & 255), UInt8(ip & 255)]
                if Policy.isLocal(bytes) { out.append("\(bytes[0]).\(bytes[1]).\(bytes[2]).0/24") }
            }
            cur = i.ifa_next
        }
        return out
    }
}
