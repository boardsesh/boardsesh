import Foundation

extension AttemptTrim {
  static func checkReplay(
    _ proposal: [String: Double], ending: [PoseFrame], duration: Double, lead: [PoseFrame]? = nil
  ) -> [String: Double] {
    let replay = landingReplay(proposal, ending: ending, duration: duration, lead: lead)
    // A crouch right as recording starts has too little history to score.
    // Never override a verified landing, warning, score or edit.
    guard replay == proposal, replay.count == 1, let anchor = replay["anchorMs"],
      (0..<1000).contains(anchor), duration > 5, duration <= 19,
      let first = ending.first, first.t >= 0, first.t < 0.25,
      let last = ending.last, last.t < duration, duration - last.t < 0.25,
      ending.allSatisfy({ (0...1).contains($0.people) }),
      zip(ending, ending.dropFirst()).allSatisfy({ $1.t > $0.t && $1.t - $0.t <= 0.2 }),
      let later = sustainedReach(ending, after: anchor / 1000, duration: duration) else { return replay }
    // Photos may list a movie up to 50 ms shorter than the opened file.
    // Keep a last-frame replay inside both durations after rounding.
    let latest = (duration * 1000).rounded() - 51
    return ["anchorMs": min((later * 1000).rounded(), latest)]
  }

  // Use a later reach only for replay. One hand may disappear behind the
  // climber, but the other must stay up from setup through the last move.
  private static func sustainedReach(_ frames: [PoseFrame], after anchor: Double, duration: Double) -> Double? {
    // Protect reaches leading into the drop. A single paired observation
    // afterwards can be the first glimpse of the climber pulling on.
    let opening = frames.prefix(while: { $0.t < 1 }).compactMap(Reach.init)
    let before = opening.prefix { $0.time <= anchor + 0.001 }
    guard before.count < 2, !before.contains(where: \.paired),
      opening.filter(\.paired).count < 2 else { return nil }
    let effort = frames.drop(while: { $0.t < 1 })
    let reaches = effort.compactMap(Reach.init)
    guard let start = reaches.first, start.time <= 1.6 else { return nil }
    let high = effort.filter { frame in
      guard frame.people == 1, let hip = height(frame.torso) else { return false }
      return handHeights(frame).contains { $0 <= hip - 0.15 }
    }
    guard let last = high.last, last.t >= 5, duration - last.t <= 3,
      let prior = high.dropLast().last, last.t - prior.t <= 0.2 else { return nil }
    let climbing = reaches.prefix { $0.time <= last.t }
    guard climbing.filter({ last.t - $0.time <= 1.6 && $0.paired }).count >= 2 else { return nil }
    guard zip(climbing, climbing.dropFirst()).allSatisfy({ $1.time - $0.time <= 0.6 }) else { return nil }

    // Keep tracking the hips even when a landing hides both hands.
    var highest = start.hip
    for frame in effort where frame.t >= start.time && frame.t <= last.t && frame.people == 1 {
      guard let hip = height(frame.torso) else { continue }
      guard hip <= highest + 0.12 else { return nil }
      highest = min(highest, hip)
    }

    // Require both hands down twice soon after the reach, unless the
    // recording actually ends with a hand still up. A gap is not a release.
    var lowered = false
    let firstReach = opening.first?.time ?? start.time
    for frame in frames where frame.t >= firstReach {
      let hands = handHeights(frame)
      let down = frame.people == 1 && hands.count == 2 && height(frame.torso).map { hip in
        hands.allSatisfy { $0 >= hip - 0.075 }
      } == true
      if lowered && down {
        // A low retry can have both hands raised without either going high.
        guard frame.t > last.t, frame.t - last.t <= 1,
          !reaches.contains(where: { $0.time > frame.t && $0.paired }) else { return nil }
        return last.t
      }
      lowered = down
    }
    return duration - last.t < 0.25 ? last.t : nil
  }

