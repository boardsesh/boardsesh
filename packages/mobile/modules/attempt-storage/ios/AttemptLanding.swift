import Foundation

// After losing sight of a reach at 2 Hz, check once at the ending cadence.
// A different position or an uncertain pair of hands leaves the gap open.
nonisolated struct ReachGap {
  private var prior: PoseFrame?
  private var missed = 0.0
  private var remaining = 8

  mutating func observe(_ frame: PoseFrame, after previous: PoseFrame?) {
    prior = nil
    guard remaining > 0, frame.people == 0, let previous,
      frame.t - previous.t <= 0.6, AttemptTrim.Reach(previous) != nil else { return }
    missed = frame.t
    prior = previous
  }

  func due(at time: Double) -> Bool {
    prior != nil && (0.125...0.2).contains(time - missed)
  }

  mutating func confirm(_ frame: PoseFrame) -> Bool {
    defer { prior = nil }
    guard due(at: frame.t), let prior else { return false }
    remaining -= 1
    guard AttemptTrim.Reach(frame)?.paired == true,
      let before = prior.torso, let after = frame.torso else { return false }
    return hypot(before[0] - after[0], before[1] - after[1]) <= 0.1
  }
}

extension AttemptTrim {
  // Without a reliable pull-on, keep the whole opening and ask for the result.
  // Confirm both hands high, a drop and hands back at waist height before
  // accepting an empty tail. Check every frame, including between sparse bins.
  static func emptyAfterLanding(
    _ detail: [PoseFrame], release: Double, lead: [PoseFrame], ending: [PoseFrame]
  ) -> Double? {
    guard release >= 2.5, let landing = landingTime(detail, release: release, initialHip: 0),
      let last = detail.first(where: { abs($0.t - release) < 0.002 }),
      let high = height(last.torso) else { return nil }
    let raised = detail.filter { (0...0.5).contains(last.t - $0.t) }
    guard zip(raised, raised.dropFirst()).contains(where: { prior, next in
      (0.05...0.2).contains(next.t - prior.t) && Reach(prior)?.paired == true && Reach(next)?.paired == true
    }) else { return nil }

    func lowHands(_ frame: PoseFrame) -> Int {
      guard frame.t > last.t, frame.t <= landing + 0.75, frame.people == 1,
        let hip = height(frame.torso), hip >= high + 0.12 else { return 0 }
      let hands = handHeights(frame)
      return hands.allSatisfy { $0 >= hip - 0.075 } ? hands.count : 0
    }
    // Both hands must be down twice. Bridge one missed wrist at 8 Hz only
    // when the hips and the other hand stay low in that intervening frame.
    let settled = detail.indices.dropFirst().contains { index in
      let current = detail[index]
      guard lowHands(current) == 2 else { return false }
      let previous = lowHands(detail[index - 1])
      let gap = previous == 1 ? 2 : 1
      guard previous > 0, index >= gap else { return false }
      let prior = detail[index - gap]
      let elapsed = current.t - prior.t
      return prior.t >= release + 0.3 && lowHands(prior) == 2
        && (gap == 1 ? (0.05...0.2) : (0.2...0.3)).contains(elapsed)
    }
    // A retry can begin before confirmation. Remember the first hands down.
    let down = { (frame: PoseFrame) in lowHands(frame) == 2 }
    guard settled, let firstDown = [detail, lead, ending].compactMap({ $0.first(where: down)?.t }).min()
    else { return nil }

    // A brief retry can fall between the two sampling clocks. A hand back
    // at wall height is enough to veto the edit even with the hips hidden.
    let end = max(release + 2, landing + 1.25)
    guard let final = detail.last, final.t >= end - 0.25, !separateVisit(lead, before: release) else { return nil }
    func clear(_ frame: PoseFrame) -> Bool {
      if frame.t >= end - 0.25 { return frame.people == 0 }
      if frame.t < firstDown { return true }
      return Reach(frame) == nil && handHeights(frame).allSatisfy { $0 > high }
    }
    guard detail.allSatisfy(clear), lead.allSatisfy(clear), ending.allSatisfy(clear) else { return nil }
    return end
  }

