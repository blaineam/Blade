import SwiftUI

/// Three columns on iPad and Mac (sections, tools, the tool), a stack on iPhone. Everything here is SwiftUI; the tools' logic runs in
/// the engine behind it.
struct BladeRootView: View {
    @State private var model = AppModel()

    var body: some View {
        @Bindable var model = model
        NavigationSplitView {
            SidebarView(model: model)
        } content: {
            ToolListView(model: model)
        } detail: {
            if let id = model.selectedTool, let tool = ToolCatalog.tool(id) {
                ToolView(model: model, tool: tool).id(id)
            } else {
                ContentUnavailableView("Choose a tool", systemImage: "wrench.and.screwdriver", description: Text("Pick one from the list, or search for what you need."))
            }
        }
        .accessibilityIdentifier("blade-root")
        .plansOffer()
        .sheet(isPresented: Binding(get: { model.paywall.isPresented }, set: { if !$0 { model.paywall.dismissed() } })) {
            #if canImport(MillerSuite)
            BladeSuitePaywall(store: model.store) { model.paywall.dismissed() }
            #else
            PaywallView(store: model.store) { model.paywall.dismissed() }
            #endif
        }
        #if os(macOS)
        .frame(minWidth: 760, minHeight: 520)
        #endif
    }
}
