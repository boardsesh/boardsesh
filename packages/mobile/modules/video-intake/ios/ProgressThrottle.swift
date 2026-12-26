import Foundation

/// Lets one value through every `interval`, and keeps the last one that came too early.
struct ProgressThrottle {
    enum Decision: Equatable {
        case send(Double)
        /// Ask `due` after this many seconds. Said once, however many values follow until then.
        case later(TimeInterval)
        case drop
    }

    static let interval: TimeInterval = 0.25

    private var sentAt: TimeInterval?
    private var furthest = -Double.infinity
    private var waiting: Double?

    /// Drops what is no step forward.
    mutating func offer(_ fraction: Double, at now: TimeInterval) -> Decision {
        guard fraction.isFinite else { return .drop }
        let step = min(1, max(0, fraction))
        guard step > furthest else { return .drop }
        furthest = step
        if let sentAt, now - sentAt < Self.interval {
            let isFirst = waiting == nil
            waiting = step
            return isFirst ? .later(Self.interval - (now - sentAt)) : .drop
        }
        sentAt = now
        waiting = nil
        return .send(step)
    }

    mutating func due(at now: TimeInterval) -> Double? {
        guard let step = waiting else { return nil }
        waiting = nil
        sentAt = now
        return step
    }
}
