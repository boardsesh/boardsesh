import CoreML
import Foundation
import Vision

/// True in the Info.plist when the app has the Background Inference entitlement (plugins/with-background-work.js).
private let inferenceInfoKey = "BoardseshBackgroundInference"

/// Which processor Vision reads poses on for one video. It is chosen once, when the read of that video starts, and
/// never changes during it: the CPU and the Neural Engine need not give the same pose for the same frame, and the
/// scan's numbers feed the send ranker (`AttemptEnding.model`), which was fitted on what Vision gives by itself.
///
/// - `automatic`: Vision decides, as it always did. The app is in front.
/// - `cpu`: the app is in the background without Background Inference, or below iOS 27. A continued processing task
///   may do Vision work on the CPU there. The GPU needs its own entitlement and the Neural Engine needs Background
///   Inference, so neither is left to chance.
/// - `neuralEngine`: the app is in the background on iOS 27 with Background Inference, which Apple asks for "for any
///   Neural Engine access while your app is in the background".
///
/// A read that started in front and is still going when the app leaves is stopped here (`ScanRead`), and says so, so
/// it is never finished on another processor. JavaScript reads it again from the start (`scan-away.ts`).
nonisolated enum PoseCompute: Equatable, Sendable {
  case automatic, cpu, neuralEngine

  /// What the bridge says about the device: numbers only, as every other field of a reading.
  var code: Double {
    switch self {
    case .automatic: return 0
    case .cpu: return 1
    case .neuralEngine: return 2
    }
  }

  /// The choice for the read this task is doing. `EndingScanner` sets it around each video.
  @TaskLocal static var current: PoseCompute = .automatic

  /// A device Vision offers for a stage, without the device itself, so the choice is tested without a phone.
  enum Kind: Equatable { case cpu, gpu, neuralEngine, other }

  static func choose(isBackground: Bool, inferenceAllowed: Bool, hasInference: Bool) -> PoseCompute {
    guard isBackground else { return .automatic }
    return inferenceAllowed && hasInference ? .neuralEngine : .cpu
  }

  /// The one this app may use now. Off the main thread: `isBackground` is read by the caller.
  static func choose(isBackground: Bool) -> PoseCompute {
    let allowed = Bundle.main.object(forInfoDictionaryKey: inferenceInfoKey) as? Bool == true
    if #available(iOS 27.0, *) {
      return choose(isBackground: isBackground, inferenceAllowed: allowed, hasInference: true)
    }
    return choose(isBackground: isBackground, inferenceAllowed: allowed, hasInference: false)
  }

  /// Which of a stage's devices to use, by its place in `kinds`. Nil leaves the stage to Vision: always for
  /// `automatic`. The Neural Engine falls back to the CPU for a stage that has none, never to the GPU.
  static func pick(_ wanted: PoseCompute, from kinds: [Kind]) -> Int? {
    switch wanted {
    case .automatic: return nil
    case .cpu: return kinds.firstIndex(of: .cpu)
    case .neuralEngine: return kinds.firstIndex(of: .neuralEngine) ?? kinds.firstIndex(of: .cpu)
    }
  }

  /// Every stage of the request gets a device of the chosen kind. A stage that offers none of them can't run with
  /// the app in the background, so the read stops as a Vision interruption and waits for the app, as it always did.
  func apply(to request: VNRequest) throws {
    guard self != .automatic else { return }
    guard #available(iOS 17.0, *) else {
      // Below iOS 17 there is no choice of device, and no continued processing task either.
      throw PoseError.needsApp
    }
    let stages = try request.supportedComputeStageDevices
    guard !stages.isEmpty else { throw PoseError.needsApp }
    for (stage, devices) in stages {
      guard let index = Self.pick(self, from: devices.map(Self.kind)) else { throw PoseError.needsApp }
      request.setComputeDevice(devices[index], for: stage)
    }
  }

  @available(iOS 17.0, *)
  private static func kind(_ device: MLComputeDevice) -> Kind {
    switch device {
    case .cpu: return .cpu
    case .gpu: return .gpu
    case .neuralEngine: return .neuralEngine
    @unknown default: return .other
    }
  }
}

/// What the scanner knows about the read in progress. Apart from it, so it is tested without a phone. Every call comes
/// on the main thread (`EndingScanner`), where the app's state changes too, so a read can't start in front after the
/// app went to the background.
nonisolated struct ScanRead: Equatable {
  private(set) var device: PoseCompute?
  private(set) var movedAway = false

  mutating func start(on device: PoseCompute) {
    self.device = device
    movedAway = false
  }

  /// The app went to the background. True when this read must stop: Vision chose its processor with the app in
  /// front, and the rest of the video would be read on another one. A read that started behind goes on.
  mutating func enteredBackground() -> Bool {
    guard device == .automatic, !movedAway else { return false }
    movedAway = true
    return true
  }

  /// The reading as the bridge returns it. `finished` is a read that came to its end, also when the app moved just
  /// after: it was read on one processor and stands. One that was stopped because the app moved says only that:
  /// nothing it saw before is kept, so no result mixes two processors.
  func annotate(_ reading: [String: Double], finished: Bool) -> [String: Double] {
    if movedAway, !finished, let device { return ["unavailable": 1, "movedAway": 1, "device": device.code] }
    guard let device else { return reading }
    var annotated = reading
    annotated["device"] = device.code
    return annotated
  }
}
