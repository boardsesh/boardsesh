import Foundation

enum AttemptTurnsTests {
  private static func frame(_ slot: Int, crowded: Bool = false, singleHand: Bool = false) -> PoseFrame {
    let hand = [0.5, 0.4, 0.9]
    let reach = slot % 36 < 12
    return PoseFrame(
      t: Double(slot) / 4, people: crowded ? 2 : reach ? 1 : 0,
      left: nil, right: singleHand ? nil : hand, torso: [0.5, 0.6, 0.9],
      leftWrist: hand)
  }

  // The climber stays in view between two efforts. The camera can still be moving.
  private static func visibleRest() throws {
    func scan(
      gap: Int = 24, low: Range<Int> = 8..<16, crowded: Int? = nil, missing: Int? = nil,
      still: Range<Int> = 0..<0, emptyLast: Bool = false, repeatRest: Bool = false,
      previousTime: Double = 2.75
    ) throws -> [String: Double] {
      var turns = AttemptTurns()
      let period = 12 + gap
      let slots = (emptyLast || repeatRest ? 2 : 1) * period + 12
      for slot in 0..<slots {
        let tick = slot % period
        let reach = tick < 12
        let empty = emptyLast && slot >= period && !reach
        let hip = still.contains(slot) ? 0.65 : 0.72 - Double(tick % 6) * 0.025
        let hand = [0.5, reach ? hip - 0.2 : hip, 0.95]
        let paired = reach || low.contains(tick - 12)
        let pose = PoseFrame(
          t: slot == 11 ? previousTime : Double(slot) / 4, people: empty ? 0 : crowded == slot ? 2 : 1,
          left: nil, right: paired && slot != missing ? hand : nil, torso: [0.5, hip, 0.9],
          leftWrist: hand)
        try turns.add(pose, moving: !empty)
      }
      return try turns.finish(duration: Double(slots) / 4)
    }

    let normal = try scan()
    precondition(normal == [
      "durationMs": 12000, "count": 1, "before0": 2750, "split0": 5875, "after0": 9000,
    ])
    let repeated = try scan(repeatRest: true)
    precondition(repeated["count"] == 2 && repeated["split1"] == 14875)
    let mixed = try scan(emptyLast: true)
    precondition(mixed == repeated)
    // Keep at least 2.5 seconds from either reach, with the split still inside the low hands.
    let shifted = try scan(low: 4..<12)
    precondition(shifted["split0"] == 5250)
    let rounded = try scan(low: 4..<12, previousTime: 2.7525)
    precondition(rounded["before0"] == 2753 && rounded["split0"] == 5253)
    for rejected in [
      try scan(gap: 18), try scan(low: 8..<15), try scan(low: 0..<8),
      try scan(missing: 22), try scan(crowded: 16), try scan(crowded: 30),
      try scan(still: 0..<12), try scan(still: 36..<48),
    ] {
      precondition(rejected["count"] == 0)
    }
  }

  private static func mixedBreaks() throws {
    enum Gap { case quiet, visible, walking, overlapping }

    func scan(_ gaps: [Gap], moving: Bool = false, middle: Int = 12) throws -> [String: Double] {
      var turns = AttemptTurns()
      var slot = 0
      func add(_ count: Int, reaching: Bool = false, empty: Bool = false, motion: Bool = true) throws {
        for tick in 0..<count {
          let hip = tick % 4 < 2 ? 0.7 : 0.6
          let hand = [0.5, reaching ? hip - 0.2 : hip, 0.9]
          let pose = PoseFrame(
            t: Double(slot) / 4, people: empty ? 0 : 1,
            left: hand, right: hand, torso: [0.5, hip, 0.9])
          try turns.add(pose, moving: motion)
          slot += 1
        }
      }
      try add(12, reaching: true)
      for (index, gap) in gaps.enumerated() {
        switch gap {
        case .quiet: try add(24, empty: true, motion: false)
        case .visible: try add(24)
        case .walking:
          try add(6)
          try add(24, empty: true)
        case .overlapping:
          try add(16)
          try add(24, empty: true, motion: moving)
        }
        try add(index == 0 ? middle : 12, reaching: true)
      }
      return try turns.finish(duration: Double(slot) / 4)
    }

    // The walk-off sits between two different kinds of rest. Keep all cues in order.
    let mixed = try scan([.quiet, .walking, .visible])
    precondition(mixed == [
      "durationMs": 31500, "count": 3,
      "before0": 2750, "split0": 5875, "after0": 9000,
      "before1": 11750, "split1": 16375, "after1": 19500,
      "before2": 22250, "split2": 25375, "after2": 28500,
    ])
    // Different possible midpoints for a single long pause. Prefer the quiet wall,
    // then the visible rest if the wall moved. Neither should create a spare clip.
    let quiet = try scan([.overlapping])
    let visible = try scan([.overlapping], moving: true)
    precondition(quiet["count"] == 1 && quiet["split0"] == 9875)
    precondition(visible["count"] == 1 && visible["split0"] == 5250)

    // Nine reaches span two seconds in total but only 1.5 on the second
    // clock. The quiet check has to wait for the third effort to qualify.
    let borrowed = try scan([.quiet, .walking], middle: 9)
    let confirmed = try scan([.quiet, .walking], middle: 10)
    precondition(borrowed["count"] == 1 && borrowed["split0"] == 5875)
    precondition(confirmed["count"] == 2 && confirmed["split0"] == 5875)
  }

