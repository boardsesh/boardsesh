import AVFoundation
import CoreImage

/// The first two frames of an HDR clip, in BT.709. They come up at the start, or behind the opening.
///
/// AVFoundation gives a compositor BT.709 from the second frame on, but the first one as it is stored,
/// only labelled BT.709. Drawn like that it flashes. AVAssetReader converts the first frame too, and to
/// the same colours as the rest. Two, because AVFoundation drops the clip's first frame when a hidden one
/// comes up right before it, under the opening. Then it is the second that comes as it is stored.
struct FirstFrames {
    /// In order, each up to when the next one comes up.
    private let frames: [(picture: CVPixelBuffer, until: CMTime)]

    /// nil once they are over.
    func picture(at time: CMTime) -> CVPixelBuffer? { frames.first { time + Self.clockSlack < $0.until }?.picture }

    /// Frame times are rounded to the file's own clock, so allow for less than half a frame.
    private static let clockSlack = CMTime(value: 1, timescale: 2_000)

    /// nil for a clip that is not HDR.
    static func read(
        _ track: AVCompositionTrack, of composition: AVComposition, at start: CMTime
    ) async throws -> FirstFrames? {
        guard try await track.load(.mediaCharacteristics).contains(.containsHDRVideo) else { return nil }
        let reader = try AVAssetReader(asset: composition)
        reader.timeRange = CMTimeRange(start: start, end: composition.duration)
        let frames = AVAssetReaderTrackOutput(track: track, outputSettings: LayerCompositor.sourceFormat.merging([
            AVVideoColorPropertiesKey: [
                AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
                AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
                AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
            ],
        ]) { mine, _ in mine })
        reader.add(frames)
        reader.startReading()
        defer { reader.cancelReading() }
        var found: [(picture: CVPixelBuffer, until: CMTime)] = []
        var last: CVPixelBuffer?
        while let sample = frames.copyNextSampleBuffer() {
            guard let picture = CMSampleBufferGetImageBuffer(sample) else { continue }
            let time = CMSampleBufferGetPresentationTimeStamp(sample)
            // A reader may begin with what was on screen just before.
            if let last, time > start + clockSlack { found.append((last, time)) }
            if found.count == 2 { return FirstFrames(frames: found) }
            last = picture
        }
        // A read that broke off would hold its last frame up to the end.
        guard let last, reader.status != .failed else {
            throw reader.error ?? VideoCutError.cut("The first frame of the video could not be read")
        }
        return FirstFrames(frames: found + [(last, .positiveInfinity)])
    }
}

/// A stretch of the cut for `LayerCompositor`: the clip with its layers, or the opening before it.
final class LayerInstruction: NSObject, AVVideoCompositionInstructionProtocol, @unchecked Sendable {
    let timeRange: CMTimeRange
    let enablePostProcessing = false
    /// Layers come and go between two frames of a still picture, so no frame may be reused.
    let containsTweening = true
    /// None for the opening: it covers the whole frame.
    let requiredSourceTrackIDs: [NSValue]?
    let passthroughTrackID = kCMPersistentTrackID_Invalid

    fileprivate let track: CMPersistentTrackID?
    fileprivate let clipSize: CGSize
    fileprivate let toFrame: CGAffineTransform
    fileprivate let frame: CGSize
    fileprivate let painter: LayerPainter
    fileprivate let first: FirstFrames?

    /// `toFrame` moves the clip, `clipSize` large as stored, to its place in the finished frame, both from the top left.
    init(
        timeRange: CMTimeRange, track: CMPersistentTrackID?, clipSize: CGSize, toFrame: CGAffineTransform,
        frame: CGSize, painter: LayerPainter, first: FirstFrames?
    ) {
        self.timeRange = timeRange
        self.track = track
        requiredSourceTrackIDs = track.map { [NSNumber(value: $0)] } ?? []
        self.clipSize = clipSize
        self.toFrame = toFrame
        self.frame = frame
        self.painter = painter
        self.first = first
    }
}

