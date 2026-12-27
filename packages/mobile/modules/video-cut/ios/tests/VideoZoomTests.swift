import AVFoundation
import Foundation
import ImageIO

// Runs from VideoCutterTests.swift. The clip here has a square of its own brightness in each of 64 places,
// so what a finished frame shows says which part of the clip it is.

/// `src/test-cases/placement.json` of packages/shared/video-edit, which JS and Kotlin are tested with too.
private struct Placements: Decodable {
    struct Size: Decodable { let width: Double, height: Double }
    struct Place: Decodable { let left: Double, top: Double, width: Double, height: Double }
    struct Case: Decodable {
        let name: String
        let clip: Size
        let fit: String
        let focusX: Double, focusY: Double
        let zoom: Double
        let given: Double?
        let place: Place
    }
    let frame: Size
    let cases: [Case]

    static func read() throws -> Placements {
        var packages = URL(fileURLWithPath: #filePath)
        // packages/mobile/modules/video-cut/ios/tests/VideoZoomTests.swift
        for _ in 0..<6 { packages.deleteLastPathComponent() }
        let file = packages.appendingPathComponent("shared/video-edit/src/test-cases/placement.json")
        return try JSONDecoder().decode(Placements.self, from: Data(contentsOf: file))
    }
}

func testZoomPlacement() async throws {
    let table = try Placements.read()
    expect(table.cases.count > 20, "only \(table.cases.count) cases")
    for each in table.cases {
        let clip = CGSize(width: each.clip.width, height: each.clip.height)
        func frame(zoom: Double) -> VideoFrame {
            VideoFrame(width: Int(table.frame.width), height: Int(table.frame.height), fills: each.fit == "fill",
                       focus: CGPoint(x: each.focusX, y: each.focusY), zoom: zoom)
        }
        if let given = each.given {
            let got = frame(zoom: each.zoom).zoom(of: clip)
            expect(abs(got - given) < 0.00001, "\(each.name): zooms \(got), not \(given)")
        }
        let got = CGRect(origin: .zero, size: clip).applying(frame(zoom: each.zoom).placement(of: clip))
        for (edge, at, want) in [("left", got.minX, each.place.left), ("top", got.minY, each.place.top),
                                 ("width", got.width, each.place.width), ("height", got.height, each.place.height)] {
            expect(abs(at - want) < 0.01, "\(each.name): \(edge) is \(at), not \(want)")
        }

        // Without a zoom, to the last bit what it was before there was one.
        let (across, down) = (table.frame.width / clip.width, table.frame.height / clip.height)
        let fills = each.fit == "fill"
        let scale = fills ? max(across, down) : min(across, down)
        let before = CGAffineTransform(
            a: scale, b: 0, c: 0, d: scale,
            tx: (table.frame.width - clip.width * scale) * (fills ? each.focusX : 0.5),
            ty: (table.frame.height - clip.height * scale) * (fills ? each.focusY : 0.5))
        expect(frame(zoom: 1).placement(of: clip) == before, "\(each.name): moved without a zoom")
    }
}

/// How many squares there are across and down.
private let squares = 8

/// The brightness of the square at these shares of the upright clip, from its top left.
private func brightness(_ x: Double, _ y: Double) -> Int {
    let (column, row) = (min(squares - 1, Int(x * Double(squares))), min(squares - 1, Int(y * Double(squares))))
    // Neighbours are far apart, so a place that is one square off shows.
    return 24 + 3 * ((column * 37 + row * 11) % 64)
}

/// A few frames of 64 squares. `width` and `height` are upright, and it is stored turned back by `degrees`.
private func makeSquares(in folder: URL, width: Int, height: Int, degrees: Int) async throws -> URL {
    let url = folder.appendingPathComponent("\(width)x\(height) \(degrees).mp4")
    let sideways = degrees % 180 != 0
    let (across, down) = sideways ? (height, width) : (width, height)
    let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
    let picture = AVAssetWriterInput(mediaType: .video, outputSettings: [
        AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: across, AVVideoHeightKey: down,
    ])
    picture.transform = CGAffineTransform(rotationAngle: Double(degrees) * .pi / 180)
    let format: [String: Any] = [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
        kCVPixelBufferWidthKey as String: across, kCVPixelBufferHeightKey as String: down,
    ]
    let pixels = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: picture, sourcePixelBufferAttributes: format)
    writer.add(picture)
    expect(writer.startWriting(), "writer did not start: \(String(describing: writer.error))")
    writer.startSession(atSourceTime: .zero)
    var buffer: CVPixelBuffer?
    CVPixelBufferPoolCreatePixelBuffer(nil, pixels.pixelBufferPool!, &buffer)
    CVPixelBufferLockBaseAddress(buffer!, [])
    let light = CVPixelBufferGetBaseAddressOfPlane(buffer!, 0)!.assumingMemoryBound(to: UInt8.self)
    let stride = CVPixelBufferGetBytesPerRowOfPlane(buffer!, 0)
    for row in 0..<down {
        for column in 0..<across {
            let (x, y) = ((Double(column) + 0.5) / Double(across), (Double(row) + 0.5) / Double(down))
            // Where a stored pixel is once a player has turned the picture clockwise.
            let (uprightX, uprightY) = [0: (x, y), 90: (1 - y, x), 180: (1 - x, 1 - y), 270: (y, 1 - x)][degrees]!
            light[row * stride + column] = UInt8(brightness(uprightX, uprightY))
        }
    }
    memset(CVPixelBufferGetBaseAddressOfPlane(buffer!, 1)!, 128,
           CVPixelBufferGetBytesPerRowOfPlane(buffer!, 1) * CVPixelBufferGetHeightOfPlane(buffer!, 1))
    CVPixelBufferUnlockBaseAddress(buffer!, [])
    for frame in 0..<6 {
        while !picture.isReadyForMoreMediaData {
            expect(writer.status == .writing, "the clip stopped: \(String(describing: writer.error))")
            try await Task.sleep(nanoseconds: 1_000_000)
        }
        expect(pixels.append(buffer!, withPresentationTime: CMTime(value: Int64(frame), timescale: 30)), "append")
    }
    picture.markAsFinished()
    writer.endSession(atSourceTime: CMTime(value: 6, timescale: 30))
    await writer.finishWriting()
    expect(writer.status == .completed, "clip was not written: \(String(describing: writer.error))")
    return url
}

