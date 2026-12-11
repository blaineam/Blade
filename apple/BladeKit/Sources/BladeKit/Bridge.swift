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
    case failed(String)

    public var errorDescription: String? { message }

    public var message: String {
        switch self {
        case .malformed: "Malformed request"
        case .untrustedOrigin: "Untrusted origin"
        case .unknownProduct: "Unknown product"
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
        }
    }

    private func sorted() async -> [String] { await provider.ownedProductIDs().sorted() }
}