  // Check the same hand in consecutive observations, even if Vision
  // loses the other one during the fall.
  private static func dropped(
    _ hand: (PoseFrame) -> Double?, from start: PoseFrame, hip: Double, in frames: ArraySlice<PoseFrame>
  ) -> Bool {
    guard let raised = hand(start) else { return false }
    var previous = start.t
    var lowered = false
    for frame in frames.dropFirst() {
      let elapsed = frame.t - start.t
      guard elapsed <= 0.8, frame.t - previous <= 0.2, frame.people == 1 else { break }
      previous = frame.t
      guard elapsed >= 0.30, let low = height(frame.torso), low >= hip + 0.04,
        let palm = hand(frame), palm >= raised + 0.12 else {
        lowered = false
        continue
      }
      // Confirm the same hand and the hips in two consecutive observations.
      // The hand may still be overhead in the first, but must finish low.
      if lowered, palm >= low - 0.10 { return true }
      lowered = true
    }
    return false
  }

  static func dropsFromWall(_ frames: ArraySlice<PoseFrame>, hip: Double) -> Bool {
    guard let start = frames.first else { return false }
    return dropped(leftHand, from: start, hip: hip, in: frames)
      || dropped(rightHand, from: start, hip: hip, in: frames)
  }

  // A climber can drop out of view with the hands still above the waist.
  // Require one continuous run of reaches and a measured descent right
  // before the loss. Missing joints alone cannot establish a fall.
  static func fallBeforeExit(_ ending: [PoseFrame], before anchor: Double) -> Double? {
    let climb = ending.drop(while: { Reach($0) == nil }).prefix(while: { Reach($0) != nil })
    guard let pull = climb.first, let last = climb.last, let prior = climb.dropLast().last,
      last.t - pull.t >= 2.5, anchor - last.t >= 5,
      zip(climb, climb.dropFirst()).allSatisfy({ $1.t - $0.t <= 0.2 }) else { return nil }

    // Allow one last glimpse without a torso before three empty samples.
    var after = ending[climb.endIndex...]
    if let next = after.first, next.people == 1, height(next.torso) == nil {
      after = after.dropFirst()
    }
    let empty = after.prefix(3)
    guard empty.count == 3, empty.allSatisfy({ $0.people == 0 }),
      let gone = empty.last, gone.t - last.t <= 0.6,
      looksLikeWalkBack(after, since: last.t, anchor: anchor) else { return nil }

    guard let highest = climb.compactMap({ height($0.torso) }).min(),
      let firstLow = height(prior.torso), let secondLow = height(last.torso),
      secondLow >= firstLow else { return nil }
    for (before, release) in zip(climb, climb.dropFirst()) {
      guard (0.3...1).contains(last.t - release.t),
        let first = Reach(before), first.paired, let second = Reach(release), second.paired,
        abs(first.hip - second.hip) <= 0.04, second.hip <= highest + 0.04,
        firstLow - second.hip >= 0.09 else { continue }
      // Follow the same hand across both high and both falling samples.
      func followsHip(_ hand: (PoseFrame) -> Double?) -> Bool {
        guard let raised = hand(before), let high = hand(release),
          let lower = hand(prior), let low = hand(last) else { return false }
        return min(lower, low) - max(raised, high) >= 0.12
      }
      if followsHip(leftHand) || followsHip(rightHand) { return release.t }
    }
    return nil
  }

