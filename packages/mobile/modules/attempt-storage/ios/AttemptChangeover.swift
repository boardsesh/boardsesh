import CoreGraphics

extension AttemptTurns {
  /// A climber can walk off an edge and the next try can start before the
  /// five-second empty-wall check. Never infer whether the climber changed.
  struct Changeover {
    private struct Effort {
      var start: Double?
      var last: Double?
      var raised = 0
      var paired = 0
      var minX = 1.0
      var maxX = 0.0
      var minY = 1.0
      var maxY = 0.0

      mutating func add(_ pose: Position, paired: Bool) {
        if start == nil { start = pose.time }
        last = pose.time
        raised += 1
        if paired { self.paired += 1 }
        minX = min(minX, pose.hip.x)
        maxX = max(maxX, pose.hip.x)
        minY = min(minY, pose.hip.y)
        maxY = max(maxY, pose.hip.y)
      }

      var supported: Bool {
        guard let start, let last, last - start >= 2.5, raised >= 6, paired >= 3 else { return false }
        // Steep boards can show much more sideways travel than upward travel.
        return maxY - minY >= 0.08 || (maxY - minY >= 0.04 && maxX - minX >= 0.12)
      }
    }

    // Require both hands down over a continuous walk, including small steps.
    // An implausible jump or an unknown hand breaks the sequence.
    private struct Walk {
      private struct Steps {
        let first: Double
        var previous: Double
        var count = 1

        mutating func advance(to x: Double) -> Bool {
          let step = x - previous
          guard abs(step) <= 0.15, (previous - first) * step >= 0 else { return false }
          count += 1
          previous = x
          return true
        }
      }

      private var steps: Steps?
      private var exitLeft: Bool?
      private var walkingUntil = 0.0
      private var backInCenter = 0
      private var elevated = false
      private var needsDrop = false
      private var lowSamples = 0
      private(set) var lastEdge: Double?
      private var lastReach: Double?
      var before: Double? { needsDrop ? nil : lastReach }

      mutating func observe(_ pose: Position?, posture: Posture, from reach: Double?) {
        guard let pose else {
          backInCenter = 0
          lowSamples = 0
          elevated = false
          steps = nil
          return
        }
        let x = pose.hip.x
        if case .low = posture, let reach, pose.time - reach <= 3 {
          if steps?.advance(to: x) != true {
            steps = Steps(first: x, previous: x)
          }
          if let steps, steps.count >= 4, abs(x - steps.first) >= 0.10 {
            lastReach = reach
            exitLeft = x < steps.first
            walkingUntil = pose.time + 1
            lastEdge = nil
            backInCenter = 0
            needsDrop = false
          }
        } else {
          steps = nil
        }
        guard let exitLeft else { return }
        // A paired reach or a single high hand on successive slots can
        // still be climbing. Even a brief swing needs two clear low samples.
        if case let .reach(_, paired) = posture {
          let high = paired || [pose.left, pose.right].contains { hand in
            guard let hand else { return false }
            return pose.hip.y - hand.y >= 0.15
          }
          if high && elevated {
            self = Walk()
            return
          }
          elevated = high
          needsDrop = true
          lowSamples = 0
        } else {
          elevated = false
          if case .low = posture {
            lowSamples += 1
            if lowSamples >= 2 { needsDrop = false }
          } else {
            lowSamples = 0
          }
        }
        let distance = exitLeft ? x : 1 - x
        if distance <= 0.20, lastEdge != nil || pose.time <= walkingUntil {
          lastEdge = pose.time
        }
        // A single estimate near the camera can jump back to the middle.
        // Two consecutive ones invalidate the departure.
        backInCenter = distance >= 0.35 ? backInCenter + 1 : 0
        if backInCenter >= 2 { self = Walk() }
      }
    }

    private struct Arrival {
      let before: Double
      let split: Double
      let arrival: Double
      var samples = 0
      var previousEdge: Bool?
      var entered = false

      mutating func observe(_ pose: Position?) {
        guard samples < 4 else { return }
        samples += 1
        guard let x = pose?.hip.x, x <= 0.20 || x >= 0.80 else {
          previousEdge = nil
          return
        }
        let left = x <= 0.20
        if previousEdge == left { entered = true }
        previousEdge = left
      }
    }

    private var sides = [Effort(), Effort()]
    private var walk = Walk()
    private var vacant = 0
    private var lastBody: Double?
    private var pending: Arrival?
    private(set) var proposals: [Proposal] = []

    private mutating func separate(at time: Double) {
      pending = nil
      if vacant >= 4, let lastBody, time - lastBody < 5,
        let before = walk.before, let edge = walk.lastEdge,
        lastBody - edge <= 0.8, lastBody - before <= 7 {
        pending = Arrival(before: before, split: (lastBody + time) / 2, arrival: time)
      }
      sides = [Effort(), Effort()]
      walk = Walk()
      vacant = 0
    }

    mutating func observe(_ frame: PoseFrame, pose: Position?, posture: Posture, phase: Int) {
      if frame.people == 0 {
        vacant += 1
        return
      }
      if vacant > 0 || frame.people != 1 { separate(at: frame.t) }
      lastBody = frame.t
      guard frame.people == 1 else {
        pending = nil
        return
      }
      // A central sighting before two consecutive edge samples is not an entry.
      if pending?.entered == false, let pose, (0.25...0.75).contains(pose.hip.x) {
        pending = nil
      }
      pending?.observe(pose)

      let before = sides.allSatisfy(\.supported) ? sides.compactMap(\.last).max() : nil
      walk.observe(pose, posture: posture, from: before)
      guard let pose, (0.25...0.75).contains(pose.hip.x), case let .reach(_, paired) = posture else { return }
      walk = Walk()
      let first = sides.compactMap(\.start).min() ?? frame.t
      if sides.contains(where: { frame.t - ($0.last ?? first) > 2.1 }) {
        pending = nil
        sides = [Effort(), Effort()]
      }
      sides[phase].add(pose, paired: paired)
      guard let entry = pending, sides.allSatisfy(\.supported),
        let after = sides.compactMap(\.start).min() else { return }
      pending = nil
      guard entry.entered, after - entry.arrival <= 4 else { return }
      let left = (entry.before * 1000).rounded()
      let split = (entry.split * 1000).rounded()
      let confirmed = (frame.t * 1000).rounded()
      guard split - left >= 2500, confirmed - split >= 2500 else { return }
      // Keep the cut in the empty interval. If the first reach is too close,
      // preview the reach that confirmed the second effort instead.
      let firstReach = (after * 1000).rounded()
      let right = firstReach - split >= 2500 ? firstReach : confirmed
      proposals.append(Proposal(before: left, split: split, after: right, confirmedAt: confirmed))
    }
  }
}
