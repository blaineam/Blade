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

        // 3. A native network tool (Pro).
        app = start("native-dns-lookup")
        _ = app.textViews["tool-input"].waitForExistence(timeout: 60)
        shoot(app, "03-dns")
        app.terminate()

        // 4. A folder tool (Pro).
        app = start("native-duplicates")
        _ = element(app, "run").waitForExistence(timeout: 60)
        shoot(app, "04-duplicates")
        app.terminate()

        // 5. A heavy conversion tool (Pro).
        app = start("image-optimize")
        _ = element(app, "choose-files").waitForExistence(timeout: 60)
        shoot(app, "05-image")
        app.terminate()

        // 6. What a locked tool looks like, with the plans sheet open.
        app = start("native-wake-on-lan", pro: false)
        let unlock = element(app, "unlock-pro")
        if unlock.waitForExistence(timeout: 60) {
            press(unlock)
            _ = app.buttons["paywall-close"].waitForExistence(timeout: 20)
        }
        shoot(app, "06-plans", settle: 5)
        app.terminate()
    }
}
