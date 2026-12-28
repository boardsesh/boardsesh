import Foundation

enum ClimbActivityTests {
  private enum Kind {
    case climbing, still, resting, hidden, crowded, missingWrist, weakHip, unknownLegs
  }

  private static func pose(_ kind: Kind, slot: Int) -> PoseFrame {
    let time = Double(slot) / 4
    if kind == .hidden || kind == .crowded {
      return PoseFrame(t: time, people: kind == .hidden ? 0 : 2, left: nil, right: nil, torso: nil)
    }
    let high = kind == .climbing || kind == .still
    let offset = kind == .climbing && slot % 2 == 1 ? 0.07 : 0
    let joint = { (x: Double, y: Double) in [x, y, 0.9] }
    return PoseFrame(
      t: time, people: 1, left: nil, right: nil,
      torso: [0.5 + offset, high ? 0.44 : 0.7, kind == .weakHip ? 0.1 : 0.9],
      leftWrist: kind == .missingWrist ? nil : joint(0.36, high ? 0.2 : 0.69),
      rightWrist: kind == .missingWrist ? nil : joint(0.64, high ? 0.25 : 0.7),
      knees: kind == .unknownLegs ? nil : (joint(0.45, high ? 0.48 : 0.8), joint(0.55, high ? 0.52 : 0.8)),
      ankles: kind == .unknownLegs ? nil : (joint(0.4, high ? 0.62 : 0.93), joint(0.6, high ? 0.65 : 0.93)))
  }

  private static func scan(_ steps: [(Kind, Int)]) -> [AttemptTurns.Proposal] {
    var check = ClimbActivity()
    var slot = 0
    for (kind, count) in steps {
      for _ in 0..<count {
        check.observe(pose(kind, slot: slot))
        slot += 1
      }
    }
    return check.proposals(duration: Double(slot) / 4)
  }

  private static func scores() {
    let resting = pose(.resting, slot: 0)
    let climbing = pose(.climbing, slot: 0)
    precondition(abs(ClimbActivity.score(resting)! + 0.2272911564360529) < 1e-10)
    precondition(abs(ClimbActivity.score(climbing)! - 0.9090155171380069) < 1e-10)
    for kind in [Kind.hidden, .crowded, .weakHip, .missingWrist, .unknownLegs] {
      precondition(ClimbActivity.score(pose(kind, slot: 0)) == nil)
    }
    // The processor ran but both legs were out of view. They must not
    // be interpreted as observed joints at the origin.
    let unseen = PoseFrame(
      t: 0, people: 1, left: nil, right: nil, torso: resting.torso,
      leftWrist: resting.leftWrist, rightWrist: resting.rightWrist,
      knees: (nil, nil), ankles: (nil, [1, 1, 0.1]))
    precondition(abs(ClimbActivity.score(unseen)! - 0.47366543260387717) < 1e-10)
  }

  private static func interruptions() throws {
    var standing = AttemptTurns()
    for slot in 0..<30 {
      let shift = Double(slot % 6) * 0.012
      let seen = (12..<18).contains(slot)
      let joint = { (x: Double, y: Double) in [x + shift, y, 0.95] }
      let frame = PoseFrame(
        t: Double(slot) / 4, people: 1, left: nil, right: nil, torso: joint(0.50, 0.48),
        leftWrist: joint(0.36, 0.52), rightWrist: joint(0.64, 0.52),
        knees: seen ? (joint(0.44, 0.67), joint(0.56, 0.67)) : (nil, nil),
        ankles: seen ? (joint(0.4, 0.88), joint(0.6, 0.88)) : (nil, nil))
      try standing.add(frame, moving: true)
    }
    let stayedDown = try standing.finish(duration: 7.5)
    precondition(stayedDown["count"] == 0)

    for interruption in [Kind.hidden, .resting] {
      var detector = AttemptTurns()
      let gestures = Array(repeating: [Kind.climbing] + Array(repeating: interruption, count: 4), count: 7)
      let effort = Array(repeating: Kind.climbing, count: 12)
      let opening = effort + Array(repeating: .hidden, count: 20)
      let middle = gestures.flatMap { $0 } + [.climbing] + Array(repeating: .resting, count: 6)
      let sequence = opening + middle + effort
      for (slot, kind) in sequence.enumerated() {
        try detector.add(pose(kind, slot: slot), moving: kind != .hidden)
      }
      let result = try detector.finish(duration: Double(sequence.count) / 4)
      precondition(result["count"] == 1 && result["split0"] == 5375)
    }
  }

  private enum Stage {
    case setup, high, down, staticHips, hanging, oneWrist, hiddenLegs, reversed
    case otherHolds, shiftedGrip, hiddenHip, missing, crowd
  }

