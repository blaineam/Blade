import Foundation
import Testing
@testable import BladeKit

private func makeSite() throws -> URL {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("blade-site-\(UUID().uuidString)")
    let fm = FileManager.default
    try fm.createDirectory(at: root.appendingPathComponent("tool"), withIntermediateDirectories: true)
    try fm.createDirectory(at: root.appendingPathComponent("assets"), withIntermediateDirectories: true)
    try "home".write(to: root.appendingPathComponent("index.html"), atomically: true, encoding: .utf8)
    try "tool".write(to: root.appendingPathComponent("tool/index.html"), atomically: true, encoding: .utf8)
    try "missing".write(to: root.appendingPathComponent("404.html"), atomically: true, encoding: .utf8)
    try Data([0, 0x61, 0x73, 0x6d]).write(to: root.appendingPathComponent("assets/x.wasm"))
    try "secret".write(to: root.deletingLastPathComponent().appendingPathComponent("outside-\(root.lastPathComponent).txt"), atomically: true, encoding: .utf8)
    return root
}

@Suite("Web bundle resolver") struct ResolverTests {
    @Test func servesIndexForRootAndDirectories() throws {
        let r = WebBundleResolver(root: try makeSite())
        #expect(r.resolve(urlPath: "/")?.fileURL.lastPathComponent == "index.html")
        let tool = r.resolve(urlPath: "/tool/")
        #expect(tool?.fileURL.path.hasSuffix("/tool/index.html") == true)
        #expect(r.resolve(urlPath: "/tool")?.status == 200)
    }

    @Test func wasmGetsTheWasmType() throws {
        let r = WebBundleResolver(root: try makeSite())
        #expect(r.resolve(urlPath: "/assets/x.wasm")?.contentType == "application/wasm")
    }

    @Test func unknownPathsAnswer404WithTheShell() throws {
        let r = WebBundleResolver(root: try makeSite())
        let res = r.resolve(urlPath: "/nope/nothing")
        #expect(res?.status == 404)
        #expect(res?.fileURL.lastPathComponent == "404.html")
    }

    @Test func neverLeavesTheRoot() throws {
        let root = try makeSite()
        let r = WebBundleResolver(root: root)
        let outside = "outside-\(root.lastPathComponent).txt"
        for path in ["/../\(outside)", "/tool/../../\(outside)", "/./index.html", "/%2e%2e/x", "/a\0b"] {
            #expect(r.resolve(urlPath: path)?.status != 200, "\(path) must not resolve")
        }
    }

    @Test func translatedUrlsGetTheEnglishPageWithTheLanguage() throws {
        let r = WebBundleResolver(root: try makeSite())
        let home = r.resolve(urlPath: "/de/")
        #expect(home?.status == 200 && home?.language == "de")
        #expect(home?.fileURL.path.hasSuffix("/index.html") == true)
        let tool = r.resolve(urlPath: "/pt-BR/tool/")
        #expect(tool?.language == "pt-BR")
        #expect(tool?.fileURL.path.hasSuffix("/tool/index.html") == true)
        #expect(r.resolve(urlPath: "/zh-Hans/tool")?.status == 200)
    }

    @Test func translatedUnknownPathsAre404WithTheShell() throws {
        let res = WebBundleResolver(root: try makeSite()).resolve(urlPath: "/ja/nothing-here/")
        #expect(res?.status == 404 && res?.language == "ja")
        #expect(res?.fileURL.lastPathComponent == "404.html")
    }

    @Test func englishAndUnknownPrefixesAreNotLanguages() throws {
        let r = WebBundleResolver(root: try makeSite())
        #expect(r.resolve(urlPath: "/en/tool/")?.status == 404)
        #expect(r.resolve(urlPath: "/xx/tool/")?.status == 404)
        #expect(r.resolve(urlPath: "/tool/")?.language == nil)
    }

    @Test func languageDoesNotLeakAssets() throws {
        // A language prefix never maps non-page files (scripts, wasm) under another path.
        let r = WebBundleResolver(root: try makeSite())
        #expect(r.resolve(urlPath: "/de/assets/x.wasm")?.status == 404)
    }

    @Test func missingNotFoundPageGivesNil() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("empty-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        #expect(WebBundleResolver(root: root).resolve(urlPath: "/x") == nil)
    }
}

@Suite("Mime types") struct MimeTests {
    @Test func textGetsCharsetBinaryDoesNot() {
        #expect(MimeTypes.contentType(forExtension: "js") == "text/javascript; charset=utf-8")
        #expect(MimeTypes.contentType(forExtension: "WASM") == "application/wasm")
        #expect(MimeTypes.contentType(forExtension: "webmanifest") == "application/manifest+json; charset=utf-8")
        #expect(MimeTypes.contentType(forExtension: "zzz") == "application/octet-stream")
    }
}

@Suite("Product ids") struct ProductIDTests {
    @Test func acceptsLaunchAndPacksOnly() {
        #expect(ProductID.isValid("pro_launch"))
        #expect(ProductID.isValid("pack_ai_tools"))
        for bad in ["", "pack_", "pack_UPPER", "pro_other", "com.apple.x", "pack_a b", "pack_" + String(repeating: "a", count: 60)] {
            #expect(!ProductID.isValid(bad), "\(bad)")
        }
    }
}

