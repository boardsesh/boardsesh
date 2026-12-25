import AVFoundation
import CoreGraphics
import Foundation
import ImageIO

// Runs from VideoCutterTests.swift and uses its numbered clip: upright 240 x 320, 30 frames a second.
// Every colour is read back from the finished file and compared with the numbers in the PNG.

private struct Colour: Equatable {
    let red: Double, green: Double, blue: Double

    static let grey = Colour(red: 128, green: 128, blue: 128)
    static let violet = Colour(red: 151, green: 132, blue: 255)
    static let black = Colour(red: 0, green: 0, blue: 0)
    static let white = Colour(red: 255, green: 255, blue: 255)

    /// This colour, half see-through, over `video`.
    func half(over video: Colour) -> Colour {
        Colour(red: (red + video.red) / 2, green: (green + video.green) / 2, blue: (blue + video.blue) / 2)
    }

    func isNear(_ other: Colour, within limit: Double = 5) -> Bool {
        [red - other.red, green - other.green, blue - other.blue].allSatisfy { abs($0) <= limit }
    }

    /// Frame `number` of the generated clip.
    static func clip(_ number: Int) -> Colour {
        let level = (Double(brightness(ofFrame: number)) - 16) * 255 / 219
        return Colour(red: level, green: level, blue: level)
    }
}

/// The decoded frames of a finished file, as they are stored.
private struct Frames {
    private(set) var pictures: [CVPixelBuffer] = []
    /// When each one comes up.
    private(set) var times: [Double] = []

    init(_ url: URL) async throws {
        let asset = AVURLAsset(url: url)
        let reader = try AVAssetReader(asset: asset)
        let output = AVAssetReaderTrackOutput(track: try await asset.loadTracks(withMediaType: .video)[0], outputSettings: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
        ])
        output.alwaysCopiesSampleData = true
        reader.add(output)
        reader.startReading()
        while let sample = output.copyNextSampleBuffer() {
            guard let picture = CMSampleBufferGetImageBuffer(sample) else { continue }
            pictures.append(picture)
            times.append(CMSampleBufferGetPresentationTimeStamp(sample).seconds)
        }
    }

    /// The BT.709 colour at a place given as shares of the frame, from its top left.
    func colour(_ frame: Int, _ x: Double, _ y: Double) -> Colour {
        let picture = pictures[frame]
        CVPixelBufferLockBaseAddress(picture, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(picture, .readOnly) }
        func byte(_ plane: Int, channel: Int) -> Double {
            let row = Int(y * Double(CVPixelBufferGetHeightOfPlane(picture, plane)))
            let column = Int(x * Double(CVPixelBufferGetWidthOfPlane(picture, plane)))
            let offset = row * CVPixelBufferGetBytesPerRowOfPlane(picture, plane) + column * (plane + 1) + channel
            return Double(CVPixelBufferGetBaseAddressOfPlane(picture, plane)!.load(fromByteOffset: offset, as: UInt8.self))
        }
        let light = (byte(0, channel: 0) - 16) * 255 / 219
        let (blueness, redness) = ((byte(1, channel: 0) - 128) * 255 / 224, (byte(1, channel: 1) - 128) * 255 / 224)
        func level(_ value: Double) -> Double { min(255, max(0, value)) }
        return Colour(red: level(light + 1.5748 * redness),
                      green: level(light - 0.1873 * blueness - 0.4681 * redness),
                      blue: level(light + 1.8556 * blueness))
    }
}

/// Four equal columns: grey, violet, half see-through white, half see-through violet.
private func makeSticker(in folder: URL, name: String, side: Int = 200) throws -> URL {
    let canvas = CGContext(
        data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    for (column, (colour, alpha)) in [(Colour.grey, 1.0), (.violet, 1), (.white, 0.5), (.violet, 0.5)].enumerated() {
        canvas.setFillColor(red: colour.red / 255, green: colour.green / 255, blue: colour.blue / 255, alpha: alpha)
        canvas.fill(CGRect(x: column * side / 4, y: 0, width: side / 4, height: side))
    }
    let url = folder.appendingPathComponent(name)
    let file = CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil)!
    CGImageDestinationAddImage(file, canvas.makeImage()!, nil)
    expect(CGImageDestinationFinalize(file), "sticker was not written")
    return url
}

