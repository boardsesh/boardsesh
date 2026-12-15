import XCTest

final class NativeFlowTests: XCTestCase {
    @MainActor
    private func capture(_ name: String) {
        let image = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        image.name = name
        image.lifetime = .keepAlways
        add(image)
    }

    @MainActor
    func testGuestJourney() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-completedOnboarding", "NO", "-AppleLanguages", "(en)", "-AppleLocale", "en_US", "-NativeUITests"]
        app.launch()
        let start = app.buttons["Find climbs"]
        XCTAssertTrue(start.waitForExistence(timeout: 15))
        XCTAssertTrue(app.buttons["Sign in or create an account"].exists)
        capture("Welcome")
        start.tap()
        XCTAssertTrue(start.waitForNonExistence(timeout: 15))
        XCTAssertTrue(app.navigationBars["Climbs"].waitForExistence(timeout: 15))
        let first = app.buttons.matching(identifier: "catalog.climb").firstMatch
        XCTAssertTrue(first.waitForExistence(timeout: 10))
        capture("Climbs")
        first.tap()
        XCTAssertTrue(app.buttons["Log a tick"].waitForExistence(timeout: 15))
        capture("Climb")
        app.buttons["Log a tick"].tap()
        XCTAssertTrue(app.buttons["Flash"].waitForExistence(timeout: 15))
        capture("Logbook")
        app.buttons["Flash"].tap()
        app.buttons["Save"].tap()
        XCTAssertTrue(app.buttons["Log a tick"].waitForExistence(timeout: 15))
        app.tabBars.buttons["Record"].tap()
        app.buttons["Start session"].tap()
        capture("Record")
        app.buttons["Pause"].tap()
        app.buttons["Resume"].tap()
        app.buttons["Finish session"].tap()
        app.buttons["Save"].tap()
        XCTAssertTrue(app.buttons["Start session"].waitForExistence(timeout: 15))
        app.tabBars.buttons["Library"].tap()
        XCTAssertTrue(app.navigationBars["Library"].waitForExistence(timeout: 15))
        capture("Library")
        app.tabBars.buttons["You"].tap()
        XCTAssertTrue(app.navigationBars["You"].waitForExistence(timeout: 15))
        capture("Profile")
        app.tabBars.buttons["Home"].tap()
        XCTAssertTrue(app.navigationBars["Home"].waitForExistence(timeout: 15))
        capture("Home")
    }
}