  // Confirm a sit start at two distinct times after the initial reach.
  // Compare the lower of the two rises to the shallower crouch so one
  // misplaced hip at either end cannot establish a climb.
  static func seatedLanding(
    _ ending: [PoseFrame], climb: [Reach], start: Reach, release: Double, landing: Double
  ) -> Bool {
    guard release - start.time >= 5 else { return false }
    let seated = climb.filter {
      (0.25...1.6).contains($0.time - start.time) && $0.paired && $0.hip >= start.hip + 0.055
    }
    guard let low = zip(seated, seated.dropFirst()).compactMap({ first, second in
      (0.25...0.75).contains(second.time - first.time) ? min(first.hip, second.hip) : nil
    }).max() else { return false }

    let raised = ending.filter { $0.t <= release + 0.001 }.suffix(2).compactMap(Reach.init)
    guard raised.count == 2, let prior = raised.first, let last = raised.last,
      abs(last.time - release) < 0.002, (0.05...0.2).contains(last.time - prior.time),
      prior.paired, last.paired, low - max(prior.hip, last.hip) >= 0.10 else { return false }

    // A hand on the mat can be above the hips. Once both hands settle,
    // protect another paired reach or either hand returning to wall height.
    var settled = false
    var observed = last.time
    for frame in ending where frame.t > last.time {
      guard frame.t - observed <= 1.05 else { return false }
      let hands = handHeights(frame)
      guard let high = hands.min() else { continue }
      if settled && high <= last.hip { return false }
      guard let hip = height(frame.torso) else { continue }
      observed = frame.t
      if settled, let reach = Reach(frame) {
        if reach.paired || hands.count < 2 { return false }
      } else if !settled, hip >= last.hip + 0.12, hands.count == 2, high >= hip - 0.075 {
        guard frame.t - landing <= 0.75 else { return false }
        settled = true
      }
    }
    return settled
  }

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

extension AttemptTrim {
  // At least three reaches in 1.6 seconds, including one with both hands up.
  static func firstReach(in reaches: [Reach]) -> Int? {
    reaches.indices.first { index in
      // At the join, the same reach can be sampled milliseconds apart.
      // Count it once and retain paired hands from either side of the join.
      var previous = -Double.infinity
      var count = 0
      var paired = false
      for reach in reaches[index...] {
        if reach.time - reaches[index].time > 1.6 { break }
        if reach.time - previous >= 0.25 {
          if count == 3 { break }
          previous = reach.time
          count += 1
        }
        paired = paired || reach.paired
      }
      return count == 3 && paired
    }
  }

  // A fast landing can fit between two sparse samples. If nobody was visible
  // in the last 19 seconds, spend the unused detail pass on the last reach.
  // The sparse and dense scans must agree before we ask for a result. Never suggest a cut.
  static func reviewLastReach(
    lead: [PoseFrame], ending: [PoseFrame], detail: ReadDetail
  ) throws -> [String: Double] {
    guard ending.allSatisfy({ $0.people == 0 }),
      let last = lead.last(where: { $0.people == 1 }), !separateVisit(lead, before: last.t),
      let candidate = lead.reversed().lazy.compactMap(Reach.init).first(where: { $0.paired }),
      last.t - candidate.time <= 3 else { return [:] }
    let recent = lead.filter { (0...2).contains(candidate.time - $0.t) }.compactMap(Reach.init)
    guard firstReach(in: recent) != nil else { return [:] }

    let stop = floor(candidate.time * 2) / 2 + 4.5
    let start = max(0, stop - 19)
    try Task.checkCancellation()
    guard let dense = try detail(start, stop) else { return [:] }
    try Task.checkCancellation()
    let release = dense.release
    guard let score = dense.score, (0.3...1).contains(score),
      release >= 2.5, abs(release - candidate.time) <= 1,
      observations(lead: Array(lead.prefix { $0.t < start }), ending: dense.frames, duration: stop) != nil
    else { return [:] }
    let paired = dense.frames.filter { (0...1.5).contains(release - $0.t) && Reach($0)?.paired == true }
    guard let first = paired.first, let final = paired.last, final.t - first.t >= 0.25 else { return [:] }
    // Both hands down can precede a quick retry, even in the first half
    // second. Reject another pair or a sustained one-handed reach on either pass.
    let down = dense.frames.first { frame in
      guard frame.t > release, let hip = height(frame.torso) else { return false }
      let hands = handHeights(frame)
      return hands.count == 2 && hands.allSatisfy { $0 >= hip - 0.075 }
    }
    let cutoff = min(release + 0.5, down?.t ?? .infinity)
    var earliest = Double.infinity
    var latest = -Double.infinity
    for samples in [lead, dense.frames] {
      for frame in samples where frame.t >= cutoff {
        guard let reach = Reach(frame) else { continue }
        earliest = min(earliest, reach.time)
        latest = max(latest, reach.time)
        if reach.paired || latest - earliest >= 0.25 { return [:] }
      }
    }
    return ["anchorMs": (release * 1000).rounded(), "matchReview": 0]
  }
}
