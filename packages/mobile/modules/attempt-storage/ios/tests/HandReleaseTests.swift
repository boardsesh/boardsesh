import Foundation

enum HandReleaseTests {
    typealias Hint = [String: Double]

    private static func sample(
        _ time: Double, hip: Double, left: Double, right: Double, confidence: Double = 1
    ) -> PoseFrame {
        PoseFrame(t: time, people: 1, left: [0.3, left, confidence], right: [0.7, right, 1],
                  torso: [0.5, hip, 1])
    }

    private static func traverse(_ time: Double, from start: Double = 2, through end: Double = 7) -> PoseFrame {
        if (start...end).contains(time) {
            return sample(time, hip: 0.72, left: 0.54, right: 0.51)
        }
        // Standing up from a low move raises the hips as the hands come off.
        return sample(time, hip: 0.65, left: 0.67, right: 0.65)
    }

    static func run() {
        let times = Array(stride(from: 0.0, to: 14, by: 0.125))
        let frames = times.map { traverse($0) }
        func replay(_ ending: [PoseFrame], _ proposal: Hint = [:]) -> Hint {
            AttemptTrim.checkReplay(proposal, ending: ending, duration: 14)
        }
        let recovered = ["anchorMs": 7000.0]
        precondition(replay(frames) == recovered)
        let setup: Hint = ["anchorMs": 750, "matchReview": 0]
        for invalid in [Double.nan, .infinity, -1.0, 4.0] {
            precondition(AttemptTrim.checkReplay([:], ending: frames, duration: invalid).isEmpty)
            precondition(AttemptTrim.checkReplay(setup, ending: frames, duration: invalid) == setup)
        }
        let tail = stride(from: 11.0, to: 30, by: 0.125).map { traverse($0, from: 13, through: 18) }
        let lead = Array(stride(from: 0.0, to: 11, by: 0.5))
        let idle = lead.map { traverse($0, from: 13, through: 18) }
        let earlier = lead.map { traverse($0) }
        let late = AttemptTrim.checkReplay([:], ending: tail, duration: 30, lead: idle)
        precondition(late == ["anchorMs": 18000])
        precondition(AttemptTrim.checkReplay([:], ending: tail, duration: 30, lead: earlier).isEmpty)
        precondition(AttemptTrim.checkReplay([:], ending: tail, duration: 30).isEmpty)
        let wrists = frames.map {
            PoseFrame(t: $0.t, people: 1, left: nil, right: nil, torso: $0.torso,
                      leftWrist: $0.right, rightWrist: $0.left)
        }
        precondition(replay(wrists) == recovered)
        precondition(replay(frames, setup) == ["anchorMs": 7000, "matchReview": 0])
        let protected: [Hint] = [
            ["anchorMs": 6000], ["anchorMs": 750, "rank": 0.1], ["anchorMs": 750, "rank": 0.95],
            ["setupStartMs": 1000, "setupDurationMs": 14000], ["reviewOnlyCrowded": 1],
            ["anchorMs": 750, "matchReview": 1], ["unavailable": 1],
        ]
        for proposal in protected { precondition(replay(frames, proposal) == proposal) }

        let second = times.map { $0 > 8 ? traverse($0, from: 9, through: 12) : traverse($0) }
        // A lower last reach can take longer to confirm. It must not hide
        // the first three low frames and a second, very short release.
        let immediate = times.map { time in
            if time == 7.125 { return sample(time, hip: 0.72, left: 0.60, right: 0.60) }
            if (7.25...7.5).contains(time) { return sample(time, hip: 0.65, left: 0.62, right: 0.62) }
            return traverse(time, through: 7.75)
        }
        let unfinished = times.map { $0 > 8 ? traverse($0, from: 9, through: 16) : traverse($0) }
        // Three low observations, then straight back on. Check for another
        // effort from the actual lowering, even if the camera stops mid-try.
        let quickRetry = times.prefix { $0 < 8.625 }.map {
            $0 < 7.5 ? traverse($0) : traverse($0, from: 7.5, through: 10)
        }
        for proposal in [[:], setup] {
            let replay = AttemptTrim.checkReplay(proposal, ending: quickRetry, duration: 8.625)
            precondition(replay == proposal)
        }
        let brief = times.map { traverse($0, from: 5.5) }
        let oneArm = times.map { $0 <= 7 ? traverse($0) : sample($0, hip: 0.65, left: 0.5, right: 0.67) }
        let onlyStoodUp = times.map { $0 <= 7 ? traverse($0) : sample($0, hip: 0.55, left: 0.54, right: 0.51) }
        let uncertain = times.map { sample($0, hip: 0.7, left: 0.5, right: 0.5, confidence: 0.1) }
        let hidden = times.map {
            $0 <= 7 ? traverse($0) : sample($0, hip: 0.65, left: 0.67, right: 0.65, confidence: 0.1)
        }
        let twoLow = times.map {
            $0 <= 7.25 ? traverse($0) : sample($0, hip: 0.65, left: 0.48, right: 0.65)
        }
        let gap = frames.filter { !(7.0...7.25).contains($0.t) }
        let crowded = frames.map {
            $0.t == 1 ? PoseFrame(t: 1, people: 2, left: nil, right: nil, torso: nil) : $0
        }
        for invalid in [second, immediate, unfinished, brief, oneArm, onlyStoodUp, uncertain, hidden, twoLow, gap, crowded,
                        Array(frames.dropFirst(2)), Array(frames.dropLast()), Array(frames.dropLast(3))] {
            precondition(replay(invalid).isEmpty)
            precondition(replay(invalid, setup) == setup)
        }
    }
}
