#if canImport(MillerSuite)
import BladeKit
import Foundation
import MillerSuite
import os
import StoreKit

// The Miller Suite layer. Built only when the MillerSuite package is linked (project.suite.yml), so the open-source build is the
// plain app with its own purchases and carries no private registry, certificate or Suite product ids.
//
// Blade Pro is on when one of Blade's own plans OR a Suite/Ultimate purchase covers it. Neither ever revokes the other: this
// layer only reports whether the Suite covers Blade, and StoreEntitlements combines it with the own purchases.

enum BladeSuiteConfig {
    static let bundleID = "com.wemiller.blade"

    /// Every Suite product this app sells: Miller Suite monthly and yearly, Ultimate monthly, yearly and lifetime.
    static var productIDs: [String] { StoreKitSuiteSource.productIDs(bundleID: bundleID, family: .utility) }

    /// The apps each plan covers. Without the registry the Suite covers nothing; Blade's own purchases are unaffected.
    static let catalog: SuiteCatalog = {
        guard let url = Bundle.main.url(forResource: "MillerSuiteRegistry", withExtension: "json"),
              let data = try? Data(contentsOf: url), let loaded = try? SuiteCatalog(registryJSON: data) else { return SuiteCatalog() }
        return loaded
    }()

    /// The package picks the shared keychain groups, the iCloud container and the accepted environments (TestFlight and App Review
    /// purchases count, an App Store install takes real ones only). nil without Apple's root certificate: nothing could be verified.
    static func makeAccess() -> SuiteAccess? {
        guard let url = Bundle.main.url(forResource: "AppleRootCA-G3", withExtension: "cer"), let der = try? Data(contentsOf: url) else { return nil }
        let trust = AppleChainTrust(rootCertificateDER: der)
        #if DEBUG
        for problem in SuiteSharing.configurationProblems() {
            Logger(subsystem: bundleID, category: "suite").warning("\(problem, privacy: .public)")
        }
        // UI tests and capture runs never touch the shared keychain or iCloud.
        if QARun.isActive {
            return SuiteAccess(verifier: .forThisBuild(trust: trust, allowedBundleIDs: catalog.sellingBundleIDs.union([bundleID])),
                               stores: [], own: StoreKitSuiteSource(bundleID: bundleID), catalog: catalog)
        }
        #endif
        return .standard(bundleID: bundleID, catalog: catalog, trust: trust)
    }
}

/// What this person already has, as the plans screen needs it, so nobody is sold something they own. Pure, so it is unit-tested.
struct BladeOwnership: Equatable, Sendable {
    /// The store products behind it: Blade's own plans, and Suite plans bought here or in another app.
    var products: Set<String> = []

    private var suite: [SuiteProductID] { products.compactMap(SuiteProductID.parse) }
    private func has(_ tier: SuiteTier) -> Bool { suite.contains { $0.tier == tier } }

    /// Ultimate Lifetime: nothing is left to sell.
    var ownsEverything: Bool { suite.contains(where: \.isLifetime) }
    /// A Suite or Ultimate plan already includes Blade Pro.
    var bundleCoversBlade: Bool { suite.contains { $0.tier.covers(.utility) } }
    /// Something here renews by itself, so a one-time purchase does not end it.
    var hasRenewingPlan: Bool {
        products.contains(StoreProducts.monthly) || products.contains(StoreProducts.yearly) || suite.contains { !$0.isLifetime }
    }

    /// `tier` is nil for Blade's own plans. A smaller plan is never sold to someone with a bigger one; the bigger one stays on offer.
    func owns(_ id: String, tier: SuiteTier?) -> Bool {
        if ownsEverything { return true }
        switch tier {
        case let tier?: return has(tier) || has(.ultimate)
        case nil:
            if bundleCoversBlade || products.contains(StoreProducts.lifetime) { return true }
            return products.contains(id) || (id == StoreProducts.monthly && products.contains(StoreProducts.yearly))
        }
    }
}

@MainActor
final class BladeSuite {
    static let shared = BladeSuite()
    private lazy var access: SuiteAccess? = BladeSuiteConfig.makeAccess()
    private var updates: Task<Void, Never>?

    private init() {}

    /// Call at launch. `onChange` fires when the Suite answer may have changed (a purchase made in another Miller app, a renewal, a lapse).
    func start(onChange: @escaping @MainActor () -> Void) {
        if updates == nil {
            updates = Task { [weak self] in
                for await update in Transaction.updates {
                    if case .verified(let tx) = update { await tx.finish() }
                    _ = await self?.access?.refresh()
                    onChange()
                }
            }
        }
        Task { _ = await access?.refresh(); onChange() }
    }

    func covers() async -> Bool {
        guard let access else { return false }
        await access.refresh()
        return await access.covers(bundleID: BladeSuiteConfig.bundleID)
    }

    /// `bought` is what the App Store says this app sold; the plan shared by the other apps is added to it.
    func ownership(bought: Set<String>) async -> BladeOwnership {
        var found = BladeOwnership(products: bought)
        #if DEBUG
        if QARun.isActive { return found }
        #endif
        guard let access else { return found }
        await access.refresh()
        if let shared = await access.current, shared.isActive(at: Date()) { found.products.insert(shared.productID) }
        return found
    }
}

#if DEBUG
/// UI tests and App Review pictures: they start from a known state and never read or write what the owner's other apps share.
enum QARun {
    static var isActive: Bool {
        let d = UserDefaults.standard
        return d.bool(forKey: "BladeFreshInstall") || d.bool(forKey: "BladeProUnlocked") || d.string(forKey: "BladePlansFocus") != nil
    }
}
#endif
#endif