private func testPlacement() async {
    func placed(_ frame: VideoFrame, _ clip: CGSize) -> CGRect {
        CGRect(origin: .zero, size: clip).applying(frame.placement(of: clip))
    }
    func frame(_ width: Int, _ height: Int, fills: Bool = true, focus: CGPoint = CGPoint(x: 0.5, y: 0.5)) -> VideoFrame {
        VideoFrame(width: width, height: height, fills: fills, focus: focus)
    }
    let wide = CGSize(width: 1920, height: 1080), tall = CGSize(width: 540, height: 1920)
    for (got, want) in [
        (placed(frame(1080, 1920, fills: false), wide), CGRect(x: 0, y: 656.25, width: 1080, height: 607.5)),
        // A clip that is not cropped has nothing to focus on.
        (placed(frame(1080, 1920, fills: false, focus: .zero), wide), CGRect(x: 0, y: 656.25, width: 1080, height: 607.5)),
        (placed(frame(1080, 1920), CGSize(width: 1920, height: 960)), CGRect(x: -1380, y: 0, width: 3840, height: 1920)),
        (placed(frame(1080, 1920, focus: .zero), CGSize(width: 1920, height: 960)), CGRect(x: 0, y: 0, width: 3840, height: 1920)),
        (placed(frame(1080, 1920, focus: CGPoint(x: 1, y: 1)), tall), CGRect(x: 0, y: -1920, width: 1080, height: 3840)),
        (placed(frame(1080, 1920), CGSize(width: 270, height: 480)), CGRect(x: 0, y: 0, width: 1080, height: 1920)),
    ] {
        expect(abs(got.minX - want.minX) < 0.01 && abs(got.minY - want.minY) < 0.01, "placed at \(got), not \(want)")
        expect(abs(got.width - want.width) < 0.01 && abs(got.height - want.height) < 0.01, "sized \(got), not \(want)")
    }
    for (width, height) in [(1080, 1920), (1920, 1080), (2, 2)] {
        let got = await code { try frame(width, height).check() }
        expect(got == "none", "\(width) x \(height) gave \(got)")
    }
    for (width, height) in [(1081, 1920), (0, 100), (-2, 100), (1920, 1920), (1080, 1922)] {
        let got = await code { try frame(width, height).check() }
        expect(got == "ERR_FRAME", "\(width) x \(height) gave \(got)")
    }
}

