import Testing
@testable import BladeKit

@Suite("Blade Pro products")
struct StoreProductsTests {
    @Test func everyPlanUnlocksTheSameFeature() {
        for id in StoreProducts.plans { #expect(StoreProducts.features(owning: [id]) == [ProductID.pro], Comment(rawValue: id)) }
    }
    @Test func nothingOwnedIsLocked() {
        #expect(StoreProducts.features(owning: []).isEmpty)
        #expect(StoreProducts.features(owning: ["com.wemiller.blade.something.else", "pro_launch"]).isEmpty, "only the three plans count, not a look-alike id")
    }
    @Test func aSuiteCoversBladeWithoutAnyPurchase() {
        #expect(StoreProducts.features(owning: [], suiteCovers: true) == [ProductID.pro])
        #expect(StoreProducts.features(owning: [StoreProducts.lifetime], suiteCovers: true) == [ProductID.pro])
    }
    @Test func theIdsMatchTheLicensingCatalogAndAreStable() {
        #expect(StoreProducts.plans == ["com.wemiller.blade.pro.monthly", "com.wemiller.blade.pro.yearly", "com.wemiller.blade.pro.lifetime"])
        #expect(StoreProducts.isPlan(StoreProducts.yearly)); #expect(!StoreProducts.isPlan("pro_launch"))
    }
}
