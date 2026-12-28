import CoreGraphics

/// A pause can be visible in the legs while one hand stays on a start hold.
/// Only used to suggest a break. This score never labels an attempt or a send.
nonisolated struct ClimbActivity {
  // Ridge regression in boardsesh-science/finish_detection/ground_model.py.
  // Unit display coordinates, y increasing down. The score is not a probability.
  private struct Input {
    let hip: CGPoint
    let left: CGPoint?
    let right: CGPoint?
    let score: Double
    let reaching: Bool
    let visibleLeg: Bool
    let highest: Double

    init?(_ frame: PoseFrame) {
      guard frame.people == 1, let root = Self.point(frame.torso),
        let knees = frame.knees, let ankles = frame.ankles else { return nil }
      hip = root
      left = Self.point(frame.leftWrist)
      right = Self.point(frame.rightWrist)
      guard let first = left ?? right, let last = right ?? left else { return nil }

      highest = min(first.y, last.y)
      let high = root.y - highest
      let low = root.y - max(first.y, last.y)
      // Leg occlusion alone must never turn a standing pose into a climb.
      reaching = high >= 0.10
      visibleLeg = [knees.left, knees.right, ankles.left, ankles.right].contains { Self.point($0) != nil }
      var activity = 1.4359588809393193
      activity -= 0.04587046203610358 * abs(root.x - 0.5)
      activity -= 1.5700957572713214 * root.y
      activity += 0.5612918957358916 * high + 1.761307951801691 * low
      if left != nil && right != nil { activity -= 0.04586654845119 }
      activity += 0.6322400401725494 * abs(first.x - last.x)
      activity += Self.contribution(
        knees, hip: root, count: -0.09921925330298638, lift: 1.6013887259041775,
        width: 0.27876762182912007, difference: 1.6139565216888976)
      activity += Self.contribution(
        ankles, hip: root, count: -0.0087178379341454, lift: 1.1050122737622983,
        width: -0.4933373659641588, difference: 1.6147977237339297)
      score = activity
    }

    var gripping: Bool {
      guard let left, let right else { return false }
      return hip.y - highest >= 0.05 && hip.y - max(left.y, right.y) >= 0.02
    }

    // The same holds may be taken with opposite hands on the next try.
    func matches(_ other: Input) -> Bool {
      gripping && abs(hip.y - other.hip.y) <= 0.08 && sameHands(other.left, other.right)
    }

    func keepsGrip(_ frame: PoseFrame) -> Bool {
      frame.people == 1 && sameHands(Self.point(frame.leftWrist), Self.point(frame.rightWrist))
    }

    private func sameHands(_ first: CGPoint?, _ second: CGPoint?) -> Bool {
      guard let left, let right, let a = first, let b = second else { return false }
      func near(_ p: CGPoint, _ q: CGPoint) -> Bool { hypot(p.x - q.x, p.y - q.y) <= 0.055 }
      return (near(left, a) && near(right, b)) || (near(left, b) && near(right, a))
    }

    func above(_ setup: Input) -> Bool {
      highest <= setup.highest - 0.05 || hip.y <= setup.hip.y - 0.05
    }

    func below(_ reach: Input) -> Bool {
      hip.y - reach.hip.y >= 0.10 && highest - reach.highest >= 0.15
    }

    private static func point(_ joint: [Double]?) -> CGPoint? {
      guard let joint, joint.count == 3, joint[2] >= 0.2,
        joint.allSatisfy({ (0...1).contains($0) }) else { return nil }
      return CGPoint(x: joint[0], y: joint[1])
    }

    private static func contribution(
      _ pair: (left: [Double]?, right: [Double]?), hip: CGPoint,
      count: Double, lift: Double, width: Double, difference: Double
    ) -> Double {
      let left = point(pair.left)
      let right = point(pair.right)
      guard let first = left ?? right, let second = right ?? left else { return 0 }
      var contribution = count * (left != nil && right != nil ? 2 : 1)
      contribution += lift * (hip.y - min(first.y, second.y))
      contribution += width * abs(first.x - second.x)
      contribution += difference * abs(first.y - second.y)
      return contribution
    }
  }

  static func score(_ frame: PoseFrame) -> Double? { Input(frame)?.score }

  private struct Travel {
    var low = CGPoint(x: 1, y: 1)
    var high = CGPoint.zero

    mutating func add(_ point: CGPoint?) {
      guard let point else { return }
      low.x = min(low.x, point.x)
      low.y = min(low.y, point.y)
      high.x = max(high.x, point.x)
      high.y = max(high.y, point.y)
    }

    var moved: Bool { high.x - low.x >= 0.05 || high.y - low.y >= 0.05 }
  }

  private struct Movement {
    var hip = Travel()
    var left = Travel()
    var right = Travel()

    mutating func add(_ pose: Input) {
      hip.add(pose.hip)
      left.add(pose.left)
      right.add(pose.right)
    }

    var moved: Bool { hip.moved || left.moved || right.moved }
  }

  private struct Effort {
    var first: Int?
    var last: Int?
    var count = 0
    var sustained = false
    var movement = Movement()
    var tail: [Int] = []
    var after: Int?
    var earlyPair: Int?
    var preview = Movement()

    // Check for actual movement in the preview, including a reach as
    // the climber loses tension. Never advance the cue to a static pose.
    mutating func checkPreview(_ pose: Input, at time: Int) {
      if let earlyPair, time - earlyPair <= 1250 { preview.add(pose) }
    }

    mutating func add(_ pose: Input, at time: Int, following split: Int?) {
      if first == nil { first = time }
      count += 1
      movement.add(pose)
      // At four samples a second the last 12 include the nearest point
      // with 2.5 seconds of clearance, even if the rest starts immediately.
      tail.append(time)
      if tail.count > 12 { tail.removeFirst() }
      // Isolated gestures can span several seconds. At least four reaches
      // must also be close enough together to show continuous activity.
      if tail.count >= 4, time - tail[tail.count - 4] <= 900 { sustained = true }
      if let split, time - split >= 2500 {
        if after == nil { after = time }
        if earlyPair == nil {
          if let last, last - split >= 2500, time - last <= 500 {
            earlyPair = time
          } else {
            preview = Movement()
          }
          preview.add(pose)
        }
      }
      last = time
    }

    var supported: Bool {
      guard let first, let last, count >= 8, last - first >= 1750 else { return false }
      return sustained && movement.moved
    }
  }

  private struct Pause {
    var first = 0
    var last = 0
    var count = 0
    var midpoint: Int { Int((Double(first + last) / 2).rounded(.toNearestOrEven)) }

    mutating func add(_ time: Int) {
      if count == 0 || time - last > 400 {
        count = 0
        first = time
      }
      last = time
      count += 1
    }
  }

  private var effort = Effort()
  private var previous: [Int] = []
  private var previousStart: Int?
  private var low = Pause()
  private var longest: Pause?
  private var firstReturn: Int?
  private var breaks: [AttemptTurns.Proposal] = []
  private var drops = DropReturns()

  private mutating func endEffort() {
    defer { effort = Effort() }
    guard effort.supported else {
      // A brief try may be too short to justify a break of its own.
      // Preview it when a later sustained effort confirms the restart.
      if firstReturn == nil && effort.preview.moved { firstReturn = effort.earlyPair }
      return
    }
    if let split = longest?.midpoint,
      let start = previousStart, let before = previous.last(where: { $0 <= split - 2500 }),
      let after = effort.after, let confirmed = effort.last {
      breaks.append(AttemptTurns.Proposal(
        before: Double(before), split: Double(split),
        after: Double(firstReturn ?? after), confirmedAt: Double(confirmed),
        precedingEffortStart: Double(start)))
    }
    previous = effort.tail
    previousStart = effort.first
    longest = nil
    firstReturn = nil
  }

  mutating func observe(_ frame: PoseFrame) {
    let time = Int((frame.t * 1000).rounded(.toNearestOrEven))
    if let last = effort.last, time - last > 1250 || frame.people > 1 { endEffort() }
    if frame.people > 1 {
      previous = []
      previousStart = nil
      longest = nil
      firstReturn = nil
    }
    let pose = Input(frame)
    drops.observe(frame, pose: pose, time: time)
    if let pose, pose.visibleLeg, pose.score <= 0.3 {
      low.add(time)
      // Never average two separate pauses. There may be another try in between.
      if low.count >= 6, low.count > (longest?.count ?? 0) {
        longest = low
        firstReturn = nil
      }
    } else {
      low = Pause()
      if let pose, pose.reaching, pose.score > 0.3 {
        effort.checkPreview(pose, at: time)
        if pose.score >= 0.7 { effort.add(pose, at: time, following: longest?.midpoint) }
      }
    }
  }

  func proposals(duration: Double) -> [AttemptTurns.Proposal] {
    var complete = self
    if effort.last != nil { complete.endEffort() }
    // A middle effort can be short enough that its two preview windows
    // compete. Retain only non-overlapping suggestions, in source order.
    var accepted: [AttemptTurns.Proposal] = []
    for proposal in complete.breaks where proposal.after < (duration * 1000).rounded() - 1 {
      if let prior = accepted.last, proposal.before < prior.after { continue }
      accepted.append(proposal)
    }
    return accepted
  }

  func returnsAfterDrop(duration: Double) -> [AttemptTurns.Proposal] {
    drops.proposals.filter { $0.after < (duration * 1000).rounded() - 1 }
  }
}

