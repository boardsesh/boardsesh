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
        replayAfterSetup()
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

    private static func replayAfterSetup() {
        let setup: Hint = ["anchorMs": 0]
        let samples = stride(from: 0.0, to: 14, by: 0.125).map { time in
            if time < 1 { return body(time, hip: 0.7, left: 0.65, right: 0.67) }
            if time < 6 { return body(time, hip: 0.8, left: 0.68, right: 0.74) }
            if time <= 11 { return body(time, hip: 0.68, left: 0.42, right: 0.48) }
            if time <= 12 {
                return PoseFrame(t: time, people: 1, left: [0.4, 0.42, 1], right: nil, torso: [0.5, 0.68, 1])
            }
            return body(time, hip: 0.66, left: 0.65, right: 0.65)
        }
        func replay(_ frames: [PoseFrame], _ hint: Hint = ["anchorMs": 0], duration: Double = 14) -> Hint {
            AttemptTrim.checkReplay(hint, ending: frames, duration: duration)
        }
        precondition(AttemptTrim.landingReplay(setup, ending: samples, duration: 14) == setup)
        precondition(replay(samples) == ["anchorMs": 12000], "missed a later sustained reach")
        let short = Array(samples.prefix(72))
        precondition(replay(short, ["anchorMs": 125], duration: 9) == ["anchorMs": 8875])
        precondition(replay(short, ["anchorMs": 900], duration: 9) == ["anchorMs": 8875])
        precondition(replay(short, duration: 8.8751) == ["anchorMs": 8824])
        let earlyPull = samples.map { frame in
            frame.t == 0.875 ? body(frame.t, hip: 0.8, left: 0.65, right: 0.68) : frame
        }
        precondition(replay(earlyPull) == ["anchorMs": 12000])
        let wrists = samples.map {
            PoseFrame(t: $0.t, people: 1, left: nil, right: nil, torso: $0.torso,
                      leftWrist: $0.left, rightWrist: $0.right)
        }
        precondition(replay(wrists) == ["anchorMs": 12000])
        let firstFall = samples.map { frame in
            frame.t <= 0.25 ? body(frame.t, hip: 0.58, left: 0.42, right: 0.43) : frame
        }
        precondition(replay(firstFall, ["anchorMs": 250]) == ["anchorMs": 250], "opening effort")
        let hiddenWrist = firstFall.map { frame in
            frame.t <= 0.25
                ? PoseFrame(t: frame.t, people: 1, left: frame.left, right: nil, torso: frame.torso)
                : frame
        }
        precondition(replay(hiddenWrist, ["anchorMs": 250]) == ["anchorMs": 250], "one visible hand")
        let obscuredLanding = hiddenWrist.map { frame in
            (0.375..<1).contains(frame.t) ? absent(frame.t, people: 1) : frame
        }
        precondition(replay(obscuredLanding, ["anchorMs": 250]) == ["anchorMs": 250])
        for hint: Hint in [
            ["anchorMs": 0, "rank": 0.1], ["anchorMs": 0, "rank": 0.9],
            ["anchorMs": 0, "matchReview": 0], ["anchorMs": 0, "unavailable": 1],
            ["anchorMs": 0, "trimEndMs": 10000, "trimStartMs": 10], ["anchorMs": 1000]
        ] {
            precondition(replay(samples, hint) == hint, "protected proposal \(hint)")
        }
        precondition(replay(Array(samples.dropFirst(3))) == setup)
        precondition(replay(Array(samples.dropLast(3))) == setup)
        precondition(replay(samples.filter { $0.t != 8 }) == setup)
        func protect(_ reason: String, change: (Double) -> PoseFrame?) {
            precondition(replay(samples.map { change($0.t) ?? $0 }) == setup, reason)
        }
        protect("second person") { $0 == 11 ? absent($0, people: 2) : nil }
        protect("lost climber") { (7...8).contains($0) ? absent($0) : nil }
        protect("another effort") {
            (7...8).contains($0) ? body($0, hip: 0.75, left: 0.72, right: 0.74) : nil
        }
        protect("low retry after a drop") { time in
            if time <= 11 { return nil }
            if time <= 11.25 { return body(time, hip: 0.66, left: 0.66, right: 0.66) }
            let hip = 0.66 - (time - 11.25) * 0.07
            return body(time, hip: hip, left: hip - 0.12, right: hip - 0.11)
        }
        protect("landing with a missing wrist") { time in
            if time < 0.375 { return body(time, hip: 0.5, left: 0.5, right: 0.5) }
            guard (7...7.25).contains(time) else { return nil }
            return PoseFrame(t: time, people: 1, left: [0.4, 0.8, 1],
                             right: time == 7.125 ? nil : [0.6, 0.8, 1], torso: [0.5, 0.82, 1])
        }
        protect("unclear ending") { $0 > 12 ? absent($0) : nil }
        protect("one hand only") {
            $0 >= 6 && $0 <= 12 ? body($0, hip: 0.68, left: 0.42, right: 0.68) : nil
        }
        protect("no high reach") { $0 >= 6 ? body($0, hip: 0.8, left: 0.68, right: 0.74) : nil }
    }
}
