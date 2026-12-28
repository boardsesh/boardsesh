import Foundation
import Vision

enum IsolatedReplayTests {
    private static func movie(drop: Double = 12.125, ambiguous: [Double: Int] = [:]) -> [PoseFrame] {
        stride(from: 0.0, to: 19.0, by: 0.125).map { time in
            let people = ambiguous[time] ?? 1
            let hip = time < drop ? 0.35 : 0.78
            return PoseFrame(t: time, people: people, left: [0.45, hip - 0.2, 1],
                             right: [0.55, hip - 0.2, 1], torso: [0.5, hip, 1])
        }
    }

    private static func review(_ original: [PoseFrame], _ second: [PoseFrame]?) throws -> [String: Double] {
        try AttemptEnding.isolatedReplay(original, width: 720, height: 1280, start: 0, stop: 19) { second }
    }

    private static func duringReach() throws {
        let time = 11.25
        let original = movie(ambiguous: [time: 2])
        let reflection = movie()
        func replace(_ frames: [PoseFrame], at t: Double, with sample: PoseFrame) -> [PoseFrame] {
            frames.map { $0.t == t ? sample : $0 }
        }
        // The extra detection is inside the five seconds. Neither body there
        // gets to change the release or supply hand or hip evidence.
        let disputed = PoseFrame(t: time, people: 2, left: [0.9, 0.9, 1], right: nil, torso: [0.9, 0.9, 1])
        let result = try review(replace(original, at: time, with: disputed), reflection)
        precondition(result == ["reviewOnlyStartMs": 8500])
        let wrongHip = reflection.map {
            PoseFrame(t: $0.t, people: 1, left: $0.left, right: $0.right, torso: [0.15, $0.torso![1], 1])
        }
        let oneHand = PoseFrame(t: time, people: 1, left: [0.45, 0.15, 1], right: nil, torso: [0.5, 0.35, 1])
        let moving = PoseFrame(t: time, people: 1, left: [0.45, 0.15, 1], right: [0.55, 0.15, 1], torso: [0.6, 0.35, 1])
        // Neither step alone is too far, but together they exceed the movement limit.
        let drifting = reflection.map { frame -> PoseFrame in
            guard abs(frame.t - time) == 0.125 else { return frame }
            let dx = frame.t < time ? -0.06 : 0.06
            return PoseFrame(t: frame.t, people: 1, left: [0.45 + dx, 0.15, 1],
                             right: [0.55 + dx, 0.15, 1], torso: frame.torso)
        }
        for other in [
            drifting, wrongHip, replace(reflection, at: time, with: oneHand), replace(reflection, at: time, with: moving),
            movie(ambiguous: [11.375: 0]), movie(ambiguous: [time: 2]), movie(drop: 12.5)
        ] {
            let rejected = try review(original, other)
            precondition(rejected == ["reviewOnlyCrowded": 1])
        }
        let lowered = PoseFrame(t: 11.125, people: 1, left: [0.45, 0.33, 1], right: nil, torso: [0.5, 0.35, 1])
        for invalid in [
            replace(original, at: 11.125, with: lowered), movie(ambiguous: [11.875: 2]),
            movie(ambiguous: [12.75: 2]), movie(ambiguous: [time: 2, 11.625: 2]),
            movie(ambiguous: [time: 3]), original.filter { $0.t != 11.125 }
        ] {
            let answer = try AttemptEnding.isolatedReplay(invalid, width: 720, height: 1280, start: 0, stop: 19) {
                fatalError("Skip reflection without a steady reach")
            }
            precondition(answer == ["reviewOnlyCrowded": 1])
        }
    }

    static func run() throws {
        try duringReach()
        // Release at 12.0, confirmed by a second view within two sample periods.
        let original = movie(ambiguous: [2: 2])
        let later = movie(drop: 12.375)
        let recovered = try review(original, later)
        // There must be no anchor, score, trim, or automatic result on the wire.
        precondition(recovered == ["reviewOnlyStartMs": 8500])
        let after = try review(movie(ambiguous: [14: 2]), movie())
        precondition(after == recovered)
        let early = try review(movie(drop: 2.375, ambiguous: [9.5: 2]), movie(drop: 2.375))
        precondition(early == ["reviewOnlyStartMs": 0])
        let late = try review(movie(drop: 18.375, ambiguous: [1: 2]), movie(drop: 18.375))
        precondition(late == ["reviewOnlyStartMs": 14000])

        for excluded in [
            movie(), movie(ambiguous: [0: 2]), movie(ambiguous: [18.875: 2]),
            movie(ambiguous: [2: 3]), movie(ambiguous: [2: 2, 3: 2]),
            movie(ambiguous: [1.875: 0, 2: 2]), movie(ambiguous: [2: 2, 2.125: 0]),
            movie(ambiguous: [8.25: 2]), movie(ambiguous: [13.75: 2]), movie(ambiguous: [10: 2]),
            movie(drop: 25, ambiguous: [2: 2]), original.filter { !(3.0..<4.0).contains($0.t) },
            original.map { PoseFrame(t: $0.t, people: $0.people, left: nil, right: nil, torso: $0.torso) }
        ] {
            let withheld = try AttemptEnding.isolatedReplay(excluded, width: 720, height: 1280,
                                                             start: 0, stop: 19) {
                fatalError("Ambiguous or incomplete replay should skip reflection")
            }
            let crowded = excluded.contains { $0.people > 1 }
            precondition(withheld == (crowded ? ["reviewOnlyCrowded": 1] : [:]))
        }

        let shifted = later.map { PoseFrame(t: $0.t + 0.001, people: 1, left: $0.left,
                                            right: $0.right, torso: $0.torso) }
        for second in [nil, shifted, Array(later.dropLast()), movie(ambiguous: [2: 0]),
                       movie(ambiguous: [10: 2]), movie(drop: 12.5), movie(drop: 25)] {
            let withheld = try review(original, second)
            precondition(withheld == ["reviewOnlyCrowded": 1])
        }

        let permanent: [Error] = [
            PoseError.unreadableVideo,
            NSError(domain: VNErrorDomain, code: VNErrorCode.invalidImage.rawValue),
            NSError(domain: VNErrorDomain, code: VNErrorCode.invalidFormat.rawValue)
        ]
        for failure in permanent {
            let withheld = try AttemptEnding.isolatedReplay(original, width: 720, height: 1280, start: 0, stop: 19) {
                throw failure
            }
            precondition(withheld == ["reviewOnlyCrowded": 1])
        }

        do {
            _ = try AttemptEnding.isolatedReplay(original, width: 720, height: 1280, start: 0, stop: 19) {
                throw NSError(domain: VNErrorDomain, code: VNErrorCode.internalError.rawValue)
            }
            fatalError("Keep conflicting log defaults withheld through a Vision interruption")
        } catch PoseError.interruptedAfterPair {}

        do {
            _ = try AttemptEnding.isolatedReplay(original, width: 720, height: 1280, start: 0, stop: 19) {
                throw PoseError.cooling(sawPair: false)
            }
            fatalError("Cooling during reflection must preserve the earlier bystander warning")
        } catch PoseError.cooling(sawPair: true) {}

        do {
            _ = try AttemptEnding.isolatedReplay(original, width: 720, height: 1280, start: 0, stop: 19) {
                throw CancellationError()
            }
            fatalError("The second pass must remain cancellable")
        } catch is CancellationError {}
    }
}
