import AVFoundation

/// Proposed edit points on the source clock. A pause can separate two tries
/// by the same climber. Never attach a person, score or outcome to a range.
nonisolated struct AttemptTurns {
  struct Position {
    let time: Double
    let hip: CGPoint
    let left: CGPoint?
    let right: CGPoint?

    init?(_ frame: PoseFrame) {
      func point(_ joint: [Double]?) -> CGPoint? {
        guard let joint, joint.count == 3, joint[2] >= 0.2,
          joint.allSatisfy({ (0...1).contains($0) }) else { return nil }
        return CGPoint(x: joint[0], y: joint[1])
      }
      guard frame.people == 1, let root = point(frame.torso) else { return nil }
      time = frame.t
      hip = root
      left = point(frame.left) ?? point(frame.leftWrist)
      right = point(frame.right) ?? point(frame.rightWrist)
    }

    var pairedReach: Bool {
      guard let left, let right else { return false }
      return hip.y - max(left.y, right.y) >= 0.09 && hip.y - min(left.y, right.y) >= 0.15
    }
  }

  enum Posture {
    case unknown, low, reach(hip: Double, paired: Bool)

    init(_ position: Position?) {
      guard let position else {
        self = .unknown
        return
      }
      let hip = position.hip.y
      let hands = [position.left, position.right].compactMap { $0 }.map { hip - $0.y }
      if hands.contains(where: { $0 >= 0.10 }) {
        self = .reach(hip: hip, paired: hands.count == 2 && hands.allSatisfy { $0 >= 0.055 })
      } else if hands.count == 2 && hands.allSatisfy({ $0 <= 0.05 }) {
        self = .low
      } else {
        self = .unknown
      }
    }
  }

  // A short rest by itself could be a shake-out. Look for the same setup
  // and the same move on either side of a visible release of both hands.
  private struct Retries {
    private struct Move {
      let heldLeft: Bool
      let hold: CGPoint
      let target: CGPoint
      let setup: Double
      let reach: Double
      let sawApproach: Bool
      let sustained: Bool

      func repeats(_ earlier: Move) -> Bool {
        // If the other hand was hidden during both setups, require a full
        // four-sample match of the high pose on each try.
        (sawApproach || earlier.sawApproach || (sustained && earlier.sustained))
          && heldLeft == earlier.heldLeft && distance(hold, earlier.hold) <= 0.05
          && distance(target, earlier.target) <= 0.08
      }
    }

    private static func distance(_ first: CGPoint, _ second: CGPoint) -> Double {
      hypot(first.x - second.x, first.y - second.y)
    }

    private var history: [Position] = []
    private var recent: [Move] = []
    private var pending: (moves: [Move], split: Double)?
    private var lowCount = 0
    private var firstLow = 0.0
    private var highestHand = 1.0
    private(set) var proposals: [Proposal] = []

    // Follow one stationary hand all the way back to the setup. Four setup
    // samples must precede the high pose. Require the hips to travel too.
    private func move(holdingLeft: Bool, from reach: Position, to next: Position) -> Move? {
      guard let hold = holdingLeft ? reach.left : reach.right,
        let target = holdingLeft ? reach.right : reach.left,
        let steady = holdingLeft ? next.left : next.right,
        let second = holdingLeft ? next.right : next.left,
        Self.distance(hold, target) >= 0.15, Self.distance(hold, steady) <= 0.06,
        Self.distance(target, second) <= 0.10 else { return nil }
      var run = 0
      var sawApproach = false
      var sustained = true
      for index in history.indices.reversed() {
        let pose = history[index]
        guard let hand = holdingLeft ? pose.left : pose.right,
          Self.distance(hand, hold) <= 0.06 else { return nil }
        let other = holdingLeft ? pose.right : pose.left
        let onTarget = other.map { Self.distance($0, target) <= 0.10 }
        if onTarget == false { sawApproach = true }
        if index >= history.count - 3 && (!pose.pairedReach || onTarget != true) {
          sustained = false
        }
        guard pose.hip.y - hand.y >= 0.15, Self.distance(hand, hold) <= 0.05,
          onTarget != true else {
          run = 0
          continue
        }
        run += 1
        if run >= 4, reach.time - pose.time >= 2.5, Self.distance(reach.hip, pose.hip) >= 0.05 {
          return Move(heldLeft: holdingLeft, hold: hold, target: target,
                      setup: pose.time, reach: reach.time, sawApproach: sawApproach, sustained: sustained)
        }
      }
      return nil
    }

    private mutating func lowered(_ pose: Position) -> Bool {
      guard let left = pose.left, let right = pose.right,
        pose.hip.y - min(left.y, right.y) <= 0.08 else {
        lowCount = 0
        return false
      }
      if lowCount == 0 {
        firstLow = pose.time
        highestHand = 1
      }
      lowCount += 1
      highestHand = min(highestHand, left.y, right.y)
      guard lowCount >= 4 else { return false }
      if lowCount == 4 {
        // On both clocks, both hands dropped at least 10% of the picture
        // below the lower of the two holds. Never infer a drop from occlusion.
        let moves = recent.filter {
          firstLow - $0.reach <= 1.6 && highestHand >= max($0.hold.y, $0.target.y) + 0.10
        }
        pending = moves.isEmpty ? nil : (moves, (firstLow + pose.time) / 2)
        history.removeAll(keepingCapacity: true)
        recent.removeAll(keepingCapacity: true)
      }
      return true
    }

    mutating func observe(_ position: Position?) {
      guard let pose = position else {
        history.removeAll(keepingCapacity: true)
        recent.removeAll(keepingCapacity: true)
        pending = nil
        lowCount = 0
        return
      }
      if lowered(pose) { return }
      // At 4 Hz keep eight seconds of coordinates, never images or identities.
      defer {
        history.append(pose)
        if history.count > 33 { history.removeFirst() }
      }
      guard pose.pairedReach, let previous = history.last, previous.pairedReach else { return }
      recent.removeAll { previous.time - $0.reach > 1.6 }
      for left in [true, false] {
        guard let next = move(holdingLeft: left, from: previous, to: pose) else { continue }
        recent.append(next)
        let earliest = proposals.last?.after ?? 0
        guard let pause = pending, next.reach - pause.split <= 15,
          let earlier = pause.moves.first(where: {
            ($0.setup * 1000).rounded() >= earliest && next.repeats($0)
          }) else { continue }
        // Preview the two efforts, even if the rest itself is under five seconds.
        let before = (earlier.setup * 1000).rounded()
        let split = (pause.split * 1000).rounded()
        // A middle try can be the return from one break and the setup for
        // another. Share its verified setup cue if both previews fit.
        let setup = (next.setup * 1000).rounded()
        let after = setup - split >= 2500 ? setup : (next.reach * 1000).rounded()
        guard split - before >= 2500, after - split >= 2500 else { continue }
        proposals.append(Proposal(before: before, split: split, after: after,
                                  confirmedAt: (pose.time * 1000).rounded()))
        pending = nil
      }
    }
  }

  private struct Reaches {
    var first: Double?
    var last: Double?
    var raised = 0
    var paired = 0
    var minHip = 1.0
    var maxHip = 0.0

    mutating func add(at time: Double, hip: Double, both: Bool) {
      if first == nil { first = time }
      last = time
      raised += 1
      if both { paired += 1 }
      minHip = min(hip, minHip)
      maxHip = max(hip, maxHip)
    }

    func supported(requireMovement: Bool, minimumSpan: Double) -> Bool {
      guard let first, let last else { return false }
      return raised >= 4 && paired >= 2 && last - first >= minimumSpan
        && (!requireMovement || maxHip - minHip >= 0.05)
    }
  }

  struct Proposal {
    let before: Double
    let split: Double
    let after: Double
    let confirmedAt: Double
    // Present only for a complete, independent activity run before this break.
    var precedingEffortStart: Double?

    // Keep an existing break and both of its cues whenever two checks
    // see the same rest. Both clocks must have confirmed the returning
    // effort by the last reach before the next break. A quiet-wall check
    // can otherwise pool short gestures across a moving gap.
    static func adding(_ extras: [Proposal], to existing: [Proposal]) -> [Proposal] {
      guard !existing.isEmpty else { return extras }
      guard !extras.isEmpty else { return existing }
      var remaining = existing[...]
      var merged: [Proposal] = []
      var preceding: Proposal?
      for extra in extras {
        while let next = remaining.first, next.split <= extra.split {
          preceding = next
          merged.append(remaining.removeFirst())
        }
        // The extras already checked their own sequence. Cross-check only
        // with other detectors so adjacent retries can share a setup.
        if let preceding, preceding.confirmedAt > extra.before {
          // The older detector can pool gestures across a long rest. Keep
          // its preview, but require an independent effort entirely after
          // that cue before accepting another break in the same interval.
          guard let start = extra.precedingEffortStart,
            start >= preceding.after, start <= extra.before else { continue }
        }
        if let later = remaining.first, extra.confirmedAt > later.before { continue }
        merged.append(extra)
      }
      merged.append(contentsOf: remaining)
      return merged
    }
  }

  // Both clocks must see sustained reaching on both sides. For a visible
  // rest, also rule out someone standing still while pointing out holds.
  private struct Breaks {
    let requireMovement: Bool
    private var sides = [Reaches(), Reaches()]
    private var pending: (before: Double, split: Double)?
    private(set) var proposals: [Proposal] = []

    init(requireMovement: Bool) {
      self.requireMovement = requireMovement
    }

    var last: Double? { sides.compactMap(\.last).max() }

    // An isolated gesture on one clock must not keep the other clock's
    // evidence alive. Measure from the first reach until both have started.
    func longestGap(at time: Double) -> Double {
      guard let start = sides.compactMap(\.first).min() else { return 0 }
      return time - min(sides[0].last ?? start, sides[1].last ?? start)
    }

    private func supported(minimumSpan: Double = 2) -> Bool {
      sides.allSatisfy { $0.supported(requireMovement: requireMovement, minimumSpan: minimumSpan) }
    }

    mutating func separate(at split: Double?, minimumSpan: Double = 2) {
      pending = nil
      if let split, supported(minimumSpan: minimumSpan), let before = last {
        pending = (before, split)
      }
      sides = [Reaches(), Reaches()]
    }

    mutating func reach(phase: Int, time: Double, hip: Double, paired: Bool) {
      sides[phase].add(at: time, hip: hip, both: paired)
      guard let mark = pending, supported(), let after = sides.compactMap(\.first).min() else { return }
      pending = nil
      // Enforce the clearance in the same rounded milliseconds the player checks.
      let beforeMs = (mark.before * 1000).rounded()
      let afterMs = (after * 1000).rounded()
      guard afterMs - beforeMs >= 5000 else { return }
      let split = max(beforeMs + 2500, min((mark.split * 1000).rounded(), afterMs - 2500))
      proposals.append(Proposal(
        before: beforeMs, split: split, after: afterMs, confirmedAt: (time * 1000).rounded()))
    }
  }

  // Longest uninterrupted run with both hands down since the last reach.
  // Missing joints or an empty picture cannot count as hands down.
  private struct Rest {
    var start = 0.0
    var length = 0
    var longest = 0
    var lower = 0.0
    var upper = 0.0
    var lastWalkOff: Double?

    mutating func observe(_ posture: Posture, at time: Double) {
      guard case .low = posture else {
        length = 0
        return
      }
      if length == 0 { start = time }
      length += 1
      if length >= 6 { lastWalkOff = time }
      if length > longest {
        longest = length
        lower = start
        upper = time
      }
    }

    func split(before: Double, after: Double) -> Double? {
      // Keep the player's 2.5-second clearance on both sides. If moving
      // the midpoint puts it at the edge of the rest, leave it to the owner.
      let point = max(before + 2.5, min((lower + upper) / 2, after - 2.5))
      return point >= lower + 0.2 && point <= upper - 0.2 ? point : nil
    }
  }

  // Camera motion can hide a long still stretch away from the midpoint.
  // Keep the existing midpoint check and only add evidence from seven
  // consecutive still samples on each clock with no person detected.
  private struct StillWall {
    private var start = 0.0
    private var length = 0
    private var longest = 0
    private var middle: Double?

    mutating func observe(at time: Double, moving: Bool) {
      if moving {
        length = 0
        return
      }
      if length == 0 { start = time }
      length += 1
      if length >= 14 && length > longest {
        longest = length
        middle = (start + time) / 2
      }
    }

    func split(between left: Double, and right: Double) -> Double? {
      guard let middle, middle - left >= 2.5, right - middle >= 2.5 else { return nil }
      return middle
    }
  }

  private var empty = Breaks(requireMovement: false)
  private var visible = Breaks(requireMovement: true)
  private var departure = Breaks(requireMovement: true)
  private var still = Breaks(requireMovement: true)
  private var retries = Retries()
  private var changeover = Changeover()
  private var activity = ClimbActivity()
  private var wall = StillWall()
  private var returned: Double?
  private var rest = Rest()
  private var previousBody: Double?
  private var quiet: [Bool] = []
  private var nextSlot = 0

  // Every frame in the middle two seconds of the undetected interval must
  // also be still. Motion is compared half a second apart on each clock.
  private var quietMiddle: Bool {
    let start = quiet.count / 2 - 4
    guard start >= 0, start + 8 <= quiet.count else { return false }
    return quiet[start..<(start + 8)].allSatisfy { $0 }
  }

  mutating func add(_ frame: PoseFrame, moving: Bool) throws {
    guard frame.t.isFinite, frame.t >= 0, floor(frame.t * 4 + 1e-8) == Double(nextSlot) else {
      throw PoseError.unreadableVideo
    }
    let phase = nextSlot % 2
    nextSlot += 1
    let position = Position(frame)
    retries.observe(position)
    let posture = Posture(position)
    changeover.observe(frame, pose: position, posture: posture, phase: phase)
    activity.observe(frame)
    rest.observe(posture, at: frame.t)
    guard frame.people != 0 else {
      if previousBody != nil {
        quiet.append(!moving)
        wall.observe(at: frame.t, moving: moving)
      }
      return
    }
    if let previousBody, frame.t - previousBody >= 5 {
      let midpoint = (previousBody + frame.t) / 2
      let quietCenter = quietMiddle
      if quietCenter { empty.separate(at: midpoint) }
      still.separate(at: quietCenter ? nil : wall.split(between: previousBody, and: frame.t))
      // Light or camera movement can disturb an empty wall. For a short
      // opening try, also accept a visible walk-off before the gap. Both
      // clocks still need four reaches, paired hands and vertical movement.
      let walkedAway = rest.lastWalkOff.map { previousBody - $0 <= 2 } == true
        && departure.last.map { previousBody - $0 < 5 } == true
      departure.separate(at: walkedAway ? midpoint : nil, minimumSpan: 1.5)
      returned = frame.t
    }
    if frame.people > 1 {
      // Never connect a reach before a bystander with one after them.
      visible.separate(at: nil)
      still.separate(at: nil)
      departure.separate(at: nil)
      returned = nil
      rest = Rest()
    } else if case let .reach(hip, paired) = posture {
      empty.reach(phase: phase, time: frame.t, hip: hip, paired: paired)
      // A gap without clear hands still separates the evidence for two efforts.
      if let before = visible.last, frame.t - before >= 5 {
        visible.separate(at: rest.longest >= 8 ? rest.split(before: before, after: frame.t) : nil)
      }
      // Keep the first returning reach close to the arrival. Do not pool
      // short gestures across a second rest, even with a person in view.
      if departure.longestGap(at: frame.t) > 2.1 || returned.map({ frame.t - $0 >= 5 }) == true {
        departure.separate(at: nil)
      }
      returned = nil
      rest = Rest()
      visible.reach(phase: phase, time: frame.t, hip: hip, paired: paired)
      // Use the visible-rest threshold on each clock. A pause of five
      // seconds on either separates the gestures into different efforts.
      if still.longestGap(at: frame.t) >= 5 { still.separate(at: nil) }
      still.reach(phase: phase, time: frame.t, hip: hip, paired: paired)
      departure.reach(phase: phase, time: frame.t, hip: hip, paired: paired)
    }
    wall = StillWall()
    previousBody = frame.t
    quiet.removeAll(keepingCapacity: true)
  }

  func finish(duration: Double) throws -> [String: Double] {
    guard nextSlot > 0, duration.isFinite, duration > Double(nextSlot - 1) / 4,
      duration < Double(nextSlot + 1) / 4 else { throw PoseError.unreadableVideo }
    let rests = Proposal.adding(visible.proposals, to: empty.proposals)
    let walks = Proposal.adding(departure.proposals, to: rests)
    let walls = Proposal.adding(still.proposals, to: walks)
    let repeats = Proposal.adding(retries.proposals, to: walls)
    // The confirming reach can be the very last frame. Keep its cue
    // strictly inside the movie even with the 1 ms Photos tolerance.
    let changes = changeover.proposals.filter { $0.after < (duration * 1000).rounded() - 1 }
    let handovers = Proposal.adding(changes, to: repeats)
    let steps = Proposal.adding(activity.proposals(duration: duration), to: handovers)
    let proposals = Proposal.adding(activity.returnsAfterDrop(duration: duration), to: steps)
    var reading: [String: Double] = [:]
    for (index, proposal) in proposals.enumerated() {
      reading["before\(index)"] = proposal.before
      reading["split\(index)"] = proposal.split
      reading["after\(index)"] = proposal.after
    }
    reading["count"] = Double(proposals.count)
    reading["durationMs"] = (duration * 1000).rounded()
    return reading
  }

  /// A separate, explicitly requested pass. Interleave both clocks on one
  /// decoder. Only the two luminance grids outlive the current video frame.
  static func review(_ asset: AVURLAsset) async throws -> [String: Double] {
    guard asset.url.isFileURL else { throw AttemptFailure.permission }
    try Task.checkCancellation()
    guard let track = try await asset.loadTracks(withMediaType: .video).first else {
      throw PoseError.unreadableVideo
    }
    let duration = try await asset.load(.duration).seconds
    guard duration.isFinite, duration > 0 else { throw PoseError.invalidInput }
    let transform = try await track.load(.preferredTransform)
    var previous = [[UInt8]?](repeating: nil, count: 2)
    var turns = AttemptTurns()
    let completed = try AttemptEnding.sample(
      asset, track: track, start: 0, stop: duration, fps: 4,
      orientation: displayOrientation(transform), optionalScan: true,
      visitTurn: { image, frame in
        guard let grid = OpeningMotion.grid(image) else { throw PoseError.unreadableVideo }
        let phase = turns.nextSlot % 2
        let moved = previous[phase].map { OpeningMotion.moved(from: $0, to: grid) } ?? false
        previous[phase] = grid
        try turns.add(frame, moving: moved)
      })
    guard completed != nil else { throw PoseError.cooling(sawPair: false) }
    try Task.checkCancellation()
    return try turns.finish(duration: duration)
  }
}
