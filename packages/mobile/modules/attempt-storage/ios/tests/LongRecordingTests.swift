import Foundation

enum LongRecordingTests {
    private static func pose(_ t: Double, start: Double, release: Double) -> PoseFrame {
        let climbing = start <= t && t <= release
        let rise = min(1, max(0, (t - start) / 10))
        let hip = climbing ? 0.8 - 0.4 * rise : 0.8
        let hand = climbing ? hip - 0.16 : hip + 0.05
        return PoseFrame(t: t, people: 1, left: [0.4, hand, 1],
                         right: [0.6, hand, 1], torso: [0.5, hip, 1])
    }

    private static func replay(
        duration: Double, ranked: [String: Double] = [:],
        firstMotion: Double? = nil, detailScore: Double? = nil,
        timeline: @escaping (Double) -> PoseFrame
    ) throws -> [String: Double] {
        let split = duration - 19
        let ending = stride(from: split, to: duration, by: 0.125).map(timeline)
        return try AttemptTrim.suggest(ranked, ending: ending, duration: duration, detail: { start, stop in
            let frames = stride(from: start, to: stop, by: 0.125).map(timeline)
            let check = try sendPreview(frames: frames, width: 720, height: 1280,
                                        start: start, duration: stop - start, fps: 8, revision: 1)
            guard let release = check.anchor, check.features != nil else { return nil }
            return AttemptTrim.Detail(frames: frames, release: release, score: detailScore)
        }, firstMotion: { firstMotion }) {
            stride(from: 0.0, to: split, by: 0.5).map(timeline)
        }
    }

    // One low hip at 2 Hz, several at 8 Hz. A replay needs a deliberate
    // answer even when the ranker is confident about that second look.
    private static func fastLanding() throws {
        func sample(_ time: Double, _ change: String = "") -> PoseFrame {
            let absent = PoseFrame(t: time, people: 0, left: nil, right: nil, torso: nil)
            if change == "previous visit" && time <= 1 { return pose(time, start: 3, release: 5) }
            if change == "another person" && time == 23.125 {
                return PoseFrame(t: time, people: 2, left: nil, right: nil, torso: nil)
            }
            if change == "retry" && time == 26.125 { return pose(time, start: 12, release: 27) }
            if change == "early retry" && (25.375...25.5).contains(time) {
                return pose(time, start: time, release: time)
            }
            if change == "one-handed retry" && (26...27.5).contains(time) {
                let retry = pose(time, start: 12, release: 27.5)
                return PoseFrame(t: time, people: 1, left: retry.left, right: nil, torso: retry.torso)
            }
            if change == "occupied ending" && time == 61.125 { return pose(time, start: 12, release: 25) }
            guard (8...25.625).contains(time) else { return absent }
            let frame = pose(time, start: 10, release: 25)
            if change == "one hand" || (change == "lost pair" && time != 25) {
                return PoseFrame(t: time, people: 1, left: frame.left, right: nil, torso: frame.torso)
            }
            return frame
        }
        for score in [0.3, 0.99] {
            let review = try replay(duration: 75, detailScore: score) { sample($0) }
            precondition(review == ["anchorMs": 25000, "matchReview": 0])
        }
        for score: Double? in [nil, 0.299, .nan, 1.1] {
            let skipped = try replay(duration: 75, detailScore: score) { sample($0) }
            precondition(skipped.isEmpty)
        }
        for change in ["previous visit", "another person", "retry", "early retry", "one-handed retry",
                       "occupied ending", "one hand", "lost pair"] {
            let skipped = try replay(duration: 75, detailScore: 0.95) { sample($0, change) }
            precondition(skipped.isEmpty, change)
        }
        let earlier = ["anchorMs": 62000.0]
        let existing = try replay(duration: 75, ranked: earlier, detailScore: 0.95) { sample($0) }
        precondition(existing == earlier)
        let opening = try replay(duration: 75, firstMotion: 8, detailScore: 0.95) { sample($0) }
        precondition(opening == ["setupStartMs": 6000, "setupDurationMs": 75000])

        let lead = stride(from: 0.0, to: 56, by: 0.5).map { sample($0) }
        let tail = stride(from: 56.0, to: 75, by: 0.125).map { sample($0) }
        for change in ["gap", "different release", "lost pair", "missing"] {
            var reads = 0
            let skipped = try AttemptTrim.suggest([:], ending: tail, duration: 75, detail: { lower, upper in
                reads += 1
                precondition(lower == 10.5 && upper == 29.5)
                if change == "missing" { return nil }
                let frames = stride(from: lower, to: upper, by: 0.125)
                    .filter { change != "gap" || !(17...18).contains($0) }
                    .map { sample($0, change) }
                let release = change == "different release" ? 23.875 : 25.0
                return AttemptTrim.Detail(frames: frames, release: release, score: 0.95)
            }) { lead }
            precondition(skipped.isEmpty && reads == 1, change)
        }
    }

