import Foundation
import Network

/// Resumes a continuation exactly once, whichever callback gets there first.
final class Once: @unchecked Sendable {
    private let lock = NSLock()
    private var done = false
    func callAsFunction(_ body: () -> Void) {
        lock.lock(); let first = !done; done = true; lock.unlock()
        if first { body() }
    }
}

/// Small async wrappers over Network.framework connections with hard timeouts.
enum Transport {
    static func port(_ p: Int) -> NWEndpoint.Port { NWEndpoint.Port(rawValue: UInt16(p)) ?? 443 }

    /// Milliseconds to open a TCP connection, or nil if it was refused or timed out.
    static func connectTime(host: String, port: Int, timeout: TimeInterval) async -> Int? {
        let start = DispatchTime.now()
        return await withCheckedContinuation { (cont: CheckedContinuation<Int?, Never>) in
            let c = NWConnection(host: NWEndpoint.Host(host), port: self.port(port), using: .tcp)
            let once = Once()
            let finish: @Sendable (Int?) -> Void = { ms in once { c.cancel(); cont.resume(returning: ms) } }
            c.stateUpdateHandler = { state in
                switch state {
                case .ready: finish(Int((DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) / 1_000_000))
                case .failed, .cancelled: finish(nil)
                case .waiting: finish(nil)   // no route or refused: report it now instead of waiting for the timeout
                default: break
                }
            }
            c.start(queue: .global())
            DispatchQueue.global().asyncAfter(deadline: .now() + timeout) { finish(nil) }
        }
    }

    /// Sends one datagram and returns the first reply (UDP).
    static func udpExchange(host: String, port: Int, send: Data, timeout: TimeInterval) async throws -> Data {
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Data, Error>) in
            let c = NWConnection(host: NWEndpoint.Host(host), port: self.port(port), using: .udp)
            let once = Once()
            let fail: @Sendable (String) -> Void = { m in once { c.cancel(); cont.resume(throwing: ToolRefusal(m)) } }
            c.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    c.send(content: send, completion: .contentProcessed { e in if e != nil { fail("The resolver could not be reached.") } })
                    c.receiveMessage { data, _, _, error in
                        if let data, !data.isEmpty { once { c.cancel(); cont.resume(returning: data) } }
                        else if error != nil { fail("The resolver could not be reached.") }
                    }
                case .failed, .waiting: fail("The resolver could not be reached.")
                default: break
                }
            }
            c.start(queue: .global())
            DispatchQueue.global().asyncAfter(deadline: .now() + timeout) { fail("The resolver did not answer in time.") }
        }
    }

    /// DNS over TCP: a 2-byte length then the message, both ways.
    static func tcpDnsExchange(host: String, port: Int, send: Data, timeout: TimeInterval) async throws -> Data {
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Data, Error>) in
            let c = NWConnection(host: NWEndpoint.Host(host), port: self.port(port), using: .tcp)
            let once = Once()
            let fail: @Sendable (String) -> Void = { m in once { c.cancel(); cont.resume(throwing: ToolRefusal(m)) } }
            c.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    var framed = Data([UInt8(send.count >> 8), UInt8(send.count & 0xFF)]); framed.append(send)
                    c.send(content: framed, completion: .contentProcessed { _ in })
                    c.receive(minimumIncompleteLength: 2, maximumLength: 2) { head, _, _, _ in
                        guard let head, head.count == 2 else { fail("The resolver sent a malformed answer."); return }
                        let n = Int(head[head.startIndex]) << 8 | Int(head[head.startIndex + 1])
                        guard n >= 12 else { fail("The resolver sent a malformed answer."); return }
                        c.receive(minimumIncompleteLength: n, maximumLength: n) { body, _, _, _ in
                            if let body, body.count == n { once { c.cancel(); cont.resume(returning: body) } } else { fail("The resolver sent a malformed answer.") }
                        }
                    }
                case .failed, .waiting: fail("The resolver could not be reached.")
                default: break
                }
            }
            c.start(queue: .global())
            DispatchQueue.global().asyncAfter(deadline: .now() + timeout) { fail("The resolver did not answer in time.") }
        }
    }

    /// One UDP broadcast datagram through a BSD socket (Network.framework has no broadcast switch).
    static func broadcast(_ packet: [UInt8], to address: String, port: UInt16 = 9) throws {
        let s = socket(AF_INET, SOCK_DGRAM, 0)
        guard s >= 0 else { throw ToolRefusal("Could not open a network socket.") }
        defer { close(s) }
        var yes: Int32 = 1
        setsockopt(s, SOL_SOCKET, SO_BROADCAST, &yes, socklen_t(MemoryLayout<Int32>.size))
        var addr = sockaddr_in()
        addr.sin_family = sa_family_t(AF_INET); addr.sin_port = port.bigEndian
        guard inet_pton(AF_INET, address, &addr.sin_addr) == 1 else { throw ToolRefusal("The broadcast address must be an IPv4 address.") }
        let sent = withUnsafePointer(to: &addr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sendto(s, packet, packet.count, 0, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
        }
        guard sent == packet.count else { throw ToolRefusal("The packet could not be sent. Check that you are connected to your network and that Local Network access is allowed.") }
    }

    static func cstr(_ buf: [CChar]) -> String {
        String(decoding: buf.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, as: UTF8.self)
    }

    /// Every IPv4 and IPv6 address of a host name (a literal address gives itself).
    static func addresses(_ host: String) throws -> [[UInt8]] {
        if let b = Policy.ipBytes(host) { return [b] }
        var hints = addrinfo(); hints.ai_socktype = SOCK_STREAM
        var res: UnsafeMutablePointer<addrinfo>?
        guard getaddrinfo(host, nil, &hints, &res) == 0 else { throw ToolRefusal("That host could not be found.") }
        defer { freeaddrinfo(res) }
        var out: [[UInt8]] = []
        var cur = res
        while let ai = cur {
            if ai.pointee.ai_family == AF_INET {
                out.append(ai.pointee.ai_addr.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { withUnsafeBytes(of: $0.pointee.sin_addr) { Array($0) } })
            } else if ai.pointee.ai_family == AF_INET6 {
                out.append(ai.pointee.ai_addr.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { withUnsafeBytes(of: $0.pointee.sin6_addr) { Array($0) } })
            }
            cur = ai.pointee.ai_next
        }
        return out
    }

    /// First IPv4/IPv6 address for a host name (literal addresses pass through).
    static func resolve(_ host: String) throws -> (text: String, bytes: [UInt8]) {
        if let b = Policy.ipBytes(host) { return (host, b) }
        var hints = addrinfo(); hints.ai_socktype = SOCK_STREAM
        var res: UnsafeMutablePointer<addrinfo>?
        guard getaddrinfo(host, nil, &hints, &res) == 0, let first = res else { throw ToolRefusal("That host could not be found.") }
        defer { freeaddrinfo(res) }
        var buf = [CChar](repeating: 0, count: 64)
        var cur: UnsafeMutablePointer<addrinfo>? = first
        while let ai = cur {
            if ai.pointee.ai_family == AF_INET {
                var a = ai.pointee.ai_addr.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { $0.pointee.sin_addr }
                inet_ntop(AF_INET, &a, &buf, 64); let t = Self.cstr(buf)
                return (t, Policy.ipBytes(t) ?? [])
            }
            cur = ai.pointee.ai_next
        }
        var a6 = first.pointee.ai_addr.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { $0.pointee.sin6_addr }
        inet_ntop(AF_INET6, &a6, &buf, 64); let t = Self.cstr(buf)
        return (t, Policy.ipBytes(t) ?? [])
    }
}