func testLayers() async throws {
    await testPlacement()
    let folder = try scratchFolder("layers")
    let output = folder.appendingPathComponent("video-cut")
    let sticker = try makeSticker(in: folder, name: "a sticker #1.png")
    let clip = try await makeClip(in: folder, sound: true)

    func layer(_ picture: URL, x: Double = 0.5, y: Double = 0.5, width: Double = 0.4, turn: Double = 0,
               from start: Double = 0, to end: Double? = nil) -> VideoLayer {
        VideoLayer(imageUri: picture.absoluteString, center: CGPoint(x: x, y: y), width: width,
                   rotationDegrees: turn, start: start, end: end)
    }
    func cut(_ source: URL, _ start: Double, _ end: Double, frame: VideoFrame? = nil,
             _ layers: [VideoLayer]) async throws -> Frames {
        let request = VideoCutRequest(
            sourceUri: source.absoluteString, start: start, end: end, muted: false, sourceRoots: [folder],
            outputFolder: output, maxBytes: roomyLimit, frame: frame, layers: layers)
        let result = try await VideoCutJob().run(request) { _ in }
        expect(abs(result.seconds - (end - start)) < 0.01, "\(start) to \(end) was \(result.seconds) long")
        return try await Frames(result.url)
    }

    // Colours, on the clip's own size. The columns are centred on 0.35, 0.45, 0.55 and 0.65.
    let drawn = try await cut(clip, 1.25, 2.5, [layer(sticker)])
    expect(drawn.pictures.count == 38, "layers changed the number of frames to \(drawn.pictures.count)")
    for index in [0, 1, 37] {
        let video = Colour.clip(37 + index)
        for (x, want) in [(0.35, Colour.grey), (0.45, .violet), (0.55, Colour.white.half(over: video)),
                          (0.65, Colour.violet.half(over: video)), (0.1, video)] {
            let got = drawn.colour(index, x, 0.5)
            expect(got.isNear(want), "frame \(index) at \(x) is \(got), not \(want)")
        }
    }

    // Times count from the start of the cut. Frame n of this one comes up n / 30 - 1 / 60 seconds in.
    let timed = try await cut(clip, 1.25, 2.5, [
        layer(sticker, x: 0.25, y: 0.2, width: 0.2, from: 0.5, to: 0.65), layer(sticker, x: 0.75, y: 0.2, width: 0.2, to: 0.3),
        layer(sticker, x: 0.25, y: 0.8, width: 0.2, from: 1.1), layer(sticker, x: 0.75, y: 0.8, width: 0.2, from: 1.25, to: 9),
    ])
    for (x, y, shown) in [(0.175, 0.2, 16..<20), (0.675, 0.2, 0..<10), (0.175, 0.8, 34..<38), (0.675, 0.8, 0..<0)] {
        for index in timed.pictures.indices {
            let want = shown.contains(index) ? Colour.grey : .clip(37 + index)
            let got = timed.colour(index, x, y)
            expect(got.isNear(want), "frame \(index) at \(x), \(y) is \(got), not \(want)")
        }
    }

    // The last one is on top, a quarter turn puts the left column at the top, and one hangs out of the frame.
    let stacked = try await cut(clip, 0, 0.5, [
        layer(sticker, width: 0.8), layer(sticker, width: 0.4, turn: 90), layer(sticker, x: 0, y: 0, width: 0.8),
        layer(sticker, x: -3, y: 9),
    ])
    let below = Colour.violet
    for (x, y, want) in [(0.45, 0.39, Colour.grey), (0.45, 0.61, .violet.half(over: below)), (0.15, 0.5, .grey),
                         (0.05, 0.05, .white.half(over: .clip(5))), (0.95, 0.95, .clip(5))] {
        let got = stacked.colour(5, x, y)
        expect(got.isNear(want), "stacked at \(x), \(y) is \(got), not \(want)")
    }

    // A portrait clip in a landscape frame, whole and cropped, larger than it was.
    let whole = try await cut(clip, 1, 1.5, frame: VideoFrame(width: 640, height: 360, fills: false, focus: .zero), [])
    expect(CVPixelBufferGetWidth(whole.pictures[0]) == 640, "the frame is \(CVPixelBufferGetWidth(whole.pictures[0])) wide")
    expect(whole.colour(3, 0.2, 0.5).isNear(.black) && whole.colour(3, 0.5, 0.5).isNear(.clip(33)), "the clip is not fitted")
    let filled = try await cut(
        clip, 1, 1.5, frame: VideoFrame(width: 640, height: 360, fills: true, focus: .zero), [layer(sticker, width: 1)])
    expect(filled.colour(3, 0.1, 0.05).isNear(.grey), "a layer's width is not a share of the frame")
    let bare = try await cut(clip, 1, 1.5, frame: VideoFrame(width: 640, height: 360, fills: true, focus: .zero), [])
    expect(bare.colour(3, 0.02, 0.02).isNear(.clip(33)) && bare.colour(3, 0.98, 0.98).isNear(.clip(33)), "the clip does not fill")

    // A clip that stores more than players show. The edges are white: none of them may come into view.
    let trimmed = try await makeClip(in: folder, sound: false, shown: CGRect(x: 60, y: 12, width: 240, height: 200))
    for layers in [[], [layer(sticker)]] {
        let seen = try await cut(trimmed, 1, 1.5, layers)
        expect(CVPixelBufferGetWidth(seen.pictures[0]) == 200, "\(CVPixelBufferGetWidth(seen.pictures[0])) wide")
        for (x, y) in [(0.03, 0.03), (0.97, 0.03), (0.03, 0.97), (0.97, 0.97)] {
            let got = seen.colour(3, x, y)
            expect(got.isNear(.clip(33)), "with \(layers.count) layers, a hidden edge at \(x), \(y): \(got)")
        }
    }

    // Frame 29 stays up from 1 s to 3 s: a layer still comes and goes on time.
    let still = try await makeClip(in: folder, sound: false, frames: Array(0..<30) + Array(90..<120))
    let held = try await cut(still, 0, 3.5, [layer(sticker, from: 1.5, to: 2)])
    for index in held.pictures.indices {
        let want = (45..<60).contains(index) ? Colour.grey : .clip(index < 30 || index >= 90 ? index : 29)
        let got = held.colour(index, 0.35, 0.5)
        expect(got.isNear(want), "a still at frame \(index) is \(got), not \(want)")
    }

    // An HDR clip is written in BT.709 from its first frame on. Frames 0 and 1 are one step of brightness apart.
    let hdr = try await makeClip(in: folder, sound: false, colour: [
        AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_2020, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_2100_HLG,
        AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_2020,
    ])
    for start in [0, 3.25] {
        let bright = try await cut(hdr, start, start + 0.5, [layer(sticker)])
        expect(bright.colour(0, 0.1, 0.1).isNear(bright.colour(1, 0.1, 0.1), within: 3),
               "an HDR clip opens on \(bright.colour(0, 0.1, 0.1)), then \(bright.colour(1, 0.1, 0.1))")
        expect(bright.colour(0, 0.35, 0.5).isNear(.grey), "a layer on an HDR clip is \(bright.colour(0, 0.35, 0.5))")
    }

    let kept = try FileManager.default.contentsOfDirectory(atPath: output.path).count
    let bytes = try Data(contentsOf: sticker)
    var damaged = bytes
    damaged[bytes.count / 2] ^= 0xFF
    let outside = try makeSticker(in: folder.deletingLastPathComponent(), name: "outside.png")
    for (name, content) in [("short.png", bytes.prefix(bytes.count - 30)), ("damaged.png", damaged), ("empty.png", Data())] {
        try content.write(to: folder.appendingPathComponent(name))
    }
    for picture in [folder.appendingPathComponent("missing.png"), outside, clip] + ["short.png", "damaged.png", "empty.png"]
        .map(folder.appendingPathComponent) {
        // Behind a good one, and never on screen: it still stops the cut.
        let got = await code { _ = try await cut(clip, 0, 1, [layer(sticker), layer(picture, from: 5)]) }
        expect(got == "ERR_LAYER", "\(picture.lastPathComponent) gave \(got)")
    }
    let odd = await code {
        _ = try await cut(clip, 0, 1, frame: VideoFrame(width: 241, height: 320, fills: true, focus: .zero), [])
    }
    expect(odd == "ERR_FRAME", "an odd frame gave \(odd)")
    let left = try FileManager.default.contentsOfDirectory(atPath: output.path).count
    expect(left == kept, "a refused cut left a file behind")
    try FileManager.default.removeItem(at: folder.deletingLastPathComponent())
}

