import Foundation

/// Additional support for a private review hint, using just the two views already
/// read for an uncertain ending. Never adjust the model score or pick a new release.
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

  struct Hands {
    private let left: Point
    private let right: Point

    static func highest(_ frame: PoseFrame) -> Double? {
      let left = Point(frame.left, aspect: 1) ?? Point(frame.leftWrist, aspect: 1)
      let right = Point(frame.right, aspect: 1) ?? Point(frame.rightWrist, aspect: 1)
      return [left?.y, right?.y].compactMap { $0 }.min()
    }

    init?(_ frame: PoseFrame, aspect: Double, high: Double) {
      guard frame.people == 1, let hip = Point(frame.torso, aspect: aspect),
        let left = Point(frame.left, aspect: aspect) ?? Point(frame.leftWrist, aspect: aspect),
        let right = Point(frame.right, aspect: aspect) ?? Point(frame.rightWrist, aspect: aspect)
      else { return nil }
      let lower = max(left.y, right.y)
      guard lower - high <= 0.055, hip.y - lower > 0.09 else { return nil }
      self.left = left
      self.right = right
    }

    func near(_ other: Hands) -> Bool {
      left.distance(to: other.left) <= 0.04 && right.distance(to: other.right) <= 0.04
    }
  }

  // Estimate reach in units of picture height. A single bent arm can look small.
  // Use the 90th percentile through release and require both a rise and a fall at least as large.
  private static func highHand(
    _ frames: [PoseFrame], preview: SendPreview, aspect: Double
  ) -> Double? {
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
    guard (0.12...0.20).contains(reach), features[rise] >= reach, features[fall] >= reach else { return nil }
    return 1 - features[high]
  }

  private struct Hold {
    let time: Double
    let original: Hands
    let reflected: Hands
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
      let high = highHand(original, preview: first, aspect: aspect),
      let mirroredHigh = highHand(reflected, preview: second, aspect: aspect) else { return false }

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
    return false
  }
}
