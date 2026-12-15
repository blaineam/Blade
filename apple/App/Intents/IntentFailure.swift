import AppIntents
import BladeKit
import Foundation

/// Errors Siri and Shortcuts can show to the person. Every case has its own message (a plain error would say only "the operation failed").
enum IntentFailure: Error, CustomLocalizedStringResourceConvertible {
    case needsPro(String)
    case needsFile(String)
    case badOptions(String)
    case unknownOption(String, [String])
    case failed(String)

    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .needsPro(let name): "\(name) is part of Blade Pro. Open Blade to unlock it."
        case .needsFile(let name): "\(name) needs a file, so it cannot run from here."
        case .badOptions(let name): "Options for \(name) go one per line, like name=value."
        case .unknownOption(let key, let valid): "\(name(key)) is not an option of this tool. Options: \(valid.isEmpty ? "none" : valid.joined(separator: ", "))."
        case .failed(let text): "\(text)"
        }
    }

    private func name(_ key: String) -> String { key }

    /// Maps what the tool runners throw into something to say aloud.
    static func from(_ error: any Error) -> IntentFailure {
        if let e = error as? IntentFailure { return e }
        if let e = error as? ToolRefusal { return .failed(e.message) }
        if let e = error as? BridgeError { return .failed(e.message) }
        return .failed(error.localizedDescription)
    }
}
