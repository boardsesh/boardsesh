import AVFoundation
import Vision

// Source and model version 2 from boardsesh-science a2b7017.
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
}

// A pixel buffer is encoded sideways in many portrait movies. Reject arbitrary
// affine edits: their relation to the board reference frame is not known.
private nonisolated func displayOrientation(_ transform: CGAffineTransform) throws
  -> CGImagePropertyOrientation
{
  let matrix = [transform.a, transform.b, transform.c, transform.d]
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
  return PoseFrame(
    t: time, people: 1,
    left: palm(point(person, .leftWrist), point(person, .leftElbow)),
    right: palm(point(person, .rightWrist), point(person, .rightElbow)),
    torso: point(person, .root)
  )
}

nonisolated enum AttemptEnding {
  private static let model = SendRanker(
    version: 2,
    names: [
      "highHand", "overhead", "levelGap", "handSeparation", "fallDistance", "rise", "pairedAtTop",
      "gapAtRelease", "steadyAtRelease", "closeAtRelease", "settledAtRelease", "levelAtRelease",
      "overheadAtRelease", "handDrift",
    ],
    weights: [
      6.770749405090298, 2.5721316836488266, -4.964287069117574, -9.79470470018344,
      2.571088637069171, 5.5751389440073185, -10.419829908740436, -4.568205512816879,
      0.6006484635793857, 0.5610279008018291, -7.1238457124856245, 0.1865948153697394,
      4.453557010339, 0.7583217822616017,
    ], bias: -7.030169256833546)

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
    let orientation = try displayOrientation(transform)
    let upright = size.applying(transform)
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
      let slot = floor((time - start) * 8 + 1e-8)
      guard slot > lastSlot else { continue }
      guard let image = sample.imageBuffer else { throw PoseError.unreadableVideo }
      let frame = try autoreleasepool {
        try observe(image, at: time, orientation: orientation, request: request)
      }
      // A bystander makes the whole selection ambiguous. Stop decoding immediately.
      if frame.people > 1 { return [:] }
      frames.append(frame)
      lastSlot = slot
    }
    guard reader.status == .completed else { throw PoseError.unreadableVideo }
    let preview = try sendPreview(
      frames: frames, width: Int(abs(upright.width)), height: Int(abs(upright.height)),
      start: start, duration: stop - start, fps: 8, revision: request.revision, model: model)
    guard let anchor = preview.anchor else { return [:] }
    var result = ["anchorMs": (anchor * 1000).rounded()]
    if let score = preview.score { result["rank"] = score }
    return result
  }
}
