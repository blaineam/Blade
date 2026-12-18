import SwiftUI

/// One full-bleed web view. The site draws its own chrome and handles the safe areas through
/// `env(safe-area-inset-*)`, so nothing from SwiftUI sits on top of it.
struct BladeRootView: View {
    @State private var model = WebModel()

    var body: some View {
        BladeWebView(model: model)
            .ignoresSafeArea()
            .navigationTitle(model.title)
            .background(Color(red: 0x0b / 255, green: 0x0e / 255, blue: 0x14 / 255).ignoresSafeArea())
            .sheet(isPresented: Binding(get: { model.paywall.isPresented }, set: { if !$0 { model.paywall.dismissed() } })) {
                #if canImport(MillerSuite)
                BladeSuitePaywall(store: model.store) { model.paywall.dismissed() }
                #else
                PaywallView(store: model.store) { model.paywall.dismissed() }
                #endif
            }
    }
}
