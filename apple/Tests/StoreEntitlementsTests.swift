import BladeKit
import StoreKit
import StoreKitTest
import XCTest
@testable import Blade

/// The purchase checks, against the local test products in `Blade.storekit` (monthly and yearly subscriptions in one group, and a
/// lifetime purchase). They run StoreKit's own test session inside the app process, so no Apple ID or sandbox account is involved.
final class StoreEntitlementsTests: XCTestCase {
    /// The session's calls block, so they run off the main thread; then wait until StoreKit serves the products.
    private func makeSession() async throws -> SKTestSession {
        let session = try SKTestSession(configurationFileNamed: "Blade")
        await Task.detached {
            session.resetToDefaultState()
            session.clearTransactions()
            session.disableDialogs = true
            session.askToBuyEnabled = false
            session.locale = Locale(identifier: "en_US")
        }.value
        for _ in 0..<40 {
            if let products = try? await Product.products(for: StoreProducts.plans), products.count == 3 { return session }
            try await Task.sleep(for: .milliseconds(500))
        }
        XCTFail("StoreKit never served the test products")
        return session
    }

    func testProIsLockedUntilAnyPlanIsBought() async throws {
        for plan in StoreProducts.plans {
            _ = try await makeSession()
            let store = StoreEntitlements(onChange: {})
            let before = await store.ownedProductIDs()
            XCTAssertTrue(before.isEmpty, plan)
            let outcome = try await store.buy(plan)
            XCTAssertEqual(outcome, .purchased, plan)
            let after = await store.ownedProductIDs()
            XCTAssertEqual(after, [ProductID.pro], "\(plan) must unlock Pro")
        }
    }

    func testThePlansComeFromTheStoreWithTheRightShape() async throws {
        _ = try await makeSession()
        let products = try await Product.products(for: StoreProducts.plans)
        let byID = Dictionary(uniqueKeysWithValues: products.map { ($0.id, $0) })
        XCTAssertEqual(byID[StoreProducts.monthly]?.subscription?.subscriptionPeriod.unit, .month)
        XCTAssertEqual(byID[StoreProducts.yearly]?.subscription?.subscriptionPeriod.unit, .year)
        let trial = try XCTUnwrap(byID[StoreProducts.yearly]?.subscription?.introductoryOffer)
        XCTAssertEqual(trial.paymentMode, .freeTrial)
        XCTAssertEqual(trial.period.unit, .week); XCTAssertEqual(trial.period.value, 1)
        XCTAssertNil(byID[StoreProducts.monthly]?.subscription?.introductoryOffer, "only the yearly plan has a trial")
        XCTAssertEqual(byID[StoreProducts.lifetime]?.type, .nonConsumable)
        XCTAssertEqual(byID[StoreProducts.lifetime]?.isFamilyShareable, true)
        XCTAssertEqual(byID[StoreProducts.monthly]?.price, 2.99); XCTAssertEqual(byID[StoreProducts.yearly]?.price, 9.99); XCTAssertEqual(byID[StoreProducts.lifetime]?.price, 24.99)
    }

    func testTheButtonShowsNoSinglePriceBecauseThereAreThreePlans() async throws {
        let price = await StoreEntitlements(onChange: {}).displayPrice(ProductID.pro)
        XCTAssertNil(price)
    }

    func testTheBridgePurchaseShowsThePlansSheetAndWaitsForIt() async throws {
        _ = try await makeSession()
        let shown = Box()
        let store = StoreEntitlements(onChange: {}, presentPaywall: { await shown.mark() })
        try await store.purchase(ProductID.pro)
        let count = await shown.count
        XCTAssertEqual(count, 1, "asking to unlock presents the plans sheet once and returns when it is closed")
    }

    func testRefundRevokesPro() async throws {
        let session = try await makeSession()
        let store = StoreEntitlements(onChange: {})
        _ = try await store.buy(StoreProducts.lifetime)
        let owned = await store.ownedProductIDs()
        XCTAssertEqual(owned, [ProductID.pro])
        // The test store lists a purchase a moment after it is made.
        var found: UInt?
        for _ in 0..<50 where found == nil {
            found = await Task.detached { session.allTransactions().last(where: { $0.productIdentifier == StoreProducts.lifetime })?.identifier }.value
            if found == nil { try await Task.sleep(for: .milliseconds(100)) }
        }
        let id = try XCTUnwrap(found, "the purchase never showed in the test store")
        try await Task.detached { try session.refundTransaction(identifier: id) }.value
        var afterRefund = await store.ownedProductIDs()
        for _ in 0..<150 where !afterRefund.isEmpty {   // revocation reaches the entitlements a moment later
            try await Task.sleep(for: .milliseconds(100))
            afterRefund = await store.ownedProductIDs()
        }
        XCTAssertTrue(afterRefund.isEmpty, "a refunded purchase must lock Pro again")
    }

