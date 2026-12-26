import Foundation

/// An editable interval for one continuous climb. It never changes the result or movie.
nonisolated enum AttemptTrim {
  // At most 322 extra observations for a single take. Longer recordings need turn splitting.
  static func suggest(
    _ result: [String: Double], ending: [PoseFrame], duration: Double,
    earlier: () throws -> [PoseFrame]?
  ) throws -> [String: Double] {
    guard (4...180).contains(duration), result["unavailable"] == nil,
      result["rank"] != nil, let anchor = result["anchorMs"], (0..<duration * 1000).contains(anchor)
    else { return result }

    try Task.checkCancellation()
    // If the dense ending cannot show even the minimum drop, skip the extra decode.
    guard landingTime(ending, release: anchor / 1000, initialHip: 0) != nil else { return result }
    let split = max(0, duration - 19)
    var lead: [PoseFrame] = []
    if split > 0 {
      do {
        guard let samples = try earlier() else { return result }
        lead = samples
      } catch is CancellationError {
        throw CancellationError()
      } catch {
        // The ending already succeeded. A failed earlier seek or observation can
        // only withhold the optional edit; it cannot replace the review decision.
        try Task.checkCancellation()
        return result
      }
    }
    try Task.checkCancellation()
    guard let interval = bounds(lead: lead, ending: ending, release: anchor / 1000, duration: duration)
    else { return result }
    var proposal = result
    proposal["trimStartMs"] = (interval.lowerBound * 1000).rounded(.down)
    proposal["trimEndMs"] = (interval.upperBound * 1000).rounded(.down)
    return proposal
  }

  private struct Reach {
    let time: Double
    let hip: Double
    let paired: Bool

    init?(_ frame: PoseFrame) {
      guard frame.people == 1, let root = height(frame.torso) else { return nil }
      let hands = handHeights(frame)
      guard hands.contains(where: { $0 <= root - 0.10 }) else { return nil }
      time = frame.t
      hip = root
      paired = hands.filter { $0 <= root - 0.055 }.count == 2
    }
  }

  // Vision coordinates increase towards the floor. Ignore unobserved joints.
  private static func height(_ point: [Double]?) -> Double? {
    guard let point, point.count == 3, point.allSatisfy({ (0...1).contains($0) }),
      point[2] >= 0.2 else { return nil }
    return point[1]
  }

  private static func handHeights(_ frame: PoseFrame) -> [Double] {
    [height(frame.left) ?? height(frame.leftWrist),
     height(frame.right) ?? height(frame.rightWrist)].compactMap { $0 }
  }

  // If a climber is already on the wall when the camera starts, the first
  // reliable hand estimate may be mid-climb. Only cut across observed setup.
  private static func leadIn(_ frames: [PoseFrame], before pull: Double) -> Double {
    var lastSetup = 0.0
    for frame in frames where frame.t < pull {
      guard let hip = height(frame.torso), frame.people == 1 else { continue }
      let hands = handHeights(frame)
      if hands.contains(where: { $0 < hip - 0.08 }) { break }
      if hands.count == 2 && hands.allSatisfy({ $0 >= hip - 0.02 }) {
        lastSetup = frame.t
      }
    }
    return max(0, min(lastSetup, pull - 2))
  }

  private static func bounds(
    lead: [PoseFrame], ending: [PoseFrame], release: Double, duration: Double
  ) -> ClosedRange<Double>? {
    // Check every observation, including the gaps before the climb. Never infer a
    // cut through a missing chunk, a second person, or a change of time base.
    let split = max(0, duration - 19)
    var reaches: [Reach] = []
    for (samples, start, stop, gap) in [(lead, 0.0, split, 0.75), (ending, split, duration, 0.25)] {
      guard stop == start || !samples.isEmpty else { return nil }
      var previous: Double?
      var lastBin = -1.0
      for frame in samples {
        guard (start..<stop).contains(frame.t), (0...1).contains(frame.people),
          frame.t - (previous ?? start) <= gap else { return nil }
        if let previous, frame.t <= previous { return nil }
        previous = frame.t
        // Match the lead cadence even for climbs which start inside the dense tail.
        let bin = floor((frame.t - start) * 2 + 1e-8)
        if bin > lastBin {
          if let reach = Reach(frame) { reaches.append(reach) }
          lastBin = bin
        }
      }
      guard stop - (previous ?? start) <= gap else { return nil }
    }
    let climb = reaches.filter { $0.time <= release + 0.001 }
    guard let start = pullOn(climb, release: release),
      let landing = landingTime(ending, release: release, initialHip: start.hip),
      firstReach(in: reaches.filter { $0.time > landing + 0.5 }) == nil
    else { return nil }

    // Do not link an exit and re-entry even if both people have similar poses.
    let frames = lead + ending
    var visible = start.time
    for frame in frames where frame.t >= start.time && frame.t <= landing && frame.people == 1 {
      guard frame.t - visible <= 1.05 else { return nil }
      visible = frame.t
    }

    // Leave room for a crouch before the first reach and a step away after landing.
    let lower = leadIn(frames, before: start.time)
    let upper = min(duration, max(release + 2, landing + 1.25))
    guard upper - lower >= 3, duration - (upper - lower) >= 1 else { return nil }
    return lower...upper
  }

  // At least three reaches in 1.6 seconds, including one with both hands up.
  private static func firstReach(in reaches: [Reach]) -> Int? {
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

  private static func pullOn(_ reaches: [Reach], release: Double) -> Reach? {
    guard let last = reaches.last, release - last.time < 1.25,
      let index = firstReach(in: reaches) else { return nil }
    let start = reaches[index]
    guard release - start.time >= 2.5 else { return nil }

    // Use the earliest sustained reach. A long gap or an earlier fall may be
    // two separate attempts, so never jump to a later start to rescue the edit.
    var previous = start
    var highest = start.hip
    for reach in reaches[index...] {
      guard reach.time - previous.time <= 2.1, reach.hip <= highest + 0.16 else { return nil }
      highest = min(highest, reach.hip)
      previous = reach
    }
    guard start.hip - highest >= 0.10 else { return nil }
    return start
  }

  private static func landingTime(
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
}
