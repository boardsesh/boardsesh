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
    }

    static func run() throws {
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
