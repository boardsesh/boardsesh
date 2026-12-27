import AVFoundation
import VideoToolbox
import Foundation

// Runs from VideoCutterTests.swift. Two clips of 2 seconds and 640 x 360 become one, which is read back frame by frame.
// Never make them longer or larger: a long hardware encode has taken a Mac down before.

private let clipLength = 60
private let red = Colour(red: 220, green: 40, blue: 40), green = Colour(red: 40, green: 200, blue: 60)
private let blue = Colour(red: 40, green: 60, blue: 220)

/// The two greys that say which frame it is: one for the eights and one for what is left. Far apart, so one frame off shows.
private func grey(_ frame: Int) -> Colour { step(frame / 8) }
private func step(_ number: Int) -> Colour {
    let level = Double(20 + 30 * number)
    return Colour(red: level, green: level, blue: level)
}

/// Grey by its number, the second grey in the middle of the top quarter, with red stored in the top left, green in the top right and blue in the bottom left corner.
/// A frame left out of `frames` keeps the one before it on screen, or delays the start of the picture.
private func makePairClip(
    in folder: URL, frames: [Int] = Array(0..<clipLength), transform: CGAffineTransform = .identity, isHDR: Bool = false,
    shown: CGRect? = nil, rate: Int32 = 30, pixelAspect: (Int, Int)? = nil
) async throws -> URL {
    let size = CGSize(width: 640, height: 360)
    let url = folder.appendingPathComponent("\(UUID().uuidString).mp4")
    let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
    writer.shouldOptimizeForNetworkUse = true
    var settings: [String: Any] = [
        AVVideoCodecKey: isHDR ? AVVideoCodecType.hevc : .h264, AVVideoWidthKey: size.width, AVVideoHeightKey: size.height,
        AVVideoColorPropertiesKey: isHDR ? [
            AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_2020,
            AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_2100_HLG,
            AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_2020,
        ] : VideoCutJob.standardColour,
    ]
    if isHDR { settings[AVVideoCompressionPropertiesKey] = [AVVideoProfileLevelKey: kVTProfileLevel_HEVC_Main10_AutoLevel] }
    if let shown {
        settings[AVVideoCleanApertureKey] = [
            AVVideoCleanApertureWidthKey: shown.width, AVVideoCleanApertureHeightKey: shown.height,
            AVVideoCleanApertureHorizontalOffsetKey: shown.midX - size.width / 2,
            AVVideoCleanApertureVerticalOffsetKey: shown.midY - size.height / 2,
        ]
    }
    if let pixelAspect {
        settings[AVVideoPixelAspectRatioKey] = [
            AVVideoPixelAspectRatioHorizontalSpacingKey: pixelAspect.0, AVVideoPixelAspectRatioVerticalSpacingKey: pixelAspect.1,
        ]
    }
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
    input.transform = transform
    let pixels = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
        kCVPixelBufferPixelFormatTypeKey as String: isHDR
            ? kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange : kCVPixelFormatType_32BGRA,
        kCVPixelBufferWidthKey as String: size.width, kCVPixelBufferHeightKey as String: size.height,
    ])
    writer.add(input)
    expect(writer.startWriting(), "the clip did not start: \(String(describing: writer.error))")
    writer.startSession(atSourceTime: .zero)
    for frame in frames {
        while !input.isReadyForMoreMediaData {
            expect(writer.status == .writing, "the clip stopped: \(String(describing: writer.error))")
            try await Task.sleep(nanoseconds: 1_000_000)
        }
        var buffer: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, pixels.pixelBufferPool!, &buffer)
        if isHDR { paintHDR(buffer!, frame: frame) } else { paint(buffer!, frame: frame, shown: shown) }
        expect(pixels.append(buffer!, withPresentationTime: CMTime(value: Int64(frame), timescale: rate)), "append")
    }
    input.markAsFinished()
    writer.endSession(atSourceTime: CMTime(value: Int64(clipLength), timescale: rate))
    await writer.finishWriting()
    expect(writer.status == .completed, "the clip was not written: \(String(describing: writer.error))")
    return url
}