  private static func interruptedWall() throws {
    func scan(
      still: Range<Int>, flat: Range<Int> = 0..<0, person: Int? = nil,
      crowded: Int? = nil, interrupted: Bool = false, gesture: Int? = nil, oneHand: Bool = false
    ) throws -> [String: Double] {
      var turns = AttemptTurns()
      let slots = interrupted ? 84 : 64
      for slot in 0..<slots {
        let empty = (12..<52).contains(slot) && slot != person
        let reach = (slot < 12 || slot >= 52) && !(interrupted && (58..<78).contains(slot))
        let hip = flat.contains(slot) || slot % 4 < 2 ? 0.7 : 0.6
        let hand = [0.5, reach || slot == gesture ? hip - 0.2 : hip, 0.9]
        let pose = PoseFrame(
          t: Double(slot) / 4, people: crowded == slot ? 2 : empty ? 0 : 1,
          left: hand, right: !reach || oneHand ? nil : hand, torso: [0.5, hip, 0.9])
        try turns.add(pose, moving: !still.contains(slot))
      }
      return try turns.finish(duration: Double(slots) / 4)
    }

    let early = try scan(still: 16..<30)
    let late = try scan(still: 34..<48)
    precondition(early == [
      "durationMs": 16000, "count": 1, "before0": 2750, "split0": 5625, "after0": 13000,
    ])
    precondition(late["count"] == 1 && late["split0"] == 10125)
    // A quiet middle already qualified. Keep it even with a longer run off-centre.
    let middle = try scan(still: 14..<37)
    precondition(middle["count"] == 1 && middle["split0"] == 7875)
    for rejected in [
      try scan(still: 16..<29), try scan(still: 14..<28), try scan(still: 36..<50),
      try scan(still: 16..<30, flat: 0..<12), try scan(still: 16..<30, flat: 52..<64),
      try scan(still: 16..<30, person: 25), try scan(still: 16..<30, crowded: 25),
      try scan(still: 16..<30, crowded: 52), try scan(still: 16..<30, interrupted: true),
      try scan(still: 16..<30, interrupted: true, gesture: 68),
      try scan(still: 16..<30, interrupted: true, gesture: 69),
      try scan(still: 16..<30, oneHand: true),
    ] {
      precondition(rejected["count"] == 0)
    }
  }

  // Two short gestures separated by time away from the wall are not one climb.
  private static func separateGestures() throws {
    for people in [0, 1] {
      var turns = AttemptTurns()
      for slot in 0..<68 {
        let away = (4..<28).contains(slot)
        let low = (32..<56).contains(slot)
        let hip = slot % 4 < 2 ? 0.6 : 0.7
        let hand = away ? nil : [0.5, low ? hip : hip - 0.2, 1.0]
        let pose = PoseFrame(
          t: Double(slot) / 4, people: away ? people : 1,
          left: hand, right: hand, torso: [0.5, hip, 1.0])
        try turns.add(pose, moving: !away)
      }
      let readings = try turns.finish(duration: 17)
      precondition(readings["count"] == 0)
    }
  }

