import Foundation

/// Additional evidence for private review. Never adjust the score or pick a new release.
nonisolated enum WideFinish {
  private struct Point {
    let x: Double
    let y: Double

    init?(_ point: [Double]?, aspect: Double) {
      guard let point, point.count == 3, point.allSatisfy({ (0...1).contains($0) }),
        point[2] >= 0.2 else { return nil }
      x = point[0] * aspect
      y = point[1]
    }

    func distance(to other: Point) -> Double {
      hypot(x - other.x, y - other.y)
    }
  }

  // Only the corroborating view of a wide shot may lose sight of a hand.
  // Never substitute a missing joint from the other view or another frame.
  private struct Sight {
    let left: Point?
    let right: Point?
    let hip: Point

    init?(_ frame: PoseFrame, aspect: Double, high: Double) {
      guard frame.people == 1, let hip = Point(frame.torso, aspect: aspect) else { return nil }
      left = Point(frame.left, aspect: aspect) ?? Point(frame.leftWrist, aspect: aspect)
      right = Point(frame.right, aspect: aspect) ?? Point(frame.rightWrist, aspect: aspect)
      guard left != nil || right != nil else { return nil }
      let lower = max(left?.y ?? 0, right?.y ?? 0)
      guard lower - high <= 0.055, hip.y - lower > 0.09 else { return nil }
      self.hip = hip
    }

    func consistent(with other: Sight) -> Bool {
      // Reject alternating single hands. Keep one side visible throughout.
      guard (left != nil && other.left != nil) || (right != nil && other.right != nil) else { return false }
      if let left, let next = other.left, left.distance(to: next) > 0.04 { return false }
      if let right, let next = other.right, right.distance(to: next) > 0.04 { return false }
      return true
    }
  }

  struct Hands {
    private let left: Point
    private let right: Point
    private let hip: Point

    static func highest(_ frame: PoseFrame) -> Double? {
      let left = Point(frame.left, aspect: 1) ?? Point(frame.leftWrist, aspect: 1)
      let right = Point(frame.right, aspect: 1) ?? Point(frame.rightWrist, aspect: 1)
      return [left?.y, right?.y].compactMap { $0 }.min()
    }

    init?(_ frame: PoseFrame, aspect: Double, high: Double) {
      guard let sight = Sight(frame, aspect: aspect, high: high),
        let left = sight.left, let right = sight.right else { return nil }
      self.left = left
      self.right = right
      hip = sight.hip
    }

    func near(_ other: Hands) -> Bool {
      left.distance(to: other.left) <= 0.04 && right.distance(to: other.right) <= 0.04
    }

    func paused(with other: Hands) -> Bool {
      near(other) && hip.distance(to: other.hip) <= 0.02
    }

    var closeTogether: Bool { left.distance(to: right) <= 0.12 }

    // The model's height quantile can miss a final one-handed reach.
    static func recentHigh(_ frames: [PoseFrame], release: Double, high: Double) -> Double? {
      let peaks = frames.compactMap { frame -> Double? in
        guard (release - 0.5...release + 0.125).contains(frame.t), frame.people == 1 else { return nil }
        return highest(frame)
      }.sorted()
      guard peaks.count >= 2 else { return nil }
      return min(high, peaks[1])
    }
  }

  enum Review {
    case none, ask, recheck
  }

  // A single disputed sample can fall inside a steady reach. Never use
  // either body's joints from it. Check the neighbours before paying for
  // another pass, then require a complete pause in the reflected view.
  static func spansGap(
    _ frames: [PoseFrame], at index: Int, release: Double, aspect: Double,
    reflection: [PoseFrame]? = nil
  ) -> Bool {
    guard index > 0, index + 1 < frames.count,
      (0.25...1.4).contains(release - frames[index].t),
      frames[index].t - frames[index - 1].t <= 0.2,
      frames[index + 1].t - frames[index].t <= 0.2
    else { return false }
    let peaks = frames.filter {
      $0.people == 1 && (release - ReachWindow.standard.rawValue...release + 0.125).contains($0.t)
    }.compactMap(Hands.highest).sorted()
    guard peaks.count >= 2, peaks[1] <= 0.4,
      let before = Sight(frames[index - 1], aspect: aspect, high: peaks[1]),
      let after = Sight(frames[index + 1], aspect: aspect, high: peaks[1]),
      before.consistent(with: after), before.hip.distance(to: after.hip) <= 0.02
    else { return false }
    guard let reflection else { return true }
    guard frames.count == reflection.count else { return false }
    func aligned(_ position: Int, with sight: Sight) -> Hands? {
      guard let hip = Point(reflection[position].torso, aspect: aspect),
        hypot(hip.x + sight.hip.x - aspect, hip.y - sight.hip.y) <= 0.04
      else { return nil }
      return Hands(reflection[position], aspect: aspect, high: peaks[1])
    }
    guard let first = aligned(index - 1, with: before),
      let middle = Hands(reflection[index], aspect: aspect, high: peaks[1]),
      let last = aligned(index + 1, with: after)
    else { return false }
    return first.paused(with: middle) && last.paused(with: middle) && first.paused(with: last)
  }

  // An uncertain clock can put a send under a nearby logged attempt. Even
  // when too few hands were visible to rank the drop, a brief pause high
  // in the picture deserves a question. It cannot raise the send priority.
  static func review(_ frames: [PoseFrame], aspect: Double, first: SendPreview) -> Review {
    guard let release = first.anchor, release.isFinite, aspect.isFinite, aspect > 0,
      (0..<0.5).contains(first.score ?? 0), frames.allSatisfy({ $0.people <= 1 })
    else { return .none }
    if first.score != nil && !matchTimes(frames, aspect: aspect, preview: first).isEmpty {
      return .recheck
    }
    let recent = frames.filter { (release - ReachWindow.standard.rawValue...release + 0.125).contains($0.t) }
    let peaks = recent.compactMap(Hands.highest).sorted()
    // Ignore one stray high observation. Coordinates run down from the top.
    guard peaks.count >= 2, peaks[1] <= 0.40 else { return .none }
    var steady: [(time: Double, hands: Hands)] = []
    for frame in recent {
      guard let hands = Hands(frame, aspect: aspect, high: peaks[1]) else {
        steady.removeAll(keepingCapacity: true)
        continue
      }
      if let last = steady.last, frame.t - last.time > 0.2 {
        steady.removeAll(keepingCapacity: true)
      }
      if let moved = steady.lastIndex(where: { !$0.hands.paused(with: hands) }) {
        steady.removeFirst(moved + 1)
      }
      if steady.count >= 2, let start = steady.first, frame.t - start.time >= 0.2 { return .ask }
      steady.append((frame.t, hands))
    }
    return .none
  }

  // Estimate reach in units of picture height. A single bent arm can look small.
  // Use the 90th percentile through release and require a fall at least as large.
  private static func dimensions(
    _ frames: [PoseFrame], preview: SendPreview, aspect: Double
  ) -> (reach: Double, high: Double, rise: Double)? {
    guard let anchor = preview.anchor, let features = preview.features,
      features.count == SendRanker.columns.count,
      let high = SendRanker.columns.firstIndex(of: "highHand"),
      let rise = SendRanker.columns.firstIndex(of: "rise"),
      let fall = SendRanker.columns.firstIndex(of: "fall") else { return nil }

    var distances: [Double] = []
    var samples = 0
    for frame in frames where frame.t <= anchor + 0.125 && frame.people == 1 {
      guard let hip = Point(frame.torso, aspect: aspect) else { continue }
      let before = distances.count
      for wrist in [frame.leftWrist, frame.rightWrist] {
        if let hand = Point(wrist, aspect: aspect) {
          distances.append(hip.distance(to: hand))
        }
      }
      if distances.count > before { samples += 1 }
    }
    guard samples >= 8 else { return nil }
    distances.sort()
    let reach = distances[Int(Double(distances.count - 1) * 0.9)]
    guard (0.12...0.20).contains(reach), features[fall] >= reach else { return nil }
    return (reach, 1 - features[high], features[rise])
  }

  private struct MatchFrame {
    let time: Double
    let hands: Hands
    let separate: Bool
  }

  private static func separateWrists(_ frame: PoseFrame, aspect: Double, reach: Double) -> Bool {
    guard let left = Point(frame.leftWrist, aspect: aspect),
      let right = Point(frame.rightWrist, aspect: aspect) else { return false }
    return left.distance(to: right) >= 0.05 * reach
  }

  // Short climbs may start too high to see a full rise. Look instead for a
  // steady match, rejecting a single visible arm that Vision counted twice.
  static func matchTimes(
    _ frames: [PoseFrame], aspect: Double, preview: SendPreview
  ) -> Set<Double> {
    guard aspect.isFinite, aspect > 0, let release = preview.anchor, release.isFinite,
      frames.allSatisfy({ $0.people <= 1 }),
      let size = dimensions(frames, preview: preview, aspect: aspect),
      let high = Hands.recentHigh(frames, release: release, high: size.high) else { return [] }
    var times = Set<Double>()
    var steady: [MatchFrame] = []
    for frame in frames where frame.t >= release - 1.4 - 1e-6 && frame.t <= release + 0.125 {
      guard let hands = Hands(frame, aspect: aspect, high: high), hands.closeTogether else {
        steady.removeAll(keepingCapacity: true)
        continue
      }
      if let last = steady.last, frame.t - last.time > 0.2 {
        steady.removeAll(keepingCapacity: true)
      }
      if let moved = steady.lastIndex(where: { !$0.hands.near(hands) }) {
        steady.removeFirst(moved + 1)
      }
      let separate = separateWrists(frame, aspect: aspect, reach: size.reach)
      if let first = steady.first, frame.t - first.time >= 0.4, frame.t >= release - 0.25,
        separate, steady.last?.separate == true {
        times.insert(frame.t)
      }
      steady.append(MatchFrame(time: frame.t, hands: hands, separate: separate))
    }
    return times
  }

  static func confirmsMatch(
    _ original: [PoseFrame], _ reflected: [PoseFrame], aspect: Double,
    first: SendPreview, second: SendPreview
  ) -> Bool {
    guard let a = first.anchor, let b = second.anchor, abs(a - b) <= 0.25,
      original.count == reflected.count,
      zip(original, reflected).allSatisfy({ $0.t == $1.t }) else { return false }
    let matches = matchTimes(original, aspect: aspect, preview: first)
    return !matches.isEmpty && !matches.isDisjoint(with: matchTimes(reflected, aspect: aspect, preview: second))
  }

  private struct Hold {
    let time: Double
    let original: Hands
    let reflected: Hands
  }

  private struct PartialHold {
    let time: Double
    let clear: Hands
    let other: Sight
    let confirmed: Bool
  }

  private struct View {
    let frames: [PoseFrame]
    let high: Double
    let reach: Double
  }

  // One fixed view must see the whole hold. In the other, require at least
  // one hand throughout and reject any visible hand that moves or drops.
  private static func corroborates(
    clear: View, other: View, aspect: Double, interval: ClosedRange<Double>, release: Double
  ) -> Bool {
    var steady: [PartialHold] = []
    for (frame, alternate) in zip(clear.frames, other.frames) where interval.contains(frame.t) {
      guard let hands = Hands(frame, aspect: aspect, high: clear.high),
        let sight = Sight(alternate, aspect: aspect, high: other.high) else {
        steady.removeAll(keepingCapacity: true)
        continue
      }
      if let last = steady.last, frame.t - last.time > 0.2 {
        steady.removeAll(keepingCapacity: true)
      }
      if let moved = steady.lastIndex(where: { !$0.clear.near(hands) || !$0.other.consistent(with: sight) }) {
        steady.removeFirst(moved + 1)
      }
      let confirmed = separateWrists(frame, aspect: aspect, reach: clear.reach)
        && separateWrists(alternate, aspect: aspect, reach: other.reach)
      steady.append(PartialHold(time: frame.t, clear: hands, other: sight, confirmed: confirmed))
      guard let first = steady.first, frame.t - first.time >= 0.4, frame.t >= release - 0.25 else { continue }
      let seen = steady.filter { $0.confirmed }
      if seen.count >= 2, let last = seen.last, last.time >= release - 0.5 { return true }
    }
    return false
  }

  static func supports(
    _ original: [PoseFrame], _ reflected: [PoseFrame], aspect: Double,
    first: SendPreview, second: SendPreview
  ) -> Bool {
    guard aspect.isFinite, aspect > 0,
      let a = first.anchor, let b = second.anchor, abs(a - b) <= 0.25,
      let score = first.score, let other = second.score,
      (0.5..<0.8).contains(score), (0.5..<0.8).contains(other),
      original.count == reflected.count,
      zip(original, reflected).allSatisfy({ $0.t == $1.t && $0.people <= 1 && $1.people <= 1 }),
      let direct = dimensions(original, preview: first, aspect: aspect), direct.rise >= direct.reach,
      let mirror = dimensions(reflected, preview: second, aspect: aspect), mirror.rise >= mirror.reach
    else { return false }
    let high = direct.high
    let mirroredHigh = mirror.high

    // Both views must show the same continuous interval. Bound total drift of
    // each hand in its own view, since the two estimates can swap left and right.
    let start = max(a, b) - 1.4 - 1e-6
    let stop = min(a, b) + 0.125
    var steady: [Hold] = []
    for (frame, mirror) in zip(original, reflected) where (start...stop).contains(frame.t) {
      guard let hands = Hands(frame, aspect: aspect, high: high),
        let otherHands = Hands(mirror, aspect: aspect, high: mirroredHigh) else {
        steady.removeAll(keepingCapacity: true)
        continue
      }
      if let last = steady.last, frame.t - last.time > 0.2 {
        steady.removeAll(keepingCapacity: true)
      }
      if let moved = steady.lastIndex(where: { !$0.original.near(hands) || !$0.reflected.near(otherHands) }) {
        steady.removeFirst(moved + 1)
      }
      steady.append(Hold(time: frame.t, original: hands, reflected: otherHands))
      // A two-hand pause before a final one-handed move is easy to mistake for
      // a finish. Require the pause to reach within 250 ms of both releases.
      if let earliest = steady.first, frame.t - earliest.time >= 0.4,
        frame.t >= max(a, b) - 0.25 { return true }
    }
    // An obscured hand warrants a stricter height check against the final
    // move. Both views must resolve distinct wrists on the same two frames.
    guard let peak = Hands.recentHigh(original, release: a, high: high),
      let otherPeak = Hands.recentHigh(reflected, release: b, high: mirroredHigh) else { return false }
    let front = View(frames: original, high: peak, reach: direct.reach)
    let flipped = View(frames: reflected, high: otherPeak, reach: mirror.reach)
    return corroborates(clear: front, other: flipped, aspect: aspect, interval: start...stop, release: max(a, b))
      || corroborates(clear: flipped, other: front, aspect: aspect, interval: start...stop, release: max(a, b))
  }
}