/// Where the sound of a file begins, where it can first be heard and where it was last heard, in seconds.
private func heardSound(_ url: URL) async throws -> (begins: Double, first: Double, last: Double) {
    let asset = AVURLAsset(url: url)
    let reader = try AVAssetReader(asset: asset)
    let output = AVAssetReaderTrackOutput(track: try await asset.loadTracks(withMediaType: .audio)[0], outputSettings: [
        AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48_000, AVNumberOfChannelsKey: 1,
        AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false,
        AVLinearPCMIsNonInterleaved: false,
    ])
    reader.add(output)
    reader.startReading()
    var (begins, first, last): (Double?, Double?, Double?) = (nil, nil, nil)
    while let sample = output.copyNextSampleBuffer() {
        guard let block = CMSampleBufferGetDataBuffer(sample) else { continue }
        let start = CMSampleBufferGetPresentationTimeStamp(sample).seconds
        begins = begins ?? start
        var levels = [Int16](repeating: 0, count: CMBlockBufferGetDataLength(block) / 2)
        CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: levels.count * 2, destination: &levels)
        for (index, level) in levels.enumerated() where abs(Int(level)) > 1_000 {
            let time = start + Double(index) / 48_000
            first = first ?? time
            last = time
        }
    }
    return (begins ?? .infinity, first ?? .infinity, last ?? .infinity)
}

