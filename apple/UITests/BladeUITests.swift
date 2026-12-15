import XCTest

/// Runs the real app (macOS) in the QA guest. The site is the bundled build served from `blade://app/`, so
/// these cover what unit tests cannot: that the custom scheme, modules, WebAssembly and the bridge work
/// in a real WKWebView, and that the Pro gate behaves for locked and unlocked purchases.
@MainActor
final class BladeUITests: XCTestCase {
    override func setUp() async throws { continueAfterFailure = false }

    private func launch(path: String? = nil, pro: Bool = false) -> XCUIApplication {
        let app = XCUIApplication()
        var args: [String] = []
        if let path { args += ["-BladeStartPath", path] }
        // Start locked regardless of what an earlier run bought in the guest's StoreKit test store.
        args += pro ? ["-BladeProUnlocked", "YES"] : ["-BladeFreshInstall", "YES"]
        app.launchArguments = args
        app.launch()
        return app
    }

    /// macOS shows the page title as the window title; iOS has no window title, so wait for text in the page.
    private func waitLoaded(_ app: XCUIApplication, title: String, pageText: String, timeout: TimeInterval = 40, file: StaticString = #filePath, line: UInt = #line) {
        #if os(macOS)
        waitForTitle(app, containing: title, timeout: timeout, file: file, line: line)
        #else
        XCTAssertTrue(page(app, containing: pageText).waitForExistence(timeout: timeout), "page text '\(pageText)' never appeared. Page tree:\n\(app.webViews.firstMatch.debugDescription)", file: file, line: line)
        #endif
    }

    #if os(macOS)
    private func waitForTitle(_ app: XCUIApplication, containing text: String, timeout: TimeInterval = 40, file: StaticString = #filePath, line: UInt = #line) {
        let window = app.windows.firstMatch
        XCTAssertTrue(window.waitForExistence(timeout: 15), "no window", file: file, line: line)
        let predicate = NSPredicate(format: "title CONTAINS[c] %@", text)
        let done = expectation(for: predicate, evaluatedWith: window)
        wait(for: [done], timeout: timeout)
    }
    #endif

    /// Any element in the page whose label, title or value contains the text (web content maps to different roles).
    private func page(_ app: XCUIApplication, containing text: String) -> XCUIElement {
        let predicate = NSPredicate(format: "label CONTAINS %@ OR title CONTAINS %@ OR value CONTAINS %@", text, text, text)
        return app.webViews.descendants(matching: .any).matching(predicate).firstMatch
    }

    func testHomeLoadsFromTheBundle() {
        let app = launch()
        // The title changes from the placeholder to the page's own, so the scripts ran.
        waitLoaded(app, title: "every web tool", pageText: "Blade")
    }

    func testFreeToolOpensDirectly() {
        let app = launch(path: "/slugify/")
        waitLoaded(app, title: "· Blade", pageText: "Slugify")
        XCTAssertFalse(app.webViews.staticTexts["This tool is part of Blade Pro"].exists)
    }

    func testProToolShowsThePaywallWhenLocked() {
        let app = launch(path: "/image-optimize/")
        waitLoaded(app, title: "· Blade", pageText: "This tool is part of Blade Pro")
        let heading = app.webViews.staticTexts["This tool is part of Blade Pro"]
        XCTAssertTrue(heading.waitForExistence(timeout: 20), "paywall heading missing. Page tree:\n\(app.webViews.firstMatch.debugDescription)")
        XCTAssertTrue(page(app, containing: "Unlock Blade Pro").exists, "unlock button missing. Page tree:\n\(app.webViews.firstMatch.debugDescription)")
        XCTAssertTrue(page(app, containing: "Restore purchase").exists, "restore button missing")
        XCTAssertTrue(page(app, containing: "completely optional").exists, "the optional-support note must be on the paywall")
    }

