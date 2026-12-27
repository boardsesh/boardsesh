import Foundation

/// Replay a low effort when standing up on the mat hides the hip drop.
/// Heights increase towards the floor. This cue supplies only a time.
nonisolated struct HandRelease {
  let time: Double
  let people: Int
  let hip: Double?
  let left: Double?
  let right: Double?

  private var reaching: Bool {
    guard people == 1, let hip else { return false }
    return min(left ?? 1, right ?? 1) <= hip - 0.10
  }

  private var raised: Double? {
    guard people == 1, let hip, let left, let right,
      max(left, right) <= hip - 0.10 else { return nil }
    return max(left, right)
  }

  // Compare the lower raised hand with the higher lowered hand. A swap
  // of left and right wrists or just standing taller cannot supply the drop.
  private func lowered(from start: Double) -> Bool {
    guard let hip, let left, let right else { return false }
    return min(left, right) >= max(hip - 0.075, start + 0.05)
  }

  private static func loweredAt(_ samples: ArraySlice<Self>, from start: Double, at time: Double) -> Double? {
    var consecutive = 0
    var previous = time
    for sample in samples {
      guard sample.time - time <= 1, sample.time - previous <= 0.2, sample.people == 1 else { break }
      consecutive = sample.lowered(from: start) ? consecutive + 1 : 0
      if consecutive == 3 { return sample.time }
      previous = sample.time
    }
    return nil
  }

  // AttemptTrim checks the full timeline and rules out extra people.
  // Match the ranker's stricter threshold at the two dense endpoints.
  static func find(in samples: [Self], reaches: [Double], duration: Double) -> (release: Double, lowered: Double)? {
    guard duration >= 5, let first = samples.first, let last = samples.last,
      first.time - max(0, duration - 19) < 0.25, duration - last.time < 0.25 else { return nil }
    var candidate: (release: Double, lowered: Double)?
    for index in samples.indices.dropFirst() {
      let prior = samples[index - 1]
      let current = samples[index]
      guard current.time - prior.time <= 0.2, let before = prior.raised, let now = current.raised,
        let lowered = loweredAt(samples[(index + 1)...], from: max(before, now), at: current.time)
      else { continue }
      // Adjacent frames can describe one transition. A fresh reach after
      // both hands were down can belong to a different try.
      if let candidate, current.time > candidate.lowered { return nil }
      // A later sample can require a larger drop. Keep the first confirmed
      // lowering so a quick retry cannot get absorbed into this release.
      candidate = (current.time, min(candidate?.lowered ?? lowered, lowered))
    }
    guard let candidate else { return nil }
    let release = candidate.release
    // Use the same break as the trim check, including the sparse opening.
    // Another effort earlier in the recording makes a single replay ambiguous.
    let prior = reaches.prefix { $0 < release } + [release]
    guard zip(prior, prior.dropFirst()).allSatisfy({ $1 - $0 <= 2.1 }) else { return nil }
    let effort = samples.filter { $0.time <= release && $0.time >= release - 4 && $0.reaching }
    guard effort.count >= 12, let pull = effort.first, release - pull.time >= 2.5,
      zip(effort, effort.dropFirst()).allSatisfy({ $1.time - $0.time <= 1.05 }) else { return nil }
    return candidate
  }
}
