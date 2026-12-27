import AVFoundation
import Foundation

// What `composePair` asks for, and the sums behind it. No Expo: tests/PairPlanTests.swift
// checks these on macOS. src/pair.ts says what every number means.

/// A stretch of one video, in seconds. `at` is on the clock of the finished video, `from` and `to` on the source's own.
struct PairSegment {
    let at: Double
    let seconds: Double
    let from: Double
    let to: Double
}

struct PairKeyframe: Equatable {
    var at = 0.0
    var opacity = 1.0
    /// Shares of the canvas.
    var x = 0.0
    var y = 0.0
    var scale = 1.0
    /// Degrees clockwise.
    var turn = 0.0
}

/// Rects are shares from 0 to 1 with the top left as 0, 0.
struct PairSide {
    let sourceUri: String
    /// As in `VideoCutRequest`.
    var opened: AVURLAsset?
    /// Of the upright picture, before it is flipped.
    let crop: CGRect
    /// Of the canvas.
    let frame: CGRect
    let clip: CGRect
    var flipped = false
    let segments: [PairSegment]
    var keyframes: [PairKeyframe] = []

    /// Sums in JS leave an `at` a hair past the frame it was meant for.
    private static let hair = 1e-6

    /// Which moment of the source shows at `time` of the finished video.
    func sourceTime(at time: Double) -> Double {
        let segment = segments.last { $0.at <= time + Self.hair } ?? segments[0]
        return min(segment.to, segment.from + (time - segment.at))
    }

    /// Everything in a straight line from one keyframe to the next. `turn` is a plain number and doesn't wrap.
    func place(at time: Double) -> PairKeyframe {
        guard let first = keyframes.first else { return PairKeyframe() }
        // With two at one time, the later one in the list.
        guard let index = keyframes.lastIndex(where: { $0.at <= time }) else { return first }
        let before = keyframes[index]
        guard index + 1 < keyframes.count else { return before }
        let after = keyframes[index + 1]
        let share = (time - before.at) / (after.at - before.at)
        func between(_ value: KeyPath<PairKeyframe, Double>) -> Double {
            before[keyPath: value] + (after[keyPath: value] - before[keyPath: value]) * share
        }
        return PairKeyframe(at: time, opacity: between(\.opacity), x: between(\.x), y: between(\.y),
                            scale: between(\.scale), turn: between(\.turn))
    }

    /// From the stored picture, `natural` large, to shares of what is left of it: upright, cropped and flipped.
    /// Both from the top left.
    func toCrop(natural: CGSize, preferred: CGAffineTransform) -> CGAffineTransform {
        let upright = CGRect(origin: .zero, size: natural).applying(preferred)
        let cropped = preferred
            .concatenating(CGAffineTransform(translationX: -upright.minX, y: -upright.minY))
            .concatenating(CGAffineTransform(scaleX: 1 / upright.width, y: 1 / upright.height))
            .concatenating(CGAffineTransform(translationX: -crop.minX, y: -crop.minY))
            .concatenating(CGAffineTransform(scaleX: 1 / crop.width, y: 1 / crop.height))
        return flipped ? cropped.concatenating(CGAffineTransform(a: -1, b: 0, c: 0, d: 1, tx: 1, ty: 0)) : cropped
    }

    /// From shares of `frame` to pixels of the canvas, both from the top left. Around the middle: scale, turn, move.
    func toCanvas(_ canvas: CGSize, place: PairKeyframe) -> CGAffineTransform {
        CGAffineTransform(translationX: -0.5, y: -0.5)
            .concatenating(CGAffineTransform(
                scaleX: frame.width * canvas.width * place.scale, y: frame.height * canvas.height * place.scale
            ))
            // Clockwise, because y counts down here.
            .concatenating(CGAffineTransform(rotationAngle: place.turn * .pi / 180))
            .concatenating(CGAffineTransform(
                translationX: (frame.midX + place.x) * canvas.width, y: (frame.midY + place.y) * canvas.height
            ))
    }

    fileprivate func check() throws {
        guard [crop, frame, clip].allSatisfy({
            [$0.minX, $0.minY, $0.width, $0.height].allSatisfy(\.isFinite) && $0.width > 0 && $0.height > 0
        }) else { throw VideoCutError.frame("A video needs a place with a size") }
        let numbers: [KeyPath<PairKeyframe, Double>] = [\.at, \.opacity, \.x, \.y, \.scale, \.turn]
        guard keyframes.allSatisfy({ key in
            numbers.allSatisfy { key[keyPath: $0].isFinite } && key.scale > 0 && (0...1).contains(key.opacity)
        }), zip(keyframes, keyframes.dropFirst()).allSatisfy({ $0.at <= $1.at })
        else { throw VideoCutError.frame("A keyframe makes no sense") }
        guard !segments.isEmpty, segments.allSatisfy({
            [$0.at, $0.seconds, $0.from, $0.to].allSatisfy(\.isFinite) && $0.seconds > 0 && $0.from <= $0.to
        }), zip(segments, segments.dropFirst()).allSatisfy({ $0.at < $1.at && $0.to <= $1.from })
        else { throw VideoCutError.range("The parts of a video have to follow each other") }
    }
}

struct PairRequest {
    static let frameRate: Int32 = 30
    /// 180, and the 2 ms that src/pair.ts leaves for rounding.
    static let longest = 180.002
    static let mostLayers = 64
    private static let mostBitsPerSecond = 8_000_000.0
    /// The container and an encoder that overshoots a little fit in the rest.
    private static let shareForPicture = 0.92

    let size: CGSize
    let seconds: Double
    /// The second one lies on top.
    let sides: [PairSide]
    var layers: [VideoLayer] = []
    var maxBytes: Int?
    /// As in `VideoCutRequest`.
    let sourceRoots: [URL]
    let outputFolder: URL

    /// Frame n is at n / 30.
    var frameCount: Int { max(1, Int((seconds * Double(Self.frameRate)).rounded())) }

    var bitsPerSecond: Int {
        Int(min(Self.mostBitsPerSecond, maxBytes.map { Self.shareForPicture * 8 * Double($0) / seconds } ?? .infinity))
    }

    /// JS has checked all of it. This is for what would crash here.
    func check() throws {
        try VideoFrame(width: Int(size.width), height: Int(size.height), fills: true, focus: .zero).check()
        guard seconds.isFinite, seconds > 0, seconds <= Self.longest, maxBytes ?? 1 > 0 else {
            throw VideoCutError.range("The finished video cannot be \(seconds) seconds long")
        }
        guard layers.count <= Self.mostLayers else { throw VideoCutError.layer("There are \(layers.count) layers") }
        guard layers.allSatisfy({
            [$0.center.x, $0.center.y, $0.width, $0.rotationDegrees, $0.start, $0.end ?? 0].allSatisfy(\.isFinite) && $0.width > 0
        }) else { throw VideoCutError.layer("A layer makes no sense") }
        guard sides.count == 2 else { throw VideoCutError.source("It takes two videos") }
        try sides.forEach { try $0.check() }
    }
}
