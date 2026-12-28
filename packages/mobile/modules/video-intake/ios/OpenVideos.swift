import AVFoundation
import Foundation
import Photos

/// The videos of the library that are open right now, and the ones on their way. The one way to a video: the
/// player gets its address, and other modules of the app get the asset. Safe from any thread.
public final class OpenVideos: @unchecked Sendable {
    public static let shared = OpenVideos()

    private final class Opening {
        let owner: UUID
        var request: PHImageRequestID?
        var waiting: CheckedContinuation<AVAsset, Error>?
        var isReleased = false
        var finding: Task<RealSpeed.Video, Error>?
        var video: RealSpeed.Video?
        var throttle = ProgressThrottle()

        init(owner: UUID) { self.owner = owner }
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

    /// `owner` is one run of the JS. After a reload the old and the new one share this object for a moment.
    func open(
        _ handle: String, owner: UUID, link: String, network: Bool, onProgress: @escaping (Double) -> Void
    ) async throws -> [String: Any] {
        let opening = lock.withLock { () -> Opening in
            // A release can overtake the opening. It then left its mark here.
            if let known = openings[handle] { return known }
            let opening = Opening(owner: owner)
            openings[handle] = opening
            return opening
        }
        do {
            try check(opening)
            let original = try await request(try LibraryVideos.find(link: link), opening, network: network, onProgress: onProgress)
            let video = try await realSpeed(of: original, opening)
            let isLate = lock.withLock { () -> Bool in
                opening.video = video
                return opening.isReleased
            }
            if isLate {
                delete(video)
                throw LibraryFailure.cancelled
            }
            return try await Self.details(video)
        } catch {
            let reason = network
                ? LibraryFailure.classify(error)
                : LibraryFailure.classify(error, isOffline: LibraryFailure.noNetworkNeeded)
            release(handle, owner: owner)
            lock.withLock { openings[handle] = nil }
            // Without the network allowed, one that needs it is not offline. It was never tried.
            throw reason == .offline && !network ? .cloud : reason
        }
    }

    static func details(_ video: RealSpeed.Video) async throws -> [String: Any] {
        let seconds = try await video.asset.load(.duration).seconds
        guard let durationMs = Int(exactly: (seconds * 1000).rounded()), durationMs > 0 else {
            throw LibraryFailure.unreadable
        }
        var details: [String: Any] = [
            "uri": video.asset.url.absoluteString,
            "durationMs": durationMs,
            "isCopy": video.isCopy,
        ]
        // A longer soundtrack can hide a picture that ended early. Without proof, allow playback
        // but keep the scanner's ordinary length check.
        if let originalMs = video.slowMotion?.originalDurationMs(openedMs: durationMs),
           let picture = try? await video.asset.loadTracks(withMediaType: .video).first,
           let range = try? await picture.load(.timeRange),
           range.start == .zero, abs(range.end.seconds - seconds) <= 0.001 {
            details["slowMotionDurationMs"] = originalMs
        }
        return details
    }

    func release(_ handle: String, owner: UUID) {
        let opening = lock.withLock { () -> Opening in
            let known = openings[handle]
            let opening = known ?? Opening(owner: owner)
            opening.isReleased = true
            if known == nil { forget(handle, opening) }
            // One that is still opening finds the mark, and takes its entry away itself.
            openings[handle] = opening.video == nil ? opening : nil
            return opening
        }
        stop(opening)
        if let video = lock.withLock({ opening.video }) { delete(video) }
    }

    func releaseAll(of owner: UUID) {
        lock.withLock { openings.filter { $0.value.owner == owner }.map(\.key) }.forEach { release($0, owner: owner) }
    }

    /// Most of these came after an opening that failed, and nothing will ever pick up the mark.
    private func forget(_ handle: String, _ mark: Opening) {
        timer.asyncAfter(deadline: .now() + 60) { [weak self] in
            self?.lock.withLock { if self?.openings[handle] === mark { self?.openings[handle] = nil } }
        }
    }

    private func realSpeed(of original: AVAsset, _ opening: Opening) async throws -> RealSpeed.Video {
        let finding = Task { try await RealSpeed.video(of: original) { try self.newFile() } }
        let isLate = lock.withLock { () -> Bool in
            opening.finding = finding
            return opening.isReleased
        }
        if isLate { finding.cancel() }
        defer { lock.withLock { opening.finding = nil } }
        return try await finding.value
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
                    self.answer(opening, .failure(info?[PHImageErrorKey] as? Error ?? NoReason()))
                }
            }
            let isLate = lock.withLock { () -> Bool in
                opening.request = id
                return opening.isReleased
            }
            if isLate { stop(opening) }
        }
    }

    private struct NoReason: Error {}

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
        lock.withLock { opening.finding }?.cancel()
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
