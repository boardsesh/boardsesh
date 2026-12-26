import Foundation

enum LateReachTests {
    private static func climb(_ mirrored: Bool) -> [PoseFrame] {
        (0..<80).map { index in
            let time = Double(index) / 8
            let progress = min(1, max(0, (time - 4) / 3.75))
            let hip = time < 8.375 ? 0.36 + 0.30 * (1 - progress) : 0.66
            let x = mirrored ? 0.54 : 0.46
            return PoseFrame(t: time, people: 1, left: [x, hip - 0.23, 1], right: [1 - x, hip - 0.23, 1],
                             torso: [0.5, hip, 1], leftWrist: [x, hip - 0.21, 1],
                             rightWrist: [1 - x, hip - 0.21, 1])
        }
    }

    static func run() throws {
        let first = climb(false)
        let second = climb(true)
        func read(_ frames: [PoseFrame], window: ReachWindow = .standard) throws -> SendPreview {
            try sendPreview(frames: frames, width: 720, height: 960, start: 0, duration: 10,
                            fps: 8, revision: 1, model: window == .standard ? AttemptEnding.model : LateReach.model,
                            window: window)
        }
        let direct = try read(first)
        let mirror = try read(second)
        let late = try read(first, window: .late)
        precondition(direct.anchor == 8.25 && direct.anchor == late.anchor)
        guard let score = direct.score else { fatalError("Missing initial score") }
        precondition(abs(score - 0.7262406477) < 1e-8)
        precondition(abs((late.score ?? 0) - 0.8126672959) < 1e-8)
        precondition(!WideFinish.supports(first, second, aspect: 0.75, first: direct, second: mirror))
        var calls = [Bool]()
        let result = try AttemptEnding.reviewPasses(pairedSupport: { initial, flipped in
            LateReach.supports(first, second, width: 720, height: 960, start: 0, duration: 10,
                               first: initial, second: flipped)
        }) { reflected in
            calls.append(reflected)
            return reflected ? mirror : direct
        }
        precondition(calls == [false, true])
        precondition(result == ["anchorMs": 8250, "rank": score, "mirrorSupport": 1])

        func check(_ frames: [PoseFrame], preview: SendPreview? = nil, weights: SendRanker = LateReach.model) -> Bool {
            LateReach.supports(first, frames, width: 720, height: 960, start: 0, duration: 10,
                               first: direct, second: preview ?? mirror, weights: weights)
        }
        // Two high samples can be lost in the hand-height quantile. After
        // a paired rest the other hand never follows the last move.
        func lastMove(_ frames: [PoseFrame], left: Bool) -> [PoseFrame] {
            frames.map { frame in
                guard (8.125...8.25).contains(frame.t) else { return frame }
                func higher(_ point: [Double]?) -> [Double]? {
                    point.map { [$0[0], $0[1] - 0.08, $0[2]] }
                }
                return PoseFrame(t: frame.t, people: 1,
                                 left: left ? higher(frame.left) : frame.left,
                                 right: left ? frame.right : higher(frame.right), torso: frame.torso,
                                 leftWrist: left ? higher(frame.leftWrist) : frame.leftWrist,
                                 rightWrist: left ? frame.rightWrist : higher(frame.rightWrist))
            }
        }
        let miss = lastMove(first, left: true)
        let flippedMiss = lastMove(second, left: false)
        let firstMiss = try read(miss)
        let secondMiss = try read(flippedMiss)
        for frames in [miss, flippedMiss] {
            let short = try read(frames, window: .late)
            precondition((short.score ?? 0) >= 0.8)
        }
        precondition((0.5..<0.8).contains(firstMiss.score ?? 0))
        precondition((0.5..<0.8).contains(secondMiss.score ?? 0))
        precondition(!LateReach.supports(miss, flippedMiss, width: 720, height: 960, start: 0, duration: 10,
                                         first: firstMiss, second: secondMiss))

        // Do not mix the two fits, trust an inconsistent release, or turn a
        // low score into a suggestion with another model.
        precondition(!check(second, weights: AttemptEnding.model))
        for (score, anchor) in [(0.499, 8.25), (0.8, 8.25), (0.7, 8.125), (0.7, 8.51)] {
            precondition(!check(second, preview: .init(anchor: anchor, reason: "ranked",
                                                       features: mirror.features, score: score)))
        }
        var frames = second
        frames[9] = PoseFrame(t: 1.125, people: 2, left: nil, right: nil, torso: nil)
        precondition(!check(frames))
        precondition(!check(Array(second.dropFirst())))
        frames[9] = PoseFrame(t: 1.126, people: 1, left: nil, right: nil, torso: nil)
        precondition(!check(frames))

        // Even an overconfident fit cannot promote a pause before a failed
        // one-handed move, or combine alternating hands across missing frames.
        let strong = SendRanker(version: 3, names: SendRanker.columns,
                                weights: Array(repeating: 0, count: 15), bias: 9, lookback: 1.75)
        let weak = SendRanker(version: 3, names: SendRanker.columns,
                              weights: Array(repeating: 0, count: 15), bias: 0, lookback: 1.75)
        precondition(check(second, weights: strong))
        precondition(!check(second, weights: weak))
        for retain in [[Int](), [62, 64, 66], [62, 63]] {
            let missed = second.enumerated().map { index, frame in
                guard (62...67).contains(index), !retain.contains(index) else { return frame }
                return PoseFrame(t: frame.t, people: 1, left: frame.left,
                                 right: [0.46, 0.34, 1], torso: frame.torso)
            }
            precondition(!check(missed, weights: strong))
        }
    }
}