  // The camera shifts or the light changes while nobody is in view.
  private static func walkOff() throws {
    func scan(
      gap: Int = 23, lost: Int? = nil, crowded: Int? = nil,
      delayedExit: Int = 0, delayedStart: Int = 0, still: Range<Int> = 0..<0,
      secondLength: Int = 12, oneHand: Range<Int> = 0..<0, pause: Int = 0,
      gesture: Int? = nil
    ) throws -> [String: Double] {
      var turns = AttemptTurns()
      let leave = 14 + delayedExit
      let arrival = leave + gap
      let next = arrival + delayedStart
      let slots = next + secondLength + pause
      for slot in 0..<slots {
        let away = (leave..<arrival).contains(slot)
        let resting = (next + 6..<next + 6 + pause).contains(slot)
        let reach = slot < 8 || (slot >= next && !resting) || slot == gesture
        let hip = still.contains(slot) || slot % 4 < 2 ? 0.7 : 0.6
        let hand = [0.5, reach ? hip - 0.2 : hip, 0.9]
        let missing = slot == lost || oneHand.contains(slot) || (!reach && slot >= 14)
        let pose = PoseFrame(
          t: Double(slot) / 4, people: crowded == slot ? 2 : away ? 0 : 1,
          left: hand, right: missing ? nil : hand, torso: [0.5, hip, 0.9])
        try turns.add(pose, moving: true)
      }
      return try turns.finish(duration: Double(slots) / 4)
    }

    let marks = try scan()
    precondition(marks == [
      "durationMs": 12250, "count": 1, "before0": 1750, "split0": 6250, "after0": 9250,
    ])
    let boundary = try scan(gap: 19, delayedExit: 8, delayedStart: 19)
    precondition(boundary["count"] == 1 && boundary["split0"] == 7750)
    for rejected in [
      try scan(gap: 18), try scan(lost: 10), try scan(crowded: 9),
      try scan(crowded: 25), try scan(crowded: 37), try scan(crowded: 41),
      try scan(delayedExit: 9), try scan(delayedStart: 20),
      try scan(still: 0..<8), try scan(still: 37..<49),
      try scan(secondLength: 8), try scan(oneHand: 0..<8), try scan(oneHand: 37..<49),
      try scan(pause: 20), try scan(oneHand: 53..<54, pause: 20, gesture: 53),
      try scan(oneHand: 47..<48, pause: 8, gesture: 47),
    ] {
      precondition(rejected["count"] == 0)
    }
  }

