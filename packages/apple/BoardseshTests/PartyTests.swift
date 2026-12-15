import XCTest
@testable import Boardsesh

final class PartyTests: XCTestCase {
    @MainActor
    func testInvitationFormats() {
        for invite in [
            "  abc-123  ",
            "https://www.boardsesh.com/es/join/abc-123?utm=ref",
            "https://boardsesh.com/join/abc-123",
            "com.boardsesh.app://join/abc-123",
            "boardsesh-native://join/abc-123"
        ] {
            XCTAssertEqual(PartyLobby.sessionID(invite), "abc-123")
        }
    }

    @MainActor
    func testInvalidInvitationsDoNotReachTheBackend() {
        for invite in [
            "", "abc/123", "abc 123", String(repeating: "x", count: 101),
            "https://other.example/join/abc", "https://www.boardsesh.com/join/abc/def",
            "http://www.boardsesh.com/join/abc", "boardsesh-native://other/abc"
        ] {
            XCTAssertNil(PartyLobby.sessionID(invite))
        }
    }

    func testHostStartsOffTheMapWithLinkAccess() throws {
        let board = BoardConfig(boardName: "kilter", layoutId: 8, sizeId: 25, setIds: [29, 26], angle: 35)
        let (_, variables) = PartyRequest.start(name: "Lunch", board: board).operation
        let input = try XCTUnwrap(variables["input"] as? [String: Any])
        XCTAssertEqual(input["name"] as? String, "Lunch")
        XCTAssertEqual(input["discoverable"] as? Bool, false)
        XCTAssertEqual(input["audience"] as? String, "unlisted")
        XCTAssertEqual(input["boardPath"] as? String, "kilter/8/25/26,29/35")
    }

    func testJoiningUsesPositionalBoardGuardAndOmitsUnknownGuestName() {
        let path = "kilter/8/25/26,27,28,29/35"
        let (_, variables) = PartyRequest.join(id: "session", path: path, username: nil).operation
        XCTAssertNil(variables["user"])
        XCTAssertEqual(variables["expected"] as? String, path)
        let (_, named) = PartyRequest.join(id: "session", path: "/b/my-wall/30", username: "Alex").operation
        XCTAssertNil(named["expected"])
        XCTAssertEqual(named["user"] as? String, "Alex")
    }

    func testRoomPreviewHandlesLocaleAndMissingQueue() throws {
        let response = """
            {"id":"test","boardPath":"/es/kilter/8/25/26,27/35/list","users":[]}
            """
        let room = try JSONDecoder().decode(PartySession.self, from: Data(response.utf8))
        XCTAssertNil(room.queueState)
        XCTAssertEqual(room.board?.hardwareKey, "kilter/8/25/26,27")
        XCTAssertEqual(room.board?.angle, 35)
    }

    func testBetaLinksOnlyOpenKnownPlatformsAndStripInstagramAttribution() {
        let instagram = BetaClip.validated("https://instagram.com/reel/abc/?igsh=secret")
        XCTAssertEqual(instagram?.absoluteString, "https://instagram.com/reel/abc/")
        XCTAssertNotNil(BetaClip.validated("https://vm.tiktok.com/abc"))
        XCTAssertNil(BetaClip.validated("https://tiktok.com.other.example/reel/abc"))
        XCTAssertNil(BetaClip.validated("http://tiktok.com/abc"))
        XCTAssertNil(BetaClip.validated("https://user@tiktok.com/abc"))
    }
}
