import SwiftUI
#if canImport(MillerSuite)
import MillerSuite
#endif

struct SidebarView: View {
    @Bindable var model: AppModel

    /// QA hook (debug builds only): marketing pictures never show the plans row.
    private var hidePlans: Bool {
        #if DEBUG
        ProcessInfo.processInfo.environment["BLADE_HIDE_PLANS"] == "1"
        #else
        false
        #endif
    }

    var body: some View {
        List(selection: $model.browse) {
            if !hidePlans { Section {
                Button { model.showPlans() } label: {
                    Label(model.isPro ? "Blade Pro is on" : "Unlock Blade Pro", systemImage: model.isPro ? "checkmark.seal.fill" : "lock.open")
                }
                .accessibilityIdentifier("open-plans")
            } }
            Section {
                Label("All Tools", systemImage: "square.grid.2x2").tag(Browse.all).accessibilityIdentifier("browse-all")
                Label("Favorites", systemImage: "star").tag(Browse.favorites).accessibilityIdentifier("browse-favorites")
                Label("Recent", systemImage: "clock").tag(Browse.recents).accessibilityIdentifier("browse-recents")
            }
            Section("Categories") {
                ForEach(ToolCatalog.categories) { category in
                    Label {
                        HStack {
                            Text(category.name)
                            Spacer()
                            Text("\(ToolCatalog.byCategory[category.id]?.count ?? 0)").font(.caption).foregroundStyle(.secondary)
                        }
                    } icon: {
                        Image(systemName: Self.symbol(category.id)).foregroundStyle(Color(hue: Self.hue(category) / 360, saturation: 0.55, brightness: 0.85))
                    }
                    .tag(Browse.category(category.id))
                    .accessibilityIdentifier("category-\(category.id)")
                }
            }
        }
        .navigationTitle("Blade")
        #if canImport(MillerSuite)
        .toolbar {
            if !hidePlans {
                ToolbarItem(placement: .primaryAction) {
                    SuitePlansButton(owned: model.isPro) { model.showPlans() }
                }
            }
        }
        #endif
        #if os(iOS)
        // On iPhone the sections come first and the list is one tap away; this goes straight to the list, where the search field is.
        .toolbar {
            ToolbarItem {
                Button { model.browse = .all } label: { Image(systemName: "magnifyingglass") }
                    .accessibilityLabel("Search tools").accessibilityIdentifier("open-search")
            }
        }
        #endif
        #if os(macOS)
        .navigationSplitViewColumnWidth(min: 190, ideal: 220)
        #endif
    }

    /// Category hues come from the site; the yellow ones are moved off yellow here.
    static func hue(_ c: ToolCatalog.Category) -> Double {
        switch c.id { case "generate": 310; case "time": 150; default: c.hue }
    }

    /// One system symbol per category, so the sidebar reads at a glance.
    static func symbol(_ id: String) -> String {
        switch id {
        case "text": "textformat"
        case "encode": "number"
        case "security": "lock.shield"
        case "data": "curlybraces"
        case "code": "chevron.left.forwardslash.chevron.right"
        case "web": "network"
        case "generate": "sparkles"
        case "color": "paintpalette"
        case "design": "square.on.circle"
        case "image": "photo"
        case "files": "doc.on.doc"
        case "marketing": "megaphone"
        case "audit": "checkmark.shield"
        case "media": "waveform"
        case "art": "face.smiling"
        case "calc": "function"
        case "time": "clock"
        default: "wrench"
        }
    }
}

