import AVFoundation
import Foundation

// No Expo import here: this file also compiles on macOS, where
// tests/VideoCutterTests.swift runs it against generated clips.

enum VideoCutError: Error {
    case source(String)
    case range(String)
    case cancelled
    case noSpace
    case frame(String)
    case layer(String)
    case snapshot(String)
    case cut(String)
    /// Only from `saveVideo`.
    case permission

    var code: String {
        switch self {
        case .source: return "ERR_SOURCE"
        case .range: return "ERR_RANGE"
        case .cancelled: return "ERR_CANCELLED"
        case .noSpace: return "ERR_NO_SPACE"
        case .frame: return "ERR_FRAME"
        case .layer: return "ERR_LAYER"
        case .snapshot: return "ERR_SNAPSHOT"
        case .cut: return "ERR_CUT"
        case .permission: return "ERR_PERMISSION"
        }
    }

    var message: String {
        switch self {
        case .source(let reason), .range(let reason), .frame(let reason), .layer(let reason),
             .snapshot(let reason), .cut(let reason):
            return reason
        case .cancelled: return "The cut was cancelled"
        case .permission: return "The app may not add to the photos"
        case .noSpace: return "Not enough free space to write the video"
        }
    }

    /// AVFoundation nests the useful error, so walk the chain before calling it a plain failure.
    /// `plain` names that one: a picture that cannot be written must not blame the clip.
    static func from(_ failure: Error?, else plain: (String) -> VideoCutError = VideoCutError.cut) -> VideoCutError {
        if let known = failure as? VideoCutError { return known }
        var next = failure as NSError?
        while let error = next {
            switch (error.domain, error.code) {
            case (AVFoundationErrorDomain, AVError.Code.diskFull.rawValue),
                 (NSCocoaErrorDomain, NSFileWriteOutOfSpaceError),
                 (NSPOSIXErrorDomain, Int(ENOSPC)):
                return .noSpace
            default:
                next = error.userInfo[NSUnderlyingErrorKey] as? NSError
            }
        }
        // Never the system's own words. They can hold the file name of a video in the climber's library, and
        // this text goes into crash reports.
        var codes: [String] = []
        next = failure as NSError?
        while let error = next, codes.count < 6 {
            codes.append("\(error.domain) \(error.code)")
            next = error.userInfo[NSUnderlyingErrorKey] as? NSError
        }
        return plain(codes.isEmpty ? "The video could not be exported" : codes.joined(separator: ", "))
    }
}

struct VideoCutRequest {
    let sourceUri: String
    /// A video of the phone's library that is open right now. nil for a file of the app itself.
    var opened: AVURLAsset?
    let start: Double
    let end: Double
    let muted: Bool
    /// Folders the source and the layers may live in. Anything else is refused.
    let sourceRoots: [URL]
    let outputFolder: URL
    /// About what the copy may weigh. The encoder gives up detail for it, down to a point: a restless picture
    /// ends up over the limit. nil leaves the size to the 1080p preset.
    var maxBytes: Int?
    /// nil keeps the clip's own shape.
    var frame: VideoFrame?
    /// Drawn in this order, the last one on top. Their times start with the clip, so after the opening.
    var layers: [VideoLayer] = []
    /// A picture that fills the frame before the clip starts.
    var opening: VideoOpening?
}

struct VideoCutResult {
    let url: URL
    let seconds: Double
    let width: Int
    let height: Int
    let bytes: Int
}

/// One cut. `cancel` may arrive on any thread, before, during or after `run`.
final class VideoCutJob: @unchecked Sendable {
    static let maxShortEdge: CGFloat = 1080
    /// The 1080p export preset fits everything inside 1920 x 1080, either way up.
    static let maxLongEdge: CGFloat = 1920
    /// SDR as every player knows it.
    static let standardColour = [
        AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
        AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
        AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
    ]
    /// Clip lengths reach JS rounded, so an end this far past the clip means "to the end".
    static let endTolerance = 0.1
    /// The most a cut may lack at its end. The last frame of one can count for nothing.
    private static let shortTolerance = 0.1
    private static let progressInterval: UInt64 = 250_000_000

    private let lock = NSLock()
    private var cancelled = false
    private var exporting: AVAssetExportSession?
    private var waiting: CheckedContinuation<Void, Never>?
    /// Starts and stops the export, one after the other: AVFoundation ignores a cancel that lands before the start.
    private let exports: DispatchQueue

    /// Every cut has a queue of its own: a start that hangs must not hold up the next cut.
    init(exports: DispatchQueue = DispatchQueue(label: "com.boardsesh.video-cut")) {
        self.exports = exports
    }