  private static func looksLikeWalkBack(
    _ frames: ArraySlice<PoseFrame>, since fall: Double, anchor: Double
  ) -> Bool {
    var previousReach = fall
    var unclear: [Double] = []
    var handsDown = 0
    for frame in frames where frame.people == 1 {
      let hands = handHeights(frame)
      guard let hip = height(frame.torso), !hands.isEmpty else {
        // A second try can be visible as rising hips alone, or hands above
        // a hidden torso. Five unclear samples within a second at 8 Hz
        // veto the change even if a few waist estimates interrupt them.
        unclear.append(frame.t)
        if unclear.count >= 5, frame.t - unclear[unclear.count - 5] <= 1 { return false }
        continue
      }
      if (anchor - 0.3...anchor + 0.001).contains(frame.t),
        hands.allSatisfy({ $0 >= hip - 0.075 }) { handsDown += 1 }
      // Tolerate an isolated one-handed gesture. Just after the apparent
      // drop that hand must still be close to the waist.
      guard let reach = Reach(frame) else { continue }
      guard !reach.paired, reach.time - previousReach > 2.1 else { return false }
      if (anchor - 1.6...anchor + 0.8).contains(reach.time) {
        guard reach.time > anchor + 0.3,
          hands.allSatisfy({ $0 >= hip - 0.12 }) else { return false }
      }
      previousReach = reach.time
    }
    return handsDown >= 2
  }

  // Walking up to the board or chalking up can leave one hand raised
  // before a sit start. Look for both hands on the wall from the seated
  // position. Never bridge a prior two-hand reach or a separate visit.
  static func seatedReplay(
    _ ending: [PoseFrame], lead: [PoseFrame], anchor: Double, duration: Double
  ) -> Double? {
    guard let drop = ending.first(where: { abs($0.t - anchor) < 0.002 }),
      let standing = height(drop.torso), drop.people == 1, duration - anchor >= 5,
      observations(lead: lead, ending: ending, duration: duration) != nil else { return nil }
    let frames = lead + ending
    let approach = frames.prefix { $0.t <= drop.t }.compactMap(Reach.init)
    guard !approach.isEmpty, approach.allSatisfy({
      !$0.paired && drop.t - $0.time <= 2.5 && abs($0.hip - standing) <= 0.075
    }) else { return nil }

    let reaches = ending.drop(while: { $0.t <= drop.t }).compactMap(Reach.init)
    let paired = reaches.filter(\.paired)
    guard let first = paired.first,
      let pull = paired.first(where: { $0.hip >= standing + 0.09 }),
      pull.time - first.time <= 1, pull.time - drop.t <= 4, !separateVisit(frames, before: pull.time),
      let last = paired.last, last.time - pull.time >= 5,
      paired.filter({ last.time - $0.time <= 2.5 }).count >= 2,
      let low = reaches.filter({ (0...1.6).contains($0.time - pull.time) }).map(\.hip).max(),
      reaches.contains(where: {
        $0.time > pull.time + 1.6 && $0.time <= last.time && low - $0.hip >= 0.05
      }) else { return nil }

    // A visible hand can bridge a missing hip, but a long gap or a rest
    // before the last pair may hide another try. Check for hands down at
    // the end even when standing up on the mat hides the landing.
    var seen = first.time
    var lastHip = first.hip
    var previousLowHands = 0
    var settled = false
    for frame in ending where frame.t >= first.time {
      let hip = height(frame.torso)
      let hands = handHeights(frame)
      if frame.t <= last.time {
        guard frame.t - seen <= 2.1 else { return nil }
        if frame.people == 1, let hip { lastHip = hip }
        if frame.people == 1, let hand = hands.min(), hand <= lastHip - 0.075 {
          seen = frame.t
        }
      } else if (settled || frame.t - last.time > 1.5) && Reach(frame) != nil {
        return nil
      }
      // At least one of two adjacent samples must show both hands near
      // the waist. Never combine two partly visible poses.
      let down = frame.people == 1 && hip.map { hip in
        hands.allSatisfy { $0 >= hip - 0.075 }
      } == true
      let lowHands = down ? hands.count : 0
      if previousLowHands + lowHands >= 3 && !settled {
        guard frame.t > last.time, frame.t - last.time <= 2.1 else { return nil }
        settled = true
      }
      previousLowHands = lowHands
    }
    return settled ? last.time : nil
  }
}
