import CoreGraphics
import CoreMedia
import CoreVideo
import Foundation
import ImageIO
import zlib

// No Expo import here either: tests/VideoLayersTests.swift compiles this file on macOS.

/// The finished size, and how the clip sits in it.
struct VideoFrame {
    let width: Int
    let height: Int
    /// true crops the clip to fill the frame, false shows all of it on black.
    let fills: Bool
    /// The part of the clip that stays in view when it is cropped, 0 to 1 from the top left.
    let focus: CGPoint
    /// How much larger than it takes to fill the frame, around the focus. `zoom(of:)` says how much of it a clip gets.
    var zoom = 1.0

    private static let mostZoom = 2.0
    /// This many of the clip's own pixels stay across the frame.
    private static let leastPixelsAcross = 540.0

    var size: CGSize { CGSize(width: width, height: height) }

    /// H.264 needs even edges, and the 1080p export preset scales anything larger down on its own.
    func check() throws {
        guard [width, height].allSatisfy({ $0 > 0 && $0 % 2 == 0 }),
              CGFloat(min(width, height)) <= VideoCutJob.maxShortEdge,
              CGFloat(max(width, height)) <= VideoCutJob.maxLongEdge
        else { throw VideoCutError.frame("The frame must be even and at most 1080 x 1920 either way up") }
    }

    /// At least 1, and never so far in that too few pixels of an upright clip of `clip` size are left.
    func zoom(of clip: CGSize) -> Double {
        let pixelsAcross = size.width / max(size.width / clip.width, size.height / clip.height)
        return max(1, min(zoom, Self.mostZoom, pixelsAcross / Self.leastPixelsAcross))
    }

    /// Moves an upright clip of `clip` size to its place in the frame. Both have their origin at the top left.
    /// The same sum as `placeVideo()` in packages/shared/video-edit, and tested with the same numbers.
    func placement(of clip: CGSize) -> CGAffineTransform {
        let (across, down) = (size.width / clip.width, size.height / clip.height)
        let scale = fills ? max(across, down) * zoom(of: clip) : min(across, down)
        // Negative where the clip is cropped, positive where it leaves a bar.
        let spare = CGSize(width: size.width - clip.width * scale, height: size.height - clip.height * scale)
        return CGAffineTransform(
            a: scale, b: 0, c: 0, d: scale,
            tx: spare.width * (fills ? focus.x : 0.5), ty: spare.height * (fills ? focus.y : 0.5)
        )
    }
}

/// A picture on top of the video. Places and sizes are shares of the finished frame, from its top left.
struct VideoLayer {
    let imageUri: String
    let center: CGPoint
    /// Share of the frame's width. The height follows the picture.
    let width: Double
    /// Clockwise.
    let rotationDegrees: Double
    /// Seconds from where the clip starts. The layer is gone in the frame at `end`, nil keeps it to the last frame.
    let start: Double
    let end: Double?
    /// Shows all of the picture, as large as fits, with black around it and nothing of the video. It has no
    /// use for a place, a size or a turn.
    var coversFrame = false

    /// Frame times are rounded to the file's own clock, so allow for less than half a frame.
    private static let clockSlack = 0.0005

    func isShown(at seconds: Double) -> Bool {
        seconds >= start - Self.clockSlack && seconds < (end ?? .infinity) - Self.clockSlack
    }

    /// The same layer on a clip that starts `lead` seconds into the finished video. Never before the clip.
    func later(by lead: Double) -> VideoLayer {
        VideoLayer(imageUri: imageUri, center: center, width: width, rotationDegrees: rotationDegrees,
                   start: max(0, start) + lead, end: end.map { $0 + lead })
    }
}

/// A picture that fills the frame before the clip starts. It adds its time to the video.
struct VideoOpening {
    static let longest = 10.0

    let imageUri: String
    let seconds: Double

    func length() throws -> CMTime {
        guard seconds.isFinite, seconds > 0, seconds <= Self.longest else {
            throw VideoCutError.layer("The opening cannot be \(seconds) seconds long")
        }
        return CMTime(seconds: seconds, preferredTimescale: 60_000)
    }

    fileprivate var layer: VideoLayer {
        VideoLayer(imageUri: imageUri, center: CGPoint(x: 0.5, y: 0.5), width: 1, rotationDegrees: 0,
                   start: 0, end: seconds, coversFrame: true)
    }
}

/// Paints all layers on screen at one moment into one see-through picture as large as the frame.
///
/// It paints again only when a layer comes or goes. So twenty full-size layers cost each frame as
/// much as one does, and only one picture is held at frame size.
final class LayerPainter: @unchecked Sendable {
    /// Decoded pictures kept between paintings: eight full frames. What doesn't fit is decoded again.
    private static let memoryLimit = 8 * 1080 * 1920 * 4
    /// No picture is decoded larger than this, however far a layer sticks out of the frame.
    private static let maxDecodedEdge: CGFloat = 3840

    private struct Placed {
        let layer: VideoLayer
        let source: CGImageSource
        let size: CGSize
    }

    private let frame: CGSize
    private let placed: [Placed]
    /// By file and size: a mark that moves is one picture in up to 45 layers.
    private let decoded = NSCache<NSString, CGImage>()
    private let lock = NSLock()
    private var painted: (shown: [Int], picture: CVPixelBuffer)?