    /// Never waits for AVFoundation, because JS calls this on its own thread. We have seen a start take 14 seconds.
    func cancel() {
        lock.lock()
        cancelled = true
        let session = exporting
        lock.unlock()
        if let session { exports.async { session.cancelExport() } }
        stopWaiting()
    }

    /// The export has ended, or nobody wants it any more. Whichever comes first.
    private func stopWaiting() {
        lock.lock()
        let done = waiting
        waiting = nil
        lock.unlock()
        done?.resume()
    }

    func run(_ request: VideoCutRequest, onProgress: @escaping (Double) -> Void) async throws -> VideoCutResult {
        do {
            let source = try request.opened ?? AVURLAsset(url: Self.localFile(request.sourceUri, inside: request.sourceRoots))
            let edit = try await VideoCutEdit(source: source, request: request)
            try FileManager.default.createDirectory(at: request.outputFolder, withIntermediateDirectories: true)
            let output = request.outputFolder.appendingPathComponent("\(UUID().uuidString).mp4")
            do {
                try await export(edit, to: output, maxBytes: request.maxBytes, onProgress: onProgress)
                // Apple doesn't say how it keeps a file under its limit. We only ever saw it give up detail, but
                // a climb that lost its top must not be posted as if it were whole.
                let asked = edit.composition.duration.seconds
                if request.maxBytes != nil, !(try await Self.isWhole(AVURLAsset(url: output), asked: asked)) {
                    throw VideoCutError.cut("The picture ends before the \(asked) seconds that were asked for")
                }
                return try await Self.describe(output)
            } catch {
                try? FileManager.default.removeItem(at: output)
                throw error
            }
        } catch {
            throw isCancelled ? VideoCutError.cancelled : VideoCutError.from(error)
        }
    }

    private var isCancelled: Bool {
        lock.lock()
        defer { lock.unlock() }
        return cancelled
    }

    private func export(
        _ edit: VideoCutEdit, to output: URL, maxBytes: Int?, onProgress: @escaping (Double) -> Void
    ) async throws {
        guard let session = AVAssetExportSession(
            asset: edit.composition, presetName: AVAssetExportPreset1920x1080
        ) else {
            throw VideoCutError.cut("This video cannot be exported")
        }
        session.outputURL = output
        session.outputFileType = .mp4
        session.videoComposition = edit.videoComposition
        // Without this the file ends when AVFoundation thinks the last frame does, not at the requested end.
        session.timeRange = CMTimeRange(start: .zero, duration: edit.composition.duration)
        if let maxBytes { session.fileLengthLimit = Int64(maxBytes) }

        let progress = Task {
            while true {
                try await Task.sleep(nanoseconds: Self.progressInterval)
                onProgress(Double(session.progress))
            }
        }
        defer { progress.cancel() }

        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            lock.lock()
            waiting = done
            exporting = session
            lock.unlock()
            exports.async { [self] in
                guard !isCancelled else { return stopWaiting() }
                session.exportAsynchronously { [self] in
                    // `run` has already deleted the file of a cancelled cut, but the export could still write to it.
                    if isCancelled { try? FileManager.default.removeItem(at: output) }
                    stopWaiting()
                }
            }
        }
        guard !isCancelled else { throw VideoCutError.cancelled }
        guard session.status == .completed else { throw VideoCutError.from(session.error) }
    }

    /// The real file behind a `file://` URI, or an error when it is not inside `roots`.
    static func localFile(_ uri: String, inside roots: [URL]) throws -> URL {
        guard let url = URL(string: uri), url.isFileURL, let path = realPath(url.path) else {
            throw VideoCutError.source("The video is not a readable local file")
        }
        guard roots.contains(where: { root in realPath(root.path).map { path.hasPrefix($0 + "/") } ?? false }) else {
            throw VideoCutError.source("The video is outside the app's own folders")
        }
        let file = URL(fileURLWithPath: path)
        guard let kind = try? file.resourceValues(forKeys: [.isRegularFileKey]), kind.isRegularFile == true else {
            throw VideoCutError.source("The video is not a readable local file")
        }
        return file
    }

    /// Follows every symlink. nil when the file does not exist.
    private static func realPath(_ path: String) -> String? {
        guard let resolved = realpath(path, nil) else { return nil }
        defer { free(resolved) }
        return String(cString: resolved)
    }

    /// Goes by the picture. A file is as long as its longest track, so sound that runs on would hide a picture
    /// that ends too soon.
    static func isWhole(_ copy: AVAsset, asked: Double) async throws -> Bool {
        guard let picture = try await copy.loadTracks(withMediaType: .video).first else { return false }
        return try await picture.load(.timeRange).duration.seconds > asked - shortTolerance
    }

    static func describe(_ output: URL) async throws -> VideoCutResult {
        let asset = AVURLAsset(url: output)
        guard let track = try await asset.loadTracks(withMediaType: .video).first else {
            throw VideoCutError.cut("The export wrote no video")
        }
        let (size, transform) = try await track.load(.naturalSize, .preferredTransform)
        let upright = CGRect(origin: .zero, size: size).applying(transform)
        return VideoCutResult(
            url: output,
            seconds: try await asset.load(.duration).seconds,
            width: Int(upright.width.rounded()),
            height: Int(upright.height.rounded()),
            bytes: try output.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        )
    }
}

