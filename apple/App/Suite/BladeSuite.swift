#if canImport(MillerSuite)
import BladeKit
import CryptoKit
import Foundation
import MillerSuite
import Security
import StoreKit
import SwiftUI

// The Miller Suite layer. Built only when the MillerSuite package is linked (project.suite.yml), so the open-source build is the
// plain app with its own purchases and carries no private registry, certificate or Suite product ids.
//
// Blade Pro is on when one of Blade's own plans OR a Suite/Ultimate subscription covers it. Neither ever revokes the other: this
// layer only reports whether the Suite covers Blade, and StoreEntitlements combines it with the own purchases.

enum BladeSuiteConfig {
    static let bundleID = "com.wemiller.blade"
    static let keychainGroup = "com.blainemiller.suite.entitlement"
    static let keychainService = "suite"
    static let cloudContainer = "iCloud.com.blainemiller.suite"
}

private struct DenyAllTrust: SuiteTrust {
    func leafKey(chain: [Data], at date: Date) throws -> P256.Signing.PublicKey { throw SuiteError.untrustedChain }
}

@MainActor
final class BladeSuite {
    static let shared = BladeSuite()
    private var built: SuiteAccess?
    private var updates: Task<Void, Never>?

    private init() {}

    /// Builds the verifier once. The sandbox environment is accepted only where the app itself runs in the sandbox (TestFlight, App Review,
    /// Xcode), so a sandbox purchase can never unlock a production install.
    private func access() async -> SuiteAccess {
        if let built { return built }
        let trust: any SuiteTrust
        if let url = Bundle.main.url(forResource: "AppleRootCA-G3", withExtension: "cer"), let der = try? Data(contentsOf: url) {
            trust = AppleChainTrust(rootCertificateDER: der)
        } else { trust = DenyAllTrust() }
        let catalog: SuiteCatalog
        if let url = Bundle.main.url(forResource: "MillerSuiteRegistry", withExtension: "json"),
           let data = try? Data(contentsOf: url), let loaded = try? SuiteCatalog(registryJSON: data) {
            catalog = loaded
        } else { catalog = SuiteCatalog() }   // registry absent: the Suite covers nothing; own purchases are unaffected
        var envs: Set<SuiteEnvironment> = [.production]
        if let result = try? await AppTransaction.shared, case .verified(let app) = result {
            if app.environment == .sandbox { envs.insert(.sandbox) }
            if app.environment == .xcode { envs.insert(.xcode) }
        }
        #if DEBUG
        envs.formUnion([.sandbox, .xcode])
        #endif
        let verifier = SuiteVerifier(trust: trust, allowedBundleIDs: catalog.sellingBundleIDs.union([BladeSuiteConfig.bundleID]),
                                     acceptedEnvironments: envs)
        let keychain = KeychainEntitlementStore(accessGroup: Self.keychainAccessGroup(), service: BladeSuiteConfig.keychainService)
        var stores: [any SuiteEntitlementStore] = [keychain]
        #if !targetEnvironment(simulator)
        // CKContainer traps where the container is not in the app's entitlements (the simulator, or a build signed without it; build 3 of
        // 1.10.0 crashed at launch this way). The Info.plist flag is set by project.suite.yml together with the iCloud entitlement.
        if Bundle.main.object(forInfoDictionaryKey: "BladeCloudKit") as? String == "YES" {
            stores.append(CloudKitEntitlementStore(containerID: BladeSuiteConfig.cloudContainer))
        }
        #endif
        let made = SuiteAccess(verifier: verifier, stores: stores, own: StoreKitSuiteSource(bundleID: BladeSuiteConfig.bundleID), catalog: catalog)
        built = made
        return made
    }

    /// Call at launch. `onChange` fires when the Suite answer may have changed (a purchase made in another Miller app, a renewal, a lapse).
    func start(onChange: @escaping @MainActor () -> Void) {
        if updates == nil {
            updates = Task { [weak self] in
                for await update in Transaction.updates {
                    if case .verified(let tx) = update { await tx.finish() }
                    _ = await self?.access().refresh()
                    onChange()
                }
            }
        }
        Task { _ = await access().refresh(); onChange() }
    }

