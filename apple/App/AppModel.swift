import BladeKit
import Foundation
import SwiftUI
#if os(iOS)
import UIKit
#endif

/// What the sidebar shows in the list column.
enum Browse: Hashable {
    case all, favorites, recents
    case category(String)
}

/// The app's state: what is owned, the plans sheet, favourites and recents. Tools run in the engine (the shared JavaScript tools in a
/// view nobody sees); everything the person looks at and touches is native.
@MainActor
@Observable
final class AppModel {
    let paywall: PaywallModel
    let store: StoreEntitlements
    let engine: HeadlessEngine
    private(set) var isPro = false
    private(set) var favorites: [String]
    private(set) var recents: [String]
    /// On iPhone the app opens on the sections; the wider layouts open on all tools.
    var browse: Browse? = {
        #if os(iOS)
        UIDevice.current.userInterfaceIdiom == .phone ? nil : .all
        #else
        .all
        #endif
    }()
    var selectedTool: String?
    var search = ""

    @ObservationIgnored private let defaults = UserDefaults.standard

    private final class Ref: @unchecked Sendable { weak var model: AppModel? }

    init() {
        let pw = PaywallModel()
        let ref = Ref()
        paywall = pw
        #if canImport(MillerSuite)
        store = StoreEntitlements(onChange: { Task { @MainActor in ref.model?.entitlementsChanged() } }, presentPaywall: { await pw.present() },
                                  suiteCovers: { await BladeSuite.shared.covers() })
        #else
        store = StoreEntitlements(onChange: { Task { @MainActor in ref.model?.entitlementsChanged() } }, presentPaywall: { await pw.present() })
        #endif
        engine = HeadlessEngine(store: store)
        favorites = UserDefaults.standard.stringArray(forKey: "favorites") ?? []
        recents = UserDefaults.standard.stringArray(forKey: "recents") ?? []
        ref.model = self
        #if DEBUG
        // Test runs open straight onto a tool or a category.
        if let id = UserDefaults.standard.string(forKey: "BladeStartTool") { selectedTool = id }
        if let id = UserDefaults.standard.string(forKey: "BladeStartCategory") { browse = .category(id) }
        #endif
        #if DEBUG
        // App Review pictures: the plans screen, opened on one purchase (the Suite build reads which).
        if UserDefaults.standard.string(forKey: "BladePlansFocus") != nil { Task { try? await Task.sleep(for: .milliseconds(500)); await pw.present() } }
        #endif
        #if DEBUG && os(iOS)
        EngineAudit.start(engine: engine)
        #endif
        #if canImport(MillerSuite)
        PlansOffer.store = store
        BladeSuite.shared.start { ref.model?.entitlementsChanged() }
        #endif
        Task {
            await store.start()
            await refreshPro()
        }
    }

    func refreshPro() async {
        let now = await store.ownedProductIDs().contains(ProductID.pro)
        if now != isPro { isPro = now; engine.reload() }
    }

    func entitlementsChanged() { Task { await refreshPro() } }

    /// The tool is locked here until Blade Pro is on. The engine enforces the same rule.
    func isLocked(_ tool: ToolInfo) -> Bool { tool.pro && !isPro }

    func showPlans() { PlansOffer.plansOpened(); Task { await paywall.present(); await refreshPro() } }

    func isFavorite(_ id: String) -> Bool { favorites.contains(id) }
    func toggleFavorite(_ id: String) {
        if let i = favorites.firstIndex(of: id) { favorites.remove(at: i) } else { favorites.insert(id, at: 0) }
        defaults.set(favorites, forKey: "favorites")
    }
    func opened(_ id: String) {
        recents.removeAll { $0 == id }
        recents.insert(id, at: 0)
        if recents.count > 30 { recents.removeLast(recents.count - 30) }
        defaults.set(recents, forKey: "recents")
    }

    /// The tools for the list column: search first, else the chosen section.
    var visibleTools: [ToolInfo] {
        let text = search.trimmingCharacters(in: .whitespaces)
        if !text.isEmpty { return ToolCatalog.search(text, limit: 60, in: ToolCatalog.all) }
        switch browse ?? .all {
        case .all: return ToolCatalog.all
        case .favorites: return favorites.compactMap(ToolCatalog.tool)
        case .recents: return recents.compactMap(ToolCatalog.tool)
        case .category(let id): return (ToolCatalog.byCategory[id] ?? []).sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        }
    }
}