/// The requested stretch as an AVFoundation edit: upright, at most 1080 on the short edge.
struct VideoCutEdit {
    /// A frame up for longer than this is a still, not one frame of a moving picture.
    private static let heldFrameSeconds = 0.05

    let composition = AVMutableComposition()
    let videoComposition = AVMutableVideoComposition()

    init(source asset: AVURLAsset, request: VideoCutRequest) async throws {
        let clip: (track: AVAssetTrack, seconds: Double)
        do {
            guard let track = try await asset.loadTracks(withMediaType: .video).first else {
                throw VideoCutError.source("The file has no video")
            }
            clip = (track, try await asset.load(.duration).seconds)
        } catch let known as VideoCutError {
            throw known
        } catch {
            throw VideoCutError.source("The file could not be read as a video")
        }
        let track = clip.track
        let (size, transform, minFrame) = try await track.load(.naturalSize, .preferredTransform, .minFrameDuration)

        let requested = try Self.range(start: request.start, end: request.end, clipSeconds: clip.seconds)
        // Sound can start before the picture or outlast it. Stay inside the picture, so no black
        // frames lead or trail. The track's own time range counts an empty lead-in as picture.
        let picture = try await track.load(.segments).filter { !$0.isEmpty }.map(\.timeMapping.target)
        let window = requested.intersection(
            CMTimeRange(start: picture.first?.start ?? .zero, end: picture.last?.end ?? .zero)
        )
        guard window.isValid, window.duration > .zero else {
            throw VideoCutError.range("There is no video between the start and end")
        }

        guard let video = composition.addMutableTrack(
            withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid
        ) else {
            throw VideoCutError.cut("The video could not be read")
        }
        let lead = try request.opening?.length() ?? .zero
        try Self.fill(video, from: track, window: window, lead: lead)
        if !request.muted {
            try await addSound(from: asset, window: window, lead: lead)
        }

        // Always render. Without a video composition AVFoundation copies the samples
        // of an H.264 clip that already fits, and the cut then depends on an edit
        // list that other apps are free to ignore.
        let upright = CGRect(origin: .zero, size: size).applying(transform)
        try request.frame?.check()
        let target = request.frame?.size ?? Self.renderSize(for: upright.size)
        let toFrame = transform
            .concatenating(CGAffineTransform(translationX: -upright.minX, y: -upright.minY))
            .concatenating(request.frame?.placement(of: upright.size)
                ?? CGAffineTransform(scaleX: target.width / upright.width, y: target.height / upright.height))
        let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: video)
        layer.setTransform(toFrame, at: .zero)
        let instruction = AVMutableVideoCompositionInstruction()
        instruction.timeRange = CMTimeRange(start: .zero, duration: composition.duration)
        let steadyFrame = CMTime(value: 1, timescale: 30)
        videoComposition.frameDuration = minFrame.isNumeric
            ? min(max(minFrame, CMTime(value: 1, timescale: 60)), steadyFrame) : steadyFrame
        if try await Self.needsSteadyFrames(track, window: window, layers: request.layers) {
            // AVFoundation writes nothing after the last new frame, so the picture would stop
            // before the sound. At a steady frame rate it repeats the still up to the end, but
            // only when each frame differs from the one before: hence a fade too small to see.
            layer.setOpacityRamp(fromStartOpacity: 1, toEndOpacity: 0.999, timeRange: instruction.timeRange)
        } else {
            // Keep the clip's own frame times. frameDuration is then only the fallback.
            videoComposition.sourceTrackIDForFrameTiming = video.trackID
        }
        instruction.layerInstructions = [layer]
        videoComposition.instructions = [instruction]
        if !request.layers.isEmpty || request.opening != nil {
            videoComposition.customVideoCompositorClass = LayerCompositor.self
            let painter = try LayerPainter(
                request.layers.map { $0.later(by: lead.seconds) }, opening: request.opening,
                frame: target, roots: request.sourceRoots
            )
            func stretch(_ start: CMTime, _ end: CMTime, of track: CMPersistentTrackID?, first: FirstFrames?) -> LayerInstruction {
                LayerInstruction(timeRange: CMTimeRange(start: start, end: end), track: track, clipSize: size,
                                 toFrame: toFrame, frame: target, painter: painter, first: first)
            }
            let first = try await FirstFrames.read(video, of: composition, at: lead)
            // Apart, so that the opening needs no picture of the clip. As one stretch, AVFoundation's export stood
            // still for ever in 62 of 594 runs of testOpening. Like this it did in none of 844.
            videoComposition.instructions = (lead > .zero ? [stretch(.zero, lead, of: nil, first: nil)] : [])
                + [stretch(lead, composition.duration, of: video.trackID, first: first)]
        }
        videoComposition.renderSize = target
        // No colour properties on purpose. The H.264 preset already turns HDR into
        // BT.709, and asking for BT.709 here as well leaves the first frame of an
        // HDR clip unconverted, which shows as a flash.
    }

    /// Puts the clip behind the opening. What plays under the opening is the start of the clip itself, over
    /// and over when it is short. It is never drawn, but it has frames at the clip's own pace, and an empty
    /// stretch would leave that to AVFoundation.
    private static func fill(
        _ video: AVMutableCompositionTrack, from track: AVAssetTrack, window: CMTimeRange, lead: CMTime
    ) throws {
        var filled = CMTime.zero
        while filled < lead {
            let part = CMTimeRange(start: window.start, duration: min(window.duration, lead - filled))
            try video.insertTimeRange(part, of: track, at: filled)
            filled = filled + part.duration
        }
        try video.insertTimeRange(window, of: track, at: lead)
    }

    /// Whether the cut ends on a still, or a layer comes or goes during one. The clip's own frames
    /// would then end too soon, or show the change only once the picture moves again.
    private static func needsSteadyFrames(
        _ track: AVAssetTrack, window: CMTimeRange, layers: [VideoLayer]
    ) async throws -> Bool {
        if try await endsOnStill(track, end: window.end) { return true }
        let changes = Set(layers.flatMap { [$0.start, $0.end ?? 0] }).filter { $0 > 0 && $0 < window.duration.seconds }
        for change in changes {
            let time = try await track.loadSamplePresentationTime(
                forTrackTime: window.start + CMTime(seconds: change, preferredTimescale: 60_000)
            )
            guard let next = track.makeSampleCursor(presentationTimeStamp: time) else { continue }
            if next.stepInPresentationOrder(byCount: 1) == 1,
               (next.presentationTimeStamp - time).seconds > heldFrameSeconds { return true }
        }
        return false
    }

    /// Whether the frame on screen at `end` came up well before it, as in a still part of a screen recording.
    private static func endsOnStill(_ track: AVAssetTrack, end: CMTime) async throws -> Bool {
        let time = try await track.loadSamplePresentationTime(forTrackTime: end - CMTime(value: 1, timescale: 60_000))
        guard let frame = track.makeSampleCursor(presentationTimeStamp: time) else { return false }
        return (time - frame.presentationTimeStamp).seconds > heldFrameSeconds
    }

    private func addSound(from asset: AVURLAsset, window: CMTimeRange, lead: CMTime) async throws {
        // A clip can carry a second, disabled track, such as spatial audio beside stereo.
        var enabled: AVAssetTrack?
        for track in try await asset.loadTracks(withMediaType: .audio) where try await track.load(.isEnabled) {
            enabled = track
            break
        }
        guard let track = enabled else { return }
        let heard = try await track.load(.timeRange).intersection(window)
        guard heard.isValid, heard.duration > .zero else { return }
        let sound = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)
        try sound?.insertTimeRange(heard, of: track, at: lead + heard.start - window.start)
    }

    static func range(start: Double, end: Double, clipSeconds: Double) throws -> CMTimeRange {
        guard start.isFinite, end.isFinite, start >= 0, end > start else {
            throw VideoCutError.range("The start must be at or after 0 and before the end")
        }
        guard start < clipSeconds, end <= clipSeconds + VideoCutJob.endTolerance else {
            throw VideoCutError.range("The range is outside the \(clipSeconds) second clip")
        }
        return CMTimeRange(
            start: CMTime(seconds: start, preferredTimescale: 60_000),
            end: CMTime(seconds: min(end, clipSeconds), preferredTimescale: 60_000)
        )
    }

    /// Never larger than the source, and even on both edges as H.264 needs.
    static func renderSize(for size: CGSize) -> CGSize {
        let scale = min(
            1,
            VideoCutJob.maxShortEdge / min(size.width, size.height),
            VideoCutJob.maxLongEdge / max(size.width, size.height)
        )
        func even(_ edge: CGFloat) -> CGFloat { max(2, (edge * scale / 2).rounded(.down) * 2) }
        return CGSize(width: even(size.width), height: even(size.height))
    }
}