    /// Native-only tools exist as pages in the app and are locked without Pro.
    func testNativeToolShowsThePaywallWhenLocked() {
        let app = launch(path: "/native-wake-on-lan/")
        waitLoaded(app, title: "· Blade", pageText: "This tool is part of Blade Pro")
        XCTAssertTrue(app.webViews.staticTexts["This tool is part of Blade Pro"].waitForExistence(timeout: 20), "paywall missing on a native tool. Page tree:\n\(app.webViews.firstMatch.debugDescription)")
    }

    func testNativeToolOpensWhenUnlocked() {
        let app = launch(path: "/native-wake-on-lan/", pro: true)
        waitLoaded(app, title: "Wake on LAN", pageText: "Wake on LAN")
        XCTAssertFalse(app.webViews.staticTexts["This tool is part of Blade Pro"].waitForExistence(timeout: 10))
    }

    func testProToolOpensWhenUnlocked() {
        let app = launch(path: "/image-optimize/", pro: true)
        waitLoaded(app, title: "· Blade", pageText: "Optimize")
        XCTAssertFalse(app.webViews.staticTexts["This tool is part of Blade Pro"].waitForExistence(timeout: 10))
    }

    // MARK: Translated pages are the English page rendered in the URL's language (no per-language copies in the app)

    func testGermanHomeRendersInGerman() {
        let app = launch(path: "/de/")
        #if os(macOS)
        let window = app.windows.firstMatch
        XCTAssertTrue(window.waitForExistence(timeout: 15))
        let german = expectation(for: NSPredicate(format: "NOT (title CONTAINS[c] 'every web tool') AND title CONTAINS[c] 'Blade' AND title != 'Blade'"), evaluatedWith: window)
        wait(for: [german], timeout: 40)
        #else
        XCTAssertTrue(page(app, containing: "Zum Inhalt springen").waitForExistence(timeout: 40), "no German text. Page tree:\n\(app.webViews.firstMatch.debugDescription)")
        #endif
    }

    /// The page's call goes to the native bridge and an answer comes back. With the StoreKit test product the
    /// purchase completes and the paywall gives way to the tool; without one the page says it did not complete.
    /// Either proves the round trip; hanging does not.
    func testUnlockButtonRoundTripsThroughTheBridge() {
        let app = launch(path: "/image-optimize/")
        let heading = app.webViews.staticTexts["This tool is part of Blade Pro"]
        let unlock = page(app, containing: "Unlock Blade Pro")
        XCTAssertTrue(unlock.waitForExistence(timeout: 40), "no unlock button. Page tree:\n\(app.webViews.firstMatch.debugDescription)")
        #if os(macOS)
        unlock.click()
        #else
        unlock.tap()
        #endif
        let failed = page(app, containing: "did not complete")
        let deadline = Date().addingTimeInterval(60)
        var answered = false
        while Date() < deadline {
            if failed.exists || !heading.exists { answered = true; break }
            Thread.sleep(forTimeInterval: 1)
        }
        XCTAssertTrue(answered, "no answer from the bridge. Page tree:\n\(app.webViews.firstMatch.debugDescription)")
        print("BLADE-BRIDGE-ROUNDTRIP: \(failed.exists ? "store reported not completed" : "purchase completed, paywall gone")")
    }

    func testGermanPaywallDeepLink() {
        let app = launch(path: "/de/image-optimize/")
        XCTAssertTrue(page(app, containing: "Dieses Werkzeug gehört zu Blade Pro").waitForExistence(timeout: 40),
                      "German paywall missing. Page tree:\n\(app.webViews.firstMatch.debugDescription)")
        XCTAssertTrue(page(app, containing: "völlig freiwillig").exists, "the optional-support note must be on the German paywall")
    }

    func testUnknownTranslatedPathStillShowsTheApp() {
        let app = launch(path: "/ja/no-such-tool-xyz/")
        let window = app.windows.firstMatch
        XCTAssertTrue(window.waitForExistence(timeout: 15))
        // The shell renders its own not-found view rather than a blank page.
        XCTAssertTrue(app.webViews.firstMatch.waitForExistence(timeout: 20))
        waitLoaded(app, title: "Blade", pageText: "Blade")
    }
}
