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
        let wrongClock = try AttemptTrim.suggest(result, ending: ending, duration: 181) {
            fatalError("The ending timestamps do not match this recording")
        }
        precondition(wrongClock == result)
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

    // No frame shows both hands below the old standing threshold. Only a
    // confirmed approach followed by a crouch can shorten this lead-in.
    private static func sitStart() throws {
        let result = hint(34)
        let ending = stride(from: 21.0, to: 40, by: 0.125).map { frame($0, start: 6, drop: 34) }
        func approach(_ time: Double, left: Bool = false, right: Bool = false) -> PoseFrame {
            PoseFrame(t: time, people: 1, left: nil, right: nil, torso: [0.5, 0.66, 1],
                      leftWrist: left ? [0.45, 0.62, 1] : nil, rightWrist: right ? [0.55, 0.63, 1] : nil)
        }
        let lead = stride(from: 0.0, to: 21, by: 0.5).map { time -> PoseFrame in
            if time >= 6 { return frame(time, start: 6, drop: 34) }
            return approach(time, left: time == 4.5 || time == 5, right: time == 5)
        }
        func check(_ frames: [PoseFrame], start: Double = 0) throws {
            let cut = try AttemptTrim.suggest(result, ending: ending, duration: 40) { frames }
            precondition(cut["trimStartMs"] == start && cut["trimEndMs"] == 36000)
            precondition(result.allSatisfy { cut[$0.key] == $0.value })
        }
        try check(lead, start: 4000)
        // One low observation, one hand on each frame, or an earlier reach.
        try check(lead.map { $0.t == 4.5 ? approach(4.5) : $0 })
        try check(lead.map { $0.t == 5 ? approach(5, right: true) : $0 })
        try check(lead.map { $0.t == 2 ? frame(2, start: 2, drop: 34) : $0 })
        // A sustained earlier reach can remain visible when the torso isn't.
        try check(lead.map { pose in
            guard (1...3).contains(pose.t) else { return pose }
            return PoseFrame(t: pose.t, people: 1, left: nil, right: nil, torso: [0.5, 0.6, 0.1],
                             leftWrist: [0.4, 0.2, 1], rightWrist: [0.6, 0.25, 1])
        })
        // The hip stays high before the climb or during the paired confirmation.
        try check(lead.map { pose in
            guard pose.t < 6 else { return pose }
            return PoseFrame(t: pose.t, people: 1, left: [0.4, 0.73, 1], right: [0.6, 0.73, 1],
                             torso: [0.5, 0.77, 1])
        })
        try check(lead.map { pose in
            guard pose.t > 6, pose.t <= 7.6 else { return pose }
            return PoseFrame(t: pose.t, people: 1, left: pose.left, right: nil, torso: pose.torso)
        })

        // 4.5 and 4.625 straddle the switch from two to eight samples a
        // second. Require 250...750 ms, so a near-duplicate or a much
        // earlier hand position cannot stand in for the walk-up.
        let observations = [
            (4.5, 4.625, 0.0),
            (4.5, 4.75, 4125.0),
            (4.0, 4.625, 4125.0),
            (4.0, 4.75, 4125.0),
            (4.0, 4.875, 0.0),
        ]
        for (first, second, expected) in observations {
            let dense = stride(from: 4.625, to: 23.625, by: 0.125).map { time in
                time < 6 ? approach(time, left: time == second, right: time == second)
                         : frame(time, start: 6, drop: 18.625)
            }
            let prefix = stride(from: 0.0, to: 4.625, by: 0.5).map { time in
                approach(time, left: time == first)
            }
            let cut = try AttemptTrim.suggest(hint(18.625), ending: dense, duration: 23.625) { prefix }
            precondition(cut["trimStartMs"] == expected)
        }
    }

    private static func fractionalSplit() throws {
        // The only two-handed reach is at 7.0. The dense pass starts at 7.125.
        let lead = stride(from: 0.0, to: 7.125, by: 0.5).map { frame($0, start: 7, drop: 13.125) }
        let ending = stride(from: 7.125, to: 26.125, by: 0.125).map { time in
            let pose = frame(time, start: 7, drop: 13.125)
            return PoseFrame(t: time, people: 1, left: pose.left, right: nil, torso: pose.torso)
        }
        let result = hint(13.125)
        let sustained = try AttemptTrim.suggest(result, ending: ending, duration: 26.125) { lead }
        precondition(sustained["trimStartMs"] == 5000)
        // Without a third separate observation, 7.0, 7.125 and 7.625 alone
        // must not establish a sustained start across the two sample rates.
        let brief = ending.map { pose in
            (8..<9).contains(pose.t)
                ? PoseFrame(t: pose.t, people: 1, left: nil, right: nil, torso: pose.torso)
                : pose
        }
        let unchanged = try AttemptTrim.suggest(result, ending: brief, duration: 26.125) { lead }
        precondition(unchanged == result)
    }

    private static func pairedAtSplit() throws {
        // The third reach straddles the split. Only the second reading of it
        // shows both hands. A pause follows, with no new reach until 8.625.
        func sample(_ time: Double) -> PoseFrame {
            let pose = frame(time, start: 6, drop: 13.125)
            if time < 6 || time == 7.125 { return pose }
            let hand = (7.25..<8.625).contains(time) ? nil : pose.left
            return PoseFrame(t: time, people: 1, left: hand, right: nil, torso: pose.torso)
        }
        let lead = stride(from: 0.0, to: 7.125, by: 0.5).map(sample)
        let ending = stride(from: 7.125, to: 26.125, by: 0.125).map(sample)
        let proposed = try AttemptTrim.suggest(hint(13.125), ending: ending, duration: 26.125) { lead }
        precondition(proposed["trimStartMs"] == 4000)
    }

    private static func walkBack() throws {
        // A sit start, a low fall while one hand stays up, then feeling the holds
        // from the mat. Walking back into view creates a much larger hip drop.
        let frames = stride(from: 0.0, to: 19, by: 0.125).map { time -> PoseFrame in
            if time < 7 { return frame(time, start: 1, drop: 7) }
            if time < 11 {
                let left = time < 8 ? 0.47 : 0.3
                return PoseFrame(t: time, people: 1, left: [0.4, left, 1],
                                 right: [0.6, 0.28, 1], torso: [0.5, 0.48, 1])
            }
            if time < 15 { return PoseFrame(t: time, people: 0, left: nil, right: nil, torso: nil) }
            return PoseFrame(t: time, people: 1, left: nil, right: nil,
                             torso: [0.5, time < 15.25 ? 0.32 : 0.65, 1])
        }
        let original = try AttemptEnding.reviewPasses { _ in
            try sendPreview(frames: frames, width: 360, height: 640, start: 0, duration: 19,
                            fps: 8, revision: 1, model: AttemptEnding.model)
        }
        precondition(original.count == 1 && (original["anchorMs"] ?? 0) >= 15_000)
        let replay = AttemptTrim.checkReplay(original, ending: frames, duration: 19)
        precondition(replay.count == 1 && (6400...7000).contains(replay["anchorMs"] ?? 0))
        // Returning to the camera two seconds earlier brings the pause on
        // the mat inside the reach window. Keep the question and the fall.
        let quickReturn = frames.map { sample -> PoseFrame in
            guard sample.t >= 13 else { return sample }
            return PoseFrame(t: sample.t, people: 1, left: nil, right: nil,
                             torso: [0.5, sample.t < 13.25 ? 0.32 : 0.65, 1])
        }
        let sparse = try AttemptEnding.reviewPasses { _ in
            try sendPreview(frames: quickReturn, width: 360, height: 640, start: 0, duration: 19,
                            fps: 8, revision: 1, model: AttemptEnding.model)
        }
        precondition(sparse.count == 1 && (13000...13250).contains(sparse["anchorMs"] ?? 0))
        var question = sparse
        question["matchReview"] = 0
        var expected = replay
        expected["matchReview"] = 0
        precondition(AttemptTrim.checkReplay(question, ending: quickReturn, duration: 19) == expected)
        let wrists = frames.map {
            PoseFrame(t: $0.t, people: $0.people, left: nil, right: nil, torso: $0.torso,
                      leftWrist: $0.right, rightWrist: $0.left)
        }
        precondition(AttemptTrim.checkReplay(original, ending: wrists, duration: 19) == replay)
        func withReach(from start: Double, for duration: Double, paired: Bool = false) -> [PoseFrame] {
            frames.map { sample in
                guard (start...start + duration).contains(sample.t) else { return sample }
                let hand = [0.4, 0.44, 1.0]
                return PoseFrame(t: sample.t, people: 1, left: hand, right: paired ? hand : nil,
                                 torso: [0.5, 0.6, 1])
            }
        }
        // Slight shifts of the sampling grid can catch a hand by the phone.
        precondition(AttemptTrim.checkReplay(original, ending: withReach(from: 17, for: 0.125), duration: 19) == replay)
        for protected in [withReach(from: 14.75, for: 0), withReach(from: 15.5, for: 0),
                          withReach(from: 17, for: 0.25), withReach(from: 17, for: 0, paired: true)] {
            precondition(AttemptTrim.checkReplay(original, ending: protected, duration: 19) == original)
        }
        for existing in [hint(15), ["anchorMs": 15000, "rank": 0.1], ["anchorMs": 7000],
                         ["anchorMs": 15000, "matchReview": 1],
                         ["anchorMs": 15000, "matchReview": 0, "rank": 0.2],
                         ["anchorMs": 15000, "setupStartMs": 1000, "setupDurationMs": 19000],
                         ["reviewOnlyCrowded": 1], ["trimReleaseMs": 7000], [:]] {
            precondition(AttemptTrim.checkReplay(existing, ending: frames, duration: 19) == existing)
        }
        for change in ["no hip drop", "hands high", "alternating", "bystander", "gap",
                       "second drop", "lower second drop", "one hand on second drop",
                       "one hand on first drop", "separate visits"] {
            let altered = frames.map { sample -> PoseFrame in
                let t = sample.t
                if change == "bystander" && t == 4 {
                    return PoseFrame(t: t, people: 2, left: nil, right: nil, torso: nil)
                }
                if change == "second drop" && (8.0..<10).contains(t) {
                    return frame(t, start: 8, drop: 9.25)
                }
                if change == "one hand on first drop" && (5.5..<8).contains(t) {
                    return PoseFrame(t: t, people: 1, left: sample.left, right: nil, torso: sample.torso)
                }
                if ["lower second drop", "one hand on second drop"].contains(change) && (8.0..<10).contains(t) {
                    let hip = t > 9.25 ? 0.72 : 0.78 - 0.26 * (t - 8) / 1.25
                    let hand = t > 9.25 ? 0.75 : hip - 0.15
                    let left = change == "lower second drop" ? [0.4, hand, 1] : nil
                    return PoseFrame(t: t, people: 1, left: left,
                                     right: [0.6, hand, 1], torso: [0.5, hip, 1])
                }
                if change == "separate visits" && (4.0..<5.75).contains(t) {
                    return PoseFrame(t: t, people: 0, left: nil, right: nil, torso: nil)
                }
                guard (7.0..<8).contains(t) else { return sample }
                if change == "gap" { return PoseFrame(t: t, people: 0, left: nil, right: nil, torso: nil) }
                let swap = change == "alternating" && Int(t * 8).isMultiple(of: 2)
                return PoseFrame(t: t, people: 1,
                                 left: change == "hands high" || swap ? sample.right : sample.left,
                                 right: swap ? sample.left : sample.right,
                                 torso: change == "no hip drop" ? [0.5, 0.4, 1] : sample.torso)
            }
            precondition(AttemptTrim.checkReplay(original, ending: altered, duration: 19) == original, change)
        }
    }

    private static func lowTraverse() {
        // Reaching before sitting down hides the rise if we compare only
        // the very first reach to the high point. The later fall is small.
        let frames = stride(from: 0.0, to: 19, by: 0.125).map { time -> PoseFrame in
            let reaching = (2.0...10).contains(time)
            let hip: Double
            switch time {
            case ..<1: hip = 0.45
            case 1..<3: hip = 0.68
            case 3..<6: hip = 0.76
            case 6...10: hip = 0.68
            default: hip = 0.73
            }
            let hand = reaching ? hip - 0.2 : hip + 0.02
            return PoseFrame(t: time, people: 1, left: [0.4, hand, 1],
                             right: [0.6, hand, 1], torso: [0.5, hip, 1])
        }
        let setup: Hint = ["anchorMs": 875, "matchReview": 0]
        let replay = AttemptTrim.checkReplay(setup, ending: frames, duration: 19)
        precondition((9500...10000).contains(replay["anchorMs"] ?? 0))
        precondition(replay["matchReview"] == 0 && replay.count == 2)
        let late: Hint = ["anchorMs": 15000]
        precondition(AttemptTrim.checkReplay(late, ending: frames, duration: 19)["anchorMs"] == replay["anchorMs"])
        for existing in [hint(0.875), ["anchorMs": 1875], ["anchorMs": 3000]] {
            precondition(AttemptTrim.checkReplay(existing, ending: frames, duration: 19) == existing)
        }
        let tail = frames.map { sample in
            PoseFrame(t: sample.t + 10, people: sample.people, left: sample.left, right: sample.right,
                      torso: sample.torso)
        }
        let shifted: Hint = ["anchorMs": 10875]
        let lead = stride(from: 0.0, to: 10, by: 0.5).map { frame($0, start: 1, drop: 9.5) }
        let idle = lead.map { frame($0.t, start: 11, drop: 18) }
        for prefix in [nil, lead, Array(idle.dropFirst(3))] {
            precondition(AttemptTrim.checkReplay(shifted, ending: tail, duration: 29, lead: prefix) == shifted)
        }
        let later = AttemptTrim.checkReplay(shifted, ending: tail, duration: 29, lead: idle)
        precondition(later["anchorMs"] == (replay["anchorMs"] ?? 0) + 10000)
        for change in ["lost before pull", "flat", "one dip", "one rise", "next climb", "second person"] {
            let altered = frames.map { sample -> PoseFrame in
                let time = sample.t
                if change == "lost before pull" && (1.0...2.25).contains(time) {
                    return PoseFrame(t: time, people: 0, left: nil, right: nil, torso: nil)
                }
                if change == "one rise" && time == 6 {
                    return PoseFrame(t: time, people: 1, left: sample.left, right: sample.right,
                                     torso: [0.5, 0.61, 1])
                }
                if ["flat", "one dip", "one rise"].contains(change) && (3.0..<6).contains(time)
                    && !(change == "one dip" && time == 4) {
                    return PoseFrame(t: time, people: 1, left: sample.left, right: sample.right,
                                     torso: [0.5, 0.68, 1])
                }
                if change == "next climb" && time >= 13 { return frame(time, start: 13, drop: 17) }
                if change == "second person" && time == 5 {
                    return PoseFrame(t: time, people: 2, left: nil, right: nil, torso: nil)
                }
                return sample
            }
            precondition(AttemptTrim.checkReplay(setup, ending: altered, duration: 19) == setup, change)
        }
    }

    // Hips start at 0.8, rise to 0.4, then land standing at 0.56.
    // The usual descent back towards the seated height would need 0.64.
    private static func uprightLanding() throws {
        let result: Hint = ["anchorMs": 10_000, "rank": 0.91]
        let movie = stride(from: 0.0, to: 16, by: 0.125).map { time -> PoseFrame in
            if time <= 10 { return frame(time, start: 5, drop: 10) }
            return PoseFrame(t: time, people: 1, left: [0.4, 0.57, 1],
                             right: [0.6, 0.57, 1], torso: [0.5, 0.56, 1])
        }
        func trim(_ frames: [PoseFrame]) throws -> Hint {
            try AttemptTrim.suggest(result, ending: frames, duration: 16) {
                fatalError("A standing landing should not require another pass")
            }
        }
        let expected = result.merging(["trimStartMs": 3000, "trimEndMs": 12000]) { first, _ in first }
        let cut = try trim(movie)
        precondition(cut == expected)

        for change in ["held", "hidden", "brief", "shallow", "retry", "early retry", "one-hand retry", "missing release"] {
            let altered = movie.map { pose -> PoseFrame in
                let time = pose.t
                if change == "missing release" && time == 10 {
                    return PoseFrame(t: time, people: 1, left: pose.left, right: nil, torso: pose.torso)
                }
                guard time > 10 else { return pose }
                if change == "retry" && time == 10.875 { return frame(time, start: 10.75, drop: 11) }
                if change == "early retry" && time == 10.625 { return frame(time, start: 10.5, drop: 11) }
                if change == "shallow" {
                    return PoseFrame(t: time, people: 1, left: pose.left, right: pose.right, torso: [0.5, 0.47, 1])
                }
                let retry = change == "one-hand retry" && (10.875...11.0).contains(time)
                if change == "held" || retry {
                    return PoseFrame(t: time, people: 1, left: pose.left, right: [0.6, 0.3, 1], torso: pose.torso)
                }
                if change == "hidden" || (change == "brief" && time > 10.5) {
                    return PoseFrame(t: time, people: 1, left: pose.left, right: nil, torso: pose.torso)
                }
                return pose
            }
            let kept = try trim(altered)
            precondition(kept == result, change)
        }
    }

    private static func weakLanding() throws {
        // The possible drop is within 2.5 seconds of the join. Even if this
        // view shows hands down, keep the earlier effort's detailed check.
        func sample(_ time: Double) -> PoseFrame {
            if time <= 8 { return frame(time, start: 3, drop: 8) }
            return PoseFrame(t: time, people: 1, left: [0.4, 0.57, 1],
                             right: [0.6, 0.57, 1], torso: [0.5, 0.56, 1])
        }
        let lead = stride(from: 0.0, to: 6, by: 0.5).map(sample)
        let ending = stride(from: 6.0, to: 25, by: 0.125).map(sample)
        let hint: Hint = ["anchorMs": 8000, "rank": 0.2]
        var reads = 0
        let result = try AttemptTrim.suggest(hint, ending: ending, duration: 25, detail: { start, stop in
            reads += 1
            let frames = stride(from: start, to: stop, by: 0.125).map { frame($0, start: 3, drop: 8) }
            return AttemptTrim.Detail(frames: frames, release: 8, score: 0.9)
        }, earlier: { lead })
        precondition(reads == 1 && result["trimReleaseMs"] == 8000 && result["earlierSupport"] == 1)
    }

    static func run() throws {
        try weakLanding()
        try uprightLanding()
        lowTraverse()
        try walkBack()
        try pairedAtSplit()
        try fullClimb()
        try sitStart()
        try fractionalSplit()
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
