import XCTest
@testable import Boardsesh

final class JournalTests: XCTestCase {
    @MainActor
    func testQueuePersistsUniqueVariantsAndSurvivesBoardChanges() throws {
        let directory = URL.temporaryDirectory.appending(path: UUID().uuidString)
        let account = AccountSession()
        let store = AppStore(account: account, directory: directory)
        let original = try XCTUnwrap(Catalog.samples.first)
        var mirrored = original
        mirrored.mirrored = true
        var steeper = original
        steeper.board.angle += 5
        store.enqueue(contentsOf: [original, original, mirrored, steeper])
        store.play(original)
        store.toggleFavorite(steeper)
        let restored = AppStore(account: account, directory: directory)
        XCTAssertEqual(restored.queue, [original, mirrored, steeper])
        XCTAssertEqual(restored.current, original)
        XCTAssertTrue(restored.isFavorite(steeper))
        restored.board = Catalog.presets[1]
        XCTAssertNil(restored.current)
        XCTAssertEqual(restored.queue.count, 3)
    }

    @MainActor
    func testSessionExcludesHistoricalImportsAndPausedTicks() throws {
        let directory = URL.temporaryDirectory.appending(path: UUID().uuidString)
        let store = AppStore(account: AccountSession(), directory: directory)
        let climb = try XCTUnwrap(Catalog.samples.first)
        let start = Date(timeIntervalSince1970: 1_800_000_000)
        store.recording = RecordedSession(start: start)
        let send = Tick(climb: climb, date: start.addingTimeInterval(1), outcome: .flash)
        store.ticks = [Tick(climb: climb, date: start.addingTimeInterval(-1), outcome: .attempt), send]
        store.recording?.pausedAt = start.addingTimeInterval(10)
        store.ticks.append(Tick(climb: climb, date: start.addingTimeInterval(12), outcome: .attempt))
        store.finishRecording()
        XCTAssertNil(store.recording)
        let session = try XCTUnwrap(store.sessions.first)
        XCTAssertEqual(session.tickIDs, [send.id])
        XCTAssertEqual(session.elapsed(at: .now), 10)
    }

    func testSharingExcludesDraftsAndUsesNumericBoardPath() throws {
        var climb = try XCTUnwrap(Catalog.samples.first)
        climb.uuid = "00000000-0000-0000-0000-000000000001"
        XCTAssertEqual(climb.publicURL?.path, "/kilter/8/25/26,27,28,29/35/view/\(climb.uuid)")
        climb.uuid = "local-" + climb.uuid
        XCTAssertNil(climb.publicURL)
    }

    func testResumeExcludesPausedTime() {
        let start = Date()
        var session = RecordedSession(start: start, pausedAt: start.addingTimeInterval(10))
        session.resume(at: start.addingTimeInterval(50))
        XCTAssertEqual(session.elapsed(at: start.addingTimeInterval(55)), 15)
    }

    func testStatisticsDistinguishSendsFromRepeats() throws {
        let climb = try XCTUnwrap(Catalog.samples.first)
        var steeper = climb
        steeper.board.angle += 5
        let summary = LogbookSummary([
            Tick(climb: climb, outcome: .flash), Tick(climb: steeper, outcome: .send)
        ])
        XCTAssertEqual(summary.firstSends.count, 1)
        XCTAssertEqual(summary.flashes, 1)
    }
}
