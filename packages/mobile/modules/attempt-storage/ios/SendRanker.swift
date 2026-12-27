import Foundation

// A suggestion for private review. No route, tick outcome, filename or camera
// timestamp enters the ranker. All positions are upright Vision estimates.
nonisolated struct SendPreview: Encodable, Sendable {
  let anchor: Double?
  let reason: String
  let features: [Double]?
  let score: Double?
}

// Both fits share a feature order. Never apply weights fitted for one
// reach interval to the other, including in offline replay.
nonisolated enum ReachWindow: Double {
  case standard = 2.5
  case late = 1.75
}

nonisolated struct SendRanker: Codable, Sendable {
  static let columns = [
    "highHand", "overhead", "fall", "rise", "hipRange", "handRange",
    "pairedAtTop", "handLevel", "separation", "pairedLate", "gapLate",
    "extension", "hipMotion", "bothHigh", "closeLate",
  ]

  let version: Int
  let names: [String]
  let weights: [Double]
  let bias: Double
  var lookback: Double?

  func rank(_ values: [Double], window: ReachWindow = .standard) throws -> Double {
    guard version == 3, (lookback ?? ReachWindow.standard.rawValue) == window.rawValue,
      names == Self.columns, weights.count == names.count,
      values.count == names.count, bias.isFinite,
      weights.allSatisfy(\.isFinite), values.allSatisfy(\.isFinite)
    else { throw PoseError.invalidInput }
    let logit = zip(weights, values).reduce(bias) { $0 + $1.0 * $1.1 }
    guard logit.isFinite else { throw PoseError.invalidInput }
    return 1 / (1 + exp(-logit))
  }
}

private nonisolated struct Joint {
  let x: Double
  let y: Double

  init?(_ point: [Double]?, aspect: Double) {
    guard let point, point.count == 3, point.allSatisfy({ (0...1).contains($0) }),
      point[2] >= 0.2
    else { return nil }
    x = point[0] * aspect
    y = point[1]
  }

  func distance(_ other: Joint) -> Double {
    hypot(x - other.x, y - other.y)
  }
}

private nonisolated struct Observation {
  let time: Double
  let hip: Joint?
  let left: Joint?
  let right: Joint?
}

private nonisolated struct Reach {
  let time: Double
  let hip: Joint
  let left: Joint
  let right: Joint

  var gap: Double { abs(left.y - right.y) }
  var low: Double { max(left.y, right.y) }
  var extensionHeight: Double { hip.y - low }
  var separation: Double { left.distance(right) }

  init?(_ sample: Observation) {
    guard let hip = sample.hip, let left = sample.left, let right = sample.right else {
      return nil
    }
    self.hip = hip
    self.left = left
    self.right = right
    time = sample.time
  }
}

private nonisolated func quantile(_ numbers: [Double], _ fraction: Double) -> Double {
  numbers.sorted()[Int(Double(numbers.count - 1) * fraction)]
}

// Largest short downward hip movement followed by another low sample.
// Score late releases slightly higher on comparable displacements.
private nonisolated func descent(_ track: [Observation]) -> Double? {
  var best = 0.0
  var selected: Double?
  for i in track.indices {
    guard let start = track[i].hip, start.y <= 0.8, i + 4 < track.count else { continue }
    for j in (i + 3)..<min(i + 7, track.count - 1) {
      let elapsed = track[j].time - track[i].time
      guard (0.3...0.8).contains(elapsed),
        track[j + 1].time - track[j].time <= 0.2,
        let end = track[j].hip, let next = track[j + 1].hip
      else { continue }
      let distance = min(end.y, next.y) - start.y
      guard distance >= 0.09 else { continue }
      let merit =
        distance * (0.8 + 0.2 * Double(i) / Double(track.count))
        / pow(elapsed, 0.35)
      if merit > best {
        best = merit
        selected = track[i].time
      }
    }
  }
  return selected
}

