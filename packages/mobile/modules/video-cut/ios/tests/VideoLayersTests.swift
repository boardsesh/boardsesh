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
            if let picture = CMSampleBufferGetImageBuffer(sample) { pictures.append(picture) }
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
