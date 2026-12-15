import Foundation
import Observation

struct PartySession: Decodable, Identifiable {
    struct Participant: Decodable, Identifiable {
        let id, username, connectionState: String
    }
    struct Slot: Decodable, Identifiable {
        let uuid: String
        let climb: Item
        var id: String { uuid }
    }
    struct Item: Decodable {
        let uuid, name, difficulty, frames, setter_username: String
        let layoutId: Int?
        let boardType: String?
        let angle, ascensionist_count: Int
        let mirrored: Bool?
        let stars: Double

        func resolve(_ board: BoardConfig?) -> Climb? {
            guard var board, (boardType ?? board.boardName) == board.boardName,
                  (layoutId ?? board.layoutId) == board.layoutId else { return nil }
            board.angle = angle
            return Climb(uuid: uuid, name: name, setter: setter_username, difficulty: difficulty,
                         frames: frames, board: board, stars: stars, ascents: ascensionist_count,
                         mirrored: mirrored ?? false)
        }
    }
    struct Queue: Decodable {
        let queue: [Slot]
        let currentClimbQueueItem: Slot?
    }

    let id, boardPath: String
    let name: String?
    let users: [Participant]
    let queueState: Queue?

    var board: BoardConfig? {
        var parts = boardPath.split(separator: "/")
        if parts.first?.count == 2 { parts.removeFirst() }
        guard parts.count >= 5, let layout = Int(parts[1]), let size = Int(parts[2]),
              let angle = Int(parts[4]) else { return nil }
        let sets = parts[3].split(separator: ",").compactMap { Int($0) }
        guard !sets.isEmpty else { return nil }
        return BoardConfig(boardName: String(parts[0]), layoutId: layout, sizeId: size,
                           setIds: sets, angle: angle)
    }
}

enum PartyRequest {
    case start(name: String, board: BoardConfig)
    case join(id: String, path: String, username: String?)

    static let summary = "id name boardPath users { id username connectionState }"
    static let slot = """
        uuid climb {
          uuid name difficulty frames setter_username layoutId boardType angle ascensionist_count mirrored stars
        }
        """
    static let fields = """
        \(summary)
        queueState { queue { \(slot) } currentClimbQueueItem { \(slot) } }
        """

    var operation: (String, [String: Any]) {
        switch self {
        case let .start(name, board):
            let path = "\(board.hardwareKey)/\(board.angle)"
            // The API requires coordinates even for non-discoverable sessions.
            let input: [String: Any] = [
                "boardPath": path, "name": name, "latitude": 0, "longitude": 0,
                "discoverable": false, "audience": "unlisted"
            ]
            return ("mutation Host($input: CreateSessionInput!) { session: createSession(input: $input) { \(Self.fields) } }",
                    ["input": input])
        case let .join(id, path, username):
            var variables = ["id": id, "path": path]
            variables["user"] = username
            if path.split(separator: "/").count == 5 { variables["expected"] = path }
            return ("""
                mutation Join($id: ID!, $path: String!, $user: String, $expected: String) {
                  session: joinSession(sessionId: $id, boardPath: $path, username: $user, expectedBoardPath: $expected) {
                    \(Self.fields)
                  }
                }
                """, variables)
        }
    }
}

/// Membership belongs to one socket. Every update invalidates the snapshot on that
/// same socket, including the initial subscription seeds. Coalesce overlapping reads
/// to avoid a stale response replacing the latest roster or queue.
@MainActor @Observable
final class PartyConnection {
    private(set) var room: PartySession?
    private(set) var disconnected = false
    private(set) var ended = false
    private(set) var writing = false
    var writeFailure = false
    private var socket: URLSessionWebSocketTask?
    private var refreshing = false
    private var dirty = false

    private struct Frame: Decodable {
        struct Payload: Decodable {
            struct Result: Decodable {
                struct Event: Decodable { let __typename: String }
                let session: PartySession?
                let sessionUpdates: Event?
            }
            struct Issue: Decodable { let message: String }
            let data: Result?
            let errors: [Issue]?
        }
        let type: String
        let id: String?
        let payload: Payload?

        enum CodingKeys: CodingKey { case type, id, payload }

        init(from decoder: Decoder) throws {
            let parts = try decoder.container(keyedBy: CodingKeys.self)
            type = try parts.decode(String.self, forKey: .type)
            id = try parts.decodeIfPresent(String.self, forKey: .id)
            // Errors use a bare array. Only "next" has a GraphQL result.
            payload = type == "next" ? try parts.decode(Payload.self, forKey: .payload) : nil
        }
    }