// A sit start can keep a hand above the hips even on the mat. Look for a
// rapid fall, the same two holds, then another move away from those holds.
extension ClimbActivity {
  private struct Sample {
    let time: Int
    let pose: Input?
  }

  private struct Return {
    let setup: Input
    let start: Int
    var cue: Int
    var lastMove: Int?
    var lastSeen: Int
  }

  private struct Drop {
    let before: Int
    let split: Int
    let setups: [Input]
    var retry: Return?

    mutating func confirm(_ pose: Input, time: Int, recent: [Sample]) -> AttemptTurns.Proposal? {
      guard time - split >= 2500 else { return nil }
      // A gap in the return cannot connect an old setup to a new climber.
      if let retry, time - retry.lastSeen > 1250 { self.retry = nil }
      guard var effort = retry else {
        guard time - split <= 21000, pose.gripping,
          setups.contains(where: {
            pose.matches($0) && DropReturns.steady(recent[...], on: $0)
          }) else { return nil }
        // Measure movement from the actual returning grip. The tolerance
        // for matching the old holds can exceed the size of the move.
        retry = Return(setup: pose, start: time, cue: time, lastSeen: time)
        return nil
      }
      defer { retry = effort }
      if time - effort.start <= 1000, pose.matches(effort.setup) { effort.cue = time }
      let moved = pose.reaching && pose.score >= 0.60 && pose.above(effort.setup)
      if moved || pose.matches(effort.setup) { effort.lastSeen = time }
      guard moved else {
        effort.lastMove = nil
        return nil
      }
      defer { effort.lastMove = time }
      guard let prior = effort.lastMove, time - prior <= 500 else { return nil }
      return AttemptTurns.Proposal(before: Double(before), split: Double(split),
                                   after: Double(effort.cue), confirmedAt: Double(time))
    }
  }