    /// Decodes every picture once, so a missing or broken one stops the cut before it starts.
    init(_ layers: [VideoLayer], opening: VideoOpening? = nil, frame: CGSize, roots: [URL]) throws {
        self.frame = frame
        var opened: [String: CGImageSource] = [:]
        placed = try (layers + (opening.map { [$0.layer] } ?? [])).map { layer in
            guard let source = opened[layer.imageUri] ?? Self.open(layer.imageUri, roots: roots),
                  let facts = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
                  let across = facts[kCGImagePropertyPixelWidth] as? CGFloat,
                  let down = facts[kCGImagePropertyPixelHeight] as? CGFloat, across > 0, down > 0
            else { throw Self.unreadable(layer) }
            opened[layer.imageUri] = source
            let wanted: CGFloat = layer.coversFrame ? min(frame.width, frame.height * across / down) : frame.width * layer.width
            let width = max(1, wanted.rounded())
            return Placed(layer: layer, source: source, size: CGSize(width: width, height: max(1, (width * down / across).rounded())))
        }
        decoded.totalCostLimit = Self.memoryLimit
        for index in placed.indices { _ = try image(index) }
    }

    /// nil when no layer is on screen.
    func picture(at seconds: Double) throws -> CVPixelBuffer? {
        lock.lock()
        defer { lock.unlock() }
        let shown = placed.indices.filter { placed[$0].layer.isShown(at: seconds) }
        guard !shown.isEmpty else { return nil }
        if let painted, painted.shown == shown { return painted.picture }
        let picture = try paint(shown)
        painted = (shown, picture)
        return picture
    }

    private func paint(_ shown: [Int]) throws -> CVPixelBuffer {
        var buffer: CVPixelBuffer?
        CVPixelBufferCreate(nil, Int(frame.width), Int(frame.height), kCVPixelFormatType_32BGRA, [
            kCVPixelBufferIOSurfacePropertiesKey: [:] as CFDictionary, kCVPixelBufferMetalCompatibilityKey: true,
        ] as CFDictionary, &buffer)
        guard let buffer else { throw VideoCutError.cut("There is not enough memory for the layers") }
        CVPixelBufferLockBaseAddress(buffer, [])
        defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
        // A picture with colours of its own, such as Display P3, becomes sRGB here.
        guard let sRGB = CGColorSpace(name: CGColorSpace.sRGB), let canvas = CGContext(
            data: CVPixelBufferGetBaseAddress(buffer), width: Int(frame.width), height: Int(frame.height),
            bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(buffer), space: sRGB,
            bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
        ) else { throw VideoCutError.cut("The layers could not be drawn") }
        canvas.clear(CGRect(origin: .zero, size: frame))
        canvas.interpolationQuality = .high
        for index in shown {
            let (layer, size) = (placed[index].layer, placed[index].size)
            if layer.coversFrame {
                canvas.setFillColor(red: 0, green: 0, blue: 0, alpha: 1)
                canvas.fill(CGRect(origin: .zero, size: frame))
            }
            canvas.saveGState()
            // Core Graphics counts up from the bottom, where a positive angle turns anticlockwise.
            canvas.translateBy(x: layer.center.x * frame.width, y: (1 - layer.center.y) * frame.height)
            canvas.rotate(by: -layer.rotationDegrees * .pi / 180)
            canvas.draw(try image(index), in: CGRect(x: -size.width / 2, y: -size.height / 2, width: size.width, height: size.height))
            canvas.restoreGState()
        }
        return buffer
    }

    /// The picture of one layer, no larger than it is drawn.
    private func image(_ index: Int) throws -> CGImage {
        let size = placed[index].size
        let key = "\(size.width) x \(size.height) \(placed[index].layer.imageUri)" as NSString
        if let known = decoded.object(forKey: key) { return known }
        let image = CGImageSourceCreateThumbnailAtIndex(placed[index].source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceThumbnailMaxPixelSize: min(max(size.width, size.height), Self.maxDecodedEdge),
            kCGImageSourceShouldCacheImmediately: true,
        ] as CFDictionary)
        guard let image else { throw Self.unreadable(placed[index].layer) }
        decoded.setObject(image, forKey: key, cost: image.bytesPerRow * image.height)
        return image
    }

    private static func open(_ imageUri: String, roots: [URL]) -> CGImageSource? {
        guard let file = try? VideoCutJob.localFile(imageUri, inside: roots), isWholePNG(file) else { return nil }
        return CGImageSourceCreateWithURL(file as CFURL, nil)
    }

    /// Whether every part of the file is there and undamaged. ImageIO doesn't say: a PNG that was
    /// cut short still decodes, with its lower part missing.
    private static func isWholePNG(_ file: URL) -> Bool {
        guard let data = try? Data(contentsOf: file, options: .mappedIfSafe),
              data.starts(with: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) else { return false }
        return data.withUnsafeBytes { bytes in
            func number(at offset: Int) -> Int {
                Int(UInt32(bigEndian: bytes.loadUnaligned(fromByteOffset: offset, as: UInt32.self)))
            }
            // Each chunk is a length, a name, the content, and a checksum of the name and the content.
            var chunk = 8
            while chunk + 12 <= bytes.count {
                let length = number(at: chunk)
                guard chunk + 12 + length <= bytes.count else { return false }
                let named = UnsafeRawBufferPointer(rebasing: bytes[(chunk + 4)..<(chunk + 8 + length)])
                let sum = crc32(0, named.bindMemory(to: UInt8.self).baseAddress, uInt(named.count))
                guard Int(sum) == number(at: chunk + 8 + length) else { return false }
                if named.starts(with: Array("IEND".utf8)) { return true }
                chunk += 12 + length
            }
            return false
        }
    }

    private static func unreadable(_ layer: VideoLayer) -> VideoCutError {
        .layer("The picture \(URL(string: layer.imageUri)?.lastPathComponent ?? "") is missing or cannot be read")
    }
}
