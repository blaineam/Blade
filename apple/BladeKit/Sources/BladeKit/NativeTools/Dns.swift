import Foundation

/// A small DNS client (RFC 1035) so a tool can ask for any record type from a chosen resolver.
public enum Dns {
    public static let types: [String: UInt16] = ["A": 1, "NS": 2, "CNAME": 5, "SOA": 6, "PTR": 12, "MX": 15, "TXT": 16, "AAAA": 28, "SRV": 33, "CAA": 257]
    static let names: [UInt16: String] = Dictionary(uniqueKeysWithValues: types.map { ($1, $0) })

    public struct Record: Equatable, Sendable { public let name: String; public let type: String; public let ttl: UInt32; public let data: String }
    public struct Answer: Equatable, Sendable { public let rcode: Int; public let records: [Record]; public let truncated: Bool }

    public static func encodeQuery(id: UInt16, name: String, type: UInt16) throws -> Data {
        var d = Data([UInt8(id >> 8), UInt8(id & 0xFF), 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0])
        for label in name.split(separator: ".") {
            let b = Array(label.utf8)
            guard (1...63).contains(b.count) else { throw ToolRefusal("That is not a valid host name.") }
            d.append(UInt8(b.count)); d.append(contentsOf: b)
        }
        d.append(0); d.append(contentsOf: [UInt8(type >> 8), UInt8(type & 0xFF), 0, 1])
        return d
    }

    public static func decode(_ p: [UInt8]) throws -> Answer {
        let bad = ToolRefusal("The resolver sent a malformed answer.")
        guard p.count >= 12 else { throw bad }
        func u16(_ i: Int) throws -> Int { guard i + 2 <= p.count else { throw bad }; return Int(p[i]) << 8 | Int(p[i + 1]) }
        let flags = try u16(2), qd = try u16(4), an = try u16(6)
        var pos = 12
        for _ in 0..<qd { _ = try readName(p, &pos); pos += 4 }
        var records: [Record] = []
        for _ in 0..<an {
            let name = try readName(p, &pos)
            let type = UInt16(try u16(pos)); pos += 4
            guard pos + 6 <= p.count else { throw bad }
            let ttl = UInt32(p[pos]) << 24 | UInt32(p[pos + 1]) << 16 | UInt32(p[pos + 2]) << 8 | UInt32(p[pos + 3]); pos += 4
            let len = try u16(pos); pos += 2
            guard pos + len <= p.count else { throw bad }
            records.append(Record(name: name, type: names[type] ?? "TYPE\(type)", ttl: ttl, data: try rdata(p, type, pos, len)))
            pos += len
        }
        return Answer(rcode: flags & 0xF, records: records, truncated: flags & 0x200 != 0)
    }

    private static func rdata(_ p: [UInt8], _ type: UInt16, _ start: Int, _ len: Int) throws -> String {
        var pos = start
        switch type {
        case 1, 28:
            var buf = [CChar](repeating: 0, count: 64)
            let family = type == 1 ? AF_INET : AF_INET6
            guard len == (type == 1 ? 4 : 16) else { throw ToolRefusal("The resolver sent a malformed answer.") }
            return Array(p[start..<start + len]).withUnsafeBytes { inet_ntop(family, $0.baseAddress, &buf, 64) }.map { _ in Transport.cstr(buf) } ?? ""
        case 2, 5, 12: return try readName(p, &pos)
        case 15:
            guard start + 2 <= p.count else { throw ToolRefusal("The resolver sent a malformed answer.") }
            pos += 2; return "\(Int(p[start]) << 8 | Int(p[start + 1])) \(try readName(p, &pos))"
        case 16:
            var parts: [String] = []; var i = start
            while i < start + len { let n = Int(p[i]); guard i + 1 + n <= start + len else { break }; parts.append("\"" + String(decoding: p[(i + 1)..<(i + 1 + n)], as: UTF8.self) + "\""); i += n + 1 }
            return parts.joined(separator: " ")
        case 6:
            let m = try readName(p, &pos), r = try readName(p, &pos)
            guard pos + 20 <= p.count else { throw ToolRefusal("The resolver sent a malformed answer.") }
            func u32(_ i: Int) -> UInt32 { UInt32(p[i]) << 24 | UInt32(p[i + 1]) << 16 | UInt32(p[i + 2]) << 8 | UInt32(p[i + 3]) }
            return "\(m) \(r) \(u32(pos)) \(u32(pos + 4)) \(u32(pos + 8)) \(u32(pos + 12)) \(u32(pos + 16))"
        case 33:
            guard start + 6 <= p.count else { throw ToolRefusal("The resolver sent a malformed answer.") }
            func u(_ i: Int) -> Int { Int(p[i]) << 8 | Int(p[i + 1]) }
            pos += 6; return "\(u(start)) \(u(start + 2)) \(u(start + 4)) \(try readName(p, &pos))"
        case 257:
            guard len >= 2, start + len <= p.count, start + 2 + Int(p[start + 1]) <= start + len else { throw ToolRefusal("The resolver sent a malformed answer.") }
            let tl = Int(p[start + 1])
            return "\(p[start]) \(String(decoding: p[(start + 2)..<(start + 2 + tl)], as: UTF8.self)) \"\(String(decoding: p[(start + 2 + tl)..<(start + len)], as: UTF8.self))\""
        default: return p[start..<start + len].map { String(format: "%02x", $0) }.joined()
        }
    }

    private static func readName(_ p: [UInt8], _ pos: inout Int) throws -> String {
        let bad = ToolRefusal("The resolver sent a malformed answer.")
        var labels: [String] = []; var i = pos; var jumped = false; var hops = 0
        while true {
            hops += 1
            guard i < p.count, hops <= 64 else { throw bad }
            let n = Int(p[i])
            if n == 0 { if !jumped { pos = i + 1 }; break }
            if n & 0xC0 == 0xC0 {
                guard i + 1 < p.count else { throw bad }
                if !jumped { pos = i + 2 }
                i = (n & 0x3F) << 8 | Int(p[i + 1]); jumped = true
            } else {
                guard i + 1 + n <= p.count else { throw bad }
                labels.append(String(decoding: p[(i + 1)..<(i + 1 + n)], as: UTF8.self)); i += 1 + n
            }
        }
        return labels.isEmpty ? "." : labels.joined(separator: ".")
    }

    /// Reverse lookup name for an IP literal.
    public static func reverseName(_ bytes: [UInt8]) -> String {
        if bytes.count == 4 { return bytes.reversed().map(String.init).joined(separator: ".") + ".in-addr.arpa" }
        return bytes.reversed().flatMap { [String($0 & 0xF, radix: 16), String($0 >> 4, radix: 16)] }.joined(separator: ".") + ".ip6.arpa"
    }
}
