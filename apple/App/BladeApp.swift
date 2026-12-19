import BladeKit
import SwiftUI

@main
struct BladeApp: App {
    var body: some Scene {
        WindowGroup {
            BladeRootView()
        }
        #if os(macOS)
        .defaultSize(width: 1100, height: 780)
        #endif
    }
}
