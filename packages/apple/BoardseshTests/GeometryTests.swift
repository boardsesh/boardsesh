import XCTest
@testable import Boardsesh

final class GeometryTests: XCTestCase {
    func testLayoutBoundsAndSetSelection() throws {
        XCTAssertFalse(CatalogLayout.all.isEmpty)
        for layout in CatalogLayout.all {
            for size in layout.sizes {
                let config = layout.config(for: size)
                let geometry = BoardGeometry(board: config)
                XCTAssertGreaterThan(geometry.aspectRatio, 0, config.hardwareKey)
                XCTAssertFalse(geometry.holds.isEmpty, config.hardwareKey)
                let holdIDs = Set(geometry.holds.map(\.id))
                XCTAssertEqual(holdIDs.count, geometry.holds.count, config.hardwareKey)
                XCTAssertTrue(geometry.holds.allSatisfy {
                    $0.x > 0 && $0.x < 1 && $0.y > 0 && $0.y < 1
                }, config.hardwareKey)
                // MoonBoard screw-on feet have no numbered cells. Its setup selects all sets.
                if config.boardName == "moonboard" { continue }
                XCTAssertEqual(geometry.imageURLs.count, config.setIds.count, config.hardwareKey)
                var union = Set<Int>()
                for setID in config.setIds {
                    var single = config
                    single.setIds = [setID]
                    let selected = BoardGeometry(board: single)
                    XCTAssertFalse(selected.holds.isEmpty, single.hardwareKey)
                    union.formUnion(selected.holds.map(\.id))
                }
                XCTAssertEqual(union, holdIDs, config.hardwareKey)
            }
        }
    }

    func testBundledClimbsHaveMatchingPlacementsAndRoles() throws {
        XCTAssertFalse(Catalog.samples.isEmpty)
        for climb in Catalog.samples {
            let ids = Set(BoardGeometry(board: climb.board).holds.map(\.id))
            let frames = BoardFrames.decode(climb.frames)
            XCTAssertFalse(frames.isEmpty, climb.name)
            for frame in frames {
                XCTAssertFalse(frame.isEmpty, climb.name)
                XCTAssertEqual(BoardFrames.decode(BoardFrames.encode(frame)), [frame])
                for (id, code) in frame {
                    XCTAssertTrue(ids.contains(id), climb.name)
                    XCTAssertNotNil(BoardRole(code: code, board: climb.board), climb.name)
                }
            }
        }
    }

    func testQuotedDeltaOffRepeatAndAbsoluteFrame() {
        let frames = BoardFrames.decode("p1r42p2r43,\"x2p3r44,\",p5r41x5p6r43,")
        XCTAssertEqual(frames, [[1: 42, 2: 43], [1: 42, 3: 44], [1: 42, 3: 44], [6: 43]])
        XCTAssertEqual(BoardFrames.decode(""), [])
        XCTAssertEqual(BoardFrames.encode([53: 44, 1: 42]), "p1r42p53r44")
    }

    func testMoonBoardCoordinatesAndTensionMirrors() throws {
        let moon = try XCTUnwrap(Catalog.presets.first { $0.boardName == "moonboard" })
        let grid = BoardGeometry(board: moon)
        XCTAssertFalse(grid.canMirror)
        XCTAssertEqual(grid.holds.first { $0.id == 1 }?.moonCoordinate, "A1")
        XCTAssertEqual(grid.holds.first { $0.id == 198 }?.moonCoordinate, "K18")

        let mirror = try XCTUnwrap(Catalog.presets.first { $0.boardName == "tension" && $0.layoutId == 10 })
        let geometry = BoardGeometry(board: mirror)
        XCTAssertTrue(geometry.canMirror)
        let pairs = Dictionary(uniqueKeysWithValues: geometry.holds.map { ($0.id, $0.mirrorID) })
        for hold in geometry.holds {
            let twin = try XCTUnwrap(hold.mirrorID)
            XCTAssertEqual(pairs[twin] ?? nil, hold.id)
        }
    }
}
