import SwiftUI

struct ToolListView: View {
    @Bindable var model: AppModel

    private var title: String {
        if !model.search.isEmpty { return String(localized: "Search") }
        switch model.browse ?? .all {
        case .all: return String(localized: "All Tools")
        case .favorites: return String(localized: "Favorites")
        case .recents: return String(localized: "Recent")
        case .category: return String(localized: "Tools")
        }
    }

    #if os(iOS)
    private static let placement = SearchFieldPlacement.navigationBarDrawer(displayMode: .always)
    #else
    private static let placement = SearchFieldPlacement.automatic
    #endif

    var body: some View {
        let tools = model.visibleTools
        let grouped = (model.browse ?? .all) == .all && model.search.trimmingCharacters(in: .whitespaces).isEmpty
        List(selection: $model.selectedTool) {
            if grouped {
                // 946 rows at once is slow for the system's accessibility tree on the Mac, so All Tools opens one category at a time.
                // A group's header must not be selectable: on iPhone selecting it pushed the (empty) tool page.
                ForEach(ToolCatalog.categories) { category in
                    DisclosureGroup {
                        ForEach((ToolCatalog.byCategory[category.id] ?? []).sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }) { tool in row(tool).selectionDisabled(false) }
                    } label: {
                        Text(category.name).font(.headline).accessibilityIdentifier("group-\(category.id)")
                    }
                    .selectionDisabled()
                }
            } else {
                ForEach(tools) { tool in row(tool) }
            }
        }
        .overlay {
            if tools.isEmpty && !grouped {
                if !model.search.isEmpty {
                    ContentUnavailableView.search(text: model.search)
                } else if model.browse == .favorites {
                    ContentUnavailableView("No favorites yet", systemImage: "star", description: Text("Swipe a tool, or use the star on its page."))
                } else if model.browse == .recents {
                    ContentUnavailableView("Nothing yet", systemImage: "clock", description: Text("Tools you open show up here."))
                }
            }
        }
        .navigationTitle(model.browse.flatMap { b -> String? in
            if case .category(let id) = b, model.search.isEmpty { return ToolCatalog.categories.first { $0.id == id }?.name }
            return nil
        } ?? title)
        #if os(macOS)
        .navigationSplitViewColumnWidth(min: 260, ideal: 320)
        #endif
        .searchable(text: $model.search, placement: Self.placement, prompt: "Search tools")
        .onChange(of: model.selectedTool) { _, id in if let id { model.opened(id) } }
    }
}

struct ToolRow: View {
    let tool: ToolInfo
    let locked: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack {
                Text(tool.name).font(.headline).lineLimit(1)
                if tool.pro { Text("PRO").font(.caption2.bold()).padding(.horizontal, 5).padding(.vertical, 1).background(.tint.opacity(0.18), in: Capsule()) }
                if locked { Image(systemName: "lock.fill").font(.caption).foregroundStyle(.secondary) }
            }
            Text(tool.desc).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
        }
        .padding(.vertical, 2)
    }
}

extension ToolListView {
    @ViewBuilder func row(_ tool: ToolInfo) -> some View {
        ToolRow(tool: tool, locked: model.isLocked(tool))
            .tag(tool.id)
            .accessibilityIdentifier("tool-\(tool.id)")
            .swipeActions {
                Button { model.toggleFavorite(tool.id) } label: { Label("Favorite", systemImage: "star") }.tint(.blue)
            }
    }
}