  // Each try holds the start for three seconds, then reaches sideways.
  // Both hands come down for a second before the same move starts again.
  private static func quickRetries() throws {
    enum Change {
      case none, point, staticPose, otherHold, otherTarget, swapped, oneHand, highHand
      case missed, bystander, missingHip, shortSetup, briefReach, noDrop
      case gap, intermittent, hidden, fleeting, hiddenFirstTwo, visibleRest
    }

    func scan(
      _ change: Change = .none, holdLeft: Bool = true, gap: Int = 4, count: Int = 2,
      setup: Int = 12, reach: Int = 2
    ) throws -> [String: Double] {
      var turns = AttemptTurns()
      let period = setup + reach + gap
      let total = count * period - gap
      for slot in 0..<total {
        let tick = slot % period
        let later = slot >= period
        let paused = tick >= setup + reach
        let reached = tick >= setup && !paused
        let held = [later && change == .otherHold ? 0.52 : 0.3, 0.40, 0.95]
        let target = [later && change == .otherTarget ? 0.85 : 0.7, 0.35, 0.95]
        let down = [0.4, change == .noDrop ? 0.48 : 0.7, 0.95]
        let setupHeight = change == .visibleRest && tick < setup ? 0.74 : 0.65
        let hip = [reached && change != .point ? 0.58 : 0.45, paused && change == .noDrop ? 0.5 : setupHeight, 0.9]
        let hand = paused && change != .highHand ? down : held
        var other: [Double]? = reached || (!paused && change == .staticPose) ? target : down
        if tick < setup && change == .visibleRest { other = [0.42, 0.51, 0.9] }
        if tick < setup && (change == .hidden || change == .fleeting) { other = nil }
        if tick < setup && change == .hiddenFirstTwo && slot < 2 * period { other = nil }
        if tick == setup + 1 && change == .fleeting { other = [0.35, 0.35, 0.9] }
        let lost = tick >= 4 && tick < setup
          && (change == .gap || (change == .intermittent && tick != 12))
        if lost { other = nil }
        let missing = (change == .missed && slot == 16) || (change == .briefReach && slot == 13)
        let left = holdLeft != (later && change == .swapped)
        let pose = PoseFrame(
          t: Double(slot) / 4, people: change == .bystander && slot == 19 ? 2 : 1,
          left: nil, right: change == .oneHand && paused ? nil : (left ? other : hand),
          torso: change == .missingHip && slot == 19 ? nil : hip,
          leftWrist: missing || lost || (change == .shortSetup && slot < 10) ? nil : (left ? hand : other))
        try turns.add(pose, moving: true)
      }
      return try turns.finish(duration: Double(total) / 4)
    }

    let expected = [
      "count": 1.0, "durationMs": 8000, "before0": 500, "split0": 3875, "after0": 7500,
    ]
    let normal = try scan()
    let mirrored = try scan(holdLeft: false)
    precondition(normal == expected && mirrored == expected)
    for change: Change in [
      .point, .staticPose, .otherHold, .otherTarget, .swapped, .oneHand, .highHand,
      .missed, .bystander, .missingHip, .shortSetup, .briefReach, .noDrop, .hidden, .fleeting,
    ] {
      let rejected = try scan(change)
      precondition(rejected["count"] == 0, "Unexpected retry for \(change)")
    }
    let tooShort = try scan(gap: 3)
    let tooLate = try scan(gap: 60)
    precondition(tooShort["count"] == 0 && tooLate["count"] == 0)
    let repeated = try scan(count: 4)
    precondition(repeated["count"] == 2 && repeated["split0"] == 3875 && repeated["split1"] == 12875)
    let sustained = try scan(.hidden, reach: 4)
    precondition(sustained["count"] == 1)
    let missing = try scan(.gap, setup: 24)
    let isolated = try scan(.intermittent, setup: 24)
    precondition(missing["count"] == 0 && isolated["count"] == 0)
    let three = try scan(count: 3, setup: 20)
    precondition(three["count"] == 2 && three["split0"] == 5875 && three["split1"] == 12375)
    precondition(three["after0"] == 9000 && three["before1"] == three["after0"])
    let changingView = try scan(.hiddenFirstTwo, count: 3, setup: 20, reach: 4)
    precondition(changingView["count"] == 2 && changingView["after0"] == 10000)
    precondition(changingView["before1"] == changingView["after0"])
    // Both checks see the same pause. Keep the original visible-rest midpoint
    // and its two preview cues, even though the retry sees the drop earlier.
    let sameBreak = try scan(.visibleRest, gap: 24)
    precondition(sameBreak == [
      "count": 1, "durationMs": 13000, "before0": 3250, "split0": 6375, "after0": 9500,
    ])
  }

  static func run() throws {
    try quickRetries()
    try interruptedWall()
    try mixedBreaks()
    try separateGestures()
    try visibleRest()
    try walkOff()
    func scan(
      moving: Int? = nil, crowded: Int? = nil, oneHand: Bool = false,
      omitPhase: Bool = false
    ) throws -> [String: Double] {
      var turns = AttemptTurns()
      for slot in 0..<84 {
        let pose = frame(slot, crowded: slot == crowded, singleHand: oneHand || (omitPhase && slot % 2 == 0))
        try turns.add(pose, moving: moving == slot)
      }
      return try turns.finish(duration: 21)
    }
    let marks = try scan()
    precondition(marks == [
      "durationMs": 21000, "count": 2,
      "before0": 2750, "split0": 5875, "after0": 9000,
      "before1": 11750, "split1": 14875, "after1": 18000,
    ])
    let disturbed = try scan(moving: 23)
    precondition(disturbed["count"] == 1 && disturbed["split0"] == 14875)
    let bystander = try scan(crowded: 24)
    precondition(bystander == disturbed)
    let single = try scan(oneHand: true)
    let oneClock = try scan(omitPhase: true)
    precondition(single["count"] == 0 && oneClock == single)

    var broken = AttemptTurns()
    try broken.add(frame(0), moving: false)
    do {
      try broken.add(frame(2), moving: false)
      fatalError("Missing samples are not rests")
    } catch PoseError.unreadableVideo {}
    do {
      _ = try broken.finish(duration: 0.5)
      fatalError("A missing last quarter second invalidates the scan")
    } catch PoseError.unreadableVideo {}
  }
}