/// Cancel ends a cut without AVFoundation, and a running export stops and leaves nothing behind.
func testCancel() async throws {
    let folder = try scratchFolder("cancel")
    let output = folder.appendingPathComponent("video-cut")
    let card = try makeSticker(in: folder, name: "card.png")
    let clip = try await makeClip(in: folder, sound: true)
    // 420 frames of 1080 x 1920. No Mac makes those in the quarter of a second until the first progress.
    let request = VideoCutRequest(
        sourceUri: clip.absoluteString, start: 0, end: 4, muted: false, sourceRoots: [folder], outputFolder: output,
        maxBytes: roomyLimit, frame: VideoFrame(width: 1080, height: 1920, fills: true, focus: .zero),
        opening: VideoOpening(imageUri: card.absoluteString, seconds: 10))
    func files() throws -> [String] { try FileManager.default.contentsOfDirectory(atPath: output.path) }
    func cancel(at share: Double, _ exports: DispatchQueue) async {
        let job = VideoCutJob(exports: exports)
        let cancelled = Moment()
        let got = await code {
            _ = try await job.run(request) { done in
                guard done >= share, cancelled.set() else { return }
                job.cancel()
            }
        }
        let wait = cancelled.elapsed
        expect(got == "ERR_CANCELLED", "cancel at \(share) gave \(got)")
        expect(wait < 5, "a cancelled cut ended after \(wait) seconds")
    }

    // An export that doesn't get to start. A cut that waits for it never ends, and `run` fails this test for that.
    let stuck = DispatchQueue(label: "stuck")
    stuck.suspend()
    await cancel(at: 0, stuck)
    stuck.resume()
    stuck.sync {}
    let early = try files()
    expect(early.isEmpty, "a cut that was cancelled before its export started wrote \(early)")

    for share in [0, 0.2] {
        let exports = DispatchQueue(label: "exports")
        await cancel(at: share, exports)
        // The export stops, and deletes its file, just after the cut has ended.
        exports.sync {}
        let stopped = Date()
        while !(try files().isEmpty), Date().timeIntervalSince(stopped) < 5 { try await Task.sleep(nanoseconds: 10_000_000) }
        let left = try files()
        expect(left.isEmpty, "a cancelled cut left \(left)")
    }
    try FileManager.default.removeItem(at: folder.deletingLastPathComponent())
}

private final class Moment: @unchecked Sendable {
    private let lock = NSLock()
    private var time: Date?

    /// false when it was set before.
    func set() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        guard time == nil else { return false }
        time = Date()
        return true
    }

    var elapsed: Double {
        lock.lock()
        defer { lock.unlock() }
        return time.map { Date().timeIntervalSince($0) } ?? .infinity
    }
}

