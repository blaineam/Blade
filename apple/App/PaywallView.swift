import BladeKit
import StoreKit
import SwiftUI

/// Shows the Blade Pro plans sheet when the page asks to unlock, and waits until it is closed. The page then asks the store what is owned.
@MainActor
@Observable
final class PaywallModel {
    var isPresented = false
    private var waiting: [CheckedContinuation<Void, Never>] = []

    func present() async {
        await withCheckedContinuation { cont in
            waiting.append(cont)
            isPresented = true
        }
    }

    /// Called by the sheet when it goes away, however it went (bought, restored, closed, swiped down).
    func dismissed() {
        isPresented = false
        let all = waiting; waiting = []
        for c in all { c.resume() }
    }
}

enum BladeCopy {
    /// The optional-support note that goes with every offer, in the app's nine languages.
    static var supportNote: String {
        String(localized: "Paid features are completely optional. This is one of more than 24 apps that one person makes as a hobby project, not as a full-time job. Your support funds new features and the fixes each new device and software update requires. If you find it useful, it is appreciated, and the app keeps working either way.")
    }
}

/// The plans of the open-source build, which sells only Blade's own; the Suite build shows `BladePlansView` instead.
/// The three plans, their prices straight from the store, the subscription terms Apple requires, and Restore.
struct PaywallView: View {
    let store: StoreEntitlements
    let close: () -> Void
    @State private var products: [Product] = []
    @State private var loading = true
    @State private var busy = false
    @State private var message: LocalizedStringKey?
    @State private var owned = false

    private static let termsURL = URL(string: "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/")!
    private static let privacyURL = URL(string: "https://wemiller.com/privacy/")!

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("Blade Pro").font(.largeTitle.bold())
                Text("Blade Pro unlocks the native tools and the heavy conversion tools: site and SEO audits, document, image, PDF, archive and media conversion, the network tools only an app can run, and tools that work on your folders. The tools that also exist on the website stay free there.")
                if owned {
                    Label("Blade Pro is unlocked.", systemImage: "checkmark.seal.fill").font(.headline).foregroundStyle(.green)
                } else if loading {
                    ProgressView()
                } else if products.isEmpty {
                    Text("This purchase is not available right now.").foregroundStyle(.secondary)
                } else {
                    ForEach(products, id: \.id) { product in row(product) }
                }
                if let message { Text(message).font(.callout).foregroundStyle(.secondary).accessibilityIdentifier("paywall-message") }
                HStack {
                    Button("Restore Purchases") { Task { await restore() } }.disabled(busy)
                    Spacer()
                    Button("Close", action: close).accessibilityIdentifier("paywall-close")
                }
                Text("Subscriptions renew automatically until cancelled. Payment is charged to your Apple Account when you confirm, and you can manage or cancel in your account settings at any time. The yearly plan starts with a free trial; cancel before it ends and you are not charged.")
                    .font(.footnote).foregroundStyle(.secondary)
                HStack(spacing: 16) {
                    Link("Terms of Use", destination: Self.termsURL)
                    Link("Privacy Policy", destination: Self.privacyURL)
                }.font(.footnote)
                Text(BladeCopy.supportNote)
                    .font(.footnote).foregroundStyle(.secondary)
            }
            .padding(24)
            .frame(maxWidth: 560)
            .frame(maxWidth: .infinity)
        }
        #if os(macOS)
        .frame(minWidth: 460, minHeight: 560)
        #endif
        .task { await load() }
    }

    @ViewBuilder private func row(_ product: Product) -> some View {
        Button {
            Task { await buy(product) }
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title(product)).font(.headline)
                    Text(detail(product)).font(.subheadline).foregroundStyle(.secondary)
                }
                Spacer()
            }
            .padding(12)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .background(RoundedRectangle(cornerRadius: 12).strokeBorder(.secondary.opacity(0.4)))
        .disabled(busy)
        .accessibilityIdentifier("plan-\(product.id)")
    }

    private func title(_ product: Product) -> LocalizedStringKey {
        switch product.id {
        case StoreProducts.monthly: "Monthly"
        case StoreProducts.yearly: "Yearly"
        default: "Lifetime"
        }
    }

    private func detail(_ product: Product) -> LocalizedStringKey {
        switch product.id {
        case StoreProducts.monthly: "\(product.displayPrice) per month"
        case StoreProducts.yearly: product.subscription?.introductoryOffer != nil
            ? "Free for 7 days, then \(product.displayPrice) per year" : "\(product.displayPrice) per year"
        default: "\(product.displayPrice) once, yours for good"
        }
    }

    private func load() async {
        owned = await store.ownedProductIDs().contains(ProductID.pro)
        let found = (try? await Product.products(for: StoreProducts.plans)) ?? []
        products = StoreProducts.plans.compactMap { id in found.first { $0.id == id } }
        loading = false
    }

    private func buy(_ product: Product) async {
        busy = true; defer { busy = false }
        do {
            switch try await store.buy(product) {
            case .purchased: close()
            case .pending: message = "Your purchase is waiting for approval."
            case .cancelled: message = nil
            }
        } catch { message = "The purchase did not complete." }
    }

    private func restore() async {
        busy = true; defer { busy = false }
        do {
            try await store.restore()
            if await store.ownedProductIDs().contains(ProductID.pro) { close() } else { message = "There is no earlier purchase to restore." }
        } catch { message = "There is no earlier purchase to restore." }
    }
}
