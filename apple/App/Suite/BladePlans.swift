#if canImport(MillerSuite)
import BladeKit
import Foundation
import MillerSuite
import SwiftUI

/// The plans screen of the Suite build: Blade Pro monthly, yearly and lifetime, then Miller Suite and Ultimate, on the shared showcase
/// paywall. Every way in opens this one: the sidebar row, the card on a locked tool, the engine's own request and the automatic offer.
/// All three Blade plans unlock the same tools, so a locked tool has no product of its own to open on.
struct BladePlansView: View {
    @State private var plans: BladeShowcaseStore

    init(store: StoreEntitlements) { _plans = State(initialValue: .live(store)) }

    var body: some View { SuiteShowcaseView(store: plans, content: .blade(), style: .blade, focus: focus) }

    private var focus: String? {
        #if DEBUG
        UserDefaults.standard.string(forKey: "BladePlansFocus")   // App Review pictures: the purchase the screen opens on
        #else
        nil
        #endif
    }
}

/// Blade's purchases as the showcase needs them. Buying stays in the shared `SuitePaywallModel`, as before; this adds what is already
/// owned, and tells the app when something was bought.
@MainActor @Observable
final class BladeShowcaseStore: SuiteShowcaseStore {
    private let plans: any SuiteShowcaseStore
    private let readOwnership: @MainActor () async -> BladeOwnership
    /// A purchase went through (its product id), or a restore finished (nil).
    private let changed: @MainActor (String?) async -> Void
    private(set) var ownership = BladeOwnership()

    init(plans: any SuiteShowcaseStore, ownership: @escaping @MainActor () async -> BladeOwnership, changed: @escaping @MainActor (String?) async -> Void) {
        self.plans = plans; readOwnership = ownership; self.changed = changed
    }

    static func live(_ store: StoreEntitlements) -> BladeShowcaseStore {
        #if DEBUG
        if let listed = ListedPlans.fromEnvironment() { return BladeShowcaseStore(plans: listed, ownership: { BladeOwnership() }, changed: { _ in }) }
        #endif
        let model = SuitePaywallModel(bundleID: BladeSuiteConfig.bundleID, family: .utility, lifetimeProductID: StoreProducts.lifetime,
                                      ownSubscriptionIDs: [StoreProducts.yearly, StoreProducts.monthly])
        return BladeShowcaseStore(plans: SuiteModelShowcaseStore(model: model),
                                  ownership: { await BladeSuite.shared.ownership(bought: await store.currentProducts()) },
                                  changed: { await store.purchasedElsewhere($0) })
    }

    var offers: [SuiteShowcaseOffer] {
        plans.offers.map { plan in
            var offer = plan
            offer.owned = plan.owned || ownership.owns(plan.id, tier: plan.bundle)
            if case .once = plan.term, ownership.hasRenewingPlan {
                offer.terms = String(localized: "One payment. A subscription you already have keeps renewing until you cancel it in your Apple Account settings.")
            }
            return offer
        }
    }
    var busy: Bool { plans.busy }
    var message: String? { plans.message }

    /// What is owned is read first, so the screen never shows a plan for sale and then takes it back.
    func load() async {
        ownership = await readOwnership()
        await plans.load()
    }

    func buy(_ id: String) async -> SuiteShowcaseOutcome {
        guard offers.contains(where: { $0.id == id && !$0.owned }) else { return .failed }
        let outcome = await plans.buy(id)
        if outcome == .bought {
            await changed(id)
            ownership = await readOwnership()
        }
        return outcome
    }

    func restore() async {
        await plans.restore()
        await changed(nil)
        ownership = await readOwnership()
    }
}

#if DEBUG
/// UI tests and App Review pictures only: a simulator has no App Store catalogue, so the test hands over the products and prices of the
/// local StoreKit file (`BLADE_LISTED_PLANS`). Nothing can be bought, and no price is written in the code.
@MainActor @Observable
final class ListedPlans: SuiteShowcaseStore {
    struct Item: Codable { var id: String, price: String, trialDays: Int? }
    let offers: [SuiteShowcaseOffer]

    init(_ items: [Item]) {
        offers = items.map { item in
            let suite = SuiteProductID.parse(item.id)
            let (name, term): (String, SuiteShowcaseOffer.Term) =
                if item.id.hasSuffix(".monthly") { ("Monthly", .monthly(trialDays: item.trialDays)) }
                else if item.id.hasSuffix(".yearly") { ("Yearly", .yearly(trialDays: item.trialDays)) }
                else { ("Lifetime", .once) }
            return SuiteShowcaseOffer(id: item.id, name: name, displayPrice: "$" + item.price, price: Decimal(string: item.price) ?? 0, term: term, bundle: suite?.tier)
        }
    }

    static func fromEnvironment() -> ListedPlans? {
        guard let text = ProcessInfo.processInfo.environment["BLADE_LISTED_PLANS"],
              let items = try? JSONDecoder().decode([Item].self, from: Data(text.utf8)) else { return nil }
        return ListedPlans(items)
    }

    var busy: Bool { false }
    var message: String? { nil }
    func load() async {}
    func buy(_ id: String) async -> SuiteShowcaseOutcome { .cancelled }
    func restore() async {}
}
#endif
#endif
