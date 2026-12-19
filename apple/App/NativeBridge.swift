import BladeKit
import Foundation
import WebKit

/// Injects `globalThis.BladeNative` and answers it. The website never has this object, so on the web
/// every tool stays free. See docs/NATIVE.md for the contract.
@MainActor
final class NativeBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let handlerName = "blade"

    /// Runs in the main frame of the bundled origin only (subframes and other origins get nothing).
    static let script = """
    (() => {
      const call = (name, arg) => window.webkit.messageHandlers.\(handlerName).postMessage({ name, arg });
      Object.defineProperty(globalThis, 'BladeNative', {
        value: Object.freeze({
          platform: 'apple',
          entitlement: () => call('entitlement'),
          purchase: (id) => call('purchase', id),
          restore: () => call('restore'),
          price: (id) => call('price', id),
          runNative: (tool, input, opts) => call('native', { tool, input, opts: opts || {} }),
        }),
        enumerable: false,
      });
    })();
    """

    private let dispatcher: BridgeDispatcher

    init(provider: any EntitlementProvider) {
        dispatcher = BridgeDispatcher(provider: provider)
    }

    func install(in controller: WKUserContentController) {
        controller.addUserScript(WKUserScript(source: Self.script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        controller.addScriptMessageHandler(self, contentWorld: .page, name: Self.handlerName)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        let origin = message.frameInfo.securityOrigin
        do {
            let reply = try await dispatcher.handle(
                body: message.body, scheme: origin.protocol, host: origin.host, isMainFrame: message.frameInfo.isMainFrame)
            return (reply.jsValue, nil)
        } catch let error as BridgeError {
            return (nil, error.message)
        } catch {
            return (nil, error.localizedDescription)
        }
    }
}
