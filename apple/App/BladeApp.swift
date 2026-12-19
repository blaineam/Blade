import BladeKit
import SwiftUI

@main
struct BladeApp: App {
    var body: some Scene {
        WindowGroup {
            BladeRootView()
        }
        #if os(macOS)
        #if DEBUG
        .defaultSize(width: 1440, height: 900)   // debug builds only: the store screenshots are 2880x1800 window pictures
        #else
        .defaultSize(width: 1100, height: 780)
        #endif
        #endif
    }
}
