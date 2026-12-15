import Foundation

/// A completed workout ends with its final climb. There is no trailing rest.
struct IntervalWorkout: Codable, Equatable {
    var rounds = 4
    var climbing = 60
    var rest = 120
    private(set) var startedAt: Date?
    private(set) var accumulated: TimeInterval = 0

    var duration: Int { rounds * climbing + (rounds - 1) * rest }
    var running: Bool { startedAt != nil }
    var editable: Bool { !running && accumulated == 0 }

    struct Phase {
        let round: Int
        let resting: Bool
        let remaining: Int
        let totalRemaining: Int
        var finished: Bool { totalRemaining == 0 }
    }

    private func elapsed(at date: Date) -> TimeInterval {
        let interval = startedAt.map { max(0, date.timeIntervalSince($0)) } ?? 0
        return min(TimeInterval(duration), accumulated + interval)
    }

    func phase(at date: Date) -> Phase {
        let seconds = Int(elapsed(at: date))
        let cycle = climbing + rest
        let position = seconds % cycle
        let resting = position >= climbing && seconds < duration
        return Phase(
            round: min(rounds, seconds / cycle + 1),
            resting: resting,
            remaining: seconds == duration ? 0 : (resting ? cycle : climbing) - position,
            totalRemaining: duration - seconds
        )
    }

    mutating func toggle(at date: Date) {
        if running {
            accumulated = elapsed(at: date)
            startedAt = nil
        } else if accumulated < Double(duration) {
            startedAt = date
        }
    }

    mutating func reset() {
        accumulated = 0
        startedAt = nil
    }
}
