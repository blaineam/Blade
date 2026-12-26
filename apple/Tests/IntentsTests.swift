import AppIntents
import BladeKit
import UniformTypeIdentifiers
import XCTest
@testable import Blade

/// What Siri and Shortcuts see: the tool catalog, the options parser, and a real run through the hidden web view.
@MainActor
final class IntentsTests: XCTestCase {
    override func setUp() async throws {
        continueAfterFailure = false
        // Start locked no matter what an earlier run bought.
        UserDefaults.standard.set(true, forKey: "BladeFreshInstall")
        UserDefaults.standard.set(false, forKey: "BladeProUnlocked")
    }

    override func tearDown() async throws {
        // Leave no debug flag behind: the purchase tests read the same defaults.
        UserDefaults.standard.removeObject(forKey: "BladeFreshInstall")
        UserDefaults.standard.removeObject(forKey: "BladeProUnlocked")
    }

    func testCatalogIsLoadedAndSearchable() throws {
        XCTAssertGreaterThan(ToolCatalog.all.count, 700, "the manifest is missing from the bundle")
        XCTAssertEqual(ToolCatalog.search("base64").first?.id.hasPrefix("base64"), true)
        XCTAssertTrue(ToolCatalog.search("dns").contains { $0.id == "native-dns-lookup" })
        XCTAssertTrue(ToolCatalog.search("zzzqqq").isEmpty)
        XCTAssertEqual(ToolCatalog.suggested.count, ToolCatalog.suggestedIDs.count, "a suggested tool no longer exists")
        XCTAssertEqual(Set(ToolCatalog.all.map(\.id)).count, ToolCatalog.all.count, "tool ids must be unique")
    }

    func testEveryNativeToolInTheCatalogIsKnownToTheShell() {
        let natives = ToolCatalog.all.filter { $0.id.hasPrefix("native-") }.map(\.id)
        // The app lists every native tool (folder tools too); Siri and Shortcuts are offered only the ones that need no picker.
        // `native-fetch` is the shell's page fetch for the web tools, not a tool on the list.
        XCTAssertEqual(Set(natives), NativeTools.ids.subtracting(["native-fetch"]))
        XCTAssertFalse(ToolCatalog.intentTools.contains { $0.folder }, "folder tools need a picker")
    }

    func testOptionsAreParsedAndChecked() throws {
        let b64 = try XCTUnwrap(ToolCatalog.tool("base64-encode"))
        let o = try ToolCatalog.parseOptions("urlsafe = yes\nwrap: 4", for: b64)
        XCTAssertEqual(o["urlsafe"] as? Bool, true); XCTAssertEqual(o["wrap"] as? Double, 4)
        XCTAssertThrowsError(try ToolCatalog.parseOptions("nonsense=1", for: b64))
        XCTAssertThrowsError(try ToolCatalog.parseOptions("no equals sign", for: b64))
        XCTAssertTrue(try ToolCatalog.parseOptions("", for: b64).isEmpty)
    }

    func testAFreeToolRunsHeadlessAndMatchesThePage() async throws {
        let out = try await HeadlessEngine().run(tool: "base64-encode", input: "hello", options: [:])
        XCTAssertEqual(out, "aGVsbG8=")
        let wrapped = try await HeadlessEngine().run(tool: "base64-encode", input: "hello world", options: ["wrap": 4.0])
        XCTAssertTrue(wrapped.contains("\n"))
    }

    // MARK: The native screens' runner

    func testTheManifestCoversFileAndFolderToolsAndTheNativeScreensCanListThem() {
        XCTAssertGreaterThan(ToolCatalog.all.count, 900)
        XCTAssertTrue(ToolCatalog.all.contains { $0.input == "file" }, "file tools are missing from the manifest")
        XCTAssertTrue(ToolCatalog.all.contains { $0.folder }, "folder tools are missing from the manifest")
        XCTAssertFalse(ToolCatalog.intentTools.contains { $0.input == "file" || $0.folder }, "Siri must only be offered text tools")
        XCTAssertEqual(Set(ToolCatalog.categories.map(\.id)), Set(ToolCatalog.all.map(\.category)), "every category needs a section and every section a tool")
        XCTAssertGreaterThan(ToolCatalog.search("hash", in: ToolCatalog.all).count, 3)
    }

