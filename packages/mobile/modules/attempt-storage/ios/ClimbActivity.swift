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

    init?(_ frame: PoseFrame) {
      guard frame.people == 1, let root = Self.point(frame.torso),
        let knees = frame.knees, let ankles = frame.ankles else { return nil }
      hip = root
      left = Self.point(frame.leftWrist)
      right = Self.point(frame.rightWrist)
      guard let first = left ?? right, let last = right ?? left else { return nil }

      let high = root.y - min(first.y, last.y)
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
}
