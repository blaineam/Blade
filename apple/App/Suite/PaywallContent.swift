//
//  PaywallContent.swift
//  Blade
//
//  What Blade's paywall shows. Buying stays in the app's own store.
//

#if canImport(MillerSuite)
import BladeKit
import MillerSuite
import SwiftUI

extension SuiteShowcaseStyle {
    static let blade = SuiteShowcaseStyle(always: .dark, SuiteTheme(background: ["#070C1F", "#0C1640"], surface: "#14204F", surfaceStroke: "#353F68", accent: ["#1C5CE0", "#5B45E0"],
                                  textPrimary: "#ffffff", textSecondary: "#B7C6EE", titleDesign: .standard))
}

extension SuiteShowcaseContent {
    /// Every claim here is a tool this app really has: `SuitePaywallTests.testThePaywallOnlyPromisesToolsTheAppHas` checks them.
    /// Blade was free from its first day, so there is no earlier buyer to thank.
    @MainActor static func blade() -> SuiteShowcaseContent {
        func picture(_ name: String, from: CGFloat = 520) -> AnyViewBox { AnyViewBox(PaywallPicture(narrow: "Paywall-\(name)", wide: "Paywall-\(name)-wide", from: from)) }
        return SuiteShowcaseContent(
            appName: "Blade",
            headline: String(localized: "The heavy tools,\nin your pocket"),
            subheadline: String(localized: "Convert, audit and tidy up, all on your own device."),
            hero: picture("hero"),
            sections: [
                .card(.init(title: String(localized: "Turn one file into another"),
                            detail: String(localized: "Documents, images, PDFs, archives and media."),
                            artHeight: 184, art: picture("turn-one-file-into-another"))),
                .card(.init(title: String(localized: "Check a web page"),
                            detail: String(localized: "Search, accessibility and security, each with its own report."),
                            artHeight: 206, art: picture("check-a-web-page"))),
                .pair(.init(title: String(localized: "Look inside a network"), detail: String(localized: "Tools that only a real app can run."), artHeight: 168, art: picture("look-inside-a-network", from: 300)),
                      .init(title: String(localized: "Tidy your folders"), detail: String(localized: "Find copies and rename in bulk."), artHeight: 168, art: picture("tidy-your-folders", from: 300))),
            ],
            featured: StoreProducts.plans,
            preselected: StoreProducts.yearly,
            bundlesTitle: String(localized: "Or unlock every app I make"),
            bundles: [
                .init(tier: .suite, title: String(localized: "Miller Suite"), detail: String(localized: "Blade and every utility."),
                      art: AnyViewBox(PaywallBundles.wall(.suite, own: BladeSuiteConfig.bundleID, colors: [Color(red: 0.247, green: 0.420, blue: 1.000), Color(red: 0.059, green: 0.639, blue: 0.780)]))),
                .init(tier: .ultimate, title: String(localized: "Ultimate"), detail: String(localized: "Every app and every game."),
                      art: AnyViewBox(PaywallBundles.wall(.ultimate, own: BladeSuiteConfig.bundleID, colors: [Color(red: 0.247, green: 0.420, blue: 1.000), Color(red: 0.627, green: 0.169, blue: 0.878)]))),
            ],
            freeNote: String(localized: "Free for everyone: hundreds of tools with no limits, no ads and no account."),
            supportNote: BladeCopy.supportNote,
            termsURL: URL(string: "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/")!,
            privacyURL: URL(string: "https://wemiller.com/privacy/")!)
    }
}
#endif