    func testTheNativeRunnerHandlesTextFileInAndFileOut() async throws {
        let engine = HeadlessEngine()
        let hash = try await engine.runNative(tool: "file-hash", input: "", files: [(name: "a.txt", type: "text/plain", data: Data("hello".utf8))], options: [:])
        XCTAssertTrue(hash.text?.contains("2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824") == true, hash.text ?? "no text")
        let zipped = try await engine.runNative(tool: "gzip", input: "", files: [(name: "a.txt", type: "text/plain", data: Data(repeating: 97, count: 4000))], options: [:])
        let file = try XCTUnwrap(zipped.files.first, "gzip gave no file")
        XCTAssertEqual(file.name, "a.txt.gz")
        XCTAssertEqual(Array(file.data.prefix(2)), [0x1f, 0x8b], "not a gzip stream")
        XCTAssertLessThan(file.data.count, 200)
    }

    func testTheNativeRunnerNeedsAFileForAFileTool() async throws {
        do { _ = try await HeadlessEngine().runNative(tool: "file-hash", input: "", files: [], options: [:]); XCTFail("ran with no file") }
        catch let error as IntentFailure { if case .failed(let m) = error { XCTAssertFalse(m.isEmpty) } else { XCTFail("\(error)") } }
    }

    func testAGeneratorRunsWithNoInput() async throws {
        let out = try await HeadlessEngine().run(tool: "uuid-v4", input: "", options: [:])
        XCTAssertNotNil(out.range(of: "[0-9a-f]{8}-[0-9a-f]{4}-", options: .regularExpression))
    }

    func testAProToolStaysLockedFromSiri() async throws {
        let pro = try XCTUnwrap(ToolCatalog.all.first { $0.pro && $0.input == "text" && !$0.id.hasPrefix("native-") })
        do { _ = try await HeadlessEngine().run(tool: pro.id, input: "x", options: [:]); XCTFail("\(pro.id) ran without Pro") }
        catch let error as IntentFailure { if case .failed(let m) = error { XCTAssertTrue(m.contains("Blade Pro"), m) } else { XCTFail("\(error)") } }
    }

    func testANativeToolIsRefusedWithoutProAndRunsWithIt() async throws {
        do { _ = try await HeadlessEngine().run(tool: "native-wake-on-lan", input: "00:11:22:33:44:55", options: [:]); XCTFail("ran without Pro") }
        catch let error as IntentFailure { if case .failed(let m) = error { XCTAssertTrue(m.contains("Blade Pro"), m) } else { XCTFail("\(error)") } }
        UserDefaults.standard.set(true, forKey: "BladeProUnlocked")
        defer { UserDefaults.standard.set(false, forKey: "BladeProUnlocked") }
        // A bad MAC proves the call reached the shell's own validation, without sending any packet.
        do { _ = try await HeadlessEngine().run(tool: "native-wake-on-lan", input: "nonsense", options: [:]); XCTFail("accepted a bad MAC") }
        catch let error as IntentFailure { if case .failed(let m) = error { XCTAssertTrue(m.contains("MAC address"), m) } else { XCTFail("\(error)") } }
    }

    func testPictureIntentsNeedProAndHandPicturesThrough() async throws {
        let intent = RemoveBackgroundIntent()
        intent.image = IntentFile(data: Data("x".utf8), filename: "a.png", type: .png)
        do { _ = try await intent.perform(); XCTFail("ran without Pro") }
        catch let error as IntentFailure { if case .failed(let m) = error { XCTAssertTrue(m.contains("Blade Pro"), m) } else { XCTFail("\(error)") } }
        UserDefaults.standard.set(true, forKey: "BladeProUnlocked")
        defer { UserDefaults.standard.set(false, forKey: "BladeProUnlocked") }
        // With Pro, a file that is not a picture is refused by the engine itself, which proves the call went through.
        do { _ = try await intent.perform(); XCTFail("accepted a non-picture") }
        catch let error as IntentFailure { if case .failed(let m) = error { XCTAssertTrue(m.contains("not a picture"), m) } else { XCTFail("\(error)") } }
        let enlarge = EnlargeImageIntent()
        enlarge.image = IntentFile(data: Data("x".utf8), filename: "a.png", type: .png)
        enlarge.factor = .triple
        do { _ = try await enlarge.perform(); XCTFail("accepted a non-picture") } catch is IntentFailure {}
    }

