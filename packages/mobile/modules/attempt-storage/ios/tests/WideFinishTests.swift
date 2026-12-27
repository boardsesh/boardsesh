import Foundation

enum WideFinishTests {
    private static func frame(_ time: Double, offset: Double = 0, wristY: Double = 0.22,
                              palmY: Double? = 0.20, visible: Bool = true) -> PoseFrame {
        let left = 0.45 + offset
        let right = 0.55 + offset
        return PoseFrame(t: time, people: visible ? 1 : 0,
                         left: palmY.map { [left, $0, 1] }, right: palmY.map { [right, $0, 1] },
                         torso: [0.5, 0.39, 1], leftWrist: [left, wristY, 1], rightWrist: [right, wristY, 1])
    }

    private static func preview(_ score: Double = 0.65, anchor: Double = 8,
                                rise: Double = 0.26, fall: Double = 0.28) -> SendPreview {
        var features = [Double](repeating: 0, count: SendRanker.columns.count)
        features[0] = 0.80
        features[2] = fall
        features[3] = rise
        return SendPreview(anchor: anchor, reason: "ranked", features: features, score: score)
    }

    private static func pauseBeforeMiss() throws {
        // Score the complete motion with the bundled weights. Both hands rest
        // high until 7.5 s, then only one reaches higher before the drop.
        func climb(reflected: Bool) -> [PoseFrame] {
            (0..<80).map { index in
                let time = Double(index) / 8
                let ascent = min(1, max(0, (time - 3) / 3.5))
                let hip = time >= 8.375 ? 0.66 : 0.66 - 0.27 * ascent
                let miss = (7.625..<8.375).contains(time)
                let left = miss ? (reflected ? 0.32 : 0.19) : hip - 0.16
                let right = miss ? (reflected ? 0.19 : 0.32) : hip - 0.16
                return PoseFrame(t: time, people: 1, left: [0.45, left, 1], right: [0.55, right, 1],
                                 torso: [0.5, hip, 1], leftWrist: [0.45, left + 0.02, 1],
                                 rightWrist: [0.55, right + 0.02, 1])
            }
        }
        let original = climb(reflected: false)
        let mirror = climb(reflected: true)
        func score(_ frames: [PoseFrame]) throws -> SendPreview {
            try sendPreview(frames: frames, width: 720, height: 960, start: 0, duration: 10,
                            fps: 8, revision: 1, model: AttemptEnding.model)
        }
        let first = try score(original)
        let second = try score(mirror)
        for reading in [first, second] {
            precondition(reading.anchor == 8.25 && (0.5..<0.8).contains(reading.score ?? 0))
        }
        precondition(!WideFinish.supports(original, mirror, aspect: 0.75, first: first, second: second))
        precondition(!WideFinish.confirmsMatch(original, mirror, aspect: 0.75, first: first, second: second))
    }

    static func matchedWrists() throws {
        let frames = (0..<80).map { frame(Double($0) / 8) }
        let original = preview(0.28, rise: 0)
        precondition(WideFinish.review(frames, aspect: 0.75, first: original) == .recheck)
        func confirmed(_ mirror: [PoseFrame], second: SendPreview = preview(0.35, rise: 0)) -> Bool {
            WideFinish.confirmsMatch(frames, mirror, aspect: 0.75, first: original, second: second)
        }
        precondition(confirmed(frames))
        precondition(!confirmed(frames, second: preview(anchor: 8.251)))
        precondition(!confirmed(frames, second: preview(fall: 0.12)))
        precondition(!confirmed(frames.map { frame($0.t + 0.001) }))
        precondition(!confirmed(frames.map { frame($0.t, visible: $0.t < 7.75) }))
        var merged = frames
        for i in merged.indices { merged[i].rightWrist = merged[i].leftWrist }
        precondition(!confirmed(merged))
        merged[64] = frames[64]
        precondition(!confirmed(merged))
        merged[63] = frames[63]
        precondition(confirmed(merged))
        merged[63].rightWrist = nil
        precondition(!confirmed(merged))
        let splitHands = frames.map { sample in
            PoseFrame(t: sample.t, people: 1, left: [0.35, 0.20, 1], right: [0.65, 0.20, 1],
                      torso: sample.torso, leftWrist: sample.leftWrist, rightWrist: sample.rightWrist)
        }
        precondition(!confirmed(splitHands))
        let early = frames.map { frame($0.t, visible: $0.t <= 7.75) }
        let late = frames.map { frame($0.t, visible: $0.t < 6 || $0.t >= 7.5) }
        precondition(confirmed(early) && confirmed(late))
        precondition(!WideFinish.confirmsMatch(early, late, aspect: 0.75, first: original, second: original))

        // A high mirror score alone cannot promote a low first score.
        func review(_ second: SendPreview?, agrees: Bool = false) throws -> [String: Double] {
            try AttemptEnding.reviewPasses(matchReview: { _ in .recheck }, matched: { _, _ in agrees }) {
                $0 ? second : original
            }
        }
        let check = ["anchorMs": 8000, "rank": 0.28, "matchReview": 0]
        let highMirror = try review(preview(0.99))
        precondition(highMirror == check)
        let misaligned = try review(preview(0.85, anchor: 7.74), agrees: true)
        precondition(misaligned == check)
        let match = try review(preview(0.31), agrees: true)
        precondition(match == ["anchorMs": 8000, "rank": 0.28, "matchReview": 1])
        let crowded = try review(nil)
        precondition(crowded == ["reviewOnlyCrowded": 1])
        let stopped = try AttemptEnding.reviewPasses(matchReview: { _ in .recheck }) { reflected in
            if reflected { throw PoseError.cooling(sawPair: false) }
            return original
        }
        precondition(stopped["matchReview"] == 0 && stopped["unavailable"] == 1 && stopped["cooling"] == 1)
    }

