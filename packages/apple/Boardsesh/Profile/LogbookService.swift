import Foundation

private struct AccountAscents: Decodable {
    struct Page: Decodable {
        let items: [Ascent]
        let hasMore: Bool
    }

    struct Ascent: Decodable {
        struct Geometry: Decodable {
            let layoutId: Int
            let sizeId: Int
            let setIds: [Int]
        }

        let uuid: String
        let climbUuid: String
        let climbName: String
        let boardType: String
        let setterUsername: String?
        let angle: Int
        let layoutId: Int?
        let renderBoard: Geometry?
        let status: TickOutcome
        let isMirror: Bool
        let attemptCount: Int
        let quality: Int?
        let comment: String
        let climbedAt: String
        let difficultyName: String?
        let consensusDifficultyName: String?
        let frames: String?

        func tick() throws -> Tick {
            guard let date = LogbookService.date(from: climbedAt) else { throw LogbookError.invalidResponse }
            let board = BoardConfig(
                boardName: boardType,
                layoutId: renderBoard?.layoutId ?? layoutId ?? 0,
                sizeId: renderBoard?.sizeId ?? 0,
                setIds: renderBoard?.setIds ?? [],
                angle: angle
            )
            let climb = Climb(
                uuid: climbUuid, name: climbName, setter: setterUsername ?? "",
                difficulty: difficultyName ?? consensusDifficultyName ?? "",
                frames: frames ?? "", board: board, mirrored: isMirror
            )
            return Tick(
                id: UUID(uuidString: uuid) ?? UUID(), climb: climb, date: date, outcome: status,
                attempts: attemptCount, notes: comment, rating: quality ?? 0, serverID: uuid
            )
        }
    }

    let userAscentsFeed: Page
}

struct TickPrivacy: Decodable {
    let enabled: Bool
    let isPrivate: Bool
    let privacyRevision: Int
}

private struct TickReceipt: Decodable {
    struct Record: Decodable {
        let uuid: String
        let userId: String
        let status: TickOutcome
        let attemptCount: Int
        let comment: String
        let quality: Int?
    }

    let result: Record
}

private enum LogbookError: Error {
    case invalidResponse
}

@MainActor
enum LogbookService {
    /// The database stores a timestamp without a zone as UTC. Feed responses can
    /// contain either that wall-clock representation or an ISO 8601 instant.
    nonisolated static func date(from timestamp: String) -> Date? {
        var instant = timestamp.replacingOccurrences(of: " ", with: "T")
        if !instant.dropFirst(10).contains(where: { "Z+-".contains($0) }) {
            instant += "Z"
        }
        return (try? Date(instant, strategy: .iso8601.time(includingFractionalSeconds: true)))
            ?? (try? Date(instant, strategy: .iso8601))
    }

    /// Fetch a snapshot before merging. Never discard on-device ticks or overwrite concurrent edits.
    static func importLogbook(into store: AppStore, userID: String) async throws {
        let document = """
            query AppleLogbook($user: ID!, $offset: Int!) {
              userAscentsFeed(userId: $user, input: { limit: 50, offset: $offset, statusMode: "both" }) {
                hasMore
                items {
                  uuid climbUuid climbName setterUsername boardType layoutId angle isMirror
                  status attemptCount quality comment climbedAt difficultyName consensusDifficultyName frames
                  renderBoard { layoutId sizeId setIds }
                }
              }
            }
            """
        var imported: [Tick] = []
        var offset = 0
        while true {
            try Task.checkCancellation()
            guard store.userId == userID else { throw CancellationError() }
            let response: AccountAscents = try await store.api.query(
                document, variables: ["user": userID, "offset": offset]
            )
            let page = response.userAscentsFeed
            imported += try page.items.map { try $0.tick() }
            if !page.hasMore { break }
            guard !page.items.isEmpty else { throw LogbookError.invalidResponse }
            offset += page.items.count
        }
        try Task.checkCancellation()
        guard store.userId == userID else { throw CancellationError() }
        var ids = Set(store.ticks.map(\.id))
        var remote = Set(store.ticks.compactMap(\.serverID))
        let additions = imported.filter {
            guard let key = $0.serverID else { return false }
            return remote.insert(key).inserted && ids.insert($0.id).inserted
        }
        store.ticks.append(contentsOf: additions)
    }

    static func hasHistory(for climb: Climb, in store: AppStore) async throws -> Bool {
        struct Response: Decodable {
            struct Entry: Decodable { let uuid: String }
            let ticks: [Entry]
        }
        let response: Response = try await store.api.query(
            "query AppleTickHistory($input: GetTicksInput!) { ticks(input: $input) { uuid } }",
            variables: ["input": ["boardType": climb.board.boardName, "climbUuids": [climb.uuid]] as [String: Any]]
        )
        return !response.ticks.isEmpty
    }

    static func privacy(in store: AppStore) async throws -> TickPrivacy {
        struct Response: Decodable { let privacySettings: TickPrivacy }
        let response: Response = try await store.api.query(
            "query AppleTickPrivacy { privacySettings { enabled isPrivate privacyRevision } }"
        )
        return response.privacySettings
    }

    static func save(
        _ tick: Tick, to store: AppStore, userID: String,
        privacy: TickPrivacy?, audience: String?
    ) async throws -> Tick {
        guard store.userId == userID else { throw CancellationError() }
        var input: [String: Any] = [
            "status": tick.outcome.rawValue, "attemptCount": tick.attempts,
            "comment": tick.notes, "climbedAt": tick.date.ISO8601Format(.iso8601.time(includingFractionalSeconds: true))
        ]
        input["quality"] = tick.rating > 0 ? tick.rating as Any : NSNull()
        let fields = "{ uuid userId status attemptCount comment quality }"
        let response: TickReceipt
        if let id = tick.serverID {
            let document = """
                mutation AppleEditTick($id: ID!, $input: UpdateTickInput!) {
                  result: updateTick(uuid: $id, input: $input) \(fields)
                }
                """
            response = try await store.api.query(document, variables: ["id": id, "input": input])
        } else {
            if let privacy, privacy.enabled, let audience {
                input["privacy"] = ["audience": audience, "privacyRevision": privacy.privacyRevision] as [String: Any]
            }
            let climb = tick.climb
            let board = climb.board
            input["uuid"] = tick.id.uuidString.lowercased()
            input["boardType"] = board.boardName
            input["climbUuid"] = climb.uuid
            input["angle"] = board.angle
            input["isMirror"] = climb.mirrored
            input["isBenchmark"] = false
            if board.layoutId > 0 { input["layoutId"] = board.layoutId }
            if board.sizeId > 0 { input["sizeId"] = board.sizeId }
            if !board.setIds.isEmpty { input["setIds"] = board.setIds.map(String.init).joined(separator: ",") }
            let document = """
                mutation AppleSaveTick($input: SaveTickInput!) {
                  result: saveTick(input: $input) \(fields)
                }
                """
            response = try await store.api.query(document, variables: ["input": input])
        }
        let record = response.result
        guard userID == store.userId, record.userId == userID else { throw CancellationError() }
        var saved = tick
        saved.serverID = record.uuid
        saved.outcome = record.status
        saved.notes = record.comment
        saved.attempts = record.attemptCount
        saved.rating = record.quality ?? 0
        return saved
    }
}
