import CoreVideo
import Foundation
import ImageIO

// A high contrast strip at one end of a padded BGRA buffer distinguishes the
// eight display orientations without retaining a photograph.
private enum Strip { case top, bottom, left, right, blank, horizontal }

private func image(_ strip: Strip, width: Int = 257, height: Int = 257) -> CVPixelBuffer {
  var buffer: CVPixelBuffer?
  let status = CVPixelBufferCreate(
    kCFAllocatorDefault, width, height, kCVPixelFormatType_32BGRA, nil, &buffer)
  precondition(status == kCVReturnSuccess)
  let image = buffer!
  precondition(CVPixelBufferLockBaseAddress(image, []) == kCVReturnSuccess)
  defer { CVPixelBufferUnlockBaseAddress(image, []) }
  let bytes = CVPixelBufferGetBaseAddress(image)!.assumingMemoryBound(to: UInt8.self)
  let stride = CVPixelBufferGetBytesPerRow(image)
  for y in 0..<height {
    for x in 0..<width {
      let inside: Bool
      switch strip {
      case .top: inside = y < height / 3
      case .bottom: inside = y >= height - height / 3
      case .left: inside = x < width / 3
      case .right: inside = x >= width - width / 3
      case .horizontal: inside = y < height / 2
      case .blank: inside = false
      }
      let grey: UInt8 = !inside ? 0 : (strip == .horizontal ? 240 : UInt8((x * 79 + y * 93) % 255))
      let index = y * stride + 4 * x
      for channel in 0..<3 { bytes[index + channel] = grey }
      bytes[index + 3] = 255
    }
  }
  return image
}

enum FramedFinishTests {
  static func run() throws {
    try decisions()
    samples()
  }

  private static func samples() {
    let rotations: [(Strip, CGImagePropertyOrientation)] = [
      (.top, .up), (.top, .upMirrored), (.bottom, .down), (.bottom, .downMirrored),
      (.right, .left), (.left, .leftMirrored), (.left, .right), (.right, .rightMirrored),
    ]
    for (strip, orientation) in rotations {
      let bands = WallTexture.profile(image(strip), orientation: orientation)!
      precondition(bands.count == 24 && bands.prefix(7).allSatisfy { $0 > 0.5 })
      precondition(bands.suffix(15).allSatisfy { $0 == 0 })
    }
    let untextured = WallTexture.profile(image(.horizontal), orientation: .up)!
    precondition(untextured.allSatisfy { $0 == 0 })
    precondition(WallTexture.profile(image(.blank, width: 48), orientation: .up) == nil)
    let blank = WallTexture.profile(image(.blank), orientation: .left)!
    let wall = WallTexture.profile(image(.top), orientation: .up)!
    precondition(WallTexture.combine([blank, wall, blank]) == nil)
    precondition(WallTexture.combine([wall, wall]) == nil)
    let profile = WallTexture.combine([wall, blank, wall])!
    precondition(profile == WallTexture.combine([wall, wall, wall]))
    precondition(WallTexture.slots(duration: 19) == [0, 74, 148])
    precondition(WallTexture.slots(duration: 1.9).isEmpty)

    let model = FramedFinish.projection
    precondition(model.ranker(nil, window: .standard) == nil)
    precondition(model.ranker(profile, window: .late) == nil)
    precondition(model.ranker([1, 2], window: .standard) == nil)
    precondition(model.ranker([.nan] + profile.dropFirst(), window: .standard) == nil)
    let flat = Array(repeating: 1.0, count: 24)
    let adjusted = model.ranker(flat, window: .standard)!
    precondition(abs(adjusted.weights[0] - 15.815543906609932) < 1e-10)
    precondition(abs(adjusted.bias + 13.195987648072494) < 1e-10)
    precondition(adjusted.weights.dropFirst() == model.base.weights.dropFirst())
    let reversed = WallProjection(top: model.bottom, bottom: model.top, coefficient: 2, base: model.base)
    precondition(reversed.ranker(profile, window: .standard) == nil)
  }