    func covers() async -> Bool {
        let a = await access()
        _ = await a.refresh()
        return await a.covers(bundleID: BladeSuiteConfig.bundleID)
    }

    /// The shared keychain group needs the team prefix, read from the app's own default group via one probe item.
    private static func keychainAccessGroup() -> String? {
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                   kSecAttrService as String: "BladeSuitePrefixProbe", kSecAttrAccount as String: "probe"]
        var query = base; query[kSecReturnAttributes as String] = true
        var out: CFTypeRef?
        var status = SecItemCopyMatching(query as CFDictionary, &out)
        if status == errSecItemNotFound {
            var add = base
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            add[kSecReturnAttributes as String] = true
            status = SecItemAdd(add as CFDictionary, &out)
        }
        guard status == errSecSuccess, let attrs = out as? [String: Any],
              let group = attrs[kSecAttrAccessGroup as String] as? String,
              let team = group.split(separator: ".").first, !team.isEmpty else { return nil }
        return "\(team).\(BladeSuiteConfig.keychainGroup)"
    }
}

/// The paywall in a Suite build: Blade's own monthly, yearly and lifetime plans next to the Suite and Ultimate subscriptions, with the
/// prices Apple serves.
enum BladePaywall {
    /// Deep blue ground with a cool cyan-to-indigo accent, from the icon. Nothing in hue 32-68 (no yellow, gold or amber).
    static let theme = SuiteTheme(
        background: ["#0A1330", "#1E3A8A"], surface: "#12204A", surfaceStroke: "#2B4A9C",
        accent: ["#22D3EE", "#6366F1"], textPrimary: "#F2F6FF", textSecondary: "#A8B8E0", onAccent: "#04101F",
        cornerRadius: 16, surfaceStyle: .glass, motion: .full, haptics: true, titleDesign: .rounded, bodyDesign: .standard)

    static var content: SuitePaywallContent {
        func f(_ title: String, _ detail: String, _ symbol: String) -> SuitePaywallContent.Feature { .init(title: title, detail: detail, symbol: symbol) }
        return SuitePaywallContent(
            appName: "Blade",
            headline: String(localized: "Blade Pro is optional, and included with Miller Suite"),
            covers: String(localized: "Included with Miller Suite and Ultimate subscribers"),
            features: [
                f(String(localized: "Network tools"), String(localized: "DNS, HTTP, TLS, ports, ping, Wake-on-LAN, whois, mail test, LAN scan and Bonjour."), "network"),
                f(String(localized: "Folder tools"), String(localized: "Find duplicates, bulk rename, recognise text, transcode, enlarge images and remove backgrounds."), "folder"),
                f(String(localized: "Heavy conversions and audits"), String(localized: "Documents, e-books, archives, 3D files, PDFs, and site and SEO checks."), "doc.on.doc"),
            ],
            hero: AnyViewBox(Image(systemName: "wrench.and.screwdriver").font(.system(size: 64, weight: .light)).foregroundStyle(.white)),
            termsURL: URL(string: "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/"),
            privacyURL: URL(string: "https://wemiller.com/privacy/"))
    }
}

@MainActor
struct BladeSuitePaywall: View {
    @State private var model = SuitePaywallModel(bundleID: BladeSuiteConfig.bundleID, family: .utility,
                                                 lifetimeProductID: StoreProducts.lifetime,
                                                 ownSubscriptionIDs: [StoreProducts.yearly, StoreProducts.monthly], ownName: "Blade Pro")
    let store: StoreEntitlements
    let close: () -> Void
    var body: some View {
        SuitePaywallView(model: model, content: BladePaywall.content, theme: BladePaywall.theme)
            .task {
                model.onPurchased = {
                    _ = await BladeSuite.shared.covers()
                    await store.refreshAfterExternalPurchase()
                    close()
                }
            }
    }
}
#endif
