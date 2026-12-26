import Foundation

/// Recheck only uncertain endings already read in both orientations. A quick
/// match can leave much of the previous move in the usual 2.5-second window.
nonisolated enum LateReach {
  // boardsesh-science/native/late-reach.json, fitted on the shorter window.
  static let model = SendRanker(
    version: 3, names: SendRanker.columns,
    weights: [
      6.778751347832011, 6.768560372160885, 2.3610220410306235,
      7.201343253623065, -22.385936981881716, -9.023059873019232,
      -4.962818987662911, -1.082775330459473, -4.643134042296223,
      -3.6937227658866667, -0.19635363656434135, 2.015102505873229,
      -66.12414959143614, 0.7600257191014481, 0.2647536784801569,
    ],
    bias: -6.7867117931636205, lookback: 1.75)

  static func supports(
    _ original: [PoseFrame], _ reflected: [PoseFrame], width: Int, height: Int,
    start: Double, duration: Double, first: SendPreview, second: SendPreview,
    weights: SendRanker = model
  ) -> Bool {
    guard let a = first.anchor, let b = second.anchor, abs(a - b) <= 0.25,
      let score = first.score, let other = second.score,
      (0.5..<0.8).contains(score), (0.5..<0.8).contains(other),
      original.count == reflected.count,
      zip(original, reflected).allSatisfy({ $0.t == $1.t })
    else { return false }

    // Keep the original drop finder, full track and landing evidence. Only
    // the reach features and their matching weights change. No new Vision pass.
    func highHand(_ frames: [PoseFrame], at release: Double) -> Double? {
      guard let late = try? sendPreview(
        frames: frames, width: width, height: height, start: start, duration: duration,
        fps: 8, revision: 1, model: weights, window: .late),
        late.anchor == release, let score = late.score, (0.8...1).contains(score),
        let high = late.features?.first else { return nil }
      // The quantile can miss a final one-handed move. Also require the
      // match to reach the height seen in two separate recent frames.
      let peaks = frames.compactMap { frame -> Double? in
        guard (release - 0.5...release + 0.125).contains(frame.t), frame.people == 1 else { return nil }
        return WideFinish.Hands.highest(frame)
      }.sorted()
      guard peaks.count >= 2 else { return nil }
      return min(1 - high, peaks[1])
    }
    guard let high = highHand(original, at: a),
      let mirrored = highHand(reflected, at: b) else { return false }

    // Both hands must be high in the same two adjacent frames in both
    // views. A pause on a lower hold before one last reach is insufficient.
    let aspect = Double(width) / Double(height)
    let lower = max(a, b) - 0.5
    let upper = min(a, b) + 0.125
    var previous: Double?
    for (frame, mirror) in zip(original, reflected) where (lower...upper).contains(frame.t) {
      guard WideFinish.Hands(frame, aspect: aspect, high: high) != nil,
        WideFinish.Hands(mirror, aspect: aspect, high: mirrored) != nil else {
        previous = nil
        continue
      }
      if let previous, frame.t - previous <= 0.2, frame.t >= max(a, b) - 0.25 {
        return true
      }
      previous = frame.t
    }
    return false
  }
}
