import XCTest

final class WidgetNavigationTargetTests: XCTestCase {
    private let suite = "com.boardsesh.navigation-tests.\(UUID().uuidString)"
    private lazy var defaults = UserDefaults(suiteName: suite)!
    private let first = WidgetNavigationTarget(sessionId: "party", index: 1, itemUuid: "one")
    private let second = WidgetNavigationTarget(sessionId: "party", index: 2, itemUuid: "two")

    override func setUp() {
        super.setUp()
        defaults.set("party", forKey: SharedConstants.sessionIdKey)
        SharedQueueState.save(items: [item("zero"), item("one"), item("two")], currentIndex: 1, to: defaults)
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suite)
        super.tearDown()
    }

    private func item(_ uuid: String) -> SharedQueueItem {
        // A queue can contain two picks of the same climb.
        SharedQueueItem(
            uuid: uuid, climbUuid: "same-climb", climbName: "Climb", difficulty: "6c",
            angle: 40, frames: "p1r12", setterUsername: "setter"
        )
    }

    private func move(_ target: WidgetNavigationTarget) -> [String: Any] {
        [
            "sessionId": target.sessionId,
            "currentIndex": target.index,
            "queueItemUuid": target.itemUuid,
            "needsMutationFallback": true
        ]
    }

    func testEarlierPressFinishingAfterTheNextMoveCannotRewindOrRequestFallback() throws {
        XCTAssertTrue(first.isCurrent(in: defaults))
        // The first press is still waiting on ActivityKit when the next one finishes.
        SharedQueueState.saveCurrentIndex(second.index, to: defaults)
        XCTAssertTrue(second.isCurrent(in: defaults))
        XCTAssertFalse(first.isCurrent(in: defaults))
        XCTAssertNil(WidgetNavigationTarget.currentQueue(for: move(first), in: defaults))
        let latest = try XCTUnwrap(WidgetNavigationTarget.currentQueue(for: move(second), in: defaults))
        XCTAssertEqual(latest.currentIndex, second.index)
        XCTAssertEqual(latest.items[latest.currentIndex].uuid, second.itemUuid)
    }

    func testServerWaitAllowsTheStartOrEchoButCannotOverwriteAnotherMove() {
        let start = item("zero")
        SharedQueueState.saveCurrentIndex(0, to: defaults)
        XCTAssertTrue(first.isCurrent(in: defaults, orStartingItem: start))
        SharedQueueState.saveCurrentIndex(1, to: defaults)
        XCTAssertTrue(first.isCurrent(in: defaults, orStartingItem: start))
        SharedQueueState.saveCurrentIndex(2, to: defaults)
        XCTAssertFalse(first.isCurrent(in: defaults, orStartingItem: start))
    }

    func testSlotReplacementInvalidatesTheMoveEvenIfTheClimbIsUnchanged() {
        SharedQueueState.save(items: [item("zero"), item("replacement")], currentIndex: 1, to: defaults)
        XCTAssertFalse(first.isCurrent(in: defaults))
        XCTAssertNil(WidgetNavigationTarget.currentQueue(for: move(first), in: defaults))
    }

    func testSessionChangeInvalidatesTheMoveEvenIfTheQueueIsUnchanged() {
        defaults.set("other-party", forKey: SharedConstants.sessionIdKey)
        XCTAssertFalse(first.isCurrent(in: defaults))
        XCTAssertNil(WidgetNavigationTarget.currentQueue(for: move(first), in: defaults))
    }

    func testLegacyDirectionOnlyPressUsesTheCurrentQueue() {
        XCTAssertEqual(WidgetNavigationTarget.currentQueue(for: nil, in: defaults)?.currentIndex, first.index)
    }
}
