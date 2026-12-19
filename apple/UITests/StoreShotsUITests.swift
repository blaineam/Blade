import XCTest

/// Captures the App Store screenshots from the real app. Not part of the normal run: it only does anything when the runner is started with
/// TEST_RUNNER_BLADE_SHOTS=1 (or the BladeShots default on macOS), and it saves each picture as a kept attachment (export with `xcresulttool export attachments`).
@MainActor
final class StoreShotsUITests: XCTestCase {
    override func setUp() async throws {
        continueAfterFailure = true
        // TEST_RUNNER_BLADE_SHOTS=1 (simulators) or `defaults write -g BladeShots -bool true` in the guest (macOS) turns it on.
        let on = ProcessInfo.processInfo.environment["BLADE_SHOTS"] == "1" || UserDefaults.standard.bool(forKey: "BladeShots")
        try XCTSkipUnless(on, "store screenshots only run on request")
    }

    private func start(_ tool: String, pro: Bool = true) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = (tool.isEmpty ? [] : ["-BladeStartTool", tool]) + (pro ? ["-BladeProUnlocked", "YES"] : ["-BladeFreshInstall", "YES"])
        app.launch()
        return app
    }

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }

    private func press(_ e: XCUIElement) {
        #if os(macOS)
        e.click()
        #else
        e.tap()
        #endif
    }

    private func shoot(_ app: XCUIApplication, _ name: String, settle: TimeInterval = 4) {
        Thread.sleep(forTimeInterval: settle)
        #if os(iOS)
        // The keyboard would cover the result: a downward drag on the form dismisses it (the form dismisses it on scroll).
        if app.keyboards.count > 0 { app.swipeDown(); Thread.sleep(forTimeInterval: 1.5) }
        #endif
        #if os(macOS)
        let image = app.windows.firstMatch.screenshot()
        #else
        let image = XCUIScreen.main.screenshot()
        #endif
        let a = XCTAttachment(screenshot: image, quality: .original)
        a.name = name; a.lifetime = .keepAlways
        add(a)
    }

    func testCaptureStoreScreenshots() {
        // 1. Home.
        var app = start("")
        _ = element(app, "blade-root").waitForExistence(timeout: 60)
        shoot(app, "01-home", settle: 6)
        app.terminate()

        // 2. A free tool with real input.
        app = start("json-format")
        let input = app.textViews["tool-input"]
        if input.waitForExistence(timeout: 60) {
            press(input)
            input.typeText("{\"name\":\"Blade\",\"tools\":[\"json\",\"base64\",\"hash\"],\"native\":true}")
        }
        shoot(app, "02-json", settle: 3)
        app.terminate()

        // 3. Hashes of the typed text.
        app = start("all-hashes")
        let hashInput = app.textViews["tool-input"]
        if hashInput.waitForExistence(timeout: 60) { press(hashInput); hashInput.typeText("Blade: every tool runs on your device") }
        shoot(app, "03-hashes", settle: 3)
        app.terminate()

        // 4. A heavy conversion tool (Pro).
        app = start("image-optimize")
        _ = element(app, "choose-files").waitForExistence(timeout: 60)
        shoot(app, "04-image")
        app.terminate()

        // 5. One more free tool with a result.
        app = start("slugify")
        let slugInput = app.textViews["tool-input"]
        if slugInput.waitForExistence(timeout: 60) { press(slugInput); slugInput.typeText("Ad-free tools that run on your device") }
        shoot(app, "05-slugify", settle: 3)
        app.terminate()
    }
}