    // MARK: Nine languages

    private static let languages = ["en", "de", "es", "fr", "it", "ja", "ko", "pt-BR", "zh-Hans"]

    private func table(_ name: String, _ language: String) throws -> [String: Any] {
        let path = try XCTUnwrap(Bundle.main.path(forResource: name, ofType: "strings", inDirectory: nil, forLocalization: language), "\(name) is missing for \(language)")
        return try XCTUnwrap(NSDictionary(contentsOfFile: path) as? [String: Any])
    }

    func testEveryLanguageHasTheFullCatalogs() throws {
        // English has no entry for the fixed refusal messages (the key is the English text), so German is the reference for what every language needs.
        let reference = try table("Localizable", "de")
        XCTAssertGreaterThan(reference.count, 100)
        let english = try table("Localizable", "en")
        for language in Self.languages where language != "en" {
            let strings = try table("Localizable", language)
            XCTAssertEqual(Set(strings.keys), Set(reference.keys), "\(language): same keys as German")
            XCTAssertTrue(strings.values.allSatisfy { ($0 as? String)?.isEmpty == false }, "\(language): no empty value")
            XCTAssertNotEqual(strings["Remove Image Background"] as? String, "Remove Image Background", "\(language) is translated")
            // A translation keeps the placeholders of the English text.
            for (key, value) in strings { XCTAssertEqual(Self.placeholders(value as? String ?? ""), Self.placeholders(english[key] as? String ?? key), "\(language): \(key)") }
        }
    }

    private static func placeholders(_ s: String) -> [String] {
        (try? NSRegularExpression(pattern: "\\$\\{\\w+\\}|%@")).map { re in re.matches(in: s, range: NSRange(s.startIndex..., in: s)).map { String(s[Range($0.range, in: s)!]) }.sorted() } ?? []
    }

    /// Siri drops a phrase that does not contain the app's name, so every translation must keep it.
    func testEverySiriPhraseKeepsTheAppName() throws {
        // English phrases come straight from the source, so German is the reference for how many each language needs.
        let referenceCount = try table("AppShortcuts", "de").count
        XCTAssertGreaterThanOrEqual(referenceCount, 14)
        for language in Self.languages where language != "en" {
            let phrases = try table("AppShortcuts", language)
            XCTAssertEqual(phrases.count, referenceCount, language)
            for (key, value) in phrases where key.hasPrefix("#!SET#!_") {
                XCTAssertTrue((value as? String)?.contains("${applicationName}") == true, "\(language): \(key)")
            }
        }
    }

    func testIntentTextAndFailuresSpeakThePersonsLanguage() throws {
        func say(_ resource: LocalizedStringResource, _ language: String) -> String {
            var r = resource; r.locale = Locale(identifier: language); return String(localized: r)
        }
        XCTAssertEqual(say(RemoveBackgroundIntent.title, "de"), "Bildhintergrund entfernen")
        XCTAssertEqual(say(EnlargeImageIntent.title, "ja"), "画像を拡大")
        XCTAssertEqual(say(IntentFailure.failed("No folder was chosen.").localizedStringResource, "fr"), "Aucun dossier n’a été choisi.")
        XCTAssertEqual(say(IntentFailure.needsPro("DNS").localizedStringResource, "es"), "DNS forma parte de Blade Pro. Abre Blade para desbloquearlo.")
        // Text the catalog does not know (an operating-system detail, for example) is said as it is.
        XCTAssertEqual(say(IntentFailure.failed("The disk is full (28).").localizedStringResource, "de"), "The disk is full (28).")
    }
}
