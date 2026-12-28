import AVFoundation
import Vision

// Wrist fallback for private review, using model version 3 from boardsesh-science, native/send-ranker.json.
// Never bridge images, poses, file paths or account details to the UI.
nonisolated enum PoseError: Error {
  case invalidInput, unsupportedTransform, unreadableVideo, interruptedAfterPair
  case cooling(sawPair: Bool)
  /// The app is in the background and Vision has no processor it may use there (`PoseCompute`). Retried like any
  /// Vision interruption: the batch pauses and waits for the climber.
  case needsApp
}

nonisolated struct PoseFrame {
  let t: Double
  let people: Int
  let left: [Double]?
  let right: [Double]?
  let torso: [Double]?
  var leftWrist: [Double]?
  var rightWrist: [Double]?
  // Only Find tries asks for these four points, on the same Vision observation.
  var knees: (left: [Double]?, right: [Double]?)?
  var ankles: (left: [Double]?, right: [Double]?)?
  // Visibility evidence only. Keep the scheduled sample, even when empty.
  var confirmedReachTime: Double?
}

// A pixel buffer is encoded sideways in many portrait movies. Reject arbitrary
// affine edits: their relation to the board reference frame is not known.
nonisolated func displayOrientation(_ transform: CGAffineTransform, reflected: Bool = false) throws
  -> CGImagePropertyOrientation
{
  // Reflect display x after the movie transform, including sideways portrait video.
  let sign: CGFloat = reflected ? -1 : 1
  let matrix = [sign * transform.a, transform.b, sign * transform.c, transform.d]
  guard matrix.allSatisfy({ abs($0) <= 1.001 && abs($0 - $0.rounded()) < 0.001 }) else {
    throw PoseError.unsupportedTransform
  }
  switch matrix.map({ Int($0.rounded()) }) {
  case [1, 0, 0, 1]: return .up
  case [-1, 0, 0, 1]: return .upMirrored
  case [-1, 0, 0, -1]: return .down
  case [1, 0, 0, -1]: return .downMirrored
  case [0, 1, 1, 0]: return .leftMirrored
  case [0, 1, -1, 0]: return .right
  case [0, -1, -1, 0]: return .rightMirrored
  case [0, -1, 1, 0]: return .left
  default: throw PoseError.unsupportedTransform
  }
}

private nonisolated func point(
  _ observation: VNHumanBodyPoseObservation,
  _ joint: VNHumanBodyPoseObservation.JointName
) -> [Double]? {
  guard let estimate = try? observation.recognizedPoint(joint), estimate.confidence > 0,
    (0...1).contains(estimate.x), (0...1).contains(estimate.y)
  else { return nil }
  return [estimate.x, 1 - estimate.y, Double(estimate.confidence)]
}

// A proxy for the palm, not a fingertip observation. The 0.32 multiplier is
// an experimental choice. Keep the weaker input confidence and never clamp a
// predicted palm outside the image onto a visible edge hold.
private nonisolated func palm(_ wrist: [Double]?, _ elbow: [Double]?) -> [Double]? {
  guard let wrist, let elbow else { return nil }
  let x = wrist[0] + 0.32 * (wrist[0] - elbow[0])
  let y = wrist[1] + 0.32 * (wrist[1] - elbow[1])
  guard (0...1).contains(x), (0...1).contains(y) else { return nil }
  return [x, y, min(wrist[2], elbow[2])]
}

private nonisolated func observe(
  _ image: CVPixelBuffer, at time: Double,
  orientation: CGImagePropertyOrientation, request: VNDetectHumanBodyPoseRequest, includeLegs: Bool
) throws -> PoseFrame {
  let handler = VNImageRequestHandler(cvPixelBuffer: image, orientation: orientation, options: [:])
  try handler.perform([request])
  let bodies = request.results ?? []
  // Do not take a hand from a spotter or switch to the nearest bystander.
  guard bodies.count == 1, let person = bodies.first else {
    return PoseFrame(t: time, people: bodies.count, left: nil, right: nil, torso: nil)
  }
  let leftWrist = point(person, .leftWrist)
  let rightWrist = point(person, .rightWrist)
  return PoseFrame(
    t: time, people: 1,
    left: palm(leftWrist, point(person, .leftElbow)),
    right: palm(rightWrist, point(person, .rightElbow)),
    torso: point(person, .root),
    leftWrist: leftWrist,
    rightWrist: rightWrist,
    knees: includeLegs ? (point(person, .leftKnee), point(person, .rightKnee)) : nil,
    ankles: includeLegs ? (point(person, .leftAnkle), point(person, .rightAnkle)) : nil
  )
}

