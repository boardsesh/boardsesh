import AVFoundation
import Foundation
import ObjectiveC

/// A video of the library as one file that plays at the speed it was filmed.
///
/// iOS hands out most videos as their file. Slow motion comes as a composition that stretches part of that file,
/// which no other player of ours can open, and which is no good for comparing two tries: those need true time.
enum RealSpeed {
    struct Video {
        let asset: AVURLAsset
        /// Ours to delete.
        let isCopy: Bool
        var slowMotion: SlowMotion?
    }

    /// Only a continuous picture stretched by Photos can explain a longer listing. Check the resulting
    /// file too, so a truncated export can't pass as an edit just because it plays for fewer seconds.
    struct SlowMotion {
        private let listedMs: Int
        private let filmedMs: Int

        init?(_ parts: [AVCompositionTrackSegment], duration: CMTime) {
            var end = CMTime.zero
            var filmed = CMTime.zero
            for part in parts {
                let mapping = part.timeMapping
                guard !part.isEmpty, mapping.target.start == end, mapping.source.duration > .zero,
                      mapping.target.duration >= mapping.source.duration else { return nil }
                end = mapping.target.end
                filmed = filmed + mapping.source.duration
            }
            guard end == duration, end > filmed,
                  let listed = Int(exactly: (end.seconds * 1000).rounded()),
                  let normal = Int(exactly: (filmed.seconds * 1000).rounded()) else { return nil }
            listedMs = listed
            filmedMs = normal
        }

        func originalDurationMs(openedMs: Int) -> Int? {
            guard openedMs > 0, openedMs < listedMs, abs(filmedMs - openedMs) <= 1 else { return nil }
            return listedMs
        }
    }

    private static var originalKey: UInt8 = 0

    static func video(of asset: AVAsset, makeFile: () throws -> URL) async throws -> Video {
        if let file = asset as? AVURLAsset { return Video(asset: file, isCopy: false) }
        guard let composition = asset as? AVComposition else { throw LibraryFailure.unreadable }
        let tracks = try await composition.loadTracks(withMediaType: .video)
        guard tracks.count == 1, let track = tracks.first else { throw LibraryFailure.unreadable }
        let parts = track.segments.filter { !$0.isEmpty }
        guard let first = parts.first, let url = first.sourceURL, parts.allSatisfy({
            $0.sourceURL == url && $0.sourceTrackID == first.sourceTrackID
        }) else { throw LibraryFailure.unreadable }
        let source = AVURLAsset(url: url)
        let slowMotion = (try? await composition.load(.duration)).flatMap { SlowMotion(track.segments, duration: $0) }
        if try await canBorrow(source, for: composition, picture: track) {
            // A cut may still need Photos' permission to read this file after the player has let go.
            objc_setAssociatedObject(source, &originalKey, asset, .OBJC_ASSOCIATION_RETAIN)
            return Video(asset: source, isCopy: false, slowMotion: slowMotion)
        }
        // Normalise the edit itself. A range spanning two pieces can include frames removed in Photos.
        guard let edit = composition.mutableCopy() as? AVMutableComposition else { throw LibraryFailure.unreadable }
        // A later cut can enable sound. Keep muted tracks out of the temporary file altogether.
        for sound in try await edit.loadTracks(withMediaType: .audio) {
            let (enabled, volume) = try await sound.load(.isEnabled, .preferredVolume)
            if !enabled || volume <= 0 { edit.removeTrack(sound) }
        }
        // Work backwards so shortening a slow section leaves earlier boundaries in place.
        for part in parts.reversed() {
            let mapping = part.timeMapping
            if mapping.target.duration != mapping.source.duration {
                edit.scaleTimeRange(mapping.target, toDuration: mapping.source.duration)
            }
        }
        let file = try makeFile()
        do {
            try await copy(edit, to: file)
        } catch {
            try? FileManager.default.removeItem(at: file)
            throw error
        }
        return Video(asset: AVURLAsset(url: file), isCopy: true, slowMotion: slowMotion)
    }

    /// The player, scanner and exporter read the first picture. Reusing the file must also preserve
    /// the rotation and must never restore sound removed from the composition.
    private static func canBorrow(
        _ source: AVURLAsset, for composition: AVComposition, picture: AVCompositionTrack
    ) async throws -> Bool {
        let duration = try await source.load(.duration)
        let pictures = try await source.loadTracks(withMediaType: .video)
        guard pictures.count == 1, let original = pictures.first,
              coversOnce(picture, from: original, url: source.url, duration: duration),
              try await original.load(.preferredTransform) == picture.load(.preferredTransform) else { return false }
        let sounds = try await source.loadTracks(withMediaType: .audio)
        let kept = try await composition.loadTracks(withMediaType: .audio)
        guard sounds.count == kept.count else { return false }
        for (track, sound) in zip(kept, sounds) {
            let (enabled, volume) = try await track.load(.isEnabled, .preferredVolume)
            guard enabled, volume > 0, coversOnce(track, from: sound, url: source.url, duration: duration),
                  try await sound.load(.isEnabled), try await sound.load(.preferredVolume) == volume else { return false }
        }
        return true
    }

    /// Only a speed change may borrow the whole movie. Even a single trimmed frame matters.
    private static func coversOnce(
        _ track: AVCompositionTrack, from original: AVAssetTrack, url: URL, duration: CMTime
    ) -> Bool {
        var next = CMTime.zero
        for part in track.segments {
            let range = part.timeMapping.source
            guard !part.isEmpty, part.sourceURL == url, part.sourceTrackID == original.trackID,
                  range.start == next else { return false }
            next = range.end
        }
        return next == duration
    }

    private static func copy(_ source: AVAsset, to file: URL) async throws {
        guard let session = AVAssetExportSession(asset: source, presetName: AVAssetExportPresetPassthrough) else {
            throw LibraryFailure.unreadable
        }
        session.outputURL = file
        session.outputFileType = .mov
        try Task.checkCancellation()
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
