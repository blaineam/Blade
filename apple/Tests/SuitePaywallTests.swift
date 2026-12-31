#if canImport(MillerSuite)
import BladeKit
import MillerSuite
import Observation
import XCTest
@testable import Blade

/// The plans screen of the Suite build and what it is wired to. Runs only in the Suite project (Tools/gen-suite-project.sh).
@MainActor
final class SuitePaywallTests: XCTestCase {
    private static let suiteYearly = "com.wemiller.blade.suite.suite.yearly", suiteMonthly = "com.wemiller.blade.suite.suite.monthly"
    private static let ultimateYearly = "com.wemiller.blade.suite.ultimate.yearly", ultimateMonthly = "com.wemiller.blade.suite.ultimate.monthly"
    private static let ultimateLifetime = "com.wemiller.blade.suite.ultimate.lifetime"
    static let everything = StoreProducts.plans + [suiteMonthly, suiteYearly, ultimateMonthly, ultimateYearly, ultimateLifetime]

    /// Stands in for the shared purchase model: sells the listed products and remembers what was asked of it.
    @MainActor @Observable
    final class FakePlans: SuiteShowcaseStore {
        var offers: [SuiteShowcaseOffer] = []
        var busy = false
        var message: String?
        var answer = SuiteShowcaseOutcome.bought
        private(set) var bought: [String] = []
        private(set) var restores = 0
        func load() async {
            offers = SuitePaywallTests.everything.map { id in
                let term: SuiteShowcaseOffer.Term = id.hasSuffix("monthly") ? .monthly(trialDays: nil) : id.hasSuffix("yearly") ? .yearly(trialDays: nil) : .once
                return SuiteShowcaseOffer(id: id, name: id, displayPrice: "$1", price: 1, term: term, bundle: SuiteProductID.parse(id)?.tier)
            }
        }
        func buy(_ id: String) async -> SuiteShowcaseOutcome { bought.append(id); return answer }
        func restore() async { restores += 1 }
    }

    @MainActor final class Record { var products: Set<String> = []; var told: [String?] = [] }

    private func makeStore(_ record: Record, _ plans: FakePlans = FakePlans()) -> (BladeShowcaseStore, FakePlans) {
        (BladeShowcaseStore(plans: plans, ownership: { BladeOwnership(products: record.products) }, changed: { record.told.append($0) }), plans)
    }

    private func forSale(_ store: BladeShowcaseStore) -> Set<String> { Set(store.offers.filter { !$0.owned }.map(\.id)) }

    // MARK: What is on the screen

    func testEveryPurchaseIsOnTheScreen() async {
        XCTAssertEqual(StoreProducts.plans + BladeSuiteConfig.productIDs, Self.everything)
        let content = SuiteShowcaseContent.blade()
        XCTAssertEqual(content.featured, StoreProducts.plans, "Blade's own plans are the three tiles")
        XCTAssertEqual(content.preselected, StoreProducts.yearly)
        XCTAssertEqual(content.bundles.map(\.tier), [.suite, .ultimate])
        let (store, _) = makeStore(Record())
        await store.load()
        XCTAssertEqual(forSale(store), Set(Self.everything))
        var choice = SuiteShowcaseSelection()
        choice.settle(offers: store.offers, featured: content.featured, preselected: content.preselected, focus: nil)
        XCTAssertEqual(choice.selected, StoreProducts.yearly)
        XCTAssertEqual(choice.tiles(offers: store.offers, featured: content.featured, preselected: content.preselected).map(\.id), StoreProducts.plans)
        choice.show(bundle: .suite, offers: store.offers)
        XCTAssertEqual(choice.tiles(offers: store.offers, featured: content.featured, preselected: content.preselected).map(\.id), [Self.suiteMonthly, Self.suiteYearly])
        choice.show(bundle: .ultimate, offers: store.offers)
        XCTAssertEqual(choice.tiles(offers: store.offers, featured: content.featured, preselected: content.preselected).map(\.id),
                       [Self.ultimateMonthly, Self.ultimateYearly, Self.ultimateLifetime])
        for id in Self.everything {   // an App Review picture opens on any one of them
            var opened = SuiteShowcaseSelection()
            opened.settle(offers: store.offers, featured: content.featured, preselected: content.preselected, focus: id)
            XCTAssertEqual(opened.selected, id)
        }
    }

