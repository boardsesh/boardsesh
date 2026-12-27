import AVFoundation

/// Proposed edit points on the source clock. A pause can separate two tries
/// by the same climber. Never attach a person, score or outcome to a range.
nonisolated struct AttemptTurns {
  private struct Reaches {
    var first: Double?
    var last: Double?
    var raised = 0
    var paired = 0

    private func height(_ joint: [Double]?) -> Double? {
      guard let joint, joint.count == 3, joint[2] >= 0.2,
        joint.allSatisfy({ (0...1).contains($0) }) else { return nil }
      return joint[1]
    }

    mutating func add(_ frame: PoseFrame) {
      guard frame.people == 1, let hip = height(frame.torso) else { return }
      let left = height(frame.left) ?? height(frame.leftWrist)
      let right = height(frame.right) ?? height(frame.rightWrist)
      let hands = [left, right].compactMap { $0 }.map { hip - $0 }
      guard hands.contains(where: { $0 >= 0.10 }) else { return }
      if first == nil { first = frame.t }
      last = frame.t
      raised += 1
      if hands.count == 2 && hands.allSatisfy({ $0 >= 0.055 }) { paired += 1 }
    }

    var supported: Bool {
      guard let first, let last else { return false }
      return raised >= 4 && paired >= 2 && last - first >= 2
    }
  }

  private var sides = [Reaches(), Reaches()]
  private var previousBody: Double?
  private var quiet: [Bool] = []
  private var nextSlot = 0
  private var pending: (before: Double, split: Double)?
  private var count = 0
  private var result: [String: Double] = [:]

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
    guard frame.people != 0 else {
      if previousBody != nil { quiet.append(!moving) }
      return
    }
    if let previousBody, frame.t - previousBody >= 5, quietMiddle {
      pending = nil
      if sides.allSatisfy(\.supported), let before = sides.compactMap(\.last).max() {
        pending = (before, (previousBody + frame.t) / 2)
      }
      sides = [Reaches(), Reaches()]
    }
    sides[phase].add(frame)
    if let mark = pending, sides.allSatisfy(\.supported),
      let after = sides.compactMap(\.first).min()
    {
      result["before\(count)"] = (mark.before * 1000).rounded()
      result["split\(count)"] = (mark.split * 1000).rounded()
      result["after\(count)"] = (after * 1000).rounded()
      count += 1
      pending = nil
    }
    previousBody = frame.t
    quiet.removeAll(keepingCapacity: true)
  }

  func finish(duration: Double) throws -> [String: Double] {
    guard nextSlot > 0, duration.isFinite, duration > Double(nextSlot - 1) / 4,
      duration < Double(nextSlot + 1) / 4 else { throw PoseError.unreadableVideo }
    var reading = result
    reading["count"] = Double(count)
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
