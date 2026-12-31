import Foundation
import CoreGraphics
import Vision

enum FrameWords {
  static func lines(_ image: CGImage) throws -> [String] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    request.minimumTextHeight = 0.01
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    return (request.results ?? []).prefix(32).compactMap { observation in
      guard let candidate = observation.topCandidates(1).first else { return nil }
      return String(candidate.string.prefix(160))
    }
  }
}