    private static func competingEfforts() throws {
        for (later, ranked) in [(355.0, [String: Double]()),
                                (415.0, ["rank": 0.9, "anchorMs": 415000]),
                                (419.0, ["rank": 0.9, "anchorMs": 419000]),
                                (419.0, ["rank": 0.2, "anchorMs": 419000]),
                                (419.0, ["anchorMs": 419000])] {
            for masked in [0, 1, 2] {
                let result = try replay(duration: 420, ranked: ranked) { time in
                    let early = time < 300
                    let release = early ? 226.0 : later
                    let frame = pose(time, start: release - 15, release: release)
                    guard masked == (early ? 1 : 2), time >= release - 15, time <= release else { return frame }
                    return PoseFrame(t: time, people: 1, left: frame.left, right: nil, torso: frame.torso)
                }
                precondition(result == ranked)
            }
        }
    }

    private static func splitBoundary() throws {
        for release in [30.5, 31, 31.375, 32, 33.375] {
            let recovered = try replay(duration: 50) { pose($0, start: 12, release: release) }
            precondition(recovered["trimReleaseMs"] == release * 1000)
        }
        for duration in [420.0, 420.125] {
            let recovered = try replay(duration: duration) { t in
                if t == 400 || t == 400.5 {
                    return PoseFrame(t: t, people: 1, left: [0.5, 0.05, 1], right: nil, torso: [0.5, 0.2, 1])
                }
                if (400.75...401.135).contains(t) {
                    return PoseFrame(t: t, people: 1, left: nil, right: nil, torso: [0.5, 0.85, 1])
                }
                if t >= 400 {
                    return PoseFrame(t: t, people: 0, left: nil, right: nil, torso: nil)
                }
                return pose(t, start: 209, release: 226)
            }
            precondition(recovered["trimReleaseMs"] == 226000)
        }
    }

    private static func shortVisitBeforeClimb() throws {
        // A low first try that never produces a detectable drop. A long exit
        // separates it from the climb. Check both paths through the scanner.
        for release in [40.0, 84.0] {
            let ranked = release == 84 ? ["rank": 0.9, "anchorMs": release * 1000] : [:]
            func sample(_ time: Double, earlier: ClosedRange<Double>?) -> PoseFrame {
                if time < release - 18, earlier?.contains(time) != true {
                    return PoseFrame(t: time, people: 0, left: nil, right: nil, torso: nil)
                }
                return pose(time, start: release - 15, release: release)
            }
            for earlier in [1.0...1.5, (release - 23.5)...(release - 23)] {
                let result = try replay(duration: 90, ranked: ranked) { sample($0, earlier: earlier) }
                precondition(result == ranked)
            }
            let stray = try replay(duration: 90, ranked: ranked) { time in
                if time == 4 { return pose(time, start: 20, release: release) }
                return sample(time, earlier: 1...1.5)
            }
            precondition(stray == ranked)
            // Empty footage, one spurious detection or a shorter disappearance.
            for earlier in [nil, 1.0...1, (release - 23)...(release - 22.5)] {
                let result = try replay(duration: 90, ranked: ranked) { sample($0, earlier: earlier) }
                precondition(result["trimStartMs"] == (release - 17) * 1000)
            }
        }
    }