private func paint(_ buffer: CVPixelBuffer, frame: Int, shown: CGRect?) {
    for (key, value) in [(kCVImageBufferColorPrimariesKey, kCVImageBufferColorPrimaries_ITU_R_709_2),
                         (kCVImageBufferTransferFunctionKey, kCVImageBufferTransferFunction_ITU_R_709_2),
                         (kCVImageBufferYCbCrMatrixKey, kCVImageBufferYCbCrMatrix_ITU_R_709_2)] {
        CVBufferSetAttachment(buffer, key, value, .shouldPropagate)
    }
    CVPixelBufferLockBaseAddress(buffer, [])
    defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
    let (width, height) = (CVPixelBufferGetWidth(buffer), CVPixelBufferGetHeight(buffer))
    let canvas = CGContext(
        data: CVPixelBufferGetBaseAddress(buffer), width: width, height: height, bitsPerComponent: 8,
        bytesPerRow: CVPixelBufferGetBytesPerRow(buffer), space: CGColorSpace(name: CGColorSpace.sRGB)!,
        bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
    // Core Graphics counts up from the bottom.
    canvas.translateBy(x: 0, y: CGFloat(height))
    canvas.scaleBy(x: 1, y: -1)
    let area = shown ?? CGRect(x: 0, y: 0, width: width, height: height)
    let corner = CGSize(width: area.width / 4, height: area.height / 4)
    let middle = CGRect(x: area.minX + corner.width, y: area.minY, width: corner.width * 2, height: corner.height)
    for (colour, rect) in [
        // Nobody may ever see this white.
        (Colour.white, CGRect(x: 0, y: 0, width: width, height: height)), (grey(frame), area), (step(frame % 8), middle),
        (red, CGRect(origin: area.origin, size: corner)),
        (green, CGRect(origin: CGPoint(x: area.maxX - corner.width, y: area.minY), size: corner)),
        (blue, CGRect(origin: CGPoint(x: area.minX, y: area.maxY - corner.height), size: corner)),
    ] {
        canvas.setFillColor(red: colour.red / 255, green: colour.green / 255, blue: colour.blue / 255, alpha: 1)
        canvas.fill(rect)
    }
}

/// One light grey for every frame, so all of them have to come out the same.
private func paintHDR(_ buffer: CVPixelBuffer, frame: Int) {
    CVPixelBufferLockBaseAddress(buffer, [])
    defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
    for (plane, level) in [(0, UInt16(700 << 6)), (1, UInt16(512 << 6))] {
        let words = CVPixelBufferGetBaseAddressOfPlane(buffer, plane)!.assumingMemoryBound(to: UInt16.self)
        let count = CVPixelBufferGetBytesPerRowOfPlane(buffer, plane) * CVPixelBufferGetHeightOfPlane(buffer, plane) / 2
        words.update(repeating: level, count: count)
    }
}

private func compose(
    _ request: PairRequest, longestEdge: Double = 1920
) async throws -> (frames: Frames, result: VideoCutResult) {
    let result = try await PairJob(longestEdge: longestEdge).run(request) { _ in }
    let frames = try await Frames(result.url)
    expect(frames.pictures.count == request.frameCount, "\(frames.pictures.count) frames, not \(request.frameCount)")
    for (index, time) in frames.times.enumerated() {
        expect(abs(time - Double(index) / 30) < 0.001, "frame \(index) is at \(time)")
    }
    return (frames, result)
}

private let left = CGRect(x: 0, y: 0, width: 0.5, height: 1), right = CGRect(x: 0.5, y: 0, width: 0.5, height: 1)
private let play = [PairSegment(at: 0, seconds: 2, from: 0, to: 2)]

/// Which frame of either video shows in every frame of the finished one.
private func expectFrames(_ frames: Frames, _ wanted: [(Int, Int)], _ what: String, line: UInt = #line) {
    for (index, (first, second)) in wanted.enumerated() {
        for (x, number) in [(0.25, first), (0.75, second)] {
            let (eights, rest) = (frames.colour(index, x, 0.5), frames.colour(index, x, 0.1))
            let got = 8 * ((eights.green - 20) / 30).rounded() + ((rest.green - 20) / 30).rounded()
            expect(got == Double(number) && eights.isNear(grey(number)) && rest.isNear(step(number % 8)),
                   "\(what): frame \(index) at \(x) shows frame \(got), not \(number): \(eights), \(rest)", line: line)
        }
    }
}

func testPairTimes() async throws {
    let folder = try scratchFolder("pair-times")
    let clip = try await makePairClip(in: folder)
    // The first one waits, plays, and waits at a frame just past the last one that it played. The second one has its waits
    // elsewhere, and is the same video.
    let first = pairSide(clip, frame: left, clip: left, segments: [
        PairSegment(at: 0, seconds: 0.5, from: 0.2, to: 0.2), PairSegment(at: 0.5, seconds: 0.5, from: 0.2, to: 0.7),
        PairSegment(at: 1, seconds: 0.4, from: 0.7, to: 0.7), PairSegment(at: 1.4, seconds: 0.6, from: 0.7, to: 1.3),
    ])
    let second = pairSide(clip, frame: right, clip: right, segments: [
        PairSegment(at: 0, seconds: 0.7, from: 1, to: 1.7), PairSegment(at: 0.7, seconds: 0.3, from: 1.7, to: 1.7),
        PairSegment(at: 1, seconds: 0.5, from: 1.7, to: 2.2), PairSegment(at: 1.5, seconds: 0.5, from: 2.2, to: 2.2),
    ])
    let (frames, _) = try await compose(pairRequest([first, second], seconds: 2, in: folder))
    expectFrames(frames, (0..<60).map { index in
        let one = index < 15 ? 6 : index < 30 ? index - 9 : index < 42 ? 21 : index - 21
        // The file ends at 2 s, and its last frame holds from there on.
        let other = index < 21 ? 30 + index : index < 30 ? 51 : min(59, 21 + index)
        return (one, other)
    }, "holds")

    // Off the grid of its frames: the wait at 0.75 shows what is up then, frame 22, though the play before it ended on 21.
    let between = pairSide(clip, frame: left, clip: left, segments: [
        PairSegment(at: 0, seconds: 0.51, from: 0.21, to: 0.72), PairSegment(at: 0.51, seconds: 0.49, from: 0.75, to: 0.75),
    ])
    let (steps, _) = try await compose(pairRequest(
        [between, pairSide(clip, frame: right, clip: right, segments: [PairSegment(at: 0, seconds: 1, from: 0, to: 1)])],
        seconds: 1, in: folder))
    expectFrames(steps, (0..<30).map { ($0 < 16 ? 6 + $0 : 22, $0) }, "a wait between two frames")

    // A second at 60 frames a second: every other one shows.
    let quick = try await makePairClip(in: folder, rate: 60)
    let one = [PairSegment(at: 0, seconds: 1, from: 0, to: 1)]
    let (halved, _) = try await compose(pairRequest(
        [pairSide(quick, frame: left, clip: left, segments: one), pairSide(clip, frame: right, clip: right, segments: one)],
        seconds: 1, in: folder))
    expectFrames(halved, (0..<30).map { (2 * $0, $0) }, "60 frames a second")
    try FileManager.default.removeItem(at: folder.deletingLastPathComponent())
}

/// Videos whose frames don't simply follow each other from 0.
func testPairStarts() async throws {
    let folder = try scratchFolder("pair-starts")
    let late = try await makePairClip(in: folder, frames: Array(15..<clipLength))
    // Frame 20 stays up from 0.67 s until frame 50 replaces it at 1.67 s, and the last one from 1.8 s to the end.
    let uneven = try await makePairClip(in: folder, frames: Array(0...20) + Array(50...54))
    func shows(_ index: Int) -> Int { index <= 20 ? index : index < 50 ? 20 : min(54, index) }
    let (frames, _) = try await compose(pairRequest(
        [pairSide(late, frame: left, clip: left, segments: play), pairSide(uneven, frame: right, clip: right, segments: play)],
        seconds: 2, in: folder))
    expectFrames(frames, (0..<60).map { (max(15, $0), shows($0)) }, "a late and an uneven one")

    // Into the middle of what stands still, and of what has not begun.
    for start in [0.3, 1.2, 1.9] {
        let segments = [PairSegment(at: 0, seconds: 0.1, from: start, to: start + 0.1)]
        let (middle, _) = try await compose(pairRequest(
            [pairSide(late, frame: left, clip: left, segments: segments), pairSide(uneven, frame: right, clip: right, segments: segments)],
            seconds: 0.1, in: folder))
        let from = Int((start * 30).rounded())
        expectFrames(middle, (from..<(from + 3)).map { (min(59, max(15, $0)), shows($0)) }, "from \(start)")
    }
    try FileManager.default.removeItem(at: folder.deletingLastPathComponent())
}

func testPairPlaces() async throws {
    let folder = try scratchFolder("pair-places")
    let still = [PairSegment(at: 0, seconds: 0.1, from: 1, to: 1)]
    let half = grey(30)
    let clip = try await makePairClip(in: folder)
    let turned = try await makePairClip(in: folder, transform: CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: 360, ty: 0))
    // As a front camera's file: turned and mirrored. Red is then top left on screen, green bottom left, blue top right.
    let mirrored = try await makePairClip(in: folder, transform: CGAffineTransform(a: 0, b: 1, c: 1, d: 0, tx: 0, ty: 0))
    let upsideDown = try await makePairClip(in: folder, transform: CGAffineTransform(a: -1, b: 0, c: 0, d: -1, tx: 640, ty: 360))
    let turnedBack = try await makePairClip(in: folder, transform: CGAffineTransform(a: 0, b: -1, c: 1, d: 0, tx: 0, ty: 640))
    let narrow = try await makePairClip(
        in: folder, transform: CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: 360, ty: 0), pixelAspect: (3, 4))
    let width = try await AVURLAsset(url: narrow).loadTracks(withMediaType: .video)[0].load(.naturalSize).width
    expect(width == 480, "640 narrow pixels count as \(width)")
    let trimmed = try await makePairClip(in: folder, shown: CGRect(x: 60, y: 12, width: 480, height: 320))

    typealias Point = (x: Double, y: Double, want: Colour)
    func look(_ sides: [PairSide], _ points: [Point], _ what: String, longestEdge: Double = 1920, line: UInt = #line) async throws {
        let (frames, _) = try await compose(pairRequest(sides, seconds: 0.1, in: folder), longestEdge: longestEdge)
        for (x, y, want) in points {
            let got = frames.colour(2, x, y)
            expect(got.isNear(want, within: 6), "\(what) at \(x), \(y) is \(got), not \(want)", line: line)
        }
    }
    // Hidden behind the other one.
    let none = pairSide(clip, segments: still, keyframes: [PairKeyframe(opacity: 0)])
    func corners(_ topLeft: Colour, _ topRight: Colour, _ bottomLeft: Colour, _ bottomRight: Colour) -> [Point] {
        [(0.02, 0.02, topLeft), (0.98, 0.02, topRight), (0.02, 0.98, bottomLeft), (0.98, 0.98, bottomRight), (0.5, 0.5, half)]
    }
    try await look([none, pairSide(clip, segments: still)], corners(red, green, blue, half), "as stored")
    try await look([none, pairSide(clip, flipped: true, segments: still)], corners(green, red, half, blue), "flipped")
    try await look([none, pairSide(turned, segments: still)], corners(blue, red, half, green), "turned")
    try await look([none, pairSide(turned, flipped: true, segments: still)], corners(red, blue, green, half), "turned and flipped")
    try await look([none, pairSide(upsideDown, segments: still)], corners(half, blue, green, red), "upside down")
    try await look([none, pairSide(upsideDown, flipped: true, segments: still)], corners(blue, half, red, green), "upside down and flipped")
    try await look([none, pairSide(turnedBack, segments: still)], corners(green, half, red, blue), "turned back")
    try await look([none, pairSide(turnedBack, flipped: true, segments: still)], corners(half, green, blue, red), "turned back and flipped")
    try await look([none, pairSide(narrow, segments: still)], corners(blue, red, half, green), "narrow pixels, turned")
    try await look([none, pairSide(mirrored, segments: still)], corners(red, blue, green, half), "mirrored")
    try await look([none, pairSide(trimmed, segments: still)], corners(red, green, blue, half), "with a hidden edge")
    try await look([none, pairSide(trimmed, segments: still)], corners(red, green, blue, half), "made smaller, with a hidden edge", longestEdge: 330)

    // Crop before flip: the left half has red and blue on its left, and on its right once it is flipped.
    let leftHalf = CGRect(x: 0, y: 0, width: 0.5, height: 1)
    try await look([none, pairSide(clip, crop: leftHalf, flipped: true, segments: still)],
                   [(0.1, 0.5, half), (0.98, 0.02, red), (0.02, 0.98, half), (0.98, 0.98, blue)], "half")

    // The first one on the left and the second on the right, larger than its clip on both sides of it.
    let wide = CGRect(x: 0.25, y: -0.5, width: 1, height: 2)
    try await look([pairSide(clip, frame: left, clip: left, segments: still), pairSide(clip, frame: wide, clip: right, segments: still)],
                   [(0.02, 0.02, red), (0.48, 0.02, green), (0.25, 0.5, half), (0.52, 0.98, half), (0.52, 0.02, half), (0.98, 0.5, half)],
                   "past its clip")

    // A quarter turn clockwise around the middle, half as large and moved to the right. Red comes to the top right.
    let small = PairKeyframe(x: 0.2, y: -0.1, scale: 0.5, turn: 90)
    let square = CGRect(x: 0, y: 0.21875, width: 1, height: 0.5625)
    try await look([none, pairSide(clip, frame: square, segments: still, keyframes: [small])],
                   [(0.93, 0.27, red), (0.93, 0.53, green), (0.47, 0.27, blue), (0.47, 0.53, half), (0.7, 0.4, half), (0.4, 0.4, .black)],
                   "turned by a keyframe")

    // Half see-through is the average of the numbers as they are stored, over black and over another picture.
    let ghost = pairSide(clip, segments: still, keyframes: [PairKeyframe(opacity: 0.5)])
    try await look([none, ghost], [(0.02, 0.02, red.half(over: .black)), (0.5, 0.5, half.half(over: .black))], "a ghost on black")
    try await look([pairSide(clip, flipped: true, segments: still), ghost],
                   [(0.02, 0.02, red.half(over: green)), (0.98, 0.02, green.half(over: red)), (0.02, 0.98, blue.half(over: half))], "a ghost")

    // 360 x 640: the frame starts at 90.5, so that pixel is half covered and nothing is snapped or left bright.
    let edge = CGRect(x: 90.5 / 360, y: 0, width: 180.0 / 360, height: 1)
    for (frame, clipped) in [(edge, whole), (whole, edge)] {
        let (frames, _) = try await compose(pairRequest(
            [none, pairSide(clip, crop: CGRect(x: 0.4, y: 0.4, width: 0.2, height: 0.2), frame: frame, clip: clipped, segments: still)],
            seconds: 0.1, in: folder))
        let row = (88...93).map { frames.colour(2, (Double($0) + 0.5) / 360, 0.5).green }
        expect(row[0] < 6 && row[1] < 12 && abs(row[2] - half.green / 2) < 14 && row[3] > half.green - 12 && abs(row[5] - half.green) < 5,
               "an edge between two pixels: \(row)")
    }
    try FileManager.default.removeItem(at: folder.deletingLastPathComponent())
}

