import AVFoundation
import CoreGraphics

// Runs from VideoCutterTests.swift. The sums of `composePair`, without a video.

let whole = CGRect(x: 0, y: 0, width: 1, height: 1)

func pairSide(
    _ source: URL? = nil, crop: CGRect = whole, frame: CGRect = whole, clip: CGRect = whole, flipped: Bool = false,
    segments: [PairSegment], keyframes: [PairKeyframe] = []
) -> PairSide {
    PairSide(sourceUri: source?.absoluteString ?? "", crop: crop, frame: frame, clip: clip, flipped: flipped,
             segments: segments, keyframes: keyframes)
}

func pairRequest(
    _ sides: [PairSide], seconds: Double, size: CGSize = CGSize(width: 360, height: 640), layers: [VideoLayer] = [],
    maxBytes: Int? = nil, in folder: URL = URL(fileURLWithPath: "/")
) -> PairRequest {
    PairRequest(size: size, seconds: seconds, sides: sides, layers: layers, maxBytes: maxBytes,
                sourceRoots: [folder], outputFolder: folder.appendingPathComponent("video-cut"))
}

func testPairPlan() async {
    func near(_ got: Double, _ want: Double, _ what: String, line: UInt = #line) {
        expect(abs(got - want) < 1e-9, "\(what) is \(got), not \(want)", line: line)
    }
    func near(_ got: CGPoint, _ want: CGPoint, _ what: String, line: UInt = #line) {
        expect(abs(got.x - want.x) < 1e-6 && abs(got.y - want.y) < 1e-6, "\(what) is \(got), not \(want)", line: line)
    }

    let still = [PairSegment(at: 0, seconds: 180, from: 0, to: 0)]
    for (seconds, frames) in [(0.001, 1), (1, 30), (1.016, 30), (1.017, 31), (180, 5400)] {
        let got = pairRequest([], seconds: seconds).frameCount
        expect(got == frames, "\(seconds) seconds have \(got) frames, not \(frames)")
    }
    for (seconds, limit, bits) in [
        (10, nil, 8_000_000), (30, 45_000_000, 8_000_000), (60, 45_000_000, 5_520_000), (180, 45_000_000, 1_840_000),
    ] as [(Double, Int?, Int)] {
        let got = pairRequest([], seconds: seconds, maxBytes: limit).bitsPerSecond
        expect(got == bits, "\(seconds) seconds in \(limit ?? 0) bytes get \(got) bits a second, not \(bits)")
    }

    // Waits at 2, plays to 3.5, waits there, and plays the rest from a little further on.
    let steps = pairSide(segments: [
        PairSegment(at: 0, seconds: 1, from: 2, to: 2), PairSegment(at: 1, seconds: 1.5, from: 2, to: 3.5),
        PairSegment(at: 2.5, seconds: 1, from: 3.54, to: 3.54), PairSegment(at: 3.5, seconds: 1, from: 3.54, to: 4.54),
    ])
    for (time, want) in [(0, 2), (0.99, 2), (1, 2), (1.5, 2.5), (2.4, 3.4), (2.5, 3.54), (3.4, 3.54), (3.5, 3.54),
                         (4, 4.04), (4.5, 4.54), (9, 4.54)] {
        near(steps.sourceTime(at: time), want, "the source time at \(time)")
    }

    let jump = pairSide(segments: [
        PairSegment(at: 0, seconds: 0.5, from: 0, to: 0.5), PairSegment(at: 0.5000000001, seconds: 0.5, from: 3, to: 3.5),
    ])
    expect(jump.sourceTime(at: 0.5) > 2.99, "a jump a hair late still shows \(jump.sourceTime(at: 0.5))")
    near(jump.sourceTime(at: 14.0 / 30), 14.0 / 30, "the frame before the jump")

    expect(steps.place(at: 1) == PairKeyframe(), "no keyframes move it to \(steps.place(at: 1))")
    let moving = pairSide(segments: still, keyframes: [
        PairKeyframe(at: 1, opacity: 0, x: 0, y: 0.2, scale: 1, turn: 350),
        PairKeyframe(at: 3, opacity: 1, x: 0.4, y: 0, scale: 2, turn: 10),
        PairKeyframe(at: 3, opacity: 0.5, x: -1, y: 0, scale: 3, turn: 0),
    ])
    expect(moving.place(at: 0) == moving.keyframes[0], "before the first keyframe it is not at that one")
    let half = moving.place(at: 2)
    near(half.opacity, 0.5, "opacity"); near(half.x, 0.2, "x"); near(half.y, 0.1, "y")
    near(half.scale, 1.5, "scale"); near(half.turn, 180, "turn")
    for time in [3, 50.0] { expect(moving.place(at: time) == moving.keyframes[2], "at \(time): \(moving.place(at: time))") }

    // Stored sideways, 640 x 360, and shown a quarter turn clockwise. What is top left on screen is stored bottom left.
    let turned = CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: 360, ty: 0)
    let natural = CGSize(width: 640, height: 360)
    let plain = pairSide(segments: still)
    near(CGPoint(x: 0, y: 360).applying(plain.toCrop(natural: natural, preferred: turned)), .zero, "the top left")
    // The lower right quarter of it, mirrored: its right edge is on the left.
    let quarter = pairSide(crop: CGRect(x: 0.5, y: 0.5, width: 0.5, height: 0.5), flipped: true, segments: still)
    near(CGPoint(x: 320, y: 0).applying(quarter.toCrop(natural: natural, preferred: turned)), .zero, "the flipped quarter")
    // Mirrored by its container, which may leave it anywhere.
    let mirrored = CGAffineTransform(a: -1, b: 0, c: 0, d: 1, tx: 12_345, ty: -7)
    near(CGPoint(x: 640, y: 0).applying(plain.toCrop(natural: natural, preferred: mirrored)), .zero, "the mirrored one")

    let canvas = CGSize(width: 100, height: 200)
    let placed = pairSide(frame: CGRect(x: 0.2, y: 0.1, width: 0.4, height: 0.2), segments: still)
    let rest = placed.toCanvas(canvas, place: PairKeyframe())
    near(CGPoint.zero.applying(rest), CGPoint(x: 20, y: 20), "the top left of the frame")
    near(CGPoint(x: 1, y: 1).applying(rest), CGPoint(x: 60, y: 60), "its bottom right")
    // Around the middle at 40, 40: twice as large, a quarter turn clockwise, then 10 right and 20 up.
    let put = placed.toCanvas(canvas, place: PairKeyframe(x: 0.1, y: -0.1, scale: 2, turn: 90))
    near(CGPoint(x: 0.5, y: 0.5).applying(put), CGPoint(x: 50, y: 20), "the middle")
    near(CGPoint(x: 1, y: 0.5).applying(put), CGPoint(x: 50, y: 60), "the right edge, now at the bottom")

    func refused(_ side: PairSide, seconds: Double = 1, size: CGSize = canvas, layers: Int = 0) async -> String {
        let layer = VideoLayer(imageUri: "", center: .zero, width: 1, rotationDegrees: 0, start: 0, end: nil)
        return await code {
            try pairRequest([side, plain], seconds: seconds, size: size, layers: Array(repeating: layer, count: layers)).check()
        }
    }
    for (got, want) in [
        (await refused(plain), "none"),
        (await refused(plain, layers: 64), "none"),
        (await refused(plain, layers: 65), "ERR_LAYER"),
        (await refused(plain, seconds: .nan), "ERR_RANGE"),
        (await refused(plain, seconds: 0), "ERR_RANGE"),
        (await refused(plain, seconds: 180.002), "none"),
        (await refused(plain, seconds: 180.01), "ERR_RANGE"),
        (await refused(plain, size: CGSize(width: 101, height: 200)), "ERR_FRAME"),
        (await refused(pairSide(segments: [])), "ERR_RANGE"),
        (await refused(pairSide(segments: [PairSegment(at: 0, seconds: 1, from: 2, to: 1)])), "ERR_RANGE"),
        (await refused(pairSide(crop: .zero, segments: still)), "ERR_FRAME"),
        (await refused(pairSide(segments: still, keyframes: [PairKeyframe(scale: 0)])), "ERR_FRAME"),
    ] { expect(got == want, "a request gave \(got), not \(want)") }
}
