import Foundation

/// The App Store products behind Blade Pro, and how they map onto the one feature the page asks about (`pro_launch`).
/// Three plans unlock the same thing: a monthly and a yearly subscription (one group) and a lifetime purchase.
/// A Miller Suite or Ultimate subscription covers Blade too; that is decided by the Suite layer and passed in.
public enum StoreProducts {
    public static let monthly = "com.wemiller.blade.pro.monthly"
    public static let yearly = "com.wemiller.blade.pro.yearly"
    public static let lifetime = "com.wemiller.blade.pro.lifetime"
    /// In the order the paywall lists them.
    public static let plans = [monthly, yearly, lifetime]

    public static func isPlan(_ id: String) -> Bool { plans.contains(id) }

    /// The feature ids the page sees, given the store products currently owned (active, not revoked) and whether a Suite covers Blade.
    public static func features(owning products: Set<String>, suiteCovers: Bool = false) -> Set<String> {
        (suiteCovers || !products.isDisjoint(with: plans)) ? [ProductID.pro] : []
    }
}