    private static func savingsUseWholeRecording() throws {
        // This landing takes two seconds. Only 875 ms are spare in the
        // detailed window, but the original has over a minute left to remove.
        let result = try replay(duration: 90) { time in
            if time <= 14.375 { return pose(time, start: 0, release: 14.375) }
            let hip = time < 16.125 ? 0.54 : 0.65
            return PoseFrame(t: time, people: 1, left: nil, right: nil, torso: [0.5, hip, 1])
        }
        precondition(result == ["trimStartMs": 0, "trimReleaseMs": 14375, "trimEndMs": 17625])
    }

    private static func stillOpeningBeforeLanding() throws {
        for release in [116.0, 136.0] {
            let ranked = release == 136 ? ["rank": 0.9, "anchorMs": release * 1000] : [:]
            let motion = release - 20
            func recording(_ time: Double) -> PoseFrame {
                if time < motion + 0.5 {
                    return PoseFrame(t: time, people: 0, left: nil, right: nil, torso: nil)
                }
                if time < motion + 3 {
                    return PoseFrame(t: time, people: 1, left: nil, right: nil, torso: [0.5, 0.8, 1])
                }
                return pose(time, start: motion + 3, release: release)
            }
            let original = try replay(duration: 140, ranked: ranked, timeline: recording)
            precondition(original["trimStartMs"] == 0)
            let cut = try replay(duration: 140, ranked: ranked, firstMotion: motion, timeline: recording)
            var expected = original
            expected["trimStartMs"] = (motion - 2) * 1000
            precondition(cut == expected)
            // Hands down during setup provide a more precise start than motion.
            let visible = try replay(duration: 140, ranked: ranked, firstMotion: motion) { time in
                time < motion + 0.5 ? recording(time) : pose(time, start: motion + 3, release: release)
            }
            precondition(visible["trimStartMs"] == (motion + 1) * 1000)
        }

        // Only the 8 Hz close read sees a person before the apparent arrival.
        for stray in [false, true] {
            let cut = try replay(duration: 140, firstMotion: 99) { time in
                if time >= 99.5 { return pose(time, start: 99.5, release: 110) }
                let visible = stray && time == 97.125
                return PoseFrame(t: time, people: visible ? 1 : 0, left: nil, right: nil, torso: nil)
            }
            precondition(cut["trimStartMs"] == (stray ? 0 : 97000))
        }
    }

    // The climber takes the holds while standing, sits, then climbs higher than
    // the seated position. The first standing reach masks most of the rise.
    private static func seatedFall() throws {
        let ranked = ["anchorMs": 24_000.0, "rank": 0.15]
        func scan(_ change: String) throws -> [String: Double] {
            let boundary = change == "earlier window"
            return try replay(duration: boundary ? 41.75 : 31, ranked: ranked, detailScore: 0.95) { time in
                let climbing = (9...24).contains(time)
                let low = (9.5...10).contains(time)
                var hip = climbing ? 0.64 : 0.8
                if low && !(change == "one dip" && time == 10) { hip = 0.76 }
                if (19...24).contains(time) { hip = 0.58 }
                if boundary && time == 24 { hip = 0.535 }
                if change == "one high" && (19..<24).contains(time) { hip = 0.67 }
                let hand = climbing ? hip - 0.17 : hip + 0.02
                let person = PoseFrame(t: time, people: 1, left: [0.4, hand, 1],
                                       right: [0.6, hand, 1], torso: [0.5, hip, 1])
                switch change {
                case "second person" where time == 8:
                    return PoseFrame(t: time, people: 2, left: nil, right: nil, torso: nil)
                case "gap" where (27..<28.5).contains(time):
                    return PoseFrame(t: time, people: 0, left: nil, right: nil, torso: nil)
                case "lost hand" where time == 23.875, "one hand low" where low:
                    return PoseFrame(t: time, people: 1, left: person.left, right: nil, torso: person.torso)
                case "quick retry" where time == 26.125, "early retry" where (24.5...24.875).contains(time):
                    return PoseFrame(t: time, people: 1, left: [0.4, 0.65, 1],
                                     right: [0.6, 0.65, 1], torso: person.torso)
                case "hidden retry" where (26.125...27.25).contains(time):
                    return PoseFrame(t: time, people: 1, left: [0.4, 0.65, 1], right: nil, torso: person.torso)
                case "hand up" where time == 27.25:
                    return PoseFrame(t: time, people: 1, left: [0.4, 0.36, 1], right: nil, torso: nil)
                case "still hanging" where time > 24:
                    return PoseFrame(t: time, people: 1, left: [0.4, 0.48, 1],
                                     right: [0.6, 0.48, 1], torso: person.torso)
                default: return person
                }
            }
        }
        let cut = try scan("ordinary")
        precondition(cut == ["anchorMs": 24000, "rank": 0.15, "trimStartMs": 0, "trimEndMs": 26000])
        let earlier = try scan("earlier window")
        precondition(earlier["earlierSupport"] == 1 && earlier["trimStartMs"] == 7000)
        for change in ["one dip", "one high", "lost hand", "one hand low", "second person",
                       "gap", "quick retry", "early retry", "hidden retry", "hand up", "still hanging"] {
            let kept = try scan(change)
            precondition(kept == ranked, change)
        }
    }