nonisolated enum AttemptEnding {
  // Unlike an ordinary missing release, an extra body also rules out a
  // suggested attempt. Only pass a flag when there is no verified loop.
  private static let crowded = ["reviewOnlyCrowded": 1.0]

  static let model = SendRanker(
    version: 3,
    names: [
      "highHand", "overhead", "fall", "rise", "hipRange", "handRange", "pairedAtTop", "handLevel",
      "separation", "pairedLate", "gapLate", "extension", "hipMotion", "bothHigh", "closeLate",
    ],
    weights: [
      7.569338786171495, 7.156609965827812, 2.314605114757047, 7.053950968476771,
      -14.583268483600866, -10.385451920961758, -4.45385191308399, 5.949310138325357,
      -6.602381853726008, -4.38443467574293, -0.6313077325443787, 2.372058343448074,
      -36.33922935349647, 1.115730612758977, 0.37037969949671556,
    ],
    bias: -7.899332491446504)

  static func review(_ files: AttemptFiles, id: String) async throws -> [String: Double] {
    try await read(localMovie(files, id: id))
  }

  static func localMovie(_ files: AttemptFiles, id: String) throws -> URL {
    guard UUID(uuidString: id) != nil else { throw AttemptFailure.permission }
    let url = files.directory.appendingPathComponent(id + ".mp4")
    let metadata = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
    guard metadata.isRegularFile == true, metadata.isSymbolicLink != true else {
      throw AttemptFailure.permission
    }
    try Task.checkCancellation()
    return url
  }

  private static func read(_ url: URL) async throws -> [String: Double] {
    try await reviewOpened(AVURLAsset(url: url))
  }

  static func reviewOpened(_ asset: AVURLAsset) async throws -> [String: Double] {
    guard asset.url.isFileURL else { throw AttemptFailure.permission }
    try Task.checkCancellation()
    guard let track = try await asset.loadTracks(withMediaType: .video).first else {
      throw PoseError.unreadableVideo
    }
    let stop = try await asset.load(.duration).seconds
    guard stop.isFinite, stop > 0 else { throw PoseError.invalidInput }
    let start = max(0, stop - 19)
    let (size, transform) = try await track.load(.naturalSize, .preferredTransform)
    let upright = size.applying(transform)
    let width = Int(abs(upright.width))
    let height = Int(abs(upright.height))
    var framing = FramedFinish(start: start, duration: stop - start)
    func readEnding(reflected: Bool) throws -> [PoseFrame]? {
      let display = try displayOrientation(transform, reflected: reflected)
      return try sample(asset, track: track, start: start, stop: stop, fps: 8,
                        orientation: display, allowIsolatedPair: !reflected, inspectFrame: { image, frame in
        if !reflected { framing.observe(image, time: frame.t, orientation: display) }
      })
    }
    guard let ending = try readEnding(reflected: false) else { return crowded }
    if ending.contains(where: { $0.people > 1 }) {
      return try isolatedReplay(ending, width: width, height: height, start: start, stop: stop) {
        try readEnding(reflected: true)
      }
    }
    let aspect = Double(width) / Double(height)
    var reflection: [PoseFrame]?
    let result = try reviewPasses(matchReview: { first in
      WideFinish.review(ending, aspect: aspect, first: first)
    }, matched: { first, second in
      guard let reflection else { return false }
      return WideFinish.confirmsMatch(ending, reflection, aspect: aspect, first: first, second: second)
    }, pairedSupport: { first, second in
      guard let reflection else { return false }
      return WideFinish.supports(
        ending, reflection, aspect: aspect, first: first, second: second)
        || LateReach.supports(ending, reflection, width: width, height: height,
                              start: start, duration: stop - start, first: first, second: second)
    }, framedSupport: { first, second in
      guard let reflection else { return false }
      return framing.supports(ending, reflection, aspect: aspect, first: first, second: second)
    }) { reflected in
      guard let frames = reflected ? try readEnding(reflected: true) : ending else { return nil }
      if reflected { reflection = frames }
      return try sendPreview(
        frames: frames, width: width, height: height,
        start: start, duration: stop - start, fps: 8, revision: VNDetectHumanBodyPoseRequestRevision1, model: model)
    }
    guard result["reviewOnlyCrowded"] == nil else { return result }
    // Neither the earlier search nor the close read borrows mirrored poses.
    let orientation = try displayOrientation(transform)
    var opening = OpeningMotion()
    var lead: [PoseFrame]?
    let proposal = try AttemptTrim.suggest(result, ending: ending, duration: stop, detail: { lower, upper in
      guard let frames = try sample(asset, track: track, start: lower, stop: upper, fps: 8,
                                    orientation: orientation, optionalScan: true) else { return nil }
      let check = try sendPreview(
        frames: frames, width: width, height: height, start: lower, duration: upper - lower,
        fps: 8, revision: VNDetectHumanBodyPoseRequestRevision1)
      guard let release = check.anchor, let features = check.features else { return nil }
      // This is the same dense read used for trimming. A scoring failure must
      // leave a usable cut available for manual review.
      return AttemptTrim.Detail(frames: frames, release: release, score: try? model.rank(features))
    }, firstMotion: { opening.firstChange }) {
      lead = try sample(asset, track: track, start: 0, stop: start, fps: 2,
                 orientation: orientation, optionalScan: true, confirmGaps: (result["rank"] ?? 0) >= 0.8,
                 inspectFrame: { image, frame in
        opening.observe(image, frame: frame)
      })
      return lead
    }
    return AttemptTrim.checkReplay(proposal, ending: ending, duration: stop, lead: lead)
  }

  // A single ambiguous frame can be checked in a reflected read. Never
  // use either body from that frame or return a rank or a trim.
  static func isolatedReplay(
    _ original: [PoseFrame], width: Int, height: Int, start: Double, stop: Double,
    reflected: () throws -> [PoseFrame]?
  ) throws -> [String: Double] {
    guard let index = original.firstIndex(where: { $0.people > 1 }) else { return [:] }
    guard stop - start >= 5,
      original[index].people == 2, index > 0, index + 1 < original.count,
      original[index - 1].people == 1, original[index + 1].people == 1,
      zip(original, original.dropFirst()).allSatisfy({ $1.t - $0.t <= 0.25 })
    else { return crowded }

    // Use the ranker's release finder and evidence requirements without the
    // model. It rejects any further ambiguous frame on either pass.
    func release(_ frames: [PoseFrame]) -> Double? {
      guard let preview = try? sendPreview(
        frames: frames, width: width, height: height, start: start, duration: stop - start,
        fps: 8, revision: VNDetectHumanBodyPoseRequestRevision1)
      else { return nil }
      return preview.features == nil ? nil : preview.anchor
    }

    let suspect = original[index].t
    var masked = original
    masked[index] = PoseFrame(t: suspect, people: 0, left: nil, right: nil, torso: nil)
    guard let anchor = release(masked) else { return crowded }
    // Keep the same five-second window as reviewEnding(), including a late release.
    let loop = max(0, min((anchor * 1000).rounded() - 3500, (stop * 1000).rounded(.down) - 5000))
    let clear = suspect * 1000 < loop - 250 || suspect * 1000 > loop + 5250
    let aspect = Double(width) / Double(height)
    guard loop >= start * 1000,
      clear || WideFinish.spansGap(masked, at: index, release: anchor, aspect: aspect)
    else { return crowded }

    try Task.checkCancellation()
    guard let other = try trackInterruption(sawPair: true, reflected), other.count == original.count, other[index].people == 1,
      zip(original, other).allSatisfy({ $0.t == $1.t }),
      let second = release(other), abs(second - anchor) <= 0.25,
      loop <= second * 1000, second * 1000 < loop + 5000,
      clear || WideFinish.spansGap(masked, at: index, release: second, aspect: aspect, reflection: other)
    else { return crowded }
    return ["reviewOnlyStartMs": loop]
  }

  // For a single-person ending, keep the original score and
  // replay time. A second view can prioritise a replay but cannot confirm a log.
  static func reviewPasses(
    matchReview: (SendPreview) -> WideFinish.Review = { _ in .none },
    matched: (SendPreview, SendPreview) -> Bool = { _, _ in false },
    pairedSupport: (SendPreview, SendPreview) -> Bool = { _, _ in false },
    framedSupport: (SendPreview, SendPreview) -> Bool = { _, _ in false },
    _ scan: (Bool) throws -> SendPreview?
  ) throws -> [String: Double] {
    // A nil required scan stopped on another body. A completed scan
    // without a release has no such evidence.
    guard let first = try scan(false) else { return crowded }
    guard let anchor = first.anchor else { return [:] }
    var result = ["anchorMs": (anchor * 1000).rounded()]
    result["rank"] = first.score
    let score = first.score ?? 0
    if (0..<0.5).contains(score) {
      let review = matchReview(first)
      guard review != .none else { return result }
      result["matchReview"] = 0
      guard review == .recheck, first.score != nil else { return result }
    } else if !(0.5..<0.8).contains(score) {
      return result
    }
    try Task.checkCancellation()
    do {
      guard let second = try scan(true) else { return crowded }
      if let other = second.anchor, abs(other - anchor) <= 0.25, let support = second.score {
        if score < 0.5 {
          // A high score in the reflection alone is insufficient here.
          if matched(first, second) { result["matchReview"] = 1 }
        } else if (0.8...1).contains(support) || pairedSupport(first, second) || matched(first, second) {
          result["mirrorSupport"] = 1
        } else if framedSupport(first, second) {
          // Prioritise unanswered videos only. Keep the reminder on logged sends.
          result["framedSupport"] = 1
        }
      }
    } catch is CancellationError {
      throw CancellationError()
    } catch PoseError.interruptedAfterPair {
      throw PoseError.interruptedAfterPair
    } catch PoseError.cooling(sawPair: true) {
      throw PoseError.cooling(sawPair: true)
    } catch where visionInterrupted(error) {
      // Retry later, keeping the first view's uncertainty until then.
      result["unavailable"] = 1
    } catch PoseError.cooling {
      result["unavailable"] = 1
      result["cooling"] = 1
    } catch {
      // A damaged second read can't erase the first view's requirement for a tap.
      try Task.checkCancellation()
    }
    return result
  }

  // Once two people appear, preserve that warning through retryable failures.
  // A permanent error ends this clip as crowded (nil) and lets the batch continue.
  private static func trackInterruption<T>(sawPair: Bool, _ read: () throws -> T?) throws -> T? {
    do {
      return try read()
    } catch is CancellationError {
      throw CancellationError()
    } catch PoseError.cooling where sawPair {
      throw PoseError.cooling(sawPair: true)
    } catch where sawPair && visionInterrupted(error) {
      throw PoseError.interruptedAfterPair
    } catch where sawPair {
      return nil
    }
  }

  // Optional work may yield without losing a finished review. An unfinished
  // ending, on the other hand, must stay in the retry queue at critical heat.
  static func canSample(
    _ heat: ProcessInfo.ThermalState, optionalScan: Bool, sawPair: Bool = false
  ) throws -> Bool {
    if optionalScan { return heat != .serious && heat != .critical }
    if heat == .critical { throw PoseError.cooling(sawPair: sawPair) }
    return true
  }

  static func visionInterrupted(_ error: Error) -> Bool {
    if case PoseError.needsApp = error { return true }
    let failure = error as NSError
    guard failure.domain == VNErrorDomain else { return false }
    switch VNErrorCode(rawValue: failure.code) {
    case .invalidImage, .invalidFormat: return false
    default: return true
    }
  }

  // A required pass returns nil only for a second person. An optional
  // trim pass can also stop for heat and never changes the ending result.
  static func sample(
    _ asset: AVAsset, track: AVAssetTrack, start: Double, stop: Double, fps: Double,
    orientation: CGImagePropertyOrientation, allowIsolatedPair: Bool = false, optionalScan: Bool = false,
    confirmGaps: Bool = false, inspectFrame: ((CVPixelBuffer, PoseFrame) -> Void)? = nil,
    visitTurn: ((CVPixelBuffer, PoseFrame) throws -> Void)? = nil
  ) throws -> [PoseFrame]? {
    try Task.checkCancellation()
    guard try canSample(ProcessInfo.processInfo.thermalState, optionalScan: optionalScan) else { return nil }
    let reader = try AVAssetReader(asset: asset)
    reader.timeRange = CMTimeRange(
      start: CMTime(seconds: start, preferredTimescale: 60000),
      end: CMTime(seconds: stop, preferredTimescale: 60000))
    let output = AVAssetReaderTrackOutput(
      track: track,
      outputSettings: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
      ])
    output.alwaysCopiesSampleData = false
    guard reader.canAdd(output) else { throw PoseError.unreadableVideo }
    reader.add(output)
    guard reader.startReading() else { throw PoseError.unreadableVideo }
    defer { if reader.status == .reading { reader.cancelReading() } }
    let request = VNDetectHumanBodyPoseRequest()
    request.revision = VNDetectHumanBodyPoseRequestRevision1
    // One processor for the whole video, chosen when its read started (`EndingScanner`).
    try PoseCompute.current.apply(to: request)
    var frames: [PoseFrame] = []
    var sawPair = false
    var lastSlot = -1.0
    var gap = ReachGap()
    while let sample = output.copyNextSampleBuffer() {
      try Task.checkCancellation()
      let time = sample.presentationTimeStamp.seconds
      guard time.isFinite, time >= start, time < stop else { continue }
      let slot = floor((time - start) * fps + 1e-8)
      let extra = slot == lastSlot && gap.due(at: time)
      guard slot > lastSlot || extra else { continue }
      if visitTurn != nil || frames.count.isMultiple(of: 16) {
        guard try canSample(ProcessInfo.processInfo.thermalState, optionalScan: optionalScan, sawPair: sawPair)
        else { return nil }
      }
      let observed: PoseFrame? = try trackInterruption(sawPair: sawPair) {
        guard let image = sample.imageBuffer else { throw PoseError.unreadableVideo }
        return try autoreleasepool {
          let pose = try observe(
            image, at: time, orientation: orientation, request: request, includeLegs: visitTurn != nil)
          if !extra { inspectFrame?(image, pose) }
          try visitTurn?(image, pose)
          return pose
        }
      }
      guard let frame = observed else { return nil }
      // A separate import pass uses even crowded frames as evidence the wall
      // is occupied. Give it only counts for those frames and retain no poses.
      if visitTurn != nil {
        lastSlot = slot
        continue
      }
      // Only the first ending pass may look beyond a single two-body frame.
      // Reflections and the earlier trim scan still stop on any extra person.
      if frame.people > 1 {
        guard allowIsolatedPair, !sawPair, frame.people == 2, frames.last?.people == 1 else { return nil }
        sawPair = true
      } else if frames.last?.people == 2 && frame.people != 1 {
        return nil
      }
      if extra {
        if gap.confirm(frame) { frames[frames.count - 1].confirmedReachTime = time }
        continue
      }
      if confirmGaps { gap.observe(frame, after: frames.last) }
      frames.append(frame)
      lastSlot = slot
    }
    guard reader.status == .completed else {
      if sawPair { return nil }
      throw PoseError.unreadableVideo
    }
    return frames
  }
}

