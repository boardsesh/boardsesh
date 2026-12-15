import Foundation

struct BoardConfig: Hashable, Codable {
    var boardName = "kilter"
    var layoutId = 8
    var sizeId = 25
    var setIds = [26, 27, 28, 29]
    var angle = 35

    var hardwareKey: String {
        "\(boardName)/\(layoutId)/\(sizeId)/\(setIds.sorted().map(String.init).joined(separator: ","))"
    }
}

struct Climb: Identifiable, Codable, Hashable {
    var uuid: String
    var name: String
    var setter: String
    var difficulty: String
    var frames: String
    var board: BoardConfig
    var stars: Double = 0
    var ascents = 0
    var notes: String?
    var mirrored = false

    var publicURL: URL? {
        guard uuid.range(of: #"^(?:[a-fA-F0-9]{32}|[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12})$"#,
                         options: .regularExpression) != nil,
              !board.setIds.isEmpty,
              ["kilter", "tension", "moonboard", "grasshopper", "touchstone", "soill", "decoy"].contains(board.boardName)
        else { return nil }
        return URL(string: "https://www.boardsesh.com/\(board.hardwareKey)/\(board.angle)/view/\(uuid)")
    }

    var id: String { "\(board.hardwareKey)/\(board.angle)/\(uuid)/\(mirrored)" }
}

enum TickOutcome: String, Codable, CaseIterable {
    case flash, send, attempt
}

struct Tick: Identifiable, Codable, Hashable {
    var id = UUID()
    var climb: Climb
    var date = Date()
    var outcome: TickOutcome
    var attempts = 1
    var notes = ""
    var rating = 0
    var serverID: String?
}

struct RecordedSession: Identifiable, Codable {
    var id = UUID()
    var start = Date()
    var pausedAt: Date?
    var pausedDuration: TimeInterval = 0
    var pauses: [DateInterval]?
    var healthWorkoutID: UUID?
    var end: Date?
    var tickIDs: Set<UUID> = []
    var notes = ""

    func elapsed(at date: Date) -> TimeInterval {
        max(0, (end ?? pausedAt ?? date).timeIntervalSince(start) - pausedDuration)
    }

    mutating func resume(at date: Date) {
        guard let pausedAt else { return }
        if date > pausedAt {
            pauses = (pauses ?? []) + [DateInterval(start: pausedAt, end: date)]
        }
        pausedDuration += max(0, date.timeIntervalSince(pausedAt))
        self.pausedAt = nil
    }
}