    func testAnExpiredSubscriptionLocksProAgain() async throws {
        let session = try await makeSession()
        let store = StoreEntitlements(onChange: {})
        _ = try await store.buy(StoreProducts.monthly)
        let owned = await store.ownedProductIDs()
        XCTAssertEqual(owned, [ProductID.pro])
        try await Task.detached { try session.expireSubscription(productIdentifier: StoreProducts.monthly) }.value
        var after = await store.ownedProductIDs()
        for _ in 0..<150 where !after.isEmpty {
            try await Task.sleep(for: .milliseconds(100))
            after = await store.ownedProductIDs()
        }
        XCTAssertTrue(after.isEmpty, "an ended subscription must lock Pro again")
    }

    func testAPlanInItsBillingGracePeriodKeepsProOn() async throws {
        let session = try await makeSession()
        await Task.detached {
            session.timeRate = .monthlyRenewalEveryThirtySeconds
            session.billingGracePeriodIsEnabled = true
            session.shouldEnterBillingRetryOnRenewal = true
        }.value
        let store = StoreEntitlements(onChange: {})
        _ = try await store.buy(StoreProducts.monthly)
        // The renewal fails and the App Store reports the grace period, for a few seconds at this clock rate. The local test store does
        // so while the latest transaction's date is still ahead, so the reported state is what is waited for, and what is owned is read
        // right then.
        let products = try await Product.products(for: [StoreProducts.monthly])
        let subscription = try XCTUnwrap(products.first?.subscription)
        var owned: Set<String>?
        for _ in 0..<900 where owned == nil {
            if ((try? await subscription.status) ?? []).contains(where: { $0.state == .inGracePeriod }) {
                owned = await store.ownedProductIDs()
            } else { try await Task.sleep(for: .milliseconds(100)) }
        }
        XCTAssertNotNil(owned, "the test store never entered the grace period")
        XCTAssertEqual(owned, [ProductID.pro], "a plan the App Store still counts as paid must keep Pro on")
    }

    func testRestoreKeepsAnExistingPurchase() async throws {
        _ = try await makeSession()
        let store = StoreEntitlements(onChange: {})
        _ = try await store.buy(StoreProducts.yearly)
        try await store.restore()
        let owned = await store.ownedProductIDs()
        XCTAssertEqual(owned, [ProductID.pro])
    }

    func testASuiteSubscriptionUnlocksProWithoutAPurchase() async throws {
        _ = try await makeSession()
        let covered = StoreEntitlements(onChange: {}, suiteCovers: { true })
        let owned = await covered.ownedProductIDs()
        XCTAssertEqual(owned, [ProductID.pro])
        let plain = StoreEntitlements(onChange: {})
        let none = await plain.ownedProductIDs()
        XCTAssertTrue(none.isEmpty)
    }

    func testThePurchasesAreStoredCorrectlyInTheStoreKitFile() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "Blade", withExtension: "storekit"))
        let root = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let lifetime = try XCTUnwrap((root["products"] as? [[String: Any]])?.first { $0["productID"] as? String == StoreProducts.lifetime })
        XCTAssertEqual(lifetime["type"] as? String, "NonConsumable")
        XCTAssertEqual(lifetime["familyShareable"] as? Bool, true)
        let groups = try XCTUnwrap(root["subscriptionGroups"] as? [[String: Any]])
        let subs = groups.flatMap { ($0["subscriptions"] as? [[String: Any]]) ?? [] }.compactMap { $0["productID"] as? String }
        XCTAssertEqual(Set(subs), [StoreProducts.monthly, StoreProducts.yearly])
    }

    @MainActor func testThePaywallModelResumesEveryWaiterWhenTheSheetCloses() async {
        let model = PaywallModel()
        async let first: Void = model.present()
        try? await Task.sleep(for: .milliseconds(50))
        XCTAssertTrue(model.isPresented)
        model.dismissed()
        await first
        XCTAssertFalse(model.isPresented)
    }
}

private actor Box {
    var count = 0
    func mark() { count += 1 }
}
