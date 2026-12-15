import Foundation

/// The origin the bundled site runs on. Only pages from here may talk to the native bridge.
public enum BladeOrigin {
    public static let scheme = "blade"
    public static let host = "app"
    public static var home: URL { URL(string: "\(scheme)://\(host)/")! }

    public static func isTrusted(scheme: String?, host: String?) -> Bool {
        scheme == Self.scheme && host == Self.host
    }
}

/// A product id the page may ask about: `pro_launch` or a later `pack_<name>`. Anything else is refused,
/// so a page cannot probe arbitrary store identifiers.
public enum ProductID {
    public static let pro = "pro_launch"

    public static func isValid(_ id: String) -> Bool {
        if id == pro { return true }
        guard id.hasPrefix("pack_"), id.count <= 48 else { return false }
        return id.dropFirst(5).allSatisfy { $0.isASCII && ($0.isLowercase || $0.isNumber || $0 == "_") } && id.count > 5
    }
}

public enum BridgeError: Error, LocalizedError, Equatable, Sendable {
    case malformed
    case untrustedOrigin
    case unknownProduct
    case unknownTool
    case failed(String)

    public var errorDescription: String? { message }

    public var message: String {
        switch self {
        case .malformed: "Malformed request"
        case .untrustedOrigin: "Untrusted origin"
        case .unknownProduct: "Unknown product"
        case .unknownTool: "Unknown tool"
        case .failed(let text): text
        }
    }
}

/// A request from the page, decoded from the message body `{ name, arg }`.
public enum BridgeRequest: Equatable, Sendable {
    case entitlement
    case purchase(String)
    case restore
    case price(String)
    /// A native-only tool: its id, the input text and the options.
    case native(tool: String, input: String, options: [String: JSONValue])

    public static func decode(_ body: Any) throws -> BridgeRequest {
        guard let dict = body as? [String: Any], let name = dict["name"] as? String else { throw BridgeError.malformed }
        func product() throws -> String {
            guard let id = dict["arg"] as? String, ProductID.isValid(id) else { throw BridgeError.unknownProduct }
            return id
        }
        switch name {
        case "entitlement": return .entitlement
        case "restore": return .restore
        case "purchase": return .purchase(try product())
        case "price": return .price(try product())
        case "native":
            guard let arg = dict["arg"] as? [String: Any], let tool = arg["tool"] as? String, NativeTools.ids.contains(tool) else { throw BridgeError.unknownTool }
            let input = (arg["input"] as? String) ?? ""
            guard input.count <= 20_000 else { throw BridgeError.failed("Input too large") }
            return .native(tool: tool, input: input, options: JSONValue.object(arg["opts"]))
        default: throw BridgeError.malformed
        }
    }
}

/// What the dispatcher sends back; both cases are plain values the web view can serialise.
public enum BridgeReply: Equatable, Sendable {
    case products([String])
    case text(String)

    public var jsValue: Any {
        switch self {
        case .products(let ids): ids
        case .text(let text): text
        }
    }
}

/// The store side of the bridge. The app implements it with StoreKit 2; tests use a fake.
public protocol EntitlementProvider: Sendable {
    /// Product ids the person owns right now (verified, not revoked, including Family Sharing).
    func ownedProductIDs() async -> Set<String>
    func purchase(_ id: String) async throws
    /// Asks the store to sync purchases, then returns what is owned.
    func restore() async throws
    func displayPrice(_ id: String) async -> String?
    /// Runs a native-only tool. Refuses (throws) unless the person owns Pro.
    func runNative(tool: String, input: String, options: [String: JSONValue]) async throws -> String
}

/// Routes decoded requests to the provider. Pure logic, so the trust and validation rules are testable.
public struct BridgeDispatcher: Sendable {
    private let provider: any EntitlementProvider

    public init(provider: any EntitlementProvider) { self.provider = provider }

    public func handle(body: Any, scheme: String?, host: String?, isMainFrame: Bool) async throws -> BridgeReply {
        guard BladeOrigin.isTrusted(scheme: scheme, host: host), isMainFrame else { throw BridgeError.untrustedOrigin }
        switch try BridgeRequest.decode(body) {
        case .entitlement:
            return .products(await sorted())
        case .purchase(let id):
            do { try await provider.purchase(id) } catch { throw BridgeError.failed(error.localizedDescription) }
            return .products(await sorted())
        case .restore:
            do { try await provider.restore() } catch { throw BridgeError.failed(error.localizedDescription) }
            return .products(await sorted())
        case .price(let id):
            return .text(await provider.displayPrice(id) ?? "")
        case .native(let tool, let input, let options):
            do { return .text(try await provider.runNative(tool: tool, input: input, options: options)) } catch { throw BridgeError.failed(error.localizedDescription) }
        }
    }

    private func sorted() async -> [String] { await provider.ownedProductIDs().sorted() }
}

/// A JSON value the options object can hold; Sendable so it can cross into the tool runners.
public enum JSONValue: Equatable, Sendable {
    case string(String), number(Double), bool(Bool)

    static func object(_ any: Any?) -> [String: JSONValue] {
        guard let d = any as? [String: Any] else { return [:] }
        return d.compactMapValues { v in
            if let s = v as? String { return .string(s) }
            if let n = v as? NSNumber {
                if CFGetTypeID(n) == CFBooleanGetTypeID() { return .bool(n.boolValue) }
                return n.doubleValue.isFinite ? .number(n.doubleValue) : nil
            }
            return nil
        }
    }

    /// The plain dictionary the tool runners read.
    public static func plain(_ o: [String: JSONValue]) -> [String: Any] {
        o.mapValues { v in
            switch v { case .string(let s): s; case .number(let n): n; case .bool(let b): b }
        }
    }
}