  private struct DropReturns {
    private var history: [Sample] = []
    private var pending: Drop?
    private var lastLanding: Int?
    private(set) var proposals: [AttemptTurns.Proposal] = []

    static func steady(_ frames: ArraySlice<Sample>, on setup: Input) -> Bool {
      frames.suffix(6).count(where: { $0.pose?.matches(setup) == true }) >= 4
    }

    private func landing(from reach: Input, past setup: Input, ground: Int) -> Int? {
      var paired = false
      var leg = false
      var released = 0
      var last: Int?
      for sample in history[ground...] {
        guard let pose = sample.pose else { continue }
        // Lowering back to the setup is not a landing. Once both hands
        // return, never put the cut inside that next setup.
        if pose.matches(setup) { break }
        guard pose.score <= 0.55, pose.hip.y - reach.hip.y >= 0.10,
          pose.hip.y - setup.hip.y >= 0.04 else { continue }
        if pose.visibleLeg { leg = true }
        guard pose.below(reach), pose.highest - setup.highest >= 0.06 else { continue }
        released += 1
        if pose.left != nil && pose.right != nil { paired = true }
        last = sample.time
      }
      return released >= 3 && paired && leg ? last : nil
    }

    // Look back eight samples so that a few missing wrists on impact do
    // not hide the landing. At least once both hands must be visibly down
    // from the reach. A dip of the hips alone could be a rest on the wall.
    private func drop() -> Drop? {
      let ground = history.count - 8
      guard ground >= 4, let first = history[ground].pose,
        lastLanding.map({ history[ground].time - $0 >= 2000 }) ?? true else { return nil }
      for peak in (ground - 4..<ground).reversed() {
        guard let reach = history[peak].pose, reach.hip.y - reach.highest >= 0.12,
          reach.score >= 0.5, first.below(reach) else { continue }
        let earlier = history[..<peak]
        var setups: [Input] = []
        var lastSeen = history[peak].time
        var cut: Int?
        for index in earlier.suffix(72).indices.reversed() {
          guard let setup = history[index].pose else { continue }
          if lastSeen - history[index].time > 1250 { break }
          lastSeen = history[index].time
          guard setup.gripping, reach.above(setup), Self.steady(history[...index], on: setup),
            earlier.suffix(3).contains(where: {
              guard let prior = $0.pose else { return false }
              return prior.reaching && prior.above(setup)
            }),
            let end = landing(from: reach, past: setup, ground: ground) else { continue }
          setups.append(setup)
          cut = min(cut ?? end, end)
        }
        guard let split = cut, let before = earlier.suffix(24).last(where: {
          $0.time >= lastSeen && split - $0.time >= 2500 && $0.pose?.gripping == true
        }), Double(before.time) >= (proposals.last?.after ?? 0) else { continue }
        return Drop(before: before.time, split: split, setups: setups)
      }
      return nil
    }

    mutating func observe(_ frame: PoseFrame, pose: Input?, time: Int) {
      if frame.people > 1 {
        history.removeAll(keepingCapacity: true)
        pending = nil
        lastLanding = nil
        return
      }
      history.append(Sample(time: time, pose: pose))
      // At four samples per second this covers the 18-second setup search,
      // its five preceding samples, the fall and the landing.
      if history.count > 90 { history.removeFirst() }
      if let next = drop() {
        pending = next
        lastLanding = history[history.count - 8].time
      }
      if let pending, time - pending.split > 41000 { self.pending = nil }
      // A missing hip cannot start or confirm a retry. If both wrists are
      // still on the same holds, the already observed setup is continuous.
      if let retry = pending?.retry, time - retry.lastSeen <= 1250, retry.setup.keepsGrip(frame) {
        pending?.retry?.lastSeen = time
      }
      guard let pose, let proposal = pending?.confirm(pose, time: time, recent: history) else { return }
      proposals.append(proposal)
      pending = nil
      // The returning grip can start the next try before its preview cue.
      // Keep it for another fall, but never reuse evidence across the cut.
      history.removeAll { Double($0.time) <= proposal.split }
    }
  }
}
