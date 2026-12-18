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

    /// The page's Unlock button goes to the native bridge, which shows the plans sheet. The sheet lists the plans (or says the store has
    /// none when the guest has no store products), offers Restore Purchases and the subscription terms, and Close returns to the paywall.
    func testUnlockButtonShowsThePlansSheetAndCloseReturnsToThePaywall() {
        let app = launch(path: "/image-optimize/")
        let heading = app.webViews.staticTexts["This tool is part of Blade Pro"]
        let unlock = page(app, containing: "Unlock Blade Pro")
        XCTAssertTrue(unlock.waitForExistence(timeout: 40), "no unlock button. Page tree:\n\(app.webViews.firstMatch.debugDescription)")
        #if os(macOS)
        unlock.click()
        #else
        unlock.tap()
        #endif
        let close = app.buttons["paywall-close"]
        XCTAssertTrue(close.waitForExistence(timeout: 30), "the plans sheet never appeared. Tree:\n\(app.debugDescription)")
        XCTAssertTrue(app.buttons["Restore Purchases"].exists, "Restore Purchases is required on the plans sheet")
        XCTAssertTrue(app.links["Terms of Use"].exists || app.buttons["Terms of Use"].exists || app.staticTexts["Terms of Use"].exists, "the Terms of Use link is required")
        XCTAssertTrue(app.links["Privacy Policy"].exists || app.buttons["Privacy Policy"].exists || app.staticTexts["Privacy Policy"].exists, "the Privacy Policy link is required")
        #if os(macOS)
        close.click()
        #else
        close.tap()
        #endif
        XCTAssertTrue(heading.waitForExistence(timeout: 20), "closing the sheet must leave the paywall")
        XCTAssertFalse(close.exists, "the sheet should be gone")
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

    // MARK: The system folder picker, driven for real (the folder tools only ever see what the person chose here)

    private func runDuplicatesThroughThePicker(_ app: XCUIApplication) {
        waitLoaded(app, title: "Duplicate File Finder", pageText: "Duplicate File Finder")
        let run = app.webViews.buttons["Run"]
        XCTAssertTrue(run.waitForExistence(timeout: 30), "no Run button. Page tree:\n\(app.webViews.firstMatch.debugDescription)")
        #if os(macOS)
        run.click()
        #else
        run.tap()
        #endif
    }

    #if os(macOS)
    /// NSOpenPanel is served by the system (PowerBox) for a sandboxed app: choose a folder by typing its path, then read the report.
    func testMacFolderPickerChoosesAFolderAndTheToolReadsIt() throws {
        let fm = FileManager.default
        let dir = fm.temporaryDirectory.appendingPathComponent("blade-picker-fixture").resolvingSymlinksInPath()
        try? fm.removeItem(at: dir)
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        try Data(repeating: 7, count: 4096).write(to: dir.appendingPathComponent("a.bin"))
        try Data(repeating: 7, count: 4096).write(to: dir.appendingPathComponent("b.bin"))
        try Data(repeating: 9, count: 4096).write(to: dir.appendingPathComponent("c.bin"))
        let app = launch(path: "/native-duplicates/", pro: true)
        runDuplicatesThroughThePicker(app)
        let panel = app.dialogs.firstMatch
        XCTAssertTrue(panel.waitForExistence(timeout: 20), "the system folder picker never opened. Tree:\n\(app.debugDescription)")
        app.typeKey("g", modifierFlags: [.command, .shift])
        let goTo = panel.sheets.textFields.firstMatch.exists ? panel.sheets.textFields.firstMatch : app.sheets.textFields.firstMatch
        XCTAssertTrue(goTo.waitForExistence(timeout: 10), "no Go to Folder field. Tree:\n\(app.debugDescription)")
        goTo.typeText(dir.path + "\r")
        let choose = panel.buttons["Choose Folder"]
        XCTAssertTrue(choose.waitForExistence(timeout: 10), "no Choose Folder button. Tree:\n\(panel.debugDescription)")
        choose.click()
        XCTAssertTrue(page(app, containing: "1 sets of identical files").waitForExistence(timeout: 40),
                      "the tool did not report on the chosen folder. Page tree:\n\(app.webViews.firstMatch.debugDescription)")
        XCTAssertTrue(page(app, containing: "3 files").exists)
    }

    func testMacFolderPickerCancelSaysNoFolderWasChosen() {
        let app = launch(path: "/native-duplicates/", pro: true)
        runDuplicatesThroughThePicker(app)
        let panel = app.dialogs.firstMatch
        XCTAssertTrue(panel.waitForExistence(timeout: 20), "the system folder picker never opened")
        panel.buttons["Cancel"].click()
        XCTAssertTrue(page(app, containing: "No folder was chosen").waitForExistence(timeout: 20),
                      "cancel was not reported. Page tree:\n\(app.webViews.firstMatch.debugDescription)")
    }
    #else
    /// UIDocumentPickerViewController is the Files app's own remote UI: it renders in the app's window but its buttons are not in the
    /// accessibility tree, so this drives it by screen position (iPhone portrait) and checks the tool read what was chosen.
    private func tapPicker(_ app: XCUIApplication, _ x: Double, _ y: Double) {
        app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)).tap()
        Thread.sleep(forTimeInterval: 2.5)
    }

    func testFilesFolderPickerChoosesAFolderAndTheToolReadsIt() {
        let app = launch(path: "/native-duplicates/", pro: true)
        runDuplicatesThroughThePicker(app)
        Thread.sleep(forTimeInterval: 6)
        // The picker remembers where it was. Browse twice always ends on the Locations list, whatever it showed first.
        tapPicker(app, 0.716, 0.959)
        tapPicker(app, 0.716, 0.959)
        tapPicker(app, 0.317, 0.353)   // On My iPhone
        tapPicker(app, 0.869, 0.115)   // Open (choose the folder being shown)
        XCTAssertTrue(page(app, containing: "sets of identical files").waitForExistence(timeout: 40),
                      "the tool did not report on the folder chosen in Files. Page tree:\n\(app.webViews.firstMatch.debugDescription)")
    }

    func testFilesFolderPickerDismissedSaysNoFolderWasChosen() {
        let app = launch(path: "/native-duplicates/", pro: true)
        runDuplicatesThroughThePicker(app)
        Thread.sleep(forTimeInterval: 6)
        // Swipe the sheet down: the picker reports it was cancelled.
        let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12))
        from.press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.97)))
        XCTAssertTrue(page(app, containing: "No folder was chosen").waitForExistence(timeout: 30),
                      "dismissing the picker was not reported. Page tree:\n\(app.webViews.firstMatch.debugDescription)")
    }
    #endif
}