    private static func missedReach() throws {
        func reach(_ time: Double) -> PoseFrame { pose(time, start: 4, release: 24) }
        func empty(_ time: Double) -> PoseFrame {
            PoseFrame(t: time, people: 0, left: nil, right: nil, torso: nil)
        }
        let check = reach(8.125)
        var gap = ReachGap()
        gap.observe(empty(8), after: reach(7.5))
        precondition(!gap.due(at: 8.1) && gap.due(at: 8.125) && !gap.due(at: 8.25))
        precondition(gap.confirm(check) && !gap.due(at: 8.15))
        for previous in [nil, empty(7.5), reach(7), pose(7.5, start: 10, release: 24)] {
            gap.observe(empty(8), after: previous)
            precondition(!gap.due(at: check.t))
        }
        for replacement in [
            empty(check.t),
            PoseFrame(t: check.t, people: 2, left: nil, right: nil, torso: nil),
            PoseFrame(t: check.t, people: 1, left: check.left, right: nil, torso: check.torso),
            PoseFrame(t: check.t, people: 1, left: check.left, right: check.right, torso: [0.8, 0.64, 1]),
            PoseFrame(t: check.t, people: 1, left: check.left, right: check.right, torso: [0.5, 0.64, 0.1])
        ] {
            gap.observe(empty(8), after: reach(7.5))
            precondition(!gap.confirm(replacement) && !gap.due(at: 8.15))
        }
        // No more than eight extra observations in the entire lead.
        for _ in 0..<2 {
            gap.observe(empty(8), after: reach(7.5))
            precondition(gap.confirm(check))
        }
        gap.observe(empty(8), after: reach(7.5))
        precondition(!gap.due(at: check.t))

        let ranked = ["anchorMs": 24000.0, "rank": 0.93]
        let ending = stride(from: 12.0, to: 31, by: 0.125).map(reach)
        func scan(_ extra: Bool, until stop: Double, missedBin: Bool = false) throws -> [String: Double] {
            let lead = stride(from: 0.0, to: 12, by: 0.5).flatMap { time -> [PoseFrame] in
                if missedBin && time == 8.5 { return [] }
                if time == 8 && extra {
                    var missed = empty(missedBin ? 8.0625 : time)
                    missed.confirmedReachTime = missedBin ? 8.25 : check.t
                    return [missed]
                }
                return [(8..<stop).contains(time) ? empty(time) : reach(time)]
            }
            return try AttemptTrim.suggest(ranked, ending: ending, duration: 31) { lead }
        }
        let missing = try scan(false, until: 9)
        let confirmed = try scan(true, until: 9)
        let tooLong = try scan(true, until: 9.5)
        let incomplete = try scan(true, until: 9, missedBin: true)
        precondition(missing == ranked && tooLong == ranked && incomplete == ranked)
        precondition(confirmed == ["anchorMs": 24000, "rank": 0.93, "trimStartMs": 2000, "trimEndMs": 26000])
    }

