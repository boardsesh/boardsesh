import AVFoundation
import Foundation
import Photos
import UIKit

/// Small pictures of linked videos, so a list never has to open one. Never uses the network.
enum LibraryStills {
    static func write(link: String, atMs: Double?, edge: Int) async throws -> URL {
        let picture: UIImage
        if let atMs {
            picture = try await frame(of: link, at: atMs / 1000, edge: edge)
        } else {
            picture = try await cover(of: try LibraryVideos.find(link: link), edge: edge)
        }
        guard let jpeg = picture.jpegData(compressionQuality: 0.7) else { throw LibraryFailure.unreadable }
        let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("VideoStills", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let file = folder.appendingPathComponent("\(UUID().uuidString.lowercased()).jpg")
            try jpeg.write(to: file, options: .atomic)
            return file
        } catch {
            throw LibraryFailure.classify(error, isOffline: LibraryFailure.noNetworkNeeded)
        }
    }

    /// Photos keeps a small picture on the phone, also for a video that is only in iCloud.
    private static func cover(of asset: PHAsset, edge: Int) async throws -> UIImage {
        let options = PHImageRequestOptions()
        options.deliveryMode = .opportunistic
        options.resizeMode = .exact
        options.isNetworkAccessAllowed = false
        let waiting = Cover()
        return try await withCheckedThrowingContinuation { answer in
            waiting.answer = answer
            PHImageManager.default().requestImage(
                for: asset, targetSize: CGSize(width: edge, height: edge), contentMode: .aspectFit, options: options
            ) { image, info in
                waiting.offer(image, isLast: info?[PHImageResultIsDegradedKey] as? Bool != true)
            }
            // Without the network the better picture may never be announced.
            DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 5) { waiting.offer(nil, isLast: true) }
        }
    }

    private final class Cover: @unchecked Sendable {
        var answer: CheckedContinuation<UIImage, Error>?
        private let lock = NSLock()
        private var best: UIImage?

        func offer(_ image: UIImage?, isLast: Bool) {
            let ended = lock.withLock { () -> CheckedContinuation<UIImage, Error>? in
                best = image ?? best
                guard isLast else { return nil }
                defer { answer = nil }
                return answer
            }
            guard let ended else { return }
            if let best { ended.resume(returning: best) } else { ended.resume(throwing: LibraryFailure.unreadable) }
        }
    }

    private static func frame(of link: String, at seconds: Double, edge: Int) async throws -> UIImage {
        let (handle, owner) = (UUID().uuidString, UUID())
        let opened = try await OpenVideos.shared.open(handle, owner: owner, link: link, network: false) { _ in }
        defer { OpenVideos.shared.release(handle, owner: owner) }
        guard let uri = opened["uri"] as? String, let asset = OpenVideos.shared.asset(for: uri) else {
            throw LibraryFailure.unreadable
        }
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: edge, height: edge)
        generator.requestedTimeToleranceBefore = CMTime(seconds: 0.1, preferredTimescale: 600)
        generator.requestedTimeToleranceAfter = CMTime(seconds: 0.1, preferredTimescale: 600)
        do {
            return UIImage(cgImage: try await generator.image(at: CMTime(seconds: seconds, preferredTimescale: 600)).image)
        } catch {
            throw LibraryFailure.classify(error, isOffline: LibraryFailure.noNetworkNeeded)
        }
    }
}
