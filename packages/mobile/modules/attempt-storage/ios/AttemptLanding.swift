import Foundation

extension AttemptTrim {
  static func landingTime(
    _ samples: [PoseFrame], release: Double, initialHip: Double
  ) -> Double? {
    guard let frame = samples.first(where: { abs($0.t - release) < 0.002 }),
      let high = height(frame.torso) else { return nil }
    // Landing upright after a sit start can leave the hips above the starting height.
    let threshold = high + max(0.12, (initialHip - high) * 0.60)
    var consecutive = 0
    for frame in samples where frame.t >= release + 0.30 && frame.t <= release + 2 {
      if frame.people == 1, let hip = height(frame.torso), hip >= threshold {
        consecutive += 1
        if consecutive == 3 { return frame.t }
      } else {
        consecutive = 0
      }
    }
    return nil
  }

  // A sit start can put the hips well below their height standing on the mat.
  // Only revisit the scored ending after the ordinary drop and climb checks.
  // Never use a new landing to select an earlier effort or change a replay.
  static func uprightLanding(
    _ samples: [PoseFrame], release: Double, initialHip: Double
  ) -> Double? {
    guard let first = samples.first(where: { abs($0.t - release) < 0.002 }),
      let high = height(first.torso), initialHip - high >= 0.25 else { return nil }
    let raised = handHeights(first)
    guard raised.count == 2, let lowerHand = raised.max(), lowerHand <= high - 0.10 else { return nil }

    // Require the hips to drop and both hands to settle near the waist.
    // Comparing opposite extremes also tolerates left and right swapping.
    var previous = first.t
    var firstDown: Double?
    var downSince: Double?
    var count = 0
    for frame in samples where frame.t > first.t && frame.t <= release + 2 {
      guard frame.t - previous <= 0.2, frame.people == 1 else { return nil }
      previous = frame.t
      let hands = handHeights(frame)
      guard let hip = height(frame.torso), hip >= high + 0.12,
        hands.count == 2, let higherHand = hands.min(),
        higherHand >= max(hip - 0.075, lowerHand + 0.12) else {
        downSince = nil
        count = 0
        continue
      }
      // A quick retry can interrupt the first few samples with hands down.
      // A later run can confirm the landing but cannot erase that retry.
      if firstDown == nil { firstDown = frame.t }
      guard frame.t >= release + 0.3 else { continue }
      if downSince == nil { downSince = frame.t }
      count += 1
      if count >= 3, let downSince, frame.t - downSince >= 0.25, let firstDown {
        // The ordinary 2 Hz check can miss a quick return to the wall.
        // Allow just one isolated one-handed gesture on the dense pass.
        let later = samples.lazy.filter { $0.t > firstDown }.compactMap(Reach.init)
        if later.contains(where: \.paired) || later.count > 1 { return nil }
        return frame.t
      }
    }
    return nil
  }
}