    // Recording begins during a traverse. There is a clear landing but no rise
    // from a known start. Never guess which part of the approach to remove.
    private static func emptyAfterLanding() throws {
        func scan(_ change: String, score: Double? = 0.8) throws -> [String: Double] {
            func image(_ time: Double) -> PoseFrame {
                let absent = PoseFrame(t: time, people: 0, left: nil, right: nil, torso: nil)
                let high = time <= 25
                if change == "previous visit" && time < 2 { return pose(time, start: 3, release: 4) }
                if time < 10 { return absent }
                if change == "another person" && time == 22.25 {
                    return PoseFrame(t: time, people: 2, left: nil, right: nil, torso: nil)
                }
                if change == "hidden hips" && time == 26.125 {
                    return PoseFrame(t: time, people: 1, left: [0.4, 0.25, 1], right: nil, torso: nil)
                }
                let returns = (change == "detail" && time == 27.125)
                    || (change == "sparse" && time == 45)
                    || (change == "ending" && time == 79.875)
                if time > 26.25 && !returns { return absent }
                let hip = high || (change == "brief drop" && time != 25.5 && time != 26) ? 0.4 : 0.61
                let retry = (change == "retry" && time == 26.125)
                    || (change == "early retry" && (25.375...25.875).contains(time))
                let hand = high || change == "still high" || retry ? 0.2 : 0.63
                if change.hasPrefix("gap") && !high && time != 25.5 && time != 25.75 {
                    let missing = change == "gap both" && time == 25.625
                    let raised = change == "gap retry" && time == 25.625
                    return PoseFrame(t: time, people: 1, left: missing ? nil : [0.4, raised ? 0.2 : hand, 1],
                                     right: nil, torso: [0.5, hip, 1])
                }
                let hide = (high && change == "one up") || (!high && change == "one down")
                    || (change == "isolated" && !high && time != 25.5)
                return PoseFrame(t: time, people: 1, left: [0.4, hand, 1],
                    right: hide ? nil : [0.6, hand, 1], torso: [0.5, hip, 1])
            }
            let tail = stride(from: 61.0, to: 80, by: 0.125).map(image)
            let hint = change == "prior replay" ? ["anchorMs": 73_000.0] : [:]
            return try AttemptTrim.suggest(hint, ending: tail, duration: 80, detail: { start, stop in
                let frames = stride(from: start, to: stop, by: 0.125).map(image)
                return AttemptTrim.Detail(frames: frames, release: 25, score: score)
            }) {
                stride(from: 0.0, to: 61, by: 0.5).map { time in
                    if change == "gap sparse retry" && time == 26 {
                        return PoseFrame(t: time, people: 1, left: [0.4, 0.2, 1], right: nil, torso: [0.5, 0.61, 1])
                    }
                    return image(time)
                }
            }
        }
        let cut = try scan("clear")
        precondition(cut == ["trimReleaseMs": 25000, "trimStartMs": 0, "trimEndMs": 27000])
        let oneWrist = try scan("gap one")
        precondition(oneWrist == cut)
        for change in ["previous visit", "another person", "detail", "sparse", "ending", "one up",
                       "one down", "isolated", "still high", "brief drop", "retry", "early retry",
                       "hidden hips", "gap both", "gap retry", "gap sparse retry"] {
            let ignored = try scan(change)
            precondition(ignored.isEmpty, change)
        }
        for score: Double? in [nil, 0.799, 1.1, .nan] {
            let ignored = try scan("clear", score: score)
            precondition(ignored.isEmpty)
        }
        let replay = try scan("prior replay")
        precondition(replay == ["anchorMs": 73000])
    }

