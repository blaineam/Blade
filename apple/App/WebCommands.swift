import Foundation

enum WebCommand: Sendable { case home, back, forward, reload }

/// Menu commands reach the active web view through a notification, so the commands need no reference to it.
enum WebCommands {
    static let name = Notification.Name("com.wemiller.blade.web-command")

    static func send(_ command: WebCommand) {
        NotificationCenter.default.post(name: name, object: nil, userInfo: ["command": command])
    }
}