/// A hold of an HDR clip is as bright as what plays before and after it, and a layer over it keeps its numbers.
func testPairColours() async throws {
    let folder = try scratchFolder("pair-colours")
    let hdr = try await makePairClip(in: folder, isHDR: true)
    let sticker = try makeSticker(in: folder, name: "sticker.png")
    let mark = { (x: Double, start: Double, end: Double?) in
        VideoLayer(imageUri: sticker.absoluteString, center: CGPoint(x: x, y: 0.5), width: 0.2, rotationDegrees: 0, start: start, end: end)
    }
    let holds = [
        PairSegment(at: 0, seconds: 0.2, from: 0.5, to: 0.5), PairSegment(at: 0.2, seconds: 0.3, from: 0.5, to: 0.8),
        PairSegment(at: 0.5, seconds: 0.2, from: 0.8, to: 0.8), PairSegment(at: 0.7, seconds: 0.3, from: 0.8, to: 1.1),
    ]
    let side = pairSide(hdr, segments: holds)
    // Decoded smaller than it is, as a 4K one.
    let (frames, _) = try await compose(pairRequest(
        [side, pairSide(hdr, frame: left, clip: left, segments: play)], seconds: 1,
        layers: [mark(0.3, 0, nil), mark(0.7, 0.5, 0.7)], in: folder), longestEdge: 320)
    let usual = frames.colour(10, 0.9, 0.1)
    expect(usual.isNear(Colour(red: usual.green, green: usual.green, blue: usual.green), within: 3) && usual.green > 90 && usual.green < 250,
           "HDR grey became \(usual)")
    for index in 0..<30 {
        for x in [0.1, 0.9] {
            let got = frames.colour(index, x, 0.1)
            expect(got.isNear(usual, within: 1.5), "frame \(index) of an HDR clip at \(x) is \(got), and \(usual) while it plays")
        }
        // The columns of the sticker are centred on 0.225, 0.275, 0.325 and 0.375, and 0.4 further for the second one.
        for (x, want) in [(0.225, Colour.grey), (0.275, .violet), (0.325, .white.half(over: usual)), (0.625, (15..<21).contains(index) ? .grey : usual)] {
            let got = frames.colour(index, x, 0.5)
            expect(got.isNear(want, within: 4), "a layer in frame \(index) at \(x) is \(got), not \(want)")
        }
    }
    try FileManager.default.removeItem(at: folder.deletingLastPathComponent())
}

