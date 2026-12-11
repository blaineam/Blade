import BladeKit
import SwiftUI

@main
struct BladeApp: App {
    var body: some Scene {
        WindowGroup {
            BladeRootView()
                #if os(macOS)
                .frame(minWidth: 480, minHeight: 520)
                #endif
        }
        #if os(macOS)
        .defaultSize(width: 1100, height: 780)
        .commands { BladeCommands() }
        #endif
    }
}

#if os(macOS)
/// Back, forward, reload and Home live in a menu so the keyboard works the way it does in a browser.
struct BladeCommands: Commands {
    var body: some Commands {
        CommandGroup(after: .toolbar) {
            Button("Home") { WebCommands.send(.home) }.keyboardShortcut("h", modifiers: [.command, .shift])
            Button("Back") { WebCommands.send(.back) }.keyboardShortcut("[", modifiers: .command)
            Button("Forward") { WebCommands.send(.forward) }.keyboardShortcut("]", modifiers: .command)
            Button("Reload") { WebCommands.send(.reload) }.keyboardShortcut("r", modifiers: .command)
        }
    }
}
#endif