    func connect(_ request: PartyRequest, endpoint: URL, token: String?) async {
        guard socket == nil, var parts = URLComponents(url: endpoint, resolvingAgainstBaseURL: false)
        else { return }
        parts.scheme = endpoint.scheme == "https" ? "wss" : "ws"
        guard let url = parts.url else { disconnected = true; return }
        let session = URLSession(configuration: .ephemeral)
        defer { session.invalidateAndCancel() }
        let task = session.webSocketTask(with: url, protocols: ["graphql-transport-ws"])
        task.maximumMessageSize = 8 * 1024 * 1024
        socket = task
        disconnected = false
        refreshing = false
        dirty = false
        writing = false
        task.resume()
        let timeout = Task {
            try? await Task.sleep(for: .seconds(20))
            if !Task.isCancelled && room == nil { task.cancel() }
        }
        defer {
            timeout.cancel()
            task.cancel(with: .goingAway, reason: nil)
            if socket === task { socket = nil }
        }
        do {
            var options = ["clientPlatform": "ios"]
            options["authToken"] = token
            try await send(["type": "connection_init", "payload": options])
            while !Task.isCancelled {
                let message = try await task.receive()
                try Task.checkCancellation()
                let bytes: Data
                switch message {
                case let .string(text): bytes = Data(text.utf8)
                case let .data(binary): bytes = binary
                @unknown default: throw URLError(.badServerResponse)
                }
                let frame = try JSONDecoder().decode(Frame.self, from: bytes)
                switch frame.type {
                case "ping": try await send(["type": "pong"])
                case "connection_ack":
                    let (document, variables) = request.operation
                    try await subscribe("join", document, variables)
                case "complete":
                    if frame.id == "crew" || frame.id == "queue" { throw URLError(.networkConnectionLost) }
                case "next", "error":
                    if frame.type == "error" || frame.payload?.errors?.isEmpty == false {
                        if frame.id?.hasPrefix("write-") == true {
                            writeFailure = true
                            writing = false
                            continue
                        }
                        throw URLError(.badServerResponse)
                    }
                    if frame.payload?.data?.sessionUpdates?.__typename == "SessionEnded" {
                        ended = true
                        room = nil
                        return
                    }
                    switch frame.id {
                    case "join":
                        guard let session = frame.payload?.data?.session, session.queueState != nil else {
                            throw URLError(.badServerResponse)
                        }
                        room = session
                        timeout.cancel()
                        for (id, field) in [("crew", "sessionUpdates"), ("queue", "queueUpdates")] {
                            try await subscribe(id, "subscription Watch($id: ID!) { \(field)(sessionId: $id) { __typename } }",
                                                ["id": session.id])
                        }
                    case let id? where id.hasPrefix("snapshot-"):
                        guard let session = frame.payload?.data?.session, session.queueState != nil else {
                            throw URLError(.networkConnectionLost)
                        }
                        room = session
                        refreshing = false
                        if dirty { try await refresh() }
                    default:
                        if frame.id?.hasPrefix("write-") == true { writing = false }
                        try await refresh()
                    }
                default: continue
                }
            }
        } catch {
            if !Task.isCancelled {
                disconnected = true
                room = nil
            }
        }
    }

    private func refresh() async throws {
        guard let room else { return }
        guard !refreshing else { dirty = true; return }
        dirty = false
        refreshing = true
        try await subscribe("snapshot-\(UUID())", "query Snapshot($id: ID!) { session(sessionId: $id) { \(PartyRequest.fields) } }",
                            ["id": room.id])
    }

    func submit(_ climb: Climb, slot: String? = nil) async {
        guard !writing, let room, room.board?.hardwareKey == climb.board.hardwareKey else { return }
        let fields: [String: Any] = [
            "uuid": climb.uuid, "name": climb.name, "boardType": climb.board.boardName,
            "layoutId": climb.board.layoutId, "angle": climb.board.angle, "frames": climb.frames,
            "setter_username": climb.setter, "difficulty": climb.difficulty, "stars": climb.stars,
            "quality_average": String(climb.stars), "ascensionist_count": climb.ascents,
            "difficulty_error": "", "mirrored": climb.mirrored
        ]
        let input: [String: Any] = ["uuid": slot ?? UUID().uuidString, "climb": fields]
        let operation = slot == nil ? "addQueueItem(item: $item)" :
            "setCurrentClimb(item: $item, shouldAddToQueue: false, placement: NOW)"
        writing = true
        do {
            try await subscribe("write-\(UUID())", "mutation Change($item: ClimbQueueItemInput!) { \(operation) { uuid } }",
                                ["item": input])
        } catch {
            writing = false
            writeFailure = true
        }
    }

    func leave() async {
        try? await subscribe("leave", "mutation Leave { leaveSession }", [:])
        socket?.cancel(with: .normalClosure, reason: nil)
    }

    func disconnect() { socket?.cancel(with: .goingAway, reason: nil) }

    private func subscribe(_ id: String, _ query: String, _ variables: [String: Any]) async throws {
        try await send(["type": "subscribe", "id": id, "payload": ["query": query, "variables": variables]])
    }

    private func send(_ frame: [String: Any]) async throws {
        guard let socket else { throw URLError(.notConnectedToInternet) }
        let bytes = try JSONSerialization.data(withJSONObject: frame)
        try await socket.send(.string(String(decoding: bytes, as: UTF8.self)))
    }
}