  private static func frames(_ stages: [(Stage, Int)]) -> [PoseFrame] {
    var samples: [PoseFrame] = []
    var index = 0
    let point = { (x: Double, y: Double) in [x, y, 0.95] }
    for (stage, length) in stages {
      for _ in 0..<length {
        let time = Double(index) / 4
        index += 1
        if stage == .missing || stage == .crowd {
          samples.append(PoseFrame(
            t: time, people: stage == .crowd ? 2 : 0, left: nil, right: nil, torso: nil))
          continue
        }
        let low = [Stage.down, .staticHips, .hanging, .oneWrist, .hiddenLegs].contains(stage)
        let grip = stage == .shiftedGrip ? 0.368 : 0.42
        let wrist = stage == .high || stage == .hanging ? 0.18 : low ? 0.74 : grip
        let hip = stage == .high || stage == .staticHips ? 0.43 : low ? 0.75 : 0.61
        let left = point(stage == .otherHolds ? 0.21 : 0.39, wrist)
        let right = point(0.59, wrist)
        let knee = low ? 0.84 : hip + 0.05
        let ankle = low ? 0.94 : hip + 0.11
        samples.append(PoseFrame(
          t: time, people: 1, left: nil, right: nil,
          torso: stage == .hiddenHip ? nil : point(0.5, hip),
          leftWrist: stage == .reversed ? right : left,
          rightWrist: stage == .oneWrist ? nil : stage == .reversed ? left : right,
          knees: stage == .hiddenLegs ? (nil, nil) : (point(0.4, knee), point(0.6, knee)),
          ankles: stage == .hiddenLegs ? (nil, nil) : (point(0.39, ankle), point(0.61, ankle))))
      }
    }
    return samples
  }

  private static func dropSequence(_ stages: [(Stage, Int)]) -> [AttemptTurns.Proposal] {
    let samples = frames(stages)
    var detector = ClimbActivity()
    for frame in samples { detector.observe(frame) }
    return detector.returnsAfterDrop(duration: Double(samples.count) / 4)
  }

  private static func retriesAfterLanding() {
    let climb: [(Stage, Int)] = [(.setup, 12), (.high, 8)]
    let fall = climb + [(.down, 12)]
    let breaks = dropSequence(fall + climb)
    precondition(breaks.count == 1)
    let split = breaks[0]
    precondition(split.split == 6750 && split.before == 4250)
    precondition(split.after >= 9250 && split.after < 11000 && split.confirmedAt == 11250)
    precondition(dropSequence(fall + [(.reversed, 12), (.high, 2)]).count == 1)
    precondition(dropSequence(fall + [(.setup, 12), (.hiddenHip, 10), (.high, 2)]).count == 1)
    precondition(dropSequence(fall + [(.setup, 12), (.missing, 10), (.high, 2)]).isEmpty)
    precondition(dropSequence(fall + [(.setup, 12), (.high, 1)]).isEmpty)
    precondition(dropSequence(fall + [(.setup, 26)]).isEmpty)
    precondition(dropSequence(fall + [(.otherHolds, 12), (.high, 8)]).isEmpty)
    precondition(dropSequence(fall + [(.crowd, 1)] + climb).isEmpty)
    precondition(dropSequence(fall + [(.missing, 120)] + climb).isEmpty)
    precondition(dropSequence(climb + [(.down, 2), (.missing, 10)] + climb).isEmpty)
    let quick = dropSequence(climb + [(.down, 3), (.setup, 20), (.high, 8)])
    precondition(quick.count == 1 && quick[0].split == 5500)
    precondition(dropSequence(climb + [(.setup, 20), (.high, 8)]).isEmpty)
    precondition(dropSequence(fall + [(.shiftedGrip, 12)]).isEmpty)
    precondition(dropSequence(fall + [(.setup, 12), (.high, 1), (.down, 1), (.high, 1)]).isEmpty)
    precondition(dropSequence([(.setup, 12), (.missing, 16), (.high, 4), (.down, 12)] + climb).isEmpty)
    precondition(dropSequence([(.setup, 12), (.high, 1), (.down, 12)] + climb).isEmpty)
    precondition(dropSequence([(.setup, 12), (.staticHips, 1), (.high, 1), (.down, 12)] + climb).isEmpty)
    let earlier: [(Stage, Int)] = [(.otherHolds, 12), (.missing, 8)]
    let short: [(Stage, Int)] = [(.setup, 4), (.high, 2), (.down, 3)]
    precondition(dropSequence(earlier + short + climb).isEmpty)
    for rejected in [Stage.staticHips, .hanging, .oneWrist, .hiddenLegs] {
      precondition(dropSequence(climb + [(rejected, 12)] + climb).isEmpty)
    }
    let multiple = dropSequence(fall + fall + climb)
    precondition(multiple.count == 2 && multiple[0].after <= multiple[1].before)
  }

