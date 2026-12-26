import Foundation

// A suggestion for private review. No route, tick outcome, filename or camera
// timestamp enters the ranker. All positions are upright Vision estimates.
nonisolated struct SendPreview: Encodable, Sendable {
  let anchor: Double?
  let reason: String
  let features: [Double]?
  let score: Double?
}

nonisolated struct SendRanker: Codable, Sendable {
  static let columns = [
    "highHand", "overhead", "levelGap", "handSeparation", "fallDistance", "rise",
    "pairedAtTop", "gapAtRelease", "steadyAtRelease", "closeAtRelease",
    "settledAtRelease", "levelAtRelease", "overheadAtRelease", "handDrift",
  ]

  let version: Int
  let names: [String]
  let weights: [Double]
  let bias: Double

  func rank(_ values: [Double]) throws -> Double {
    guard version == 2, names == Self.columns, weights.count == names.count,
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
private nonisolated func descent(_ track: [Observation]) -> (time: Double, drop: Double)? {
  var best = 0.0
  var selected: (Double, Double)?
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
        selected = (track[i].time, distance)
      }
    }
  }
  return selected
}

private nonisolated func describe(
  _ track: [Observation], release: Double, drop: Double
) -> [Double]? {
  let window = track.filter { $0.time >= release - 2.75 && $0.time <= release + 0.25 }
  let hips = window.compactMap { $0.hip?.y }
  let hands = window.flatMap { [$0.left?.y, $0.right?.y].compactMap { $0 } }
  let reaches = window.compactMap(Reach.init)
  guard reaches.count >= 4, hips.count >= 6,
    let last = reaches.last, last.time >= release - 0.85,
    reaches.contains(where: { $0.extensionHeight > 0.09 })
  else { return nil }
  let upper = reaches.filter { $0.extensionHeight > 0.09 }
  let earlier = track.filter { $0.time < release - 2.75 }.compactMap { $0.hip?.y }
  let peakHip = quantile(hips, 0.1)
  // Compare the last paired samples with the highest reach of either palm.
  // Distances within a clip reduce reliance on the camera height.
  let final = reaches.filter { $0.time >= last.time - 0.875 }
  guard final.count >= 3, let first = final.first, last.time - first.time >= 0.2 else { return nil }
  let aligned = final.filter { $0.extensionHeight >= 0.08 && $0.gap <= 0.065 }
  let close = aligned.filter { $0.separation <= 0.13 }
  var steady = 0
  let high = quantile(hands, 0.08)
  let drift = final.map { max($0.left.distance(last.left), $0.right.distance(last.right)) }
  for (first, second) in zip(aligned, aligned.dropFirst()) {
    let interval = second.time - first.time
    if interval <= 0.20, first.left.distance(second.left) <= 0.045,
      first.right.distance(second.right) <= 0.045
    {
      steady += 1
    }
  }
  return [
    1 - high,
    quantile(upper.map(\.extensionHeight), 0.85),
    quantile(upper.map(\.gap), 0.25),
    quantile(upper.map(\.separation), 0.20),
    drop,
    earlier.isEmpty ? 0 : max(0, quantile(earlier, 0.85) - peakHip),
    quantile(final.map(\.low), 0.25) - high,
    quantile(final.map(\.gap), 0.5),
    Double(steady) / 8,
    Double(close.count) / Double(final.count),
    quantile(final.map(\.separation), 0.5),
    Double(aligned.count) / Double(final.count),
    quantile(final.map(\.extensionHeight), 0.5),
    quantile(drift, 0.6),
  ]
}

nonisolated func sendPreview(
  frames: [PoseFrame], width: Int, height: Int, start: Double, duration: Double,
  fps: Double, revision: Int, model: SendRanker? = nil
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
    track.append(
      Observation(
        time: frame.t, hip: joint(frame.torso), left: joint(frame.left), right: joint(frame.right)))
  }
  guard let first = track.first, let last = track.last, first.time - lower < 0.25,
    start + duration - last.time < 0.25
  else {
    return SendPreview(anchor: nil, reason: "incomplete", features: nil, score: nil)
  }
  guard let (time, drop) = descent(track) else {
    return SendPreview(anchor: nil, reason: "no_release", features: nil, score: nil)
  }
  guard let values = describe(track, release: time, drop: drop) else {
    return SendPreview(anchor: time, reason: "sparse", features: nil, score: nil)
  }
  return SendPreview(
    anchor: time, reason: "ranked", features: values, score: try model?.rank(values))
}
