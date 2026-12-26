import AVFoundation
import Vision

// Wrist fallback for private review, using model version 3 from boardsesh-science, native/send-ranker.json.
// Never bridge images, poses, file paths or account details to the UI.
nonisolated enum PoseError: Error {
  case invalidInput, unsupportedTransform, unreadableVideo
}

nonisolated struct PoseFrame {
  let t: Double
  let people: Int
  let left: [Double]?
  let right: [Double]?
  let torso: [Double]?
  var leftWrist: [Double]?
  var rightWrist: [Double]?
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
  orientation: CGImagePropertyOrientation, request: VNDetectHumanBodyPoseRequest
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
    rightWrist: rightWrist
  )
}

nonisolated enum AttemptEnding {
  private static let model = SendRanker(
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
    guard UUID(uuidString: id) != nil else { throw AttemptFailure.permission }
    let url = files.directory.appendingPathComponent(id + ".mp4")
    let metadata = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
    guard metadata.isRegularFile == true, metadata.isSymbolicLink != true else {
      throw AttemptFailure.permission
    }
    try Task.checkCancellation()
    return try await read(url)
  }

  // Run on the scanner's detached task. Use the reader available on iOS 16.4.
  private static func read(_ url: URL) async throws -> [String: Double] {
    let asset = AVURLAsset(url: url)
    guard let track = try await asset.loadTracks(withMediaType: .video).first else {
      throw PoseError.unreadableVideo
    }
    let stop = try await asset.load(.duration).seconds
    guard stop.isFinite, stop > 0 else { throw PoseError.invalidInput }
    let start = max(0, stop - 19)
    let (size, transform) = try await track.load(.naturalSize, .preferredTransform)
    let upright = size.applying(transform)
    var ending: [PoseFrame] = []
    let result = try reviewPasses { reflected in
      guard let frames = try sample(asset, track: track, start: start, stop: stop, fps: 8,
                                    orientation: displayOrientation(transform, reflected: reflected))
      else { return nil }
      if !reflected { ending = frames }
      return try sendPreview(
        frames: frames, width: Int(abs(upright.width)), height: Int(abs(upright.height)),
        start: start, duration: stop - start, fps: 8, revision: VNDetectHumanBodyPoseRequestRevision1, model: model)
    }
    // Reuse the original ending. A second look never supplies a joint or a boundary.
    return try AttemptTrim.suggest(result, ending: ending, duration: stop) {
      try sample(asset, track: track, start: 0, stop: start, fps: 2,
                 orientation: displayOrientation(transform))
    }
  }

  // Only an uncertain ending gets a second read. Keep the original score and
  // replay time. A second view can prioritise a replay but cannot confirm a log.
  static func reviewPasses(_ scan: (Bool) throws -> SendPreview?) throws -> [String: Double] {
    guard let first = try scan(false), let anchor = first.anchor else { return [:] }
    var result = ["anchorMs": (anchor * 1000).rounded()]
    guard let score = first.score else { return result }
    result["rank"] = score
    guard (0.5..<0.8).contains(score) else { return result }
    try Task.checkCancellation()
    do {
      guard let second = try scan(true) else { return [:] }
      if let other = second.anchor, abs(other - anchor) <= 0.25,
        let support = second.score, (0.8...1).contains(support)
      {
        result["mirrorSupport"] = 1
      }
    } catch where visionInterrupted(error) {
      // Retry later, keeping the first view's uncertainty until then.
      result["unavailable"] = 1
    }
    return result
  }

  static func visionInterrupted(_ error: Error) -> Bool {
    let failure = error as NSError
    guard failure.domain == VNErrorDomain else { return false }
    switch VNErrorCode(rawValue: failure.code) {
    case .invalidImage, .invalidFormat: return false
    default: return true
    }
  }

  // nil means a second person appeared. Never combine observations across views.
  private static func sample(
    _ asset: AVAsset, track: AVAssetTrack, start: Double, stop: Double, fps: Double,
    orientation: CGImagePropertyOrientation
  ) throws -> [PoseFrame]? {
    try Task.checkCancellation()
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
    var frames: [PoseFrame] = []
    var lastSlot = -1.0
    while let sample = output.copyNextSampleBuffer() {
      try Task.checkCancellation()
      let time = sample.presentationTimeStamp.seconds
      guard time.isFinite, time >= start, time < stop else { continue }
      let slot = floor((time - start) * fps + 1e-8)
      guard slot > lastSlot else { continue }
      guard let image = sample.imageBuffer else { throw PoseError.unreadableVideo }
      let frame = try autoreleasepool {
        try observe(image, at: time, orientation: orientation, request: request)
      }
      // A bystander makes the whole selection ambiguous. Stop decoding immediately.
      if frame.people > 1 { return nil }
      frames.append(frame)
      lastSlot = slot
    }
    guard reader.status == .completed else { throw PoseError.unreadableVideo }
    return frames
  }
}