private final class FakeStore: EntitlementProvider, @unchecked Sendable {
    var owned: Set<String> = []
    var prices: [String: String] = ["pro_launch": "$0.00"]
    var failing = false
    func ownedProductIDs() async -> Set<String> { owned }
    func purchase(_ id: String) async throws {
        if failing { throw BridgeError.failed("declined") }
        owned.insert(id)
    }
    func restore() async throws { if failing { throw BridgeError.failed("offline") } }
    func displayPrice(_ id: String) async -> String? { prices[id] }
    func runNative(tool: String, input: String, options: [String: JSONValue]) async throws -> String {
        guard owned.contains("pro_launch") else { throw BridgeError.failed("Blade Pro required") }
        return "\(tool)|\(input)|\(options["type"].map { "\($0)" } ?? "")"
    }
}

@Suite("Bridge") struct BridgeTests {
    private func call(_ d: BridgeDispatcher, _ body: Any, scheme: String? = "blade", host: String? = "app", main: Bool = true) async throws -> BridgeReply {
        try await d.handle(body: body, scheme: scheme, host: host, isMainFrame: main)
    }

    @Test func entitlementIsEmptyUntilPurchase() async throws {
        let store = FakeStore()
        let d = BridgeDispatcher(provider: store)
        #expect(try await call(d, ["name": "entitlement"]) == .products([]))
        #expect(try await call(d, ["name": "purchase", "arg": "pro_launch"]) == .products(["pro_launch"]))
        #expect(try await call(d, ["name": "entitlement"]) == .products(["pro_launch"]))
        #expect(try await call(d, ["name": "restore"]) == .products(["pro_launch"]))
    }

    @Test func priceComesFromTheStoreOrIsEmpty() async throws {
        let d = BridgeDispatcher(provider: FakeStore())
        #expect(try await call(d, ["name": "price", "arg": "pro_launch"]) == .text("$0.00"))
        #expect(try await call(d, ["name": "price", "arg": "pack_future"]) == .text(""))
    }

    @Test func refusesOtherOriginsAndSubframes() async {
        let d = BridgeDispatcher(provider: FakeStore())
        for (s, h, main) in [("https", "app", true), ("blade", "evil", true), (nil, nil, true), ("blade", "app", false)] as [(String?, String?, Bool)] {
            await #expect(throws: BridgeError.untrustedOrigin) { _ = try await call(d, ["name": "entitlement"], scheme: s, host: h, main: main) }
        }
    }

    @Test func refusesMalformedAndUnknownProducts() async {
        let d = BridgeDispatcher(provider: FakeStore())
        await #expect(throws: BridgeError.malformed) { _ = try await call(d, "entitlement") }
        await #expect(throws: BridgeError.malformed) { _ = try await call(d, ["name": "format-disk"]) }
        await #expect(throws: BridgeError.unknownProduct) { _ = try await call(d, ["name": "purchase", "arg": "com.apple.thing"]) }
        await #expect(throws: BridgeError.unknownProduct) { _ = try await call(d, ["name": "price"]) }
    }

    @Test func storeFailuresSurfaceAsErrors() async {
        let store = FakeStore(); store.failing = true
        let d = BridgeDispatcher(provider: store)
        await #expect(throws: BridgeError.failed("declined")) { _ = try await call(d, ["name": "purchase", "arg": "pro_launch"]) }
    }
}

@Suite("Bridge native tools") struct BridgeNativeTests {
    private func call(_ d: BridgeDispatcher, _ body: Any, main: Bool = true, host: String? = "app") async throws -> BridgeReply {
        try await d.handle(body: body, scheme: "blade", host: host, isMainFrame: main)
    }
    private let body: [String: Any] = ["name": "native", "arg": ["tool": "native-dns-lookup", "input": "example.com", "opts": ["type": "MX"]]]

    @Test func refusedWithoutProRunsWithPro() async throws {
        let store = FakeStore()
        let d = BridgeDispatcher(provider: store)
        await #expect(throws: BridgeError.failed("Blade Pro required")) { _ = try await call(d, body) }
        store.owned = ["pro_launch"]
        #expect(try await call(d, body) == .text("native-dns-lookup|example.com|string(\"MX\")"))
    }

    @Test func refusesUnknownToolsBigInputAndUntrustedFrames() async {
        let d = BridgeDispatcher(provider: FakeStore())
        await #expect(throws: BridgeError.unknownTool) { _ = try await call(d, ["name": "native", "arg": ["tool": "rm-rf", "input": ""]]) }
        await #expect(throws: BridgeError.unknownTool) { _ = try await call(d, ["name": "native"]) }
        await #expect(throws: BridgeError.failed("Input too large")) { _ = try await call(d, ["name": "native", "arg": ["tool": "native-ping", "input": String(repeating: "a", count: 20_001)]]) }
        await #expect(throws: BridgeError.untrustedOrigin) { _ = try await call(d, body, main: false) }
        await #expect(throws: BridgeError.untrustedOrigin) { _ = try await call(d, body, host: "evil") }
    }

    @Test func idsMatchTheSitePack() throws {
        // The page's tool ids live in src/tools/native.js; the two lists must not drift.
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("src/tools/native.js")
        let js = try String(contentsOf: url, encoding: .utf8)
        // Tools marked platforms: ['android'] only are not Apple's; everything else must be in the shell's list.
        let found = Set(js.components(separatedBy: "{\n    ...base").dropFirst().filter { !$0.contains("platforms: ['android']") }.compactMap { $0.components(separatedBy: "id: '").dropFirst().first?.components(separatedBy: "'").first }.filter { $0.hasPrefix("native-") })
        // `native-fetch` is the shell's page fetch for the web tools (src/core/webinput.js); it is not a tool on the list.
        #expect(found.union(["native-fetch"]) == NativeTools.ids)
    }
}
