import XCTest

/// The plans screen of the Suite build (Tools/gen-suite-project.sh), and one App Review picture for each purchase. The simulator has no App
/// Store catalogue, so the products and prices come from the local StoreKit file that the Suite project puts into this test bundle; the
/// open-source project has no such file and skips these. A real purchase is tested in the sandbox.
@MainActor
final class PlansUITests: XCTestCase {
    private var listed = "", ids: [String] = []

    override func setUp() async throws {
        continueAfterFailure = false
        guard let url = Bundle(for: Self.self).url(forResource: "Blade.suite", withExtension: "storekit") else {
            throw XCTSkip("the open-source build has its own plans sheet, tested in BladeUITests")
        }
        let root = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        let once = root["products"] as? [[String: Any]] ?? []
        let plans = (root["subscriptionGroups"] as? [[String: Any]] ?? []).flatMap { $0["subscriptions"] as? [[String: Any]] ?? [] }
        let items: [[String: Any]] = (once + plans).compactMap { item in
            guard let id = item["productID"] as? String, let price = item["displayPrice"] as? String else { return nil }
            var out: [String: Any] = ["id": id, "price": price]
            if item["introductoryOffer"] is [String: Any] { out["trialDays"] = 7 }
            return out
        }
        ids = items.compactMap { $0["id"] as? String }
        listed = String(decoding: try JSONSerialization.data(withJSONObject: items), as: UTF8.self)
    }

    private func launch(_ arguments: [String], language: String = "en") -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment["BLADE_LISTED_PLANS"] = listed
        app.launchArguments = ["-BladeFreshInstall", "YES", "-AppleLanguages", "(\(language))", "-AppleLocale", language == "en" ? "en_US" : language] + arguments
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

    private func check(_ app: XCUIApplication, _ id: String, _ timeout: TimeInterval = 20) {
        XCTAssertTrue(element(app, id).waitForExistence(timeout: timeout), "\(id) is missing. Tree:\n\(app.debugDescription)")
    }

    private func scroll(_ app: XCUIApplication, to id: String) {
        for _ in 0..<14 where !element(app, id).exists || !element(app, id).isHittable { element(app, "SuiteShowcasePage").swipeUp() }
    }

    func testALockedToolOpensThePlansAndCloseReturnsToIt() {
        let app = launch(["-BladeStartTool", "image-optimize"])
        check(app, "unlock-pro", 40)
        press(element(app, "unlock-pro"))
        check(app, "SuiteShowcaseHeadline")
        for plan in ["monthly", "yearly", "lifetime"] { check(app, "SuiteOffer.com.wemiller.blade.pro.\(plan)") }
        XCTAssertTrue(element(app, "SuiteOffer.com.wemiller.blade.pro.yearly").isSelected, "the yearly plan is the one offered")
        XCTAssertTrue(element(app, "SuiteShowcaseBuy").label.contains("7 days free"), element(app, "SuiteShowcaseBuy").label)
        for id in ["SuiteRenewalLine", "SuiteShowcaseRestore", "SuiteShowcaseTerms", "SuiteShowcasePrivacy"] { check(app, id) }
        press(element(app, "SuiteOffer.com.wemiller.blade.pro.lifetime"))
        XCTAssertTrue(element(app, "SuiteShowcaseBuy").label.contains("Lifetime"))
        press(element(app, "SuiteShowcaseClose"))
        XCTAssertTrue(element(app, "SuiteShowcaseHeadline").waitForNonExistence(timeout: 20), "the screen should be gone")
        check(app, "pro-lock")
    }

    func testTheSidebarRowOpensThePlansWithTheBundlesAndTheNote() {
        let app = launch([])
        check(app, "open-plans", 40)
        press(element(app, "open-plans"))
        check(app, "SuiteShowcaseHeadline")
        scroll(app, to: "SuiteBundle.suite")
        press(element(app, "SuiteBundle.suite"))
        for period in ["monthly", "yearly"] { check(app, "SuiteOffer.com.wemiller.blade.suite.suite.\(period)") }
        scroll(app, to: "SuiteBundle.ultimate")
        press(element(app, "SuiteBundle.ultimate"))
        for period in ["monthly", "yearly", "lifetime"] { check(app, "SuiteOffer.com.wemiller.blade.suite.ultimate.\(period)") }
        press(element(app, "SuiteShowcaseBack"))
        check(app, "SuiteOffer.com.wemiller.blade.pro.yearly")
        scroll(app, to: "SuiteSupportNote")
        let note = element(app, "SuiteSupportNote").label
        XCTAssertTrue(note.contains("completely optional") && note.contains("more than 24 apps"), note)
        XCTAssertTrue(note.hasSuffix("the app keeps working either way."), note)
    }

    func testThePlansSpeakGerman() {
        let app = launch(["-BladePlansFocus", "com.wemiller.blade.pro.yearly"], language: "de")
        check(app, "SuiteShowcaseHeadline", 40)
        XCTAssertTrue(element(app, "SuiteShowcaseHeadline").label.contains("Werkzeuge"), element(app, "SuiteShowcaseHeadline").label)
    }

    /// App Review wants a picture for each purchase: the real screen, with that purchase selected.
    func testReviewPictureOfEveryPurchase() {
        XCTAssertEqual(ids.count, 8)
        for id in ids {
            let app = launch(["-BladePlansFocus", id])
            check(app, "SuiteOffer.\(id)", 40)
            XCTAssertTrue(element(app, "SuiteOffer.\(id)").isSelected, "\(id) must be the selected purchase")
            Thread.sleep(forTimeInterval: 3)   // the sheet and its pictures settle
            #if os(macOS)
            let picture = app.windows.firstMatch.screenshot()
            #else
            let picture = XCUIScreen.main.screenshot()
            #endif
            let a = XCTAttachment(screenshot: picture)
            a.name = "review-\(id)"; a.lifetime = .keepAlways; add(a)
            app.terminate()
        }
    }
}
