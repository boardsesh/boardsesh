import AVFoundation
import Foundation

/// A video of the library as one file that plays at the speed it was filmed.
///
/// iOS hands out most videos as their file. Slow motion comes as a composition that stretches part of that file,
/// which no other player of ours can open, and which is no good for comparing two tries: those need true time.
enum RealSpeed {
    struct Video {
        let asset: AVURLAsset
        /// Ours to delete.
        let isCopy: Bool
    }

    /// Differences at the ends that nobody trimmed.
    private static let tolerance = 0.1

    static func video(of asset: AVAsset, makeFile: () throws -> URL) async throws -> Video {
        if let file = asset as? AVURLAsset { return Video(asset: file, isCopy: false) }
        guard let used = try await source(of: asset) else { throw LibraryFailure.unreadable }
        let source = AVURLAsset(url: used.url)
        let whole = try await source.load(.duration).seconds
        if used.range.start.seconds < tolerance, used.range.end.seconds > whole - tolerance {
            return Video(asset: source, isCopy: false)
        }
        // Trimmed in Photos. The file still has all of it, so only the part that was kept goes out.
        let file = try makeFile()
        do {
            try await copy(source, range: used.range, to: file)
        } catch {
            try? FileManager.default.removeItem(at: file)
            throw error
        }
        return Video(asset: AVURLAsset(url: file), isCopy: true)
    }

    /// The one file behind a composition, and how much of it is used. nil for anything put together from several.
    private static func source(of asset: AVAsset) async throws -> (url: URL, range: CMTimeRange)? {
        guard let track = try await asset.loadTracks(withMediaType: .video).first as? AVCompositionTrack else { return nil }
        let parts = track.segments.filter { !$0.isEmpty }
        guard let first = parts.first, let url = first.sourceURL, parts.allSatisfy({ $0.sourceURL == url }) else { return nil }
        let range = parts.dropFirst().reduce(first.timeMapping.source) { $0.union($1.timeMapping.source) }
        return (url, range)
    }

    private static func copy(_ source: AVAsset, range: CMTimeRange, to file: URL) async throws {
        guard let session = AVAssetExportSession(asset: source, presetName: AVAssetExportPresetPassthrough) else {
            throw LibraryFailure.unreadable
        }
        session.outputURL = file
        session.outputFileType = .mov
        session.timeRange = range
        await withTaskCancellationHandler {
            await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
                session.exportAsynchronously { done.resume() }
            }
        } onCancel: {
            session.cancelExport()
        }
        guard session.status == .completed else {
            throw session.status == .cancelled ? LibraryFailure.cancelled : LibraryFailure.classify(session.error)
        }
    }
}