/// The brightness of the third frame of a finished file at shares of the frame, from its top left.
private func reader(_ url: URL) async throws -> (Double, Double) -> Int {
    let asset = AVURLAsset(url: url)
    let reader = try AVAssetReader(asset: asset)
    let output = AVAssetReaderTrackOutput(track: try await asset.loadTracks(withMediaType: .video)[0], outputSettings: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
    ])
    output.alwaysCopiesSampleData = true
    reader.add(output)
    reader.startReading()
    var picture: CVPixelBuffer?
    for _ in 0..<3 { picture = output.copyNextSampleBuffer().flatMap(CMSampleBufferGetImageBuffer) }
    guard let picture else { preconditionFailure("\(url.lastPathComponent) has fewer than 3 frames") }
    let (width, height) = (CVPixelBufferGetWidth(picture), CVPixelBufferGetHeight(picture))
    expect(width == 1080 && height == 1920, "the frame is \(width) x \(height)")
    return { x, y in
        CVPixelBufferLockBaseAddress(picture, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(picture, .readOnly) }
        let offset = Int(y * Double(height)) * CVPixelBufferGetBytesPerRowOfPlane(picture, 0) + Int(x * Double(width))
        return Int(CVPixelBufferGetBaseAddressOfPlane(picture, 0)!.load(fromByteOffset: offset, as: UInt8.self))
    }
}