    func testTheScreenCarriesTheSupportNoteAndTheRightColors() {
        let content = SuiteShowcaseContent.blade()
        XCTAssertEqual(content.supportNote, BladeCopy.supportNote)
        XCTAssertTrue(BladeCopy.supportNote.hasSuffix("the app keeps working either way.") || Locale.current.language.languageCode != .english)
        XCTAssertEqual(SuiteShowcaseStyle.blade.dark.forbiddenColors, [])
        XCTAssertEqual(SuiteShowcaseStyle.blade.light, SuiteShowcaseStyle.blade.dark, "Blade's plans look the same in light and dark")
    }

    /// Each card names tools. They must exist in this app, and be the paid ones; everything else stays free.
    func testThePaywallOnlyPromisesToolsTheAppHas() throws {
        try XCTSkipIf(ToolCatalog.all.isEmpty, "the bundled site was not built")
        let promised = ["docx-to-html", "heic-to-jpg", "video-converter", "pdf-merge", "extract-archive",   // Turn one file into another
                        "seo-audit", "accessibility-scan", "security-headers-check",                        // Check a web page
                        "native-dns-lookup", "native-port-check", "native-lan-scan",                        // Look inside a network
                        "native-duplicates", "native-bulk-rename"]                                          // Tidy your folders
        for id in promised { XCTAssertEqual(ToolCatalog.tool(id)?.pro, true, id) }
        XCTAssertGreaterThan(ToolCatalog.all.filter { !$0.pro }.count, 800, "Free for everyone: hundreds of tools")
        XCTAssertEqual(ToolCatalog.all.filter(\.pro).count, 108, "what is paid did not change with the new screen")
    }

    // MARK: Buying

    func testBuyingTellsTheAppAndTakesThePlanOffSale() async {
        let record = Record(), (store, plans) = makeStore(record)
        await store.load()
        record.products = [StoreProducts.lifetime]
        let outcome = await store.buy(StoreProducts.lifetime)
        XCTAssertEqual(outcome, .bought)
        XCTAssertEqual(plans.bought, [StoreProducts.lifetime])
        XCTAssertEqual(record.told, [StoreProducts.lifetime])
        XCTAssertTrue(forSale(store).isDisjoint(with: StoreProducts.plans))
        let again = await store.buy(StoreProducts.lifetime)
        XCTAssertEqual(again, .failed, "nobody pays twice for the same thing")
        XCTAssertEqual(plans.bought.count, 1)
    }

    func testACancelledOrFailedPurchaseChangesNothing() async {
        let record = Record(), (store, plans) = makeStore(record)
        await store.load()
        for answer in [SuiteShowcaseOutcome.cancelled, .pending, .failed] {
            plans.answer = answer
            let outcome = await store.buy(StoreProducts.yearly)
            XCTAssertEqual(outcome, answer)
        }
        XCTAssertTrue(record.told.isEmpty)
        XCTAssertEqual(forSale(store), Set(Self.everything))
        let unknown = await store.buy("com.example.other")
        XCTAssertEqual(unknown, .failed)
    }

    func testRestoreReadsAgainWhatIsOwned() async {
        let record = Record(), (store, plans) = makeStore(record)
        await store.load()
        record.products = ["com.example.other.suite.suite.yearly"]   // bought in another of the owner's apps
        await store.restore()
        XCTAssertEqual(plans.restores, 1)
        XCTAssertEqual(record.told, [nil])
        XCTAssertEqual(forSale(store), [Self.ultimateMonthly, Self.ultimateYearly, Self.ultimateLifetime])
    }

    /// The report of a purchase unlocks the app at once, also from the automatic offer.
    func testAPurchaseOnTheScreenIsReportedToTheApp() async {
        let told = Told()
        let entitlements = StoreEntitlements(onChange: { told.count += 1 })
        await entitlements.purchasedElsewhere(nil)
        XCTAssertEqual(told.count, 1, "told by the time the purchase is reported")
    }

    /// Written and read one after the other, never at the same time.
    private final class Told: @unchecked Sendable { var count = 0 }

    // MARK: Nobody is sold what they have