    static func run() throws {
        try emptyAfterLanding()
        try missedReach()
        try seatedFall()
        try stillOpeningBeforeLanding()
        try shortVisitBeforeClimb()
        try savingsUseWholeRecording()
        try fastLanding()
        try competingEfforts()
        try splitBoundary()
        let start = 209.0
        let release = 226.0
        let duration = 420.0
        let split = duration - 19
        func frame(_ time: Double) -> PoseFrame { pose(time, start: start, release: release) }
        let lead = stride(from: 0.0, to: split, by: 0.5).map(frame)
        let ending = stride(from: split, to: duration, by: 0.125).map(frame)
        var ranges: [ClosedRange<Double>] = []
        func read(_ lower: Double, _ upper: Double) -> AttemptTrim.Detail {
            ranges.append(lower...upper)
            let frames = stride(from: lower, to: upper, by: 0.125).map(frame)
            return AttemptTrim.Detail(frames: frames, release: release)
        }
        let cut = try AttemptTrim.suggest([:], ending: ending, duration: duration, detail: read) { lead }
        precondition(ranges.count == 1 && ranges[0].contains(release))
        precondition(ranges[0].upperBound - ranges[0].lowerBound == 19)
        precondition(cut == ["trimReleaseMs": 226000, "trimStartMs": 207000, "trimEndMs": 228000])

        // The ordinary ending path can also trim a single long take, even if
        // the approach lasts more than three minutes.
        let lateLead = lead.map { pose($0.t, start: 383, release: 416) }
        let late = ending.map { pose($0.t, start: 383, release: 416) }
        let ranked = ["rank": 0.9, "anchorMs": 416000]
        let nearEnd = try AttemptTrim.suggest(ranked, ending: late, duration: duration, detail: read) { lateLead }
        precondition(nearEnd["trimStartMs"] == 381000 && nearEnd["trimEndMs"] == 418000)
        precondition(nearEnd["rank"] == 0.9 && ranges.count == 1)

        // Only a high score on the verified earlier effort can affect priority.
        // Keep the trim and discard every field from the weak camera pickup.
        let weak = ["anchorMs": 414000.0, "rank": 0.2]
        for score in [0.0, 0.799, 0.8, 1.0, 1.1, .infinity, .nan] {
            let count = ranges.count
            let candidate = try AttemptTrim.suggest(weak, ending: ending, duration: duration, detail: {
                let detail = read($0, $1)
                return AttemptTrim.Detail(frames: detail.frames, release: detail.release, score: score)
            }) { lead }
            var expected = cut
            if score == 0.8 || score == 1 { expected["earlierSupport"] = 1 }
            precondition(candidate == expected && ranges.count == count + 1)
        }

        // An unrelated person, another climb, or an incomplete track rules out the edit.
        for incomplete in [Array(ending.dropFirst(2)), Array(ending.dropLast())] {
            let result = try AttemptTrim.suggest([:], ending: incomplete, duration: duration, detail: read) {
                fatalError("A quarter-second gap at either edge leaves the ending incomplete")
            }
            precondition(result.isEmpty)
        }
        let second = ending.map { pose($0.t, start: 403, release: 415) }
        let extra = lead.map { $0.t == 310 ? PoseFrame(t: 310, people: 2, left: nil, right: nil, torso: nil) : $0 }
        let gap = lead.filter { !(301..<302).contains($0.t) }
        for (first, last) in [(lead, second), (extra, ending), (gap, ending)] {
            let withheld = try AttemptTrim.suggest([:], ending: last, duration: duration, detail: read) { first }
            precondition(withheld.isEmpty)
        }
        let previous = ["anchorMs": 414000.0]
        let mismatched = try AttemptTrim.suggest(previous, ending: ending, duration: duration, detail: {
            let frames = read($0, $1).frames
            return AttemptTrim.Detail(frames: frames, release: release + 2, score: 1)
        }) { lead }
        precondition(mismatched == previous)
        for retry: AttemptTrim.ReadDetail in [{ _, _ in nil }, { _, _ in throw PoseError.unreadableVideo }] {
            let unchanged = try AttemptTrim.suggest(previous, ending: ending, duration: duration, detail: retry) { lead }
            precondition(unchanged == previous)
        }
        do {
            _ = try AttemptTrim.suggest([:], ending: ending, duration: duration,
                                        detail: { _, _ in throw CancellationError() }) { lead }
            fatalError("Cancel the detailed read")
        } catch is CancellationError {}
        let interrupted = ["unavailable": 1.0]
        let pending = try AttemptTrim.suggest(interrupted, ending: ending, duration: duration, detail: read) {
            fatalError("Do not extend an interrupted scan")
        }
        precondition(pending == interrupted)
    }
}
