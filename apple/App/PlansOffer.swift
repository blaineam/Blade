import BladeKit
import SwiftUI
#if canImport(MillerSuite)
import MillerSuite
#endif

/// Shows the optional plans on its own, rarely, to someone who uses Blade a lot and has bought nothing. The rule itself (how much use, how
/// rarely, never to a buyer, never near a review request) is MillerSuite's SuiteOffer. A tool left with a result is what counts, and
/// leaving it is the calm moment.
/// In the open-source build, which sells nothing here, every call does nothing.
@MainActor
enum PlansOffer {
    #if canImport(MillerSuite)
    /// Set at launch by the app model, which owns it.
    static var store: StoreEntitlements?
    static let center = makeCenter()

    private static func makeCenter() -> SuiteOfferCenter {
        let center = SuiteOfferCenter(
            policy: SuiteOfferPolicy(appID: BladeSuiteConfig.bundleID, rules: .utility),
            productIDs: [StoreProducts.monthly, StoreProducts.yearly, StoreProducts.lifetime] + StoreKitSuiteSource.productIDs(bundleID: BladeSuiteConfig.bundleID, family: .utility),
            ownership: {
                guard let store else { return .unknown }
                return await .check(alreadyPaid: store.ownedProductIDs().contains(ProductID.pro))
            })
        #if DEBUG
        center.isEnabled = UserDefaults.standard.string(forKey: "BladeStartTool") == nil && ProcessInfo.processInfo.environment["BLADE_HIDE_PLANS"] != "1"
        #endif
        return center
    }
    #endif

    static func finishedSomething() {
        #if canImport(MillerSuite)
        center.finishedSomething()
        #endif
    }
    static func calmMoment() {
        #if canImport(MillerSuite)
        center.calmMoment()
        #endif
    }
    static func startedSomething() {
        #if canImport(MillerSuite)
        center.startedSomething()
        #endif
    }
    /// A tap opened the plans.
    static func plansOpened() {
        #if canImport(MillerSuite)
        center.plansOpened()
        #endif
    }
}

extension View {
    /// Apply once, on the root of a window.
    @ViewBuilder func plansOffer() -> some View {
        #if canImport(MillerSuite)
        suiteOffer(PlansOffer.center) {
            if let store = PlansOffer.store { BladeSuitePaywall(store: store) { PlansOffer.center.isPresented = false } }
        }
        #else
        self
        #endif
    }
}
