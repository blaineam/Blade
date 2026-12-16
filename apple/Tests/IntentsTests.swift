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
        // Folder tools need a picker, so they are not offered to Siri and Shortcuts; every other native tool is.
        let folderTools: Set<String> = ["native-duplicates", "native-bulk-rename", "native-ocr", "native-transcode", "native-upscale", "native-remove-bg"]
        XCTAssertEqual(Set(natives), NativeTools.ids.subtracting(folderTools))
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
}