/// A picture before the clip. It adds its time in front, and the clip and its sound start behind it.
func testOpening() async throws {
    let folder = try scratchFolder("opening")
    let output = folder.appendingPathComponent("video-cut")
    // Square, in an upright frame of 240 x 320: black above and below it.
    let card = try makeSticker(in: folder, name: "a card #1.png")
    let clip = try await makeClip(in: folder, sound: true)

    func cut(_ source: URL, _ start: Double, _ end: Double, behind seconds: Double, picture: URL? = nil,
             muted: Bool = false, frame: VideoFrame? = nil, layers: [VideoLayer] = []) async throws -> (Frames, URL) {
        let request = VideoCutRequest(
            sourceUri: source.absoluteString, start: start, end: end, muted: muted, sourceRoots: [folder],
            outputFolder: output, maxBytes: roomyLimit, frame: frame, layers: layers,
            opening: VideoOpening(imageUri: (picture ?? card).absoluteString, seconds: seconds))
        let result = try await VideoCutJob().run(request) { _ in }
        let length = seconds + end - start
        expect(abs(result.seconds - length) < 0.01, "\(length) seconds became \(result.seconds)")
        return (try await Frames(result.url), result.url)
    }
    func expectCard(_ frames: Frames, _ index: Int) {
        for (x, y, want) in [(0.125, 0.5, Colour.grey), (0.375, 0.5, .violet), (0.625, 0.5, .white.half(over: .black)),
                             (0.5, 0.05, .black), (0.5, 0.95, .black)] {
            let got = frames.colour(index, x, y)
            expect(got.isNear(want), "the opening at frame \(index), \(x), \(y) is \(got), not \(want)")
        }
    }

    // From the middle of frame 37 up to the start of frame 75, so 38 frames. The opening is longer than that.
    let sticker = VideoLayer(imageUri: card.absoluteString, center: CGPoint(x: 0.25, y: 0.2), width: 0.2,
                             rotationDegrees: 0, start: 0.5, end: 0.65)
    let everywhere = VideoLayer(imageUri: card.absoluteString, center: CGPoint(x: 0.75, y: 0.2), width: 0.2,
                                rotationDegrees: 0, start: -1, end: nil)
    let (frames, url) = try await cut(clip, 1.25, 2.5, behind: 2, layers: [sticker, everywhere])
    let lead = frames.pictures.count - 38
    expect(lead > 30, "\(frames.pictures.count) frames leave \(lead) for the opening")
    expect(abs(frames.times[lead] - 2) < 0.002, "the clip starts at \(frames.times[lead])")
    expect(frames.times[0] < 0.002, "the opening starts at \(frames.times[0])")
    for index in 0..<lead {
        expectCard(frames, index)
        let gap = frames.times[index + 1] - frames.times[index]
        expect(gap > 0 && gap < 0.05, "frame \(index) of the opening stays up for \(gap)")
    }
    for index in 0..<38 {
        let video = Colour.clip(37 + index)
        for (x, y, want) in [(0.5, 0.05, video), (0.5, 0.9, video), (0.675, 0.2, .grey),
                             (0.175, 0.2, (16..<20).contains(index) ? .grey : video)] {
            let got = frames.colour(lead + index, x, y)
            expect(got.isNear(want), "frame \(index) behind the opening at \(x), \(y) is \(got), not \(want)")
        }
    }

    // Silence that is really in the file: other apps may ignore an edit list that only says so.
    let sound = try await heardSound(url)
    expect(sound.begins < 0.05, "the sound track begins at \(sound.begins)")
    expect(abs(sound.first - 2) < 0.03, "the sound is heard from \(sound.first)")
    expect(abs(sound.last - 3.25) < 0.06, "the sound is heard up to \(sound.last)")

    // Without sound, in a frame of another shape, right from the start of the clip.
    let landscape = VideoFrame(width: 640, height: 360, fills: false, focus: .zero)
    let (muted, mutedUrl) = try await cut(clip, 0, 1, behind: 1, muted: true, frame: landscape)
    let tracks = try await AVURLAsset(url: mutedUrl).loadTracks(withMediaType: .audio).count
    expect(tracks == 0, "the muted cut has sound")
    let start = muted.pictures.count - 30
    expect(abs(muted.times[start] - 1) < 0.002, "the muted clip starts at \(muted.times[start])")
    expect(muted.colour(start - 1, 0.05, 0.5).isNear(.black) && muted.colour(start - 1, 0.28, 0.5).isNear(.grey),
           "the opening does not fit the frame")
    expect(muted.colour(start, 0.5, 0.5).isNear(.clip(0)), "the clip opens on \(muted.colour(start, 0.5, 0.5))")

    // Frame 60 comes up under the opening, 0.4 ms before that is over.
    let (close, _) = try await cut(clip, 1, 2, behind: 1.0004)
    guard let join = close.times.indices.first(where: { !close.colour($0, 0.375, 0.5).isNear(.violet) }) else {
        return expect(false, "the opening never ends")
    }
    expect((30...31).contains(join), "the opening has \(join) frames")
    expect(close.colour(join, 0.5, 0.5).isNear(.clip(30), within: 2), "right behind the opening is \(close.colour(join, 0.5, 0.5))")

    // Frame 29 stays up from 1 s to 3 s, and the cut ends on it.
    let still = try await makeClip(in: folder, sound: true, frames: Array(0..<30) + Array(90..<120))
    let (held, _) = try await cut(still, 0, 2.5, behind: 2)
    expect(held.pictures.count == 135, "a still behind an opening has \(held.pictures.count) frames")
    expectCard(held, 59)
    for index in 0..<75 {
        let got = held.colour(60 + index, 0.5, 0.5)
        expect(got.isNear(.clip(min(index, 29))), "a still behind an opening is \(got) at frame \(index)")
    }

    // The first frame of an HDR clip has the colours of the rest.
    let hdr = try await makeClip(in: folder, sound: false, colour: [
        AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_2020, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_2100_HLG,
        AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_2020,
    ])
    // In the last cut a hidden frame comes up 0.4 ms before the clip, and that costs the clip its first frame. The
    // clip starts halfway one: from the start of a frame, AVFoundation has the next one right by itself.
    for (start, seconds) in [(0, 1), (3.25, 1), (1.25, 1.0004)] {
        let (bright, _) = try await cut(hdr, start, start + 0.5, behind: seconds)
        guard let first = bright.times.indices.first(where: { !bright.colour($0, 0.375, 0.5).isNear(.violet) }) else {
            return expect(false, "no clip at all")
        }
        expect(abs(bright.times[first] - seconds) < 0.035, "the HDR clip starts at \(bright.times[first])")
        expectCard(bright, first - 1)
        for index in first..<(first + 3) {
            let (now, next) = (bright.colour(index, 0.5, 0.05), bright.colour(index + 1, 0.5, 0.05))
            expect(now.isNear(next, within: 3), "frame \(index - first) of an HDR clip is \(now), then \(next)")
        }
    }

    let kept = try FileManager.default.contentsOfDirectory(atPath: output.path).count
    let missing = folder.appendingPathComponent("missing.png")
    let gone = await code { _ = try await cut(clip, 0, 1, behind: 2, picture: missing) }
    expect(gone == "ERR_LAYER", "a missing picture gave \(gone)")
    for seconds in [0, -1, 10.5, .nan] {
        let got = await code { _ = try await cut(clip, 0, 1, behind: seconds) }
        expect(got == "ERR_LAYER", "an opening of \(seconds) seconds gave \(got)")
    }
    let left = try FileManager.default.contentsOfDirectory(atPath: output.path).count
    expect(left == kept, "a refused cut left a file behind")
    try FileManager.default.removeItem(at: folder.deletingLastPathComponent())
}
