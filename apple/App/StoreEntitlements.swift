import BladeKit
import Foundation
import StoreKit

/// StoreKit 2 behind the bridge. Ownership comes from the device's verified transactions, so there is no
/// account and no server. Family Sharing purchases count, refunded or revoked ones do not.
actor StoreEntitlements: EntitlementProvider {
    private var updates: Task<Void, Never>?
    private var lastOwned: Set<String>?
    #if DEBUG
    /// Test builds with `-BladeFreshInstall YES` ignore purchases made before this launch, so QA runs start locked
    /// no matter what an earlier run bought; a purchase made during the run still unlocks.
    private var purchasedThisRun: Set<String> = []
    #endif
    private let onChange: @Sendable () -> Void

    /// `onChange` fires when ownership changes outside a bridge call (an Ask to Buy approval, a refund,
    /// a family member's purchase), so the app can reload and show the new state.
    init(onChange: @escaping @Sendable () -> Void) {
        self.onChange = onChange
    }

    func start() {
        guard updates == nil else { return }
        updates = Task { [weak self] in
            for await result in Transaction.updates {
                if case .verified(let transaction) = result { await transaction.finish() }
                await self?.notifyIfChanged()
            }
        }
    }

    private func notifyIfChanged() async {
        let now = await ownedProductIDs()
        defer { lastOwned = now }
        if let lastOwned, lastOwned != now { onChange() }
    }

    func ownedProductIDs() async -> Set<String> {
        #if DEBUG
        // Test builds in the QA guest can start with Pro on, without a store sandbox: `-BladeProUnlocked YES`.
        if UserDefaults.standard.bool(forKey: "BladeProUnlocked") { return [ProductID.pro] }
        if UserDefaults.standard.bool(forKey: "BladeFreshInstall") { return purchasedThisRun }
        #endif
        var owned: Set<String> = []
        for await result in Transaction.currentEntitlements {
            guard case .verified(let transaction) = result, transaction.revocationDate == nil else { continue }
            if let expiry = transaction.expirationDate, expiry < Date() { continue }
            owned.insert(transaction.productID)
        }
        lastOwned = owned
        return owned
    }

    func purchase(_ id: String) async throws {
        guard let product = try await Product.products(for: [id]).first else {
            throw BridgeError.failed(String(localized: "This purchase is not available right now."))
        }
        switch try await product.purchase() {
        case .success(let verification):
            switch verification {
            case .verified(let transaction):
                await transaction.finish()
                #if DEBUG
                purchasedThisRun.insert(transaction.productID)
                #endif
            case .unverified: throw BridgeError.failed(String(localized: "The purchase could not be verified."))
            }
        case .pending, .userCancelled: break
        @unknown default: break
        }
    }

    func restore() async throws {
        try await AppStore.sync()
    }

    func displayPrice(_ id: String) async -> String? {
        try? await Product.products(for: [id]).first?.displayPrice
    }

    private let tools = NativeTools(folders: FolderTools(pick: { try await FolderPicker.pick() }))

    /// Native-only tools are part of Blade Pro: nothing runs without it, whatever the page claims.
    func requirePro() async throws {
        guard await ownedProductIDs().contains(ProductID.pro) else {
            throw BridgeError.failed(String(localized: "These tools are part of Blade Pro."))
        }
    }

    func runNative(tool: String, input: String, options: [String: JSONValue]) async throws -> String {
        try await requirePro()
        return try await tools.run(tool: tool, input: input, options: JSONValue.plain(options))
    }
}