  // The three-sample landing is too brief for the sustained-rest detector.
  // Check the actual dictionary that crosses the bridge to the player.
  private static func previewAfterDrop() throws {
    let climb: [(Stage, Int)] = [(.setup, 12), (.high, 8)]
    for pause in [3, 12] {
      let samples = frames(climb + [(.down, pause)] + climb)
      var turns = AttemptTurns()
      for frame in samples { try turns.add(frame, moving: true) }
      let result = try turns.finish(duration: Double(samples.count) / 4)
      let expected: [String: Double] = pause == 3
        ? ["count": 1, "durationMs": 10750, "before0": 3000, "split0": 5500, "after0": 8500]
        : ["count": 1, "durationMs": 13000, "before0": 4250, "split0": 6750, "after0": 10250]
      precondition(result == expected)
    }
  }

  static func run() throws {
    scores()
    retriesAfterLanding()
    try previewAfterDrop()
    try interruptions()
    let effort = (Kind.climbing, 12)
    let pause = (Kind.resting, 6)
    let basic = scan([effort, pause, effort])
    precondition(basic.count == 1 && basic[0].split == 3625)
    precondition(basic[0].before == 1000 && basic[0].after == 6250)
    precondition(scan([effort, (.resting, 5), effort]).isEmpty)
    precondition(scan([(.climbing, 7), pause, effort]).isEmpty)
    precondition(scan([effort, pause, (.climbing, 7)]).isEmpty)
    precondition(scan([effort, pause, (.still, 20)]).isEmpty)
    precondition(scan([(.still, 20), pause, effort]).isEmpty)
    for kind in [Kind.hidden, .crowded, .weakHip, .missingWrist, .unknownLegs, .climbing] {
      let hole = scan([effort, (.resting, 4), (kind, 1), (.resting, 4), effort])
      precondition(hole.isEmpty)
    }
    precondition(scan([effort, pause, (.crowded, 1), effort]).isEmpty)
    precondition(scan([effort, (.crowded, 1), pause, effort]).isEmpty)
    precondition(scan([effort, pause, effort, (.crowded, 1)]).count == 1)

    // Choose one continuous pause. Preview the first short return to
    // the wall even if only a later effort lasts long enough to confirm it.
    let partial = scan([effort, (.resting, 12), (.climbing, 6), (.resting, 8), effort])
    precondition(partial.count == 1 && partial[0].split == 4375)
    precondition(partial[0].after == 7250)
    let stationary = scan([effort, (.resting, 12), (.still, 40), (.resting, 8), effort])
    precondition(stationary.count == 1 && stationary[0].after == 18000)
    let multiple = scan([effort, (.resting, 20), effort, (.resting, 20), effort])
    precondition(multiple.count == 2 && multiple[0].after <= multiple[1].before)
    let overlap = scan([effort, pause, effort, pause, effort])
    precondition(overlap.count == 1)

    // Luminance and hands alone do not justify this break. Integration
    // must preserve our cues and the usual final-frame duration check.
    var detector = AttemptTurns()
    for slot in 0..<30 {
      let kind: Kind = (12..<18).contains(slot) ? .resting : .climbing
      try detector.add(pose(kind, slot: slot), moving: true)
    }
    let reading = try detector.finish(duration: 7.5)
    precondition(reading == [
      "durationMs": 7500, "count": 1, "before0": 1000, "split0": 3625, "after0": 6250,
    ])
    let existing = AttemptTurns.Proposal(before: 500, split: 3300, after: 6000, confirmedAt: 6750)
    let kept = AttemptTurns.Proposal.adding(basic, to: [existing])
    precondition(kept.count == 1 && kept[0].before == 500 && kept[0].after == 6000)

    // A previous detector may only have confirmed the return much later.
    // An isolated gesture after its preview cannot stand in for another try.
    let late = AttemptTurns.Proposal(before: 0, split: 3000, after: 6000, confirmedAt: 20000)
    let independent = scan([(.hidden, 24), effort, pause, effort])
    let overlaps = scan([(.hidden, 23), effort, pause, effort])
    precondition(independent.count == 1 && overlaps.count == 1)
    precondition(AttemptTurns.Proposal.adding(independent, to: [late]).count == 2)
    precondition(AttemptTurns.Proposal.adding(overlaps, to: [late]).count == 1)
  }
}