/// Real files, turned every way, with and without a sticker. The clip zooms, the sticker stays.
func testZoom() async throws {
    let folder = try scratchFolder("zoom")
    // Grey 128 is stored as 16 + 128 * 219 / 255.
    let (sticker, stickerLight) = (try makePlainSticker(in: folder), 126)
    let layer = VideoLayer(imageUri: sticker.absoluteString, center: CGPoint(x: 0.75, y: 0.25), width: 0.2,
                           rotationDegrees: 0, start: 0, end: nil)
    /// Inside the sticker, just inside its edges, and just outside them. It is square, so 0.2 across is 0.1125 down.
    let on = [(0.75, 0.25), (0.66, 0.25), (0.84, 0.25), (0.75, 0.2), (0.75, 0.3)]
    let beside = [(0.64, 0.25), (0.86, 0.25), (0.75, 0.185), (0.75, 0.315)]

    // How the clip was filmed, and how far it goes in when it is asked for 2.
    for (width, height, degrees, given) in [(1080, 1920, 0, 2.0), (1080, 1920, 90, 2), (1080, 1920, 270, 2),
                                            (1920, 1080, 0, 1.125), (1920, 1080, 180, 1.125),
                                            (1080, 1080, 90, 1.125), (1080, 1440, 90, 1.5)] {
        let clip = try await makeSquares(in: folder, width: width, height: height, degrees: degrees)
        for (focus, zoom, layers) in [(CGPoint(x: 0.5, y: 0.5), 1.0, [layer]), (CGPoint(x: 0.5, y: 0.5), 2, []),
                                      (CGPoint(x: 0, y: 1), 2, [layer]), (CGPoint(x: 1, y: 0), 2, [])] {
            let request = VideoCutRequest(
                sourceUri: clip.absoluteString, start: 0, end: 0.2, muted: true, sourceRoots: [folder],
                outputFolder: folder.appendingPathComponent("video-cut"),
                frame: VideoFrame(width: 1080, height: 1920, fills: true, focus: focus, zoom: zoom), layers: layers)
            let shown = try await reader(try await VideoCutJob().run(request) { _ in }.url)
            // The share of the clip in view: the largest 9:16 in it, smaller by the zoom.
            let aspect = Double(width) / Double(height) * 16 / 9
            let zoomed = zoom == 1 ? 1 : given
            let (across, down) = (min(1, 1 / aspect) / zoomed, min(1, aspect) / zoomed)
            let what = "\(width) x \(height) at \(degrees), focus \(focus), zoom \(zoom), \(layers.count) layers"
            var compared = 0
            func compare(_ x: Double, _ y: Double) {
                let (clipX, clipY) = ((1 - across) * focus.x + x * across, (1 - down) * focus.y + y * down)
                // Scaling and the encoder blend squares where they meet.
                func isInside(_ at: Double, _ view: Double) -> Bool {
                    let part = (at * Double(squares)).truncatingRemainder(dividingBy: 1)
                    let margin = 12.0 / 1080 * view * Double(squares)
                    return part > margin && part < 1 - margin
                }
                guard isInside(clipX, across), isInside(clipY, down) else { return }
                let (got, want) = (shown(x, y), brightness(clipX, clipY))
                expect(abs(got - want) <= 3, "\(what): \(x), \(y) is \(got), not \(want)")
                compared += 1
            }
            for row in 0..<20 {
                for column in 0..<12 {
                    let (x, y) = ((Double(column) + 0.5) / 12, (Double(row) + 0.5) / 20)
                    let isUnder = !layers.isEmpty && abs(x - 0.75) < 0.12 && abs(y - 0.25) < 0.07
                    if !isUnder { compare(x, y) }
                }
            }
            expect(compared > 100, "\(what): only \(compared) places compared")
            guard !layers.isEmpty else { continue }
            for (x, y) in on { expect(abs(shown(x, y) - stickerLight) <= 3, "\(what): no sticker at \(x), \(y)") }
            for (x, y) in beside { compare(x, y) }
        }
    }
    try FileManager.default.removeItem(at: folder.deletingLastPathComponent())
}

private func makePlainSticker(in folder: URL) throws -> URL {
    let canvas = CGContext(
        data: nil, width: 216, height: 216, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    canvas.setFillColor(red: 128 / 255, green: 128 / 255, blue: 128 / 255, alpha: 1)
    canvas.fill(CGRect(x: 0, y: 0, width: 216, height: 216))
    let url = folder.appendingPathComponent("plain.png")
    let file = CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil)!
    CGImageDestinationAddImage(file, canvas.makeImage()!, nil)
    expect(CGImageDestinationFinalize(file), "sticker was not written")
    return url
}