/// What the file itself says.
func testPairFile() async throws {
    let folder = try scratchFolder("pair-file")
    let clip = try await makePairClip(in: folder)
    let sticker = try makeSticker(in: folder, name: "sticker.png")
    // One picture 64 times, each time for a frame of its own. Every second one is never there.
    let layers = (0..<64).map { (index: Int) -> VideoLayer in
        let start = Double(index) / 30, length = index % 2 == 0 ? 1.0 / 30 : 0
        return VideoLayer(imageUri: sticker.absoluteString, center: CGPoint(x: 0.5, y: 0.5), width: 0.2, rotationDegrees: 0,
                          start: start, end: start + length)
    }
    let began = Date()
    let limit = 1_000_000
    var told: [Double] = []
    let request = pairRequest(
        [pairSide(clip, frame: left, clip: left, segments: play), pairSide(clip, frame: right, clip: right, segments: play)],
        seconds: 2, size: CGSize(width: 1080, height: 1920), layers: layers, maxBytes: limit, in: folder)
    let result = try await PairJob().run(request) { told.append($0) }
    FileHandle.standardError.write(Data("60 frames of 1080 x 1920 took \(Date().timeIntervalSince(began)) s, \(result.bytes) bytes\n".utf8))
    expect(told.last == 1 && told == told.sorted(), "progress was \(told)")
    expect(abs(result.seconds - 2) < 0.001 && result.width == 1080 && result.height == 1920, "made \(result)")
    expect(result.bytes > 0 && result.bytes < limit, "\(result.bytes) bytes")

    let asset = AVURLAsset(url: result.url)
    let (tracks, metadata) = try await asset.load(.tracks, .metadata)
    expect(tracks.count == 1 && tracks[0].mediaType == .video, "\(tracks.count) tracks")
    expect(metadata.isEmpty, "it says \(metadata)")
    let (rate, range, formats) = try await tracks[0].load(.nominalFrameRate, .timeRange, .formatDescriptions)
    expect(abs(rate - 30) < 0.01 && range.start == .zero, "\(rate) frames a second from \(range.start.seconds)")
    expect(CMFormatDescriptionGetMediaSubType(formats[0]) == kCMVideoCodecType_H264, "not H.264")
    let facts = CMFormatDescriptionGetExtensions(formats[0]) as! [String: Any]
    for (key, value) in [(kCMFormatDescriptionExtension_ColorPrimaries, kCMFormatDescriptionColorPrimaries_ITU_R_709_2),
                         (kCMFormatDescriptionExtension_TransferFunction, kCMFormatDescriptionTransferFunction_ITU_R_709_2),
                         (kCMFormatDescriptionExtension_YCbCrMatrix, kCMFormatDescriptionYCbCrMatrix_ITU_R_709_2)] {
        expect(facts[key as String] as? String == value as String, "\(key) is \(String(describing: facts[key as String]))")
    }
    expect(facts[kCMFormatDescriptionExtension_FullRangeVideo as String] as? Bool != true, "it is in full range")
    let atoms = facts[kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms as String] as? [String: Any]
    let profile = (atoms?["avcC"] as? Data).map { $0[$0.startIndex + 1] }
    expect(profile == UInt8(100), "the profile is \(profile ?? 0), not High")

    let frames = try await Frames(result.url)
    for index in 0..<60 {
        let got = frames.colour(index, 0.425, 0.5), want = index % 2 == 0 ? Colour.grey : grey(index)
        expect(got.isNear(want), "layer \(index) of 64 is \(got), not \(want)")
    }
    try FileManager.default.removeItem(at: folder.deletingLastPathComponent())
}

