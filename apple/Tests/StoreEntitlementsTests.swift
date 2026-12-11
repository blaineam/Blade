import BladeKit
import StoreKit
import StoreKitTest
import XCTest
@testable import Blade

/// The purchase check, against the local test product in `Blade.storekit` (a zero placeholder price). It runs
/// StoreKit's own test session inside the app process, so no Apple ID or sandbox account is involved.
final class StoreEntitlementsTests: XCTestCase {
    /// The session's calls block, so they run off the main thread; then wait until StoreKit serves the product.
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
            if let products = try? await Product.products(for: [ProductID.pro]), !products.isEmpty { return session }
            try await Task.sleep(for: .milliseconds(500))
        }
        XCTFail("StoreKit never served the test product")
        return session
    }

    func testProIsLockedUntilPurchasedThenUnlocked() async throws {
        _ = try await makeSession()
        let store = StoreEntitlements(onChange: {})
        let before = await store.ownedProductIDs()
        XCTAssertTrue(before.isEmpty)
        try await store.purchase(ProductID.pro)
        let after = await store.ownedProductIDs()
        XCTAssertEqual(after, [ProductID.pro])
    }

    func testPriceComesFromTheStore() async throws {
        _ = try await makeSession()
        let price = await StoreEntitlements(onChange: {}).displayPrice(ProductID.pro)
        XCTAssertNotNil(price)
        XCTAssertFalse(price?.isEmpty ?? true)
    }

    func testRefundRevokesPro() async throws {
        let session = try await makeSession()
        let store = StoreEntitlements(onChange: {})
        try await store.purchase(ProductID.pro)
        let owned = await store.ownedProductIDs()
        XCTAssertEqual(owned, [ProductID.pro])
        let found = await Task.detached {
            session.allTransactions().last(where: { $0.productIdentifier == ProductID.pro })?.identifier
        }.value
        let id = try XCTUnwrap(found)
        try await Task.detached { try session.refundTransaction(identifier: id) }.value
        var afterRefund = await store.ownedProductIDs()
        for _ in 0..<150 where !afterRefund.isEmpty {   // revocation reaches the entitlements a moment later
            try await Task.sleep(for: .milliseconds(100))
            afterRefund = await store.ownedProductIDs()
        }
        XCTAssertTrue(afterRefund.isEmpty, "a refunded purchase must lock Pro again")
    }

    func testRestoreKeepsAnExistingPurchase() async throws {
        _ = try await makeSession()
        let store = StoreEntitlements(onChange: {})
        try await store.purchase(ProductID.pro)
        try await store.restore()
        let owned = await store.ownedProductIDs()
        XCTAssertEqual(owned, [ProductID.pro])
    }

    func testTheProductIsFamilyShareable() throws {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "Blade", withExtension: "storekit"))
        let text = try String(contentsOf: url, encoding: .utf8)
        XCTAssertTrue(text.contains("\"familyShareable\" : true"))
        XCTAssertTrue(text.contains("\"NonConsumable\""))
    }
}
