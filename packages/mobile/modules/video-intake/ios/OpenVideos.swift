import AVFoundation
import Foundation
import Photos

/// The videos of the library that are open right now, and the ones on their way. The one way to a video: the
/// player gets its address, and other modules of the app get the asset. Safe from any thread.
public final class OpenVideos: @unchecked Sendable {
    public static let shared = OpenVideos()

    private final class Opening {
        var request: PHImageRequestID?
        var waiting: CheckedContinuation<AVAsset, Error>?
        var isReleased = false
        var video: RealSpeed.Video?
        /// iOS lets us read the file for as long as this lives.
        var original: AVAsset?
        var throttle = ProgressThrottle()
    }

    private let lock = NSLock()
    private let timer = DispatchQueue(label: "com.boardsesh.video-library", qos: .utility)
    private var openings: [String: Opening] = [:]
    private let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("VideoLibrary", isDirectory: true)

    /// The asset behind an address that `open` gave out, as long as it has not been released.
    public func asset(for uri: String) -> AVURLAsset? {
        lock.withLock { openings.values.lazy.compactMap { $0.video?.asset }.first { $0.url.absoluteString == uri } }
    }

    func open(
        _ handle: String, link: String, network: Bool, onProgress: @escaping (Double) -> Void
    ) async throws -> [String: Any] {
        let opening = lock.withLock { () -> Opening in
            // A release can overtake the opening. It then left its mark here.
            if let known = openings[handle] { return known }
            let opening = Opening()
            openings[handle] = opening
            return opening
        }
        do {
            try check(opening)
            let original = try await request(try LibraryVideos.find(link: link), opening, network: network, onProgress: onProgress)
            let video = try await RealSpeed.video(of: original) { try self.newFile() }
            let isLate = lock.withLock { () -> Bool in
                opening.video = video
                opening.original = original
                return opening.isReleased
            }
            if isLate {
                delete(video)
                throw LibraryFailure.cancelled
            }
            let seconds = try await video.asset.load(.duration).seconds
            return [
                "uri": video.asset.url.absoluteString,
                "durationMs": Int((seconds * 1000).rounded()),
                "isCopy": video.isCopy,
            ]
        } catch {
            let reason = LibraryFailure.classify(error)
            release(handle)
            lock.withLock { openings[handle] = nil }
            throw reason
        }
    }

    func release(_ handle: String) {
        let opening = lock.withLock { () -> Opening in
            let opening = openings[handle] ?? Opening()
            opening.isReleased = true
            // One that is still opening finds the mark, and takes its entry away itself.
            openings[handle] = opening.video == nil ? opening : nil
            return opening
        }
        stop(opening)
        if let video = lock.withLock({ opening.video }) { delete(video) }
    }

    func releaseAll() {
        lock.withLock { Array(openings.keys) }.forEach(release)
        lock.withLock { openings.removeAll() }
    }

    private func check(_ opening: Opening) throws {
        if lock.withLock({ opening.isReleased }) { throw LibraryFailure.cancelled }
    }

    private func request(
        _ asset: PHAsset, _ opening: Opening, network: Bool, onProgress: @escaping (Double) -> Void
    ) async throws -> AVAsset {
        let options = PHVideoRequestOptions()
        options.version = .current
        options.deliveryMode = .highQualityFormat
        options.isNetworkAccessAllowed = network
        options.progressHandler = { [weak self] fraction, _, _, _ in self?.moved(opening, to: fraction, onProgress) }
        return try await withCheckedThrowingContinuation { waiting in
            lock.withLock { opening.waiting = waiting }
            let id = PHImageManager.default().requestAVAsset(forVideo: asset, options: options) { found, _, info in
                if let found {
                    self.answer(opening, .success(found))
                } else if info?[PHImageCancelledKey] as? Bool == true {
                    self.answer(opening, .failure(LibraryFailure.cancelled))
                } else if !network, info?[PHImageResultIsInCloudKey] as? Bool == true {
                    self.answer(opening, .failure(LibraryFailure.cloud))
                } else {
                    self.answer(opening, .failure(LibraryFailure.classify(info?[PHImageErrorKey] as? Error)))
                }
            }
            let isLate = lock.withLock { () -> Bool in
                opening.request = id
                return opening.isReleased
            }
            if isLate { stop(opening) }
        }
    }

    /// Whoever is first decides. Photos can answer a cancelled request late, or not at all.
    private func answer(_ opening: Opening, _ result: Result<AVAsset, Error>) {
        let waiting = lock.withLock { () -> CheckedContinuation<AVAsset, Error>? in
            defer { opening.waiting = nil }
            return opening.waiting
        }
        waiting?.resume(with: result)
    }

    private func stop(_ opening: Opening) {
        answer(opening, .failure(LibraryFailure.cancelled))
        if let request = lock.withLock({ opening.request }) { PHImageManager.default().cancelImageRequest(request) }
    }

    private func moved(_ opening: Opening, to fraction: Double, _ onProgress: @escaping (Double) -> Void) {
        let decision = lock.withLock {
            opening.waiting == nil ? .drop : opening.throttle.offer(fraction, at: ProcessInfo.processInfo.systemUptime)
        }
        switch decision {
        case .send(let step):
            onProgress(step)
        case .later(let wait):
            timer.asyncAfter(deadline: .now() + wait) { [weak self] in
                let step = self?.lock.withLock {
                    opening.waiting == nil ? nil : opening.throttle.due(at: ProcessInfo.processInfo.systemUptime)
                }
                if let step { onProgress(step) }
            }
        case .drop:
            break
        }
    }

    private func newFile() throws -> URL {
        if IntakeFiles().isFull() { throw LibraryFailure.full }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder.appendingPathComponent("\(UUID().uuidString.lowercased()).mov")
    }

    private func delete(_ video: RealSpeed.Video) {
        if video.isCopy { try? FileManager.default.removeItem(at: video.asset.url) }
    }

    /// Copies of an app that was ended in the middle. Once: after a reload of the JS some may still be open.
    func sweep() { _ = swept }

    private lazy var swept: Void = { try? FileManager.default.removeItem(at: folder) }()
}
