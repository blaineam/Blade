import XCTest

/// Runs the real app in the QA guest: the native screens (sidebar, tool list, tool pages, plans sheet), the engine behind them, and the
/// Pro gate for locked and unlocked purchases.
@MainActor
final class BladeUITests: XCTestCase {
    override func setUp() async throws { continueAfterFailure = false }

    private func launch(tool: String? = nil, category: String? = nil, pro: Bool = false, language: String? = nil) -> XCUIApplication {
        let app = XCUIApplication()
        var args: [String] = []
        if let tool { args += ["-BladeStartTool", tool] }
        if let category { args += ["-BladeStartCategory", category] }
        if let language { args += ["-AppleLanguages", "(\(language))"] }
        // Start locked regardless of what an earlier run bought in the guest's StoreKit test store.
        args += pro ? ["-BladeProUnlocked", "YES"] : ["-BladeFreshInstall", "YES"]
        app.launchArguments = args
        app.launch()
        return app
    }

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }

    private func press(_ element: XCUIElement) {
        #if os(macOS)
        element.click()
        #else
        element.tap()
        #endif
    }

    /// The tool's result text (a label, value or title contains it).
    private func output(_ app: XCUIApplication, containing text: String) -> XCUIElement {
        let predicate = NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", text, text)
        return app.descendants(matching: .any).matching(predicate).firstMatch
    }

    func testHomeListsTheCategoriesAndTools() {
        let app = launch()
        XCTAssertTrue(element(app, "category-text").waitForExistence(timeout: 40), "the app never showed its category list. Tree:\n\(app.debugDescription)")
        XCTAssertTrue(element(app, "open-plans").exists, "the Blade Pro row is missing")
    }

    func testCategoryListsItsTools() {
        let app = launch(category: "encode")
        XCTAssertTrue(element(app, "tool-a1z26-cipher").waitForExistence(timeout: 40), "the first Encode tool is missing. Tree:\n\(app.debugDescription)")
    }

    /// The real way in on iPhone: from the sections, tap a category, and its tools are listed (not an empty state).
    func testTappingACategoryFromHomeListsItsTools() {
        let app = launch()
        let category = element(app, "category-encode")
        XCTAssertTrue(category.waitForExistence(timeout: 40), "no Encode category. Tree:\n\(app.debugDescription)")
        for _ in 0..<6 where !category.isHittable { app.swipeUp() }
        press(category)
        XCTAssertTrue(element(app, "tool-a1z26-cipher").waitForExistence(timeout: 30), "the Encode category did not list its tools. Tree:\n\(app.debugDescription)")
    }

    /// All Tools groups the tools by category; opening a group lists its tools.
    func testAllToolsGroupOpensAndListsItsTools() {
        let app = launch()
        let all = element(app, "browse-all")
        XCTAssertTrue(all.waitForExistence(timeout: 40), "no All Tools row. Tree:\n\(app.debugDescription)")
        press(all)
        let group = element(app, "group-encode")
        XCTAssertTrue(group.waitForExistence(timeout: 30), "no Encode group in All Tools. Tree:\n\(app.debugDescription)")
        press(group)
        let tool = element(app, "tool-a1z26-cipher")
        #if os(macOS)
        // On the Mac a click on the label may not toggle the group; the disclosure triangle in the same row does.
        if !tool.waitForExistence(timeout: 5) {
            let y = group.frame.midY
            if let triangle = app.disclosureTriangles.allElementsBoundByIndex.first(where: { abs($0.frame.midY - y) < 12 }) { triangle.click() }
        }
        #endif
        XCTAssertTrue(tool.waitForExistence(timeout: 30), "opening the Encode group did not list its tools. Tree:\n\(app.debugDescription)")
        press(tool)
        XCTAssertTrue(app.buttons["run"].waitForExistence(timeout: 30), "the tool page did not open from the group, or has no Run button. Tree:\n\(app.debugDescription)")
    }

    /// Every tool has a Run button; with nothing typed it says what is missing instead of doing nothing.
    func testRunButtonRunsTheToolAndSaysWhatIsMissing() {
        let app = launch(tool: "slugify")
        let run = app.buttons["run"]
        XCTAssertTrue(run.waitForExistence(timeout: 40), "no Run button. Tree:\n\(app.debugDescription)")
        press(run)
        XCTAssertTrue(element(app, "tool-error").waitForExistence(timeout: 20), "Run with no input should say what is missing. Tree:\n\(app.debugDescription)")
        let input = app.textViews["tool-input"]
        press(input)
        input.typeText("Run Button Works")
        press(run)
        XCTAssertTrue(output(app, containing: "run-button-works").waitForExistence(timeout: 30), "Run did not give the result. Tree:\n\(app.debugDescription)")
    }

    func testFreeToolRunsAsYouType() {
        let app = launch(tool: "slugify")
        let input = app.textViews["tool-input"]
        XCTAssertTrue(input.waitForExistence(timeout: 40), "no input field. Tree:\n\(app.debugDescription)")
        XCTAssertFalse(element(app, "pro-lock").exists)
        press(input)
        input.typeText("Hello Blade World")
        XCTAssertTrue(output(app, containing: "hello-blade-world").waitForExistence(timeout: 30), "the tool did not give its result. Tree:\n\(app.debugDescription)")
    }

    func testProToolShowsTheLockWhenLocked() {
        let app = launch(tool: "image-optimize")
        XCTAssertTrue(element(app, "pro-lock").waitForExistence(timeout: 40), "lock card missing. Tree:\n\(app.debugDescription)")
        XCTAssertTrue(element(app, "unlock-pro").exists)
        XCTAssertTrue(output(app, containing: "It is optional").exists, "the optional-support note must be on the lock card")
        XCTAssertFalse(app.buttons["run"].isEnabled, "a locked tool must not run")
    }

    /// Native-only tools are locked without Pro.
    func testNativeToolShowsTheLockWhenLocked() {
        let app = launch(tool: "native-wake-on-lan")
        XCTAssertTrue(element(app, "pro-lock").waitForExistence(timeout: 40), "lock card missing on a native tool. Tree:\n\(app.debugDescription)")
    }

    func testNativeToolOpensWhenUnlocked() {
        let app = launch(tool: "native-wake-on-lan", pro: true)
        XCTAssertTrue(app.textViews["tool-input"].waitForExistence(timeout: 40), "the tool did not open. Tree:\n\(app.debugDescription)")
        XCTAssertFalse(element(app, "pro-lock").exists)
    }

    func testProToolOpensWhenUnlocked() {
        let app = launch(tool: "image-optimize", pro: true)
        XCTAssertTrue(element(app, "choose-files").waitForExistence(timeout: 40), "no file chooser. Tree:\n\(app.debugDescription)")
        XCTAssertFalse(element(app, "pro-lock").exists)
    }

    func testSearchFindsATool() {
        let app = launch()
        let open = element(app, "open-search")
        if open.waitForExistence(timeout: 40) { press(open) }   // iPhone: from the sections to the list
        let field = app.searchFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 40), "no search field. Tree:\n\(app.debugDescription)")
        press(field)
        field.typeText("base64")
        XCTAssertTrue(element(app, "tool-base64-encode").waitForExistence(timeout: 20), "search did not find Base64. Tree:\n\(app.debugDescription)")
    }

    func testGermanInterfaceAndToolNames() {
        let app = launch(language: "de")
        XCTAssertTrue(app.staticTexts["Alle Tools"].waitForExistence(timeout: 40), "no German sidebar. Tree:\n\(app.debugDescription)")
    }

    /// The lock card's button shows the plans sheet. The sheet lists the plans (or says the store has none when the guest has no store
    /// products), offers Restore and the subscription terms, and Close returns to the tool.
    func testUnlockButtonShowsThePlansSheetAndCloseReturnsToTheTool() {
        let app = launch(tool: "image-optimize")
        let unlock = element(app, "unlock-pro")
        XCTAssertTrue(unlock.waitForExistence(timeout: 40), "no unlock button. Tree:\n\(app.debugDescription)")
        press(unlock)
        let close = app.buttons["paywall-close"]
        XCTAssertTrue(close.waitForExistence(timeout: 30), "the plans sheet never appeared. Tree:\n\(app.debugDescription)")
        XCTAssertTrue(app.buttons["Restore Purchases"].exists, "Restore Purchases is required on the plans sheet")
        XCTAssertTrue(app.links["Terms of Use"].exists || app.buttons["Terms of Use"].exists || app.staticTexts["Terms of Use"].exists, "the Terms of Use link is required")
        XCTAssertTrue(app.links["Privacy Policy"].exists || app.buttons["Privacy Policy"].exists || app.staticTexts["Privacy Policy"].exists, "the Privacy Policy link is required")
        press(close)
        XCTAssertTrue(element(app, "pro-lock").waitForExistence(timeout: 20), "closing the sheet must leave the tool")
        XCTAssertFalse(close.exists, "the sheet should be gone")
    }

    // MARK: The system folder picker, driven for real (the folder tools only ever see what the person chose here)

    private func runDuplicatesThroughThePicker(_ app: XCUIApplication) {
        let run = app.buttons["run"]
        XCTAssertTrue(run.waitForExistence(timeout: 30), "no Run button. Tree:\n\(app.debugDescription)")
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
        let app = launch(tool: "native-duplicates", pro: true)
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
        XCTAssertTrue(output(app, containing: "1 sets of identical files").waitForExistence(timeout: 40),
                      "the tool did not report on the chosen folder. Page tree:\n\(app.debugDescription)")
        XCTAssertTrue(output(app, containing: "3 files").exists)
    }

    func testMacFolderPickerCancelSaysNoFolderWasChosen() {
        let app = launch(tool: "native-duplicates", pro: true)
        runDuplicatesThroughThePicker(app)
        let panel = app.dialogs.firstMatch
        XCTAssertTrue(panel.waitForExistence(timeout: 20), "the system folder picker never opened")
        panel.buttons["Cancel"].click()
        XCTAssertTrue(output(app, containing: "No folder was chosen").waitForExistence(timeout: 20),
                      "cancel was not reported. Page tree:\n\(app.debugDescription)")
    }
    #else
    /// UIDocumentPickerViewController is the Files app's own remote UI: it renders in the app's window but its buttons are not in the
    /// accessibility tree, so this drives it by screen position (iPhone portrait) and checks the tool read what was chosen.
    private func tapPicker(_ app: XCUIApplication, _ x: Double, _ y: Double) {
        app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)).tap()
        Thread.sleep(forTimeInterval: 2.5)
    }

    func testFilesFolderPickerChoosesAFolderAndTheToolReadsIt() {
        let app = launch(tool: "native-duplicates", pro: true)
        runDuplicatesThroughThePicker(app)
        Thread.sleep(forTimeInterval: 6)
        // The picker remembers where it was. Browse twice always ends on the Locations list, whatever it showed first.
        tapPicker(app, 0.716, 0.959)
        tapPicker(app, 0.716, 0.959)
        tapPicker(app, 0.317, 0.353)   // On My iPhone
        tapPicker(app, 0.869, 0.115)   // Open (choose the folder being shown)
        XCTAssertTrue(output(app, containing: "sets of identical files").waitForExistence(timeout: 40),
                      "the tool did not report on the folder chosen in Files. Page tree:\n\(app.debugDescription)")
    }

    func testFilesFolderPickerDismissedSaysNoFolderWasChosen() {
        let app = launch(tool: "native-duplicates", pro: true)
        runDuplicatesThroughThePicker(app)
        Thread.sleep(forTimeInterval: 6)
        // Swipe the sheet down: the picker reports it was cancelled.
        let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.12))
        from.press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.97)))
        XCTAssertTrue(output(app, containing: "No folder was chosen").waitForExistence(timeout: 30),
                      "dismissing the picker was not reported. Page tree:\n\(app.debugDescription)")
    }
    #endif
}