  private static func decisions() throws {
    let adjusted = SendRanker(
      version: 3, names: SendRanker.columns,
      weights: [0, 2] + Array(repeating: 0, count: 13), bias: 0)
    func preview(_ score: Double = 0.65, evidence: Double = 1, anchor: Double = 1) -> SendPreview {
      SendPreview(anchor: anchor, reason: "ranked",
                  features: [0.8, evidence] + Array(repeating: 0, count: 13), score: score)
    }
    func frame(
      _ time: Double, left: Double = 0.45, right: Double? = 0.55, hip: Double = 0.55, people: Int = 1
    ) -> PoseFrame {
      PoseFrame(t: time, people: people, left: nil, right: nil, torso: [0.5, hip, 0.9],
                leftWrist: [left, 0.2, 0.9], rightWrist: right.map { [$0, 0.2, 0.9] })
    }
    let pair = [frame(0.75), frame(0.875)]
    func accepts(
      _ images: [PoseFrame], mirror: [PoseFrame]? = nil,
      first: SendPreview? = nil, second: SendPreview? = nil
    ) -> Bool {
      FramedFinish.supports(
        images, mirror ?? images, aspect: 1, first: first ?? preview(),
        second: second ?? preview(), model: adjusted)
    }
    precondition(accepts(pair))
    precondition(!accepts(pair, first: preview(0.8)))
    precondition(!accepts(pair, first: preview(0.499)))
    precondition(!accepts(pair, second: preview(0.8)))
    precondition(!accepts(pair, second: preview(anchor: 1.3)))
    precondition(!accepts(pair, mirror: [pair[0], frame(0.9)]))
    precondition(!accepts(pair, mirror: [pair[0], frame(0.875, people: 2)]))
    precondition(!accepts(pair, mirror: [pair[0], frame(0.875, right: nil)]))
    precondition(!accepts([frame(0.625), frame(0.875)]))
    precondition(!accepts([pair[0], pair[0]]))
    precondition(!accepts([frame(0.5), frame(0.625)]))
    precondition(accepts(pair, second: preview(0.4, evidence: 0)))
    precondition(accepts(pair, first: preview(0.5, evidence: 0)))
    precondition(!accepts(pair, second: preview(evidence: -0.1)))
    precondition(!accepts(pair, first: preview(evidence: 0), second: preview(evidence: 0)))
    precondition(!accepts(pair, first: preview(anchor: .nan)))
    precondition(!accepts(pair, mirror: [pair[0], frame(0.875, hip: 0.22)]))
    precondition(!accepts(pair, second: preview(evidence: .infinity)))
    precondition(!accepts(pair, second: SendPreview(anchor: 1, reason: "ranked", features: [], score: 0.6)))

    // Use the real fitted model. A repeated slot cannot stand in for a missing sample.
    var framing = FramedFinish(start: 1, duration: 2)
    let texture = image(.top)
    func supported() -> Bool {
      framing.supports(pair, pair, aspect: 1, first: preview(), second: preview())
    }
    for time in [1, 1.05, 1.75] {
      framing.observe(texture, time: time, orientation: .up)
    }
    precondition(!supported())
    framing.observe(texture, time: 2.5, orientation: .up)
    precondition(supported())

    var passes = 0
    let result = try AttemptEnding.reviewPasses(framedSupport: { first, second in
      framing.supports(pair, pair, aspect: 1, first: first, second: second)
    }) { reflected in
      passes += 1
      return preview(reflected ? 0.4 : 0.65)
    }
    precondition(passes == 2)
    precondition(result == ["anchorMs": 1000, "rank": 0.65, "framedSupport": 1])
    let matched = try AttemptEnding.reviewPasses(
      matched: { _, _ in true }, framedSupport: { _, _ in preconditionFailure() }
    ) { _ in preview() }
    precondition(matched == ["anchorMs": 1000, "rank": 0.65, "mirrorSupport": 1])
  }
}