    static func highPause() throws {
        let sparse = SendPreview(anchor: 8, reason: "sparse", features: nil, score: nil)
        let pause = [frame(5.5), frame(5.625), frame(5.75)]
        func action(_ poses: [PoseFrame]) -> WideFinish.Review {
            WideFinish.review(poses, aspect: 0.75, first: sparse)
        }
        for reading in [sparse, preview(0.12)] {
            let result = try AttemptEnding.reviewPasses(matchReview: { first in
                WideFinish.review(pause, aspect: 0.75, first: first)
            }) { reflected in
                precondition(!reflected)
                return reading
            }
            precondition(result["matchReview"] == 0 && result["anchorMs"] == 8000)
            precondition(result["rank"] == reading.score && result["mirrorSupport"] == nil)
        }
        // The three sightings must be consecutive, span 0.2 s and stay at the peak.
        precondition(action([frame(7), frame(7.1), frame(7.19)]) == .none)
        precondition(action([frame(7), frame(7.125), frame(7.38)]) == .none)
        precondition(action([frame(7), frame(7.1, visible: false), frame(7.15), frame(7.25)]) == .none)
        precondition(action([frame(5.49), frame(5.6), frame(5.73)]) == .none)
        precondition(action(pause + [frame(7, palmY: 0.10), frame(7.125, palmY: 0.10)]) == .none)
        precondition(action(pause + [frame(7, palmY: 0.10)]) == .ask)
        func sample(_ time: Double, hip: Double, palm: Double) -> PoseFrame {
            PoseFrame(t: time, people: 1, left: [0.4, palm, 1], right: [0.6, palm, 1], torso: [0.5, hip, 1])
        }
        precondition(action(pause.map { sample($0.t, hip: 0.65, palm: 0.42) }) == .none)
        precondition(action([sample(7, hip: 0.4, palm: 0.2), sample(7.125, hip: 0.413, palm: 0.2),
                             sample(7.25, hip: 0.426, palm: 0.2)]) == .none)
        precondition(action([frame(7), frame(7.125, offset: 0.03), frame(7.25, offset: 0.06)]) == .none)
        let crowd = PoseFrame(t: 6, people: 2, left: nil, right: nil, torso: nil)
        precondition(action(pause + [crowd]) == .none)
    }