/// Draws the clip in its place and the layers on top.
///
/// Not AVVideoCompositionCoreAnimationTool, the usual way to put layers on a video: measured on an
/// SDR and an HDR clip, it changes the colours of the video itself (pure blue came out as 5, 45, 254)
/// and of the layers (grey 128 as 135), and takes twice as long.
final class LayerCompositor: NSObject, AVVideoCompositing {
    // No colour conversion anywhere: a layer's sRGB numbers go into the video as they are, which is
    // also what the Android half does. So a sticker is the same whichever phone made the video, and
    // equals its PNG on every player that shows the stored numbers. Apple's own player reads all
    // video with a slightly lighter curve, which lifts a middle grey from 128 to 137.
    private let context = CIContext(options: [
        .workingColorSpace: NSNull(), .outputColorSpace: NSNull(), .cacheIntermediates: false,
    ])
    private static let raw: [CIImageOption: Any] = [.colorSpace: NSNull()]

    fileprivate static let sourceFormat: [String: any Sendable] = [
        kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange),
        kCVPixelBufferMetalCompatibilityKey as String: true,
    ]
    // Without a claim to HDR support AVFoundation hands over HDR clips as BT.709, all but `FirstFrames`.
    let sourcePixelBufferAttributes: [String: any Sendable]? = sourceFormat
    let requiredPixelBufferAttributesForRenderContext: [String: any Sendable] = [
        kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32BGRA),
        kCVPixelBufferMetalCompatibilityKey as String: true,
    ]

    func renderContextChanged(_ newRenderContext: AVVideoCompositionRenderContext) {}

    func startRequest(_ request: AVAsynchronousVideoCompositionRequest) {
        do {
            request.finish(withComposedVideoFrame: try compose(request))
        } catch {
            request.finish(with: error)
        }
    }

    private func compose(_ request: AVAsynchronousVideoCompositionRequest) throws -> CVPixelBuffer {
        guard let edit = request.videoCompositionInstruction as? LayerInstruction,
              let output = request.renderContext.newPixelBuffer()
        else { throw VideoCutError.cut("A frame of the video could not be drawn") }
        let bounds = CGRect(origin: .zero, size: edit.frame)
        let black = CIImage(color: .black).cropped(to: bounds)
        let video = try edit.track.map {
            try clip(from: $0, of: edit, for: request, in: bounds).composited(over: black)
        } ?? black
        // The painter takes the opening off half a millisecond early, and a frame of the clip under it can come
        // up in that time. The opening never changes, so ask for how it starts.
        let time = edit.track == nil ? edit.timeRange.start : request.compositionTime
        let layers = try edit.painter.picture(at: time.seconds)
        let image = layers.map { CIImage(cvPixelBuffer: $0, options: Self.raw).composited(over: video) } ?? video
        context.render(image, to: output, bounds: bounds, colorSpace: nil)
        return output
    }

    /// The clip in its place.
    private func clip(
        from track: CMPersistentTrackID, of edit: LayerInstruction,
        for request: AVAsynchronousVideoCompositionRequest, in bounds: CGRect
    ) throws -> CIImage {
        guard let source = edit.first?.picture(at: request.compositionTime) ?? request.sourceFrame(byTrackID: track)
        else { throw VideoCutError.cut("A frame of the video could not be read") }
        // A clip can store more of the picture than players show. `clipSize` is only the part they show.
        let shown = CVImageBufferGetCleanRect(source)
        let clip = CIImage(cvPixelBuffer: source, options: Self.raw).cropped(to: shown)
            .transformed(by: CGAffineTransform(translationX: -shown.minX, y: -shown.minY))
        // Core Image counts up from the bottom, and a clip may be stored with pixels that are not square.
        let place = CGAffineTransform(
            a: edit.clipSize.width / clip.extent.width, b: 0, c: 0, d: -edit.clipSize.height / clip.extent.height,
            tx: 0, ty: edit.clipSize.height
        ).concatenating(edit.toFrame).concatenating(CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: 0, ty: bounds.height))
        // Stretched past its edges first, or the outer pixels would blend with nothing and darken.
        return clip.clampedToExtent()
            .transformed(by: place, highQualityDownsample: true)
            .cropped(to: clip.extent.applying(place).integral.intersection(bounds))
    }
}