func testPairStops() async throws {
    let folder = try scratchFolder("pair-stops")
    let (old, ours, other) = (folder.appendingPathComponent("video-pair-\(UUID().uuidString)"),
                              PairScratch.folder(in: folder), folder.appendingPathComponent("video-library"))
    for place in [old, ours, other] {
        try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
        try Data("part of a video".utf8).write(to: place.appendingPathComponent("a.mp4"))
    }
    PairScratch.sweep(folder)
    let left = try FileManager.default.contentsOfDirectory(atPath: folder.path).sorted()
    expect(left == [ours, other].map(\.lastPathComponent).sorted(), "the sweep left \(left)")
    let clip = try await makePairClip(in: folder)
    let request = pairRequest([pairSide(clip, segments: play), pairSide(clip, segments: play)], seconds: 2,
                              size: CGSize(width: 1080, height: 1920), in: folder)
    func files() -> [String] { (try? FileManager.default.contentsOfDirectory(atPath: request.outputFolder.path)) ?? [] }

    let early = PairJob()
    early.cancel()
    let before = await code { _ = try await early.run(request) { _ in } }
    expect(before == "ERR_CANCELLED" && files().isEmpty, "a cancel before the start gave \(before) and \(files())")
    for (stop, want) in [({ (job: PairJob) in job.cancel() }, "ERR_CANCELLED"), ({ $0.interrupt() }, "ERR_CUT")] {
        let job = PairJob()
        let halfway = await code { _ = try await job.run(request) { if $0 < 1 { stop(job) } } }
        expect(halfway == want && files().isEmpty, "stopped halfway it gave \(halfway) and \(files())")
    }
    let done = PairJob()
    let result = try await done.run(request) { _ in }
    done.cancel()
    expect(files() == [result.url.lastPathComponent], "a cancel after the end left \(files())")
    try FileManager.default.removeItem(at: result.url)

    // The index is at the front, so the first half of the file opens like all of it.
    let broken = folder.appendingPathComponent("broken.mp4")
    let bytes = try Data(contentsOf: clip)
    try bytes.prefix(bytes.count / 2).write(to: broken)
    let missing = folder.appendingPathComponent("missing.mp4")
    let words = folder.appendingPathComponent("words.mp4")
    try Data("no video".utf8).write(to: words)
    for source in [broken, missing, words] {
        for sides in [[source, clip], [clip, source]] {
            let got = await code {
                _ = try await PairJob().run(pairRequest(sides.map { pairSide($0, segments: play) }, seconds: 2, in: folder)) { _ in }
            }
            expect(got == "ERR_SOURCE" && files().isEmpty, "\(source.lastPathComponent) gave \(got) and \(files())")
        }
    }
    let picture = VideoLayer(imageUri: missing.absoluteString, center: .zero, width: 1, rotationDegrees: 0, start: 0, end: nil)
    var wrong = request
    wrong.layers = [picture]
    let layer = await code { _ = try await PairJob().run(wrong) { _ in } }
    expect(layer == "ERR_LAYER" && files().isEmpty, "a missing picture gave \(layer)")
    try FileManager.default.removeItem(at: folder.deletingLastPathComponent())
}
