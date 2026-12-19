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

    private func start(_ tool: String, input: String? = nil, category: String? = nil, pro: Bool = true) -> XCUIApplication {
        let app = XCUIApplication()
        // On the Mac the middle column shows that tool's category, so the list beside the tool is a real one, not 18 collapsed groups.
        var shelf: [String] = []
        #if os(macOS)
        if let category { shelf = ["-BladeStartCategory", category] }
        #endif
        app.launchArguments = shelf + (tool.isEmpty ? [] : ["-BladeStartTool", tool]) + (pro ? ["-BladeProUnlocked", "YES"] : ["-BladeFreshInstall", "YES"])
        app.launchEnvironment["BLADE_HIDE_PLANS"] = "1"   // marketing pictures never show the plans row
        if let input { app.launchEnvironment["BLADE_START_INPUT"] = input }   // JSON in an argument would be read as a property list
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
        // Also written to the guest's /tmp/blade-shots so the pictures can be copied out without opening the result bundle.
        try? FileManager.default.createDirectory(atPath: "/tmp/blade-shots", withIntermediateDirectories: true)
        try? image.pngRepresentation.write(to: URL(fileURLWithPath: "/tmp/blade-shots/\(name).png"))
        #else
        let image = XCUIScreen.main.screenshot()
        #endif
        let a = XCTAttachment(screenshot: image, quality: .original)
        a.name = name; a.lifetime = .keepAlways
        add(a)
    }

    /// No typing anywhere (no keyboard in the pictures): the input arrives as a launch argument.
    func testCaptureStoreScreenshots() {
        let scenes: [(name: String, tool: String, input: String?, category: String)] = [
            ("01-home", "", nil, "text"),
            ("02-json", "json-format", "{\"name\":\"Blade\",\"tools\":[\"json\",\"base64\",\"hash\"],\"runs\":\"on your device\"}", "data"),
            ("03-hashes", "all-hashes", "Blade: every tool runs on your device", "security"),
            ("04-base64", "base64-encode", "Nothing is uploaded. Everything runs on your device.", "encode"),
            ("05-slugify", "slugify", "Ad-free tools that run on your device", "text"),
        ]
        for scene in scenes {
            let app = start(scene.tool, input: scene.input, category: scene.category, pro: false)
            if scene.tool.isEmpty { _ = element(app, "blade-root").waitForExistence(timeout: 60) }
            else { _ = element(app, "tool-output").waitForExistence(timeout: 60) }
            shoot(app, scene.name, settle: scene.tool.isEmpty ? 5 : 3)
            app.terminate()
        }
    }
}
