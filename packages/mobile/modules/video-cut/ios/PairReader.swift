import AVFoundation

/// Reads one video from front to back and says which frame a player would show. It holds two frames at most: the one
/// that shows and the one after it. In a hold the time stands still, so nothing is read.
final class PairReader {
    /// A frame counts as up this much before its time. Files round frame times to a clock of their own.
    private static let clockSlack = 0.001

    /// As stored, but with only the part that players show, in square pixels.
    let naturalSize: CGSize
    let preferredTransform: CGAffineTransform
    /// That part, as shares of the stored picture from its bottom left.
    let cleanArea: CGRect

    private let asset: AVAsset
    private let track: AVAssetTrack
    private let settings: [String: any Sendable]
    /// nil when it starts with the file.
    private let lateStart: Double?
    private var reader: AVAssetReader
    private var frames: AVAssetReaderTrackOutput
    private var shown: (picture: CVPixelBuffer, time: Double)?
    private var next: (picture: CVPixelBuffer, time: Double)?
    private var isOver = false

    /// `start` is the first moment that will be asked for. A video longer than `longestEdge` is decoded that small, so
    /// two of them fit in memory.
    init(_ asset: AVURLAsset, from start: Double, longestEdge: Double) async throws {
        do {
            guard let track = try await asset.loadTracks(withMediaType: .video).first,
                  let format = try await track.load(.formatDescriptions).first
            else { throw VideoCutError.source("The file has no video") }
            (naturalSize, preferredTransform) = try await track.load(.naturalSize, .preferredTransform)
            let begins = try await track.load(.segments).first { !$0.isEmpty }?.timeMapping.target.start.seconds ?? 0
            lateStart = begins > 0 ? begins : nil
            let stored = CMVideoFormatDescriptionGetDimensions(format)
            let (width, height) = (Double(stored.width), Double(stored.height))
            guard width > 0, height > 0, naturalSize.width > 0, naturalSize.height > 0 else {
                throw VideoCutError.source("The video has no size")
            }
            let clean = CMVideoFormatDescriptionGetCleanAperture(format, originIsAtTopLeft: false)
            cleanArea = CGRect(x: clean.minX / width, y: clean.minY / height, width: clean.width / width, height: clean.height / height)
            settings = Self.settings(width: width, height: height, longestEdge: longestEdge)
            self.asset = asset
            self.track = track
            (reader, frames) = try Self.open(asset, track, settings, from: start)
        } catch let known as VideoCutError {
            throw known
        } catch {
            throw Self.failure(error)
        }
        // A reader may begin with the first frame that comes up after `start`. The one that a player shows there can
        // be far before it, when the picture stood still.
        next = try read()
        for lead in [2, 20, Double.infinity] where start > 0 && next.map({ $0.time > start + Self.clockSlack }) ?? true {
            reader.cancelReading()
            isOver = false
            (reader, frames) = try Self.open(asset, track, settings, from: start - lead)
            next = try read()
        }
    }

    deinit { reader.cancelReading() }

    /// The frame on screen at `time`. Never ask for an earlier one than before.
    func picture(at time: Double) throws -> CVPixelBuffer {
        // Before the first frame that one shows, after the last frame the last.
        while let coming = next, shown == nil || coming.time <= time + Self.clockSlack {
            shown = coming
            next = nil
            next = try read()
        }
        guard let shown else { throw VideoCutError.source("The video has no picture") }
        return shown.picture
    }

    private func read() throws -> (picture: CVPixelBuffer, time: Double)? {
        guard !isOver else { return nil }
        while let sample = frames.copyNextSampleBuffer() {
            let time = CMSampleBufferGetPresentationTimeStamp(sample).seconds
            // For the time before a track that starts late, a reader hands out black as if it were a frame.
            if let picture = CMSampleBufferGetImageBuffer(sample), lateStart.map({ time > $0 - Self.clockSlack }) ?? true {
                return (picture, time)
            }
        }
        isOver = true
        guard reader.status == .completed else { throw Self.failure(reader.error) }
        return nil
    }

    private static func open(
        _ asset: AVAsset, _ track: AVAssetTrack, _ settings: [String: any Sendable], from start: Double
    ) throws -> (AVAssetReader, AVAssetReaderTrackOutput) {
        let reader = try AVAssetReader(asset: asset)
        reader.timeRange = CMTimeRange(start: CMTime(seconds: max(0, start), preferredTimescale: 60_000), duration: .positiveInfinity)
        let frames = AVAssetReaderTrackOutput(track: track, outputSettings: settings)
        frames.alwaysCopiesSampleData = false
        guard reader.canAdd(frames) else { throw VideoCutError.cut("The phone cannot decode this video") }
        reader.add(frames)
        guard reader.startReading() else { throw failure(reader.error) }
        return (reader, frames)
    }

    /// BT.709 whatever the source is, which also tone-maps HDR, and every frame the same way.
    private static func settings(width: Double, height: Double, longestEdge: Double) -> [String: any Sendable] {
        var settings = LayerCompositor.sourceFormat
        settings[AVVideoColorPropertiesKey] = VideoCutJob.standardColour
        let scale = longestEdge / max(width, height)
        if scale < 1 {
            settings[kCVPixelBufferWidthKey as String] = Int((width * scale / 2).rounded()) * 2
            settings[kCVPixelBufferHeightKey as String] = Int((height * scale / 2).rounded()) * 2
        }
        return settings
    }

    /// Whether the video is to blame, or the phone.
    private static func failure(_ error: Error?) -> VideoCutError {
        var phone: Set<AVError.Code> = [.decoderNotFound, .decoderTemporarilyUnavailable, .outOfMemory]
        #if os(iOS)
        // An app in the background may not decode.
        phone.formUnion([.operationInterrupted, .mediaServicesWereReset])
        #endif
        let isPhone = (error as? AVError).map { phone.contains($0.code) } ?? false
        return VideoCutError.from(error, else: isPhone ? VideoCutError.cut : VideoCutError.source)
    }
}
