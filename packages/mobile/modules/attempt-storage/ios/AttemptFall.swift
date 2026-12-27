import Foundation

extension AttemptTrim {
  // Check the same hand in consecutive observations, even if Vision
  // loses the other one during the fall.
  static func dropped(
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
}
