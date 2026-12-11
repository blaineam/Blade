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
        args += ["-BladeProUnlocked", pro ? "YES" : "NO"]
        app.launchArguments = args
        app.launch()
        return app
    }

    private func waitForTitle(_ app: XCUIApplication, containing text: String, timeout: TimeInterval = 40, file: StaticString = #filePath, line: UInt = #line) {
        let window = app.windows.firstMatch
        XCTAssertTrue(window.waitForExistence(timeout: 15), "no window", file: file, line: line)
        let predicate = NSPredicate(format: "title CONTAINS[c] %@", text)
        let done = expectation(for: predicate, evaluatedWith: window)
        wait(for: [done], timeout: timeout)
    }

    /// Any element in the page whose label, title or value contains the text (web content maps to different roles).
    private func page(_ app: XCUIApplication, containing text: String) -> XCUIElement {
        let predicate = NSPredicate(format: "label CONTAINS %@ OR title CONTAINS %@ OR value CONTAINS %@", text, text, text)
        return app.webViews.descendants(matching: .any).matching(predicate).firstMatch
    }

    func testHomeLoadsFromTheBundle() {
        let app = launch()
        // The title changes from the placeholder to the page's own, so the scripts ran.
        waitForTitle(app, containing: "every web tool")
    }

    func testFreeToolOpensDirectly() {
        let app = launch(path: "/slugify/")
        waitForTitle(app, containing: "· Blade")
        XCTAssertFalse(app.webViews.staticTexts["This tool is part of Blade Pro"].exists)
    }

    func testProToolShowsThePaywallWhenLocked() {
        let app = launch(path: "/image-optimize/")
        waitForTitle(app, containing: "· Blade")
        let heading = app.webViews.staticTexts["This tool is part of Blade Pro"]
        XCTAssertTrue(heading.waitForExistence(timeout: 20), "paywall heading missing. Page tree:\n\(app.webViews.firstMatch.debugDescription)")
        XCTAssertTrue(page(app, containing: "Unlock Blade Pro").exists, "unlock button missing. Page tree:\n\(app.webViews.firstMatch.debugDescription)")
        XCTAssertTrue(page(app, containing: "Restore purchase").exists, "restore button missing")
        XCTAssertTrue(page(app, containing: "completely optional").exists, "the optional-support note must be on the paywall")
    }

    func testProToolOpensWhenUnlocked() {
        let app = launch(path: "/image-optimize/", pro: true)
        waitForTitle(app, containing: "· Blade")
        XCTAssertFalse(app.webViews.staticTexts["This tool is part of Blade Pro"].waitForExistence(timeout: 10))
    }

    // MARK: Translated pages are the English page rendered in the URL's language (no per-language copies in the app)

    func testGermanHomeRendersInGerman() {
        let app = launch(path: "/de/")
        // Not the English title, and the page's own German text is on screen.
        let window = app.windows.firstMatch
        XCTAssertTrue(window.waitForExistence(timeout: 15))
        let german = expectation(for: NSPredicate(format: "NOT (title CONTAINS[c] 'every web tool') AND title CONTAINS[c] 'Blade' AND title != 'Blade'"), evaluatedWith: window)
        wait(for: [german], timeout: 40)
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
        waitForTitle(app, containing: "Blade")
    }
}