/// Compare only the start of the existing 2 Hz pass. A missed body is not
/// evidence of an empty board. Count local movement as well as camera motion.
nonisolated struct OpeningMotion {
  private var reference: [UInt8]?
  private var finished = false
  private(set) var firstChange: Double?

  mutating func observe(_ image: CVPixelBuffer, frame: PoseFrame) {
    guard !finished else { return }
    // A missing comparison or a person already in view ends the search.
    finished = true
    guard let grid = Self.grid(image) else { return }
    if let reference {
      if Self.moved(from: reference, to: grid) {
        firstChange = frame.t
        self.reference = nil
        return
      }
    } else {
      guard frame.t < 0.25 else { return }
      reference = grid
    }
    finished = frame.people != 0
  }

  static func grid(_ image: CVPixelBuffer) -> [UInt8]? {
    guard CVPixelBufferGetPixelFormatType(image) == kCVPixelFormatType_32BGRA,
      CVPixelBufferLockBaseAddress(image, .readOnly) == kCVReturnSuccess else { return nil }
    defer { CVPixelBufferUnlockBaseAddress(image, .readOnly) }
    let width = CVPixelBufferGetWidth(image)
    let height = CVPixelBufferGetHeight(image)
    let stride = CVPixelBufferGetBytesPerRow(image)
    guard width >= 64, height >= 64, stride >= width * 4,
      let pixels = CVPixelBufferGetBaseAddress(image)?.assumingMemoryBound(to: UInt8.self)
    else { return nil }

    // Sample in encoded orientation. Rotating the whole grid doesn't change
    // which cells differ. Keep one 4 KiB reference, never the video buffer.
    var grid = [UInt8]()
    grid.reserveCapacity(4096)
    for row in 0..<64 {
      let offset = ((2 * row + 1) * height / 128) * stride
      for column in 0..<64 {
        let index = offset + 4 * ((2 * column + 1) * width / 128)
        let light = Int(pixels[index]) + 2 * Int(pixels[index + 1]) + Int(pixels[index + 2])
        grid.append(UInt8(light / 4))
      }
    }
    return grid
  }

  static func moved(from reference: [UInt8], to grid: [UInt8]) -> Bool {
    var changed = 0
    var tiles = [UInt8](repeating: 0, count: 256)
    for cell in grid.indices where abs(Int(grid[cell]) - Int(reference[cell])) > 22 {
      changed += 1
      let tile = (cell / 256) * 16 + (cell % 64) / 4
      tiles[tile] += 1
      if changed >= 25 || tiles[tile] >= 6 { return true }
    }
    return false
  }
}