    private static func obscuredWrist() throws {
        let clear = (0..<80).map { frame(Double($0) / 8) }
        func glimpse(_ times: Set<Double>, variant: String = "") -> [PoseFrame] {
            clear.map { sample in
                let time = sample.t
                guard time >= 6.5 else { return sample }
                let paired = times.contains(time)
                let conflict = time == 7.5 || time == 7.75
                if !paired && ((variant == "alternating" && Int(time * 8).isMultiple(of: 2))
                    || (variant == "earlier swap" && time == 7)) {
                    return PoseFrame(t: time, people: 1, left: nil, right: sample.right,
                                     torso: sample.torso, rightWrist: sample.rightWrist)
                }
                if variant == "lost body" && conflict { return frame(time, visible: false) }
                let offset = variant == "drift" && conflict ? 0.08 : 0
                let left = [0.45 + offset, 0.2, 1.0]
                let right = variant == "lower hand" && conflict ? [0.55, 0.34, 1.0] : nil
                let other = variant == "same wrist" ? sample.leftWrist : sample.rightWrist
                return PoseFrame(t: time, people: 1, left: left, right: paired ? sample.right : right,
                                 torso: sample.torso, leftWrist: sample.leftWrist, rightWrist: paired ? other : nil)
            }
        }
        // One even and one odd frame, so the alternating views below have
        // both confirmations but neither can cover the entire pause.
        let times: Set<Double> = [7.25, 7.625]
        let partial = glimpse(times)
        func agrees(_ first: [PoseFrame], _ second: [PoseFrame]) -> Bool {
            WideFinish.supports(first, second, aspect: 0.75, first: preview(), second: preview())
        }
        precondition(agrees(clear, partial) && agrees(partial, clear))
        precondition(!agrees(partial, partial))
        precondition(!agrees(clear, glimpse([7.875])))
        precondition(!agrees(clear, glimpse([7.125, 7.375])))
        precondition(agrees(clear, glimpse(times, variant: "earlier swap")))
        for variant in ["lost body", "drift", "lower hand", "same wrist", "alternating"] {
            precondition(!agrees(clear, glimpse(times, variant: variant)), variant)
        }
        // Neither view shows a continuous match even though their union does.
        let alternating = clear.enumerated().map { index, sample in
            index.isMultiple(of: 2) ? partial[index] : sample
        }
        let complement = clear.enumerated().map { index, sample in
            index.isMultiple(of: 2) ? sample : partial[index]
        }
        precondition(!agrees(alternating, complement))

        var reads: [Bool] = []
        let result = try AttemptEnding.reviewPasses(pairedSupport: { _, _ in agrees(clear, partial) }) { flip in
            reads.append(flip)
            return preview()
        }
        precondition(reads == [false, true])
        precondition(result == ["anchorMs": 8000, "rank": 0.65, "mirrorSupport": 1])
    }

    static func run() throws {
        try obscuredWrist()
        try highPause()
        try matchedWrists()
        try pauseBeforeMiss()
        let frames = (0..<80).map { frame(Double($0) / 8) }
        func supports(_ mirror: [PoseFrame], original: [PoseFrame] = frames, second: SendPreview = preview()) -> Bool {
            WideFinish.supports(original, mirror, aspect: 0.75, first: preview(), second: second)
        }
        precondition(supports(frames))
        precondition(supports(frames.map { frame($0.t, palmY: nil) }))
        precondition(supports(frames, second: preview(0.5, anchor: 8.25)))
        for other in [preview(0.49), preview(0.8), preview(anchor: 7.749),
                      preview(rise: 0.14), preview(fall: 0.14)] {
            precondition(!supports(frames, second: other))
        }
        precondition(!supports(frames, original: frames.map { frame($0.t, wristY: 0.16) }))
        precondition(!supports(frames.map { frame($0.t, wristY: 0.31) }))
        precondition(!supports(frames.map { frame($0.t, palmY: 0.28) }))
        precondition(!supports(frames.map { frame($0.t + 0.001) }))
        var crowded = frames
        crowded[0] = PoseFrame(t: 0, people: 2, left: nil, right: nil, torso: nil)
        precondition(!supports(crowded))

        // Only seven distinct times supply both wrists. Fourteen wrists alone are insufficient.
        let sparse = frames.map { frame($0.t, visible: (7.25...8).contains($0.t)) }
        precondition(!supports(sparse))
        let early = frames.map { frame($0.t, visible: $0.t <= 7.75) }
        let late = frames.map { frame($0.t, visible: $0.t < 6 || $0.t >= 7.5) }
        precondition(supports(early) && supports(late))
        precondition(!supports(early, original: late))
        let missing = frames.map { frame($0.t, visible: $0.t != 7.125 && $0.t != 7.625) }
        precondition(!supports(missing))
        // Small changes in each frame can still amount to more than 4% over the hold.
        let drift = frames.map { frame($0.t, offset: max(0, $0.t - 6.5) * 0.12) }
        precondition(!supports(drift))

        var calls: [Bool] = []
        let result = try AttemptEnding.reviewPasses(pairedSupport: { first, second in
            WideFinish.supports(frames, frames, aspect: 0.75, first: first, second: second)
        }) { reflected in
            calls.append(reflected)
            return reflected ? preview(0.7, anchor: 8.125) : preview()
        }
        precondition(calls == [false, true])
        precondition(result == ["anchorMs": 8000, "rank": 0.65, "mirrorSupport": 1])
    }
}
