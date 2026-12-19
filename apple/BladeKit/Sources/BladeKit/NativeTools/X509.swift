import CryptoKit
import Foundation

/// Just enough of a DER X.509 reader to describe a certificate (Security's own getters are macOS-only or lossy).
public struct CertificateInfo: Equatable, Sendable {
    public let subject: String
    public let issuer: String
    public let notBefore: Date
    public let notAfter: Date
    public let publicKeyAlgorithm: String
    public let signatureAlgorithm: String
    public let names: [String]
    public let sha256: String
    public var selfSigned: Bool { subject == issuer }
}

public enum X509 {
    struct TLV { let tag: UInt8; let content: ArraySlice<UInt8>; let end: Int }

    static func read(_ b: [UInt8], _ pos: Int) -> TLV? {
        guard pos + 2 <= b.count else { return nil }
        let tag = b[pos]; var len = Int(b[pos + 1]); var i = pos + 2
        if len & 0x80 != 0 {
            let n = len & 0x7F
            guard n >= 1, n <= 4, i + n <= b.count else { return nil }
            len = 0; for _ in 0..<n { len = len << 8 | Int(b[i]); i += 1 }
        }
        guard i + len <= b.count else { return nil }
        return TLV(tag: tag, content: b[i..<(i + len)], end: i + len)
    }

    static func children(_ t: TLV, _ b: [UInt8]) -> [TLV] {
        var out: [TLV] = []; var pos = t.content.startIndex
        while pos < t.content.endIndex, let c = read(b, pos) { out.append(c); pos = c.end }
        return out
    }

    static func oid(_ t: TLV) -> String {
        let c = Array(t.content); guard let f = c.first else { return "" }
        var parts = [Int(f) / 40, Int(f) % 40]; var v = 0
        for byte in c.dropFirst() { v = v << 7 | Int(byte & 0x7F); if byte & 0x80 == 0 { parts.append(v); v = 0 } }
        return parts.map(String.init).joined(separator: ".")
    }

    static let attributeNames = ["2.5.4.3": "CN", "2.5.4.6": "C", "2.5.4.7": "L", "2.5.4.8": "ST", "2.5.4.10": "O", "2.5.4.11": "OU"]
    static let algorithms = [
        "1.2.840.113549.1.1.1": "RSA", "1.2.840.10045.2.1": "EC", "1.3.101.112": "Ed25519", "1.3.101.113": "Ed448",
        "1.2.840.113549.1.1.5": "SHA1withRSA", "1.2.840.113549.1.1.11": "SHA256withRSA", "1.2.840.113549.1.1.12": "SHA384withRSA", "1.2.840.113549.1.1.13": "SHA512withRSA",
        "1.2.840.10045.4.3.2": "SHA256withECDSA", "1.2.840.10045.4.3.3": "SHA384withECDSA", "1.2.840.10045.4.3.4": "SHA512withECDSA", "1.2.840.113549.1.1.10": "RSASSA-PSS",
    ]

    static func name(_ t: TLV, _ b: [UInt8]) -> String {
        // RDNs are listed most specific last in the DER; print them in the order tools usually show (most specific first).
        let rdns = children(t, b).compactMap { set -> String? in
            guard let atv = children(set, b).first else { return nil }
            let kv = children(atv, b); guard kv.count == 2 else { return nil }
            let key = attributeNames[oid(kv[0])] ?? oid(kv[0])
            return "\(key)=\(String(decoding: kv[1].content, as: UTF8.self))"
        }
        return rdns.reversed().joined(separator: ", ")
    }

    static func date(_ t: TLV) -> Date? {
        let s = String(decoding: t.content, as: UTF8.self)
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = t.tag == 0x17 ? "yyMMddHHmmss'Z'" : "yyyyMMddHHmmss'Z'"
        return f.date(from: s)
    }

    public static func parse(_ der: [UInt8]) -> CertificateInfo? {
        guard let cert = read(der, 0), cert.tag == 0x30 else { return nil }
        let top = children(cert, der); guard top.count == 3, top[0].tag == 0x30 else { return nil }
        var tbs = children(top[0], der)
        if tbs.first?.tag == 0xA0 { tbs.removeFirst() }                     // version
        guard tbs.count >= 6 else { return nil }
        let sigAlg = children(tbs[1], der).first.map(oid) ?? ""
        let validity = children(tbs[3], der)
        guard validity.count == 2, let nb = date(validity[0]), let na = date(validity[1]) else { return nil }
        let spkiAlg = children(children(tbs[5], der).first ?? tbs[5], der).first.map(oid) ?? ""
        var names: [String] = []
        if let ext = top[0].content.isEmpty ? nil : children(top[0], der).first(where: { $0.tag == 0xA3 }) {
            for e in children(children(ext, der).first ?? ext, der) {
                let f = children(e, der)
                guard f.count >= 2, oid(f[0]) == "2.5.29.17", let octet = f.last, let general = read(der, octet.content.startIndex) else { continue }
                for g in children(general, der) {
                    if g.tag == 0x82 { names.append(String(decoding: g.content, as: UTF8.self)) }
                    else if g.tag == 0x87 { names.append(Array(g.content).count == 4 ? Array(g.content).map(String.init).joined(separator: ".") : "ip:" + Array(g.content).map { String(format: "%02x", $0) }.joined()) }
                }
            }
        }
        let digest = SHA256.hash(data: Data(der)).map { String(format: "%02X", $0) }.joined(separator: ":")
        return CertificateInfo(subject: name(tbs[4], der), issuer: name(tbs[2], der), notBefore: nb, notAfter: na,
                               publicKeyAlgorithm: algorithms[spkiAlg] ?? spkiAlg, signatureAlgorithm: algorithms[sigAlg] ?? sigAlg, names: names, sha256: digest)
    }

    /// Reads a PEM block (used by tests and for pasted certificates).
    public static func derFromPEM(_ pem: String) -> [UInt8]? {
        let body = pem.split(separator: "\n").filter { !$0.hasPrefix("-----") }.joined()
        return Data(base64Encoded: body).map { Array($0) }
    }
}
