import BladeKit
import Foundation

#if os(macOS)
import AppKit

/// The system folder picker for the folder tools. The person chooses; the app never browses on its own.
enum FolderPicker {
    @MainActor static func pick() async throws -> URL {
        let panel = NSOpenPanel()
        panel.canChooseFiles = false; panel.canChooseDirectories = true; panel.allowsMultipleSelection = false
        panel.prompt = String(localized: "Choose Folder")
        panel.message = String(localized: "Choose the folder this tool should look at.")
        guard panel.runModal() == .OK, let url = panel.url else { throw ToolRefusal(String(localized: "No folder was chosen.")) }
        return url
    }
}
#else
import UIKit

enum FolderPicker {
    @MainActor private static var holder: Delegate?

    @MainActor static func pick() async throws -> URL {
        guard let top = topController() else { throw ToolRefusal(String(localized: "No folder was chosen.")) }
        return try await withCheckedThrowingContinuation { cont in
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
            picker.allowsMultipleSelection = false
            let d = Delegate { result in holder = nil; cont.resume(with: result) }
            holder = d; picker.delegate = d
            top.present(picker, animated: true)
        }
    }

    @MainActor private static func topController() -> UIViewController? {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first { $0.activationState == .foregroundActive }
        var vc = scene?.keyWindow?.rootViewController
        while let next = vc?.presentedViewController { vc = next }
        return vc
    }

    private final class Delegate: NSObject, UIDocumentPickerDelegate {
        let done: (Result<URL, any Error>) -> Void
        init(done: @escaping (Result<URL, any Error>) -> Void) { self.done = done }
        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            if let u = urls.first { done(.success(u)) } else { done(.failure(ToolRefusal(String(localized: "No folder was chosen.")))) }
        }
        func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { done(.failure(ToolRefusal(String(localized: "No folder was chosen.")))) }
    }
}
#endif
