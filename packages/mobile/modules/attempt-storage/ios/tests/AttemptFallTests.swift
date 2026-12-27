import Foundation

enum AttemptFallTests {
    typealias Hint = [String: Double]

    private static func body(_ time: Double, hip: Double, left: Double, right: Double) -> PoseFrame {
        PoseFrame(t: time, people: 1, left: [0.4, left, 1], right: [0.6, right, 1], torso: [0.5, hip, 1])
    }

    private static func absent(_ time: Double, people: Int = 0) -> PoseFrame {
        PoseFrame(t: time, people: people, left: nil, right: nil, torso: nil)
    }

    // Both hands stay above the waist during a fall. The next apparent
    // drop comes much later, with one weak hand estimate by the phone.
    private static func sample(_ time: Double) -> PoseFrame {
        if time < 2 { return absent(time) }
        if time < 8.625 {
            let hip = max(0.46, 0.8 - (time - 2) * 0.07)
            return body(time, hip: hip, left: hip - 0.25, right: hip - 0.22)
        }
        if time == 8.625 { return body(time, hip: 0.59, left: 0.37, right: 0.29) }
        if time == 8.75 { return body(time, hip: 0.68, left: 0.48, right: 0.33) }
        if time < 12 { return absent(time) }
        let hip = time <= 16 ? 0.51 : 0.85
        return body(time, hip: hip, left: time == 16.5 ? hip - 0.11 : hip, right: hip)
    }

    static func run() {
        let frames = stride(from: 0.0, to: 19, by: 0.125).map(sample)
        let late = ["anchorMs": 16000.0]
        let replay = ["anchorMs": 7750.0]
        func checked(_ ending: [PoseFrame], _ hint: Hint = late) -> Hint {
            AttemptTrim.checkReplay(hint, ending: ending, duration: 19)
        }
        precondition(checked(frames) == replay)
        precondition(checked(frames, ["anchorMs": 16000, "matchReview": 0])
                     == ["anchorMs": 7750, "matchReview": 0])
        let wrists = frames.map {
            PoseFrame(t: $0.t, people: $0.people, left: nil, right: nil, torso: $0.torso,
                      leftWrist: $0.right, rightWrist: $0.left)
        }
        precondition(checked(wrists) == replay)
        let lastGlimpse = frames.map { $0.t == 8.875 ? absent($0.t, people: 1) : $0 }
        precondition(checked(lastGlimpse) == replay)

        for proposal: Hint in [
            [:], ["anchorMs": 16000, "rank": 0.1], ["anchorMs": 16000, "matchReview": 1],
            ["anchorMs": 16000, "trimStartMs": 1000, "trimEndMs": 18000],
            ["anchorMs": 16000, "unavailable": 1], ["anchorMs": 13000]
        ] {
            precondition(checked(frames, proposal) == proposal)
        }

        func protect(_ name: String, change: (Double) -> PoseFrame?) {
            precondition(checked(frames.map { change($0.t) ?? $0 }) == late, name)
        }
        protect("one lower hip") {
            $0 == 8.625 ? body($0, hip: 0.48, left: 0.37, right: 0.29) : nil
        }
        protect("different hands") {
            $0 == 8.75 ? body($0, hip: 0.68, left: 0.25, right: 0.48) : nil
        }
        protect("pose lost mid-climb") { $0 == 6 ? absent($0) : nil }
        protect("missing joints alone") { (8.875..<12).contains($0) ? absent($0, people: 1) : nil }
        protect("brief occlusion") { $0 == 9.125 ? body($0, hip: 0.7, left: 0.7, right: 0.7) : nil }
        protect("bystander") { $0 == 14 ? absent($0, people: 2) : nil }
        protect("second effort") {
            (12...15).contains($0) ? body($0, hip: 0.8 - ($0 - 12) / 10, left: 0.4, right: 0.4) : nil
        }
        protect("rising hips with hidden hands") { time in
            guard (12...16).contains(time) else { return nil }
            let hip = max(0.41, 0.8 - (time - 12) * 0.13)
            return PoseFrame(t: time, people: 1, left: nil, right: nil, torso: [0.5, hip, 1])
        }
        func highHands(_ time: Double) -> PoseFrame? {
            guard (12...15.25).contains(time) else { return nil }
            return PoseFrame(t: time, people: 1, left: [0.4, 0.15, 1], right: [0.6, 0.17, 1], torso: nil)
        }
        protect("high hands with hidden hips", change: highHands)
        protect("intermittent waist estimates") { Int($0 * 8).isMultiple(of: 5) ? nil : highHands($0) }
        protect("unclear release") { (15.75...16).contains($0) ? absent($0, people: 1) : nil }
        protect("one paired reach") {
            $0 == 12 ? body($0, hip: 0.7, left: 0.5, right: 0.5) : nil
        }
        protect("two single reaches") {
            ($0 == 12 || $0 == 12.25) ? body($0, hip: 0.7, left: 0.5, right: 0.7) : nil
        }
        protect("reach at release") {
            $0 == 16 ? body($0, hip: 0.7, left: 0.5, right: 0.7) : nil
        }
        protect("strong hand after release") {
            $0 == 16.5 ? body($0, hip: 0.7, left: 0.5, right: 0.7) : nil
        }
        precondition(checked(frames.filter { $0.t != 7 }) == late)

        let tail = stride(from: 4.0, to: 23, by: 0.125).map(sample)
        let prefix = stride(from: 0.0, to: 4, by: 0.5).map(sample)
        func longer(_ lead: [PoseFrame]?) -> Hint {
            AttemptTrim.checkReplay(late, ending: tail, duration: 23, lead: lead)
        }
        precondition(longer(nil) == late)
        precondition(longer(prefix) == replay)
        precondition(longer(Array(prefix.dropFirst(2))) == late)
        precondition(longer(prefix.map { $0.t == 1 ? absent(1, people: 2) : $0 }) == late)
        let priorTry = prefix.map { $0.t < 1.5 ? body($0.t, hip: 0.45, left: 0.2, right: 0.2) : $0 }
        precondition(longer(priorTry) == late)
    }
}