private nonisolated func describe(
  _ track: [Observation], release: Double, lookback: Double
) -> [Double]? {
  // Matching a hold can hide one wrist. Keep unpaired samples for the height
  // and motion summaries, but never borrow a second hand from another frame.
  let window = track.filter { $0.time >= release - lookback && $0.time <= release + 0.125 }
  let hips = window.compactMap { $0.hip?.y }
  let hands = window.flatMap { [$0.left?.y, $0.right?.y].compactMap { $0 } }
  let reaches = window.compactMap(Reach.init)
  let recent = reaches.filter { $0.time >= release - 1.4 - 1e-6 }
  guard hips.count >= 8, hands.count >= 8, reaches.count >= 3, !recent.isEmpty,
    let first = reaches.first, let last = reaches.last, last.time - first.time >= 0.2,
    quantile(reaches.map(\.extensionHeight), 0.9) >= 0.06
  else { return nil }

  let earlier = track.filter { $0.time < release - lookback }.compactMap { $0.hip?.y }
  let landing = track.filter { $0.time >= release + 0.25 && $0.time < release + 1.5 }
    .compactMap { $0.hip?.y }
  let motion = zip(window, window.dropFirst()).compactMap { start, end -> Double? in
    guard end.time - start.time <= 0.20, let a = start.hip, let b = end.hip else { return nil }
    return a.distance(b)
  }
  guard motion.count >= 3, landing.count >= 2 else { return nil }
  let overhead = window.flatMap { sample -> [Double] in
    guard let hip = sample.hip else { return [] }
    return [sample.left, sample.right].compactMap { hand in hand.map { hip.y - $0.y } }
  }
  let high = quantile(hands, 0.08)
  let peakHip = quantile(hips, 0.1)
  let bothHigh = reaches.filter { $0.low - high <= 0.055 && $0.extensionHeight > 0.09 }
  let close = recent.filter { $0.separation <= 0.12 && $0.extensionHeight > 0.09 }
  return [
    1 - high,
    quantile(overhead, 0.8),
    max(0, quantile(landing, 0.8) - peakHip),
    earlier.isEmpty ? 0 : max(0, quantile(earlier, 0.85) - peakHip),
    quantile(hips, 0.85) - peakHip,
    quantile(hands, 0.65) - high,
    quantile(
      window.compactMap { sample -> Double? in
        guard let left = sample.left, let right = sample.right else { return nil }
        return max(left.y, right.y)
      }, 0.15) - high,
    quantile(reaches.map(\.gap), 0.3),
    quantile(reaches.map(\.separation), 0.25),
    quantile(recent.map(\.low), 0.35) - high,
    quantile(recent.map(\.gap), 0.5),
    quantile(reaches.map(\.extensionHeight), 0.8),
    quantile(motion, 0.65),
    Double(bothHigh.count) / Double(reaches.count),
    Double(close.count) / Double(recent.count),
  ]
}

nonisolated func sendPreview(
  frames: [PoseFrame], width: Int, height: Int, start: Double, duration: Double,
  fps: Double, revision: Int, model: SendRanker? = nil, window: ReachWindow = .standard
) throws -> SendPreview {
  guard width > 0, height > 0, start.isFinite, start >= 0, duration.isFinite,
    duration > 0, fps == 8, revision == 1
  else { throw PoseError.invalidInput }
  let lower = start + max(0, duration - 19)
  var previous = -Double.infinity
  var track = [Observation]()
  let aspect = Double(width) / Double(height)
  for frame in frames {
    guard frame.t.isFinite, frame.t > previous, frame.t >= start,
      frame.t < start + duration + 1e-6, frame.people >= 0
    else { throw PoseError.invalidInput }
    previous = frame.t
    if frame.t < lower { continue }
    if frame.people > 1 {
      return SendPreview(anchor: nil, reason: "multiple_people", features: nil, score: nil)
    }
    func joint(_ point: [Double]?) -> Joint? {
      frame.people == 1 ? Joint(point, aspect: aspect) : nil
    }
    // Use the same visible wrist only when its palm estimate fails the confidence
    // or image-bounds check. Never substitute across frames, hands or people.
    track.append(
      Observation(
        time: frame.t, hip: joint(frame.torso),
        left: joint(frame.left) ?? joint(frame.leftWrist),
        right: joint(frame.right) ?? joint(frame.rightWrist)))
  }
  guard let first = track.first, let last = track.last, first.time - lower < 0.25,
    start + duration - last.time < 0.25
  else {
    return SendPreview(anchor: nil, reason: "incomplete", features: nil, score: nil)
  }
  guard let time = descent(track) else {
    return SendPreview(anchor: nil, reason: "no_release", features: nil, score: nil)
  }
  guard let values = describe(track, release: time, lookback: window.rawValue) else {
    return SendPreview(anchor: time, reason: "sparse", features: nil, score: nil)
  }
  return SendPreview(
    anchor: time, reason: "ranked", features: values, score: try model?.rank(values, window: window))
}
