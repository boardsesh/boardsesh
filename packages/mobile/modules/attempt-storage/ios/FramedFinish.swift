import CoreVideo
import Foundation
import ImageIO

/// A second opinion for an uncertain finish. Measure contrast in three frames during
/// the ordinary pass, without retaining images or requesting any extra poses.
nonisolated struct FramedFinish {
  private let start: Double
  private let slots: [Int]
  private var profiles: [[Double]] = []

  init(start: Double, duration: Double) {
    self.start = start
    slots = WallTexture.slots(duration: duration)
  }

  mutating func observe(_ image: CVPixelBuffer, time: Double, orientation: CGImagePropertyOrientation) {
    guard profiles.count < slots.count,
      floor((time - start) * 8 + 1e-8) == Double(slots[profiles.count]),
      let strip = WallTexture.profile(image, orientation: orientation) else { return }
    profiles.append(strip)
  }

  func supports(
    _ frames: [PoseFrame], _ mirrored: [PoseFrame], aspect: Double,
    first: SendPreview, second: SendPreview
  ) -> Bool {
    guard let model = Self.projection.ranker(WallTexture.combine(profiles), window: .standard)
    else { return false }
    return Self.supports(frames, mirrored, aspect: aspect, first: first, second: second, model: model)
  }

  static func supports(
    _ frames: [PoseFrame], _ mirrored: [PoseFrame], aspect: Double,
    first: SendPreview, second: SendPreview, model: SendRanker
  ) -> Bool {
    guard let a = first.anchor, let b = second.anchor, a.isFinite, b.isFinite,
      abs(a - b) <= 0.25, aspect.isFinite, aspect > 0,
      let score = first.score, let other = second.score,
      (0.5..<0.8).contains(score), (0..<0.8).contains(other),
      let direct = first.features, let reverse = second.features,
      let left = try? model.rank(direct), let right = try? model.rank(reverse),
      (0...1).contains(direct[0]), (0...1).contains(reverse[0]),
      min(left, right) >= 0.5, max(left, right) >= 0.8,
      frames.count == mirrored.count,
      zip(frames, mirrored).allSatisfy({
        $0.t.isFinite && $0.t == $1.t && $0.people <= 1 && $1.people <= 1
      }),
      zip(frames, frames.dropFirst()).allSatisfy({ $0.t < $1.t }),
      let high = WideFinish.Hands.recentHigh(frames, release: a, high: 1 - direct[0]),
      let flipped = WideFinish.Hands.recentHigh(mirrored, release: b, high: 1 - reverse[0])
    else { return false }

    return LateReach.highPair(
      frames, mirrored, aspect: aspect, a: a, b: b, high: high, mirrored: flipped)
  }

  // boardsesh-science/native/framed-finish.json. Two grid endpoints and a
  // height adjustment for the original 2.5-second reach window.
  static let projection = WallProjection(
    top: .init(
      weights: [
        0.022009148335433847, 0.022034107513128856, -0.007564402033803836,
        -0.0225112438289399, -0.035750671682801494, -0.03896309090298331,
        -0.033961417902833475, -0.02682412393349524, -0.015280894114039637,
        0.0052990813523155645, 0.007563003673876221, 0.014851344855588247,
        0.015654065452817282, 0.01502021810574649, 0.0034205917399383954,
        0.010786388949989244, 0.010485319061067606, 0.0017312488562372234,
        0.022815486970183717, 0.013631295043134036, 0.008411903105466334,
        0.010548766584136803, -0.0015172101851956578, -0.007385327756132271,
      ],
      bias: 0.22757904686578076),
    bottom: .init(
      weights: [
        -0.02366546497505305, -0.02445031214463908, -0.0258558912271613,
        0.0001459058578656971, 0.017405387355219612, 0.001094310377194959,
        0.0025912387787168415, 0.004063369995211378, -0.0005556184728752395,
        0.003353191581144153, 0.0033626690653295456, 0.00983606580895734,
        0.0020341111097910976, -0.01327711484829107, 0.010116146725042024,
        0.010686091743358038, 0.009294915085904087, 0.01732580612813763,
        0.01696163958870226, 0.014476610883379096, -0.011712987216912038,
        -0.015163888841749337, -0.010254412973171628, -0.007533714906860531,
      ],
      bias: 0.6957238168414723),
    coefficient: 7.728007732915766,
    base: SendRanker(
      version: 3, names: SendRanker.columns,
      weights: [
        6.885463090198129, 5.4636438380863765, 3.1563987560218507,
        6.7849259557600075, -12.609032477092992, -10.068707375629716,
        -5.175407761986859, 3.646160328756301, -5.807143642599394,
        -4.9826209324372535, -0.3439293997597874, 1.211538597171266,
        -7.943665730971183, 0.9473243959040566, 0.4863383855893745,
      ],
      bias: -7.965379016176458))
}

