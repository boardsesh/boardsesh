import Foundation
import Vision

enum AttemptTrimTests {
    typealias Hint = [String: Double]

    // A standing approach, both arms up, a slow rise and a quick landing.
    private static func frame(_ t: Double, start: Double, drop: Double) -> PoseFrame {
        let engaged = start <= t && t <= drop
        let rise = min(1, max(0, (t - start) / (drop - start)))
        let hip = engaged ? 0.8 - 0.4 * rise : 0.8
        let hand = engaged ? hip - 0.15 : hip + 0.06
        return PoseFrame(t: t, people: 1, left: [0.4, hand, 1],
                         right: [0.6, hand, 1], torso: [0.5, hip, 1])
    }

    private static func hint(_ seconds: Double) -> Hint {
        ["anchorMs": seconds * 1000, "rank": 0.6, "mirrorSupport": 1]
    }

    private static func fullClimb() throws {
        let result = hint(34)
        let lead = stride(from: 0.0, to: 21, by: 0.5).map { frame($0, start: 6, drop: 34) }
        let ending = stride(from: 21.0, to: 40, by: 0.125).map { frame($0, start: 6, drop: 34) }
        var reads = 0
        let proposed = try AttemptTrim.suggest(result, ending: ending, duration: 40) {
            reads += 1
            return lead
        }
        // A late start at the 19-second boundary would cut off most of this climb.
        precondition(reads == 1 && proposed["trimStartMs"] == 4000 && proposed["trimEndMs"] == 36000)
        precondition(result.allSatisfy { proposed[$0.key] == $0.value })

        let other = PoseFrame(t: 7, people: 2, left: nil, right: nil, torso: nil)
        let withBystander = lead.map { $0.t == 7 ? other : $0 }
        let missingPerson = lead.map { frame in
            // The two visible samples are 2s apart, still inside the 2.1s hand gap.
            (12.5..<14).contains(frame.t)
                ? PoseFrame(t: frame.t, people: 0, left: nil, right: nil, torso: nil)
                : frame
        }
        let hiddenElbows = lead.map { frame in
            frame.t >= 16 ? frame : PoseFrame(
                t: frame.t, people: 1, left: nil, right: nil, torso: frame.torso,
                leftWrist: frame.left, rightWrist: frame.right)
        }
        let wrists = try AttemptTrim.suggest(result, ending: ending, duration: 40) { hiddenElbows }
        precondition(wrists == proposed)
        // No setup was visible before a later reach. Retain the entire start.
        let uncertainStart = lead.map { frame in
            frame.t >= 8 ? frame : PoseFrame(t: frame.t, people: 1, left: nil, right: nil, torso: frame.torso)
        }
        let safe = try AttemptTrim.suggest(result, ending: ending, duration: 40) { uncertainStart }
        precondition(safe["trimStartMs"] == 0)
        // Vision can entirely miss a person already on the wall. Absence is not preparation.
        let missedStart = lead.map { frame in
            frame.t >= 6 ? frame : PoseFrame(t: frame.t, people: 0, left: nil, right: nil, torso: nil)
        }
        let missed = try AttemptTrim.suggest(result, ending: ending, duration: 40) { missedStart }
        precondition(missed["trimStartMs"] == 0)
        let earlierFall = lead.map { $0.t < 11 ? frame($0.t, start: 1, drop: 8) : $0 }
        let gap = lead.filter { $0.t < 10 || $0.t > 13 }
        let personOnly = lead.map { frame($0.t, start: 40, drop: 41) }
        let secondGo = ending.map { $0.t < 36 ? $0 : frame($0.t, start: 36, drop: 42) }
        let noLanding = ending.map { frame($0.t, start: 6, drop: 42) }
        let noClimb = ending.map { frame($0.t, start: 40, drop: 41) }
        for (first, last) in [(withBystander, ending), (earlierFall, ending), (gap, ending),
                              (lead, secondGo), (missingPerson, ending), (personOnly, noClimb)] {
            let unchanged = try AttemptTrim.suggest(result, ending: last, duration: 40) { first }
            precondition(unchanged == result)
        }
        let unsupported = try AttemptTrim.suggest(result, ending: noLanding, duration: 40) {
            fatalError("A missing landing should skip the earlier decode")
        }
        precondition(unsupported == result)

        for skip in [Hint(), ["anchorMs": 34000], ["unavailable": 1, "anchorMs": 34000, "rank": 0.6]] {
            let unchanged = try AttemptTrim.suggest(skip, ending: ending, duration: 40) {
                fatalError("An unsupported ending must not trigger a second read")
            }
            precondition(unchanged == skip)
        }
        let long = try AttemptTrim.suggest(result, ending: ending, duration: 181) {
            fatalError("Long recordings need turn splitting")
        }
        precondition(long == result)
        let ambiguous = try AttemptTrim.suggest(result, ending: ending, duration: 40) { nil }
        precondition(ambiguous == result)
        for failure in [PoseError.unreadableVideo as Error, NSError(domain: VNErrorDomain, code: 1)] {
            let original = try AttemptTrim.suggest(result, ending: ending, duration: 40) { throw failure }
            precondition(original == result)
        }
        do {
            _ = try AttemptTrim.suggest(result, ending: ending, duration: 40) { throw CancellationError() }
            fatalError("A cancelled import must stop")
        } catch is CancellationError {}
    }

    static func run() throws {
        try fullClimb()
        // A short movie reuses the whole ending. Never read the same footage twice for trims.
        for (start, release) in [(1.0, 10.0), (4.0, 14.0), (1.0, 14.0)] {
            let ending = stride(from: 0.0, to: 15, by: 0.125).map { frame($0, start: start, drop: release) }
            let original = hint(release)
            let result = try AttemptTrim.suggest(original, ending: ending, duration: 15) {
                fatalError("Already have the full movie")
            }
            if start == 1 && release == 14 {
                precondition(result == original)
            } else {
                precondition(result["trimStartMs"] == max(0, start - 2) * 1000)
                precondition(result["trimEndMs"] == min(15, release + 2) * 1000)
            }
        }
    }
}