    func testWhatIsForSaleForEachOwner() async {
        let own = Set(StoreProducts.plans), suite: Set = [Self.suiteMonthly, Self.suiteYearly]
        let ultimate: Set = [Self.ultimateMonthly, Self.ultimateYearly, Self.ultimateLifetime]
        let cases: [(name: String, owned: Set<String>, sold: Set<String>)] = [
            ("nothing", [], own.union(suite).union(ultimate)),
            ("Blade monthly", [StoreProducts.monthly], suite.union(ultimate).union([StoreProducts.yearly, StoreProducts.lifetime])),
            ("Blade yearly", [StoreProducts.yearly], suite.union(ultimate).union([StoreProducts.lifetime])),
            ("Blade lifetime", [StoreProducts.lifetime], suite.union(ultimate)),
            ("Miller Suite", [Self.suiteYearly], ultimate),
            ("Miller Suite from another app", ["com.example.other.suite.suite.monthly"], ultimate),
            ("Player Won, which does not cover Blade", ["com.example.game.suite.playerwon.yearly"], own.union(suite).union(ultimate)),
            ("Ultimate", [Self.ultimateMonthly], []),
            ("Ultimate Lifetime", ["com.example.other.suite.ultimate.lifetime"], []),
        ]
        for c in cases {
            let record = Record(); record.products = c.owned
            let (store, _) = makeStore(record)
            await store.load()
            XCTAssertEqual(forSale(store), c.sold, c.name)
        }
    }

    func testAOneTimePurchaseSaysThatARunningSubscriptionGoesOn() async {
        let record = Record(); record.products = [StoreProducts.monthly]
        let (store, _) = makeStore(record)
        await store.load()
        for offer in store.offers { XCTAssertEqual(offer.terms != nil, offer.term == .once, offer.id) }
        record.products = []
        await store.load()
        XCTAssertTrue(store.offers.allSatisfy { $0.terms == nil })
    }

    // MARK: Sharing with the owner's other apps

    func testTheBuildSharesPlansTheStandardWay() {
        XCTAssertEqual(SuiteSharing.keychainGroup, "com.blainemiller.suite")
        XCTAssertEqual(SuiteSharing.legacyKeychainGroup, "com.blainemiller.suite.entitlement")
        XCTAssertEqual(SuiteSharing.cloudContainer, "iCloud.com.blainemiller.suite")
        // Goes with the iCloud entitlement in project.suite.yml, or the package leaves iCloud off.
        XCTAssertEqual(Bundle.main.object(forInfoDictionaryKey: SuiteSharing.cloudInfoKey) as? Bool, true)
        XCTAssertNotNil(BladeSuiteConfig.makeAccess(), "Apple's root certificate is not in the app")
        XCTAssertEqual(BladeSuiteConfig.catalog.family(of: BladeSuiteConfig.bundleID), .utility, "the registry must list Blade as a utility")
        XCTAssertTrue(PaywallBundles.ids(.suite).contains(BladeSuiteConfig.bundleID))
        XCTAssertGreaterThan(PaywallBundles.ids(.ultimate).count, PaywallBundles.ids(.suite).count)
    }

    func testTestFlightAndAppReviewPurchasesCount() {
        XCTAssertEqual(SuiteEnvironment.accepted(isDebug: false, receiptFileName: "sandboxReceipt"), [.production, .sandbox])
        XCTAssertEqual(SuiteEnvironment.accepted(isDebug: false, receiptFileName: "receipt"), [.production])
        // A Mac's TestFlight receipt has another name; the verified install covers it.
        XCTAssertEqual(SuiteEnvironment.accepted(isDebug: false, receiptFileName: "receipt", install: .sandbox), [.production, .sandbox])
    }

    /// The local StoreKit file, which the App Review pictures take their prices from, holds every purchase.
    func testTheLocalStoreHasEveryPurchase() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "Blade.suite", withExtension: "storekit"))
        let root = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let once = (root["products"] as? [[String: Any]] ?? [])
        let plans = (root["subscriptionGroups"] as? [[String: Any]] ?? []).flatMap { $0["subscriptions"] as? [[String: Any]] ?? [] }
        XCTAssertEqual(Set((once + plans).compactMap { $0["productID"] as? String }), Set(Self.everything))
        XCTAssertTrue(once.allSatisfy { $0["type"] as? String == "NonConsumable" })
    }
}
#else
import XCTest

final class OpenSourceBuildTests: XCTestCase {
    /// The open-source build has no iCloud entitlement, and asking for iCloud without it crashes an app at launch.
    func testTheOpenSourceBuildAsksForNothingShared() {
        XCTAssertNil(Bundle.main.object(forInfoDictionaryKey: "MillerSuiteCloudKit"))
        XCTAssertNil(Bundle.main.object(forInfoDictionaryKey: "MillerSuiteIdentifier"))
    }
}
#endif