/// Coarse changes in brightness across a wall. Discard all pixels before
/// releasing the sample. Rows run from the top of the displayed image.
nonisolated enum WallTexture {
  static let rows = 24
  private static let columns = 12
  private static let side = 8

  static func slots(duration: Double) -> [Int] {
    guard (2...19.001).contains(duration) else { return [] }
    let last = Int(floor((duration - 0.5) * 8))
    return [0, last / 2, last]
  }

  static func profile(_ image: CVPixelBuffer, orientation: CGImagePropertyOrientation) -> [Double]? {
    guard CVPixelBufferGetPixelFormatType(image) == kCVPixelFormatType_32BGRA,
      CVPixelBufferLockBaseAddress(image, .readOnly) == kCVReturnSuccess
    else { return nil }
    defer { CVPixelBufferUnlockBaseAddress(image, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(image) else { return nil }
    let width = CVPixelBufferGetWidth(image)
    let height = CVPixelBufferGetHeight(image)
    let stride = CVPixelBufferGetBytesPerRow(image)
    // Byte strides in the two displayed directions. Mirroring must never invert
    // which end of the vertical profile contains the mat.
    let origin: Int, dx: Int, dy: Int, w: Int, h: Int
    let right = 4 * (width - 1)
    let bottom = stride * (height - 1)
    switch orientation {
    case .up: (origin, dx, dy, w, h) = (0, 4, stride, width, height)
    case .upMirrored: (origin, dx, dy, w, h) = (right, -4, stride, width, height)
    case .down: (origin, dx, dy, w, h) = (right + bottom, -4, -stride, width, height)
    case .downMirrored: (origin, dx, dy, w, h) = (bottom, 4, -stride, width, height)
    case .left: (origin, dx, dy, w, h) = (right, stride, -4, height, width)
    case .leftMirrored: (origin, dx, dy, w, h) = (0, stride, 4, height, width)
    case .right: (origin, dx, dy, w, h) = (bottom, -stride, 4, height, width)
    case .rightMirrored: (origin, dx, dy, w, h) = (right + bottom, -stride, -4, height, width)
    @unknown default: return nil
    }
    let span = min(w * 3 / 4, h * 3 / 4)
    guard span >= columns * side, h >= rows * side else { return nil }
    let pixels = base.assumingMemoryBound(to: UInt8.self)
    var profile = [Double]()
    var tile = [Int](repeating: 0, count: side * side)
    for row in 0..<rows {
      var contrasts = [Int]()
      for column in 0..<columns {
        var horizontal = 0
        var vertical = 0
        for j in 0..<side {
          let y = (2 * (row * side + j) + 1) * h / (2 * rows * side)
          let start = origin + y * dy
          for i in 0..<side {
            let x = (w - span) / 2 + (2 * (column * side + i) + 1) * span / (2 * columns * side)
            let offset = start + x * dx
            let grey = (Int(pixels[offset]) + 2 * Int(pixels[offset + 1]) + Int(pixels[offset + 2])) / 4
            let index = j * side + i
            tile[index] = grey
            if i > 0 { horizontal += min(48, abs(grey - tile[index - 1])) }
            if j > 0 { vertical += min(48, abs(grey - tile[index - side])) }
          }
        }
        // Single edges (a mat seam, a corner) tend to have just one direction.
        contrasts.append(min(horizontal, vertical))
      }
      contrasts.sort()
      let trimmed = contrasts[2..<10].reduce(0, +)
      profile.append(Double(trimmed) / Double(8 * side * (side - 1) * 48))
    }
    return profile
  }

  static func combine(_ profiles: [[Double]]) -> [Double]? {
    guard profiles.count == 3, profiles.allSatisfy({ $0.count == rows }) else { return nil }
    let pooled = (0..<rows).map { row in profiles.map { $0[row] }.sorted()[1] }
    let reference = pooled.sorted()[rows * 3 / 4]
    guard reference >= 0.04 else { return nil }
    return pooled.map { min(2, $0 / reference) }
  }
}

/// Estimate the top and bottom grid rows from a profile, then reduce the
/// extra height term to a standard 15-column ranker for this movie.
nonisolated struct WallProjection: Sendable {
  struct Endpoint: Sendable {
    let weights: [Double]
    let bias: Double

    func position(_ profile: [Double]) -> Double? {
      guard profile.count == WallTexture.rows, weights.count == profile.count,
        profile.allSatisfy({ (0...2).contains($0) })
      else { return nil }
      let result = zip(profile, weights).reduce(bias) { $0 + $1.0 * $1.1 }
      return result.isFinite ? result : nil
    }
  }

  let top: Endpoint
  let bottom: Endpoint
  let coefficient: Double
  let base: SendRanker

  func ranker(_ profile: [Double]?, window: ReachWindow) -> SendRanker? {
    guard let profile, let first = top.position(profile), let last = bottom.position(profile),
      (0.2...2).contains(last - first), base.version == 3, base.names == SendRanker.columns,
      (base.lookback ?? ReachWindow.standard.rawValue) == window.rawValue,
      base.weights.count == base.names.count
    else { return nil }
    let span = last - first
    var slopes = base.weights
    slopes[0] += coefficient * (1 / span - 1)
    let offset = base.bias + coefficient * (last - 1) / span
    guard slopes.allSatisfy(\.isFinite), offset.isFinite else { return nil }
    return SendRanker(
      version: base.version, names: base.names, weights: slopes,
      bias: offset, lookback: base.lookback)
  }
}
