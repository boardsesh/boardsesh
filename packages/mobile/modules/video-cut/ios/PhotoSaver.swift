import Photos
import UIKit

/// Adds videos to the climber's photos, with a permission that lets the app add and see nothing.
enum PhotoSaver {
    static func save(_ video: URL) async throws {
        let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        guard status == .authorized || status == .limited else { throw VideoCutError.permission }
        do {
            try await PHPhotoLibrary.shared().performChanges {
                PHAssetCreationRequest.forAsset().addResource(with: .video, fileURL: video, options: nil)
            }
        } catch {
            let isFull = (error as? PHPhotosError)?.code == .notEnoughSpace
            throw isFull ? VideoCutError.noSpace : VideoCutError.from(error)
        }
    }
}

/// The little while that iOS lets an app go on after the climber left it.
@MainActor
final class BackgroundTime {
    private var task = UIBackgroundTaskIdentifier.invalid

    /// `onEnd` is called when iOS wants it back before `giveBack`.
    static func take(onEnd: @escaping () -> Void) -> BackgroundTime {
        let time = BackgroundTime()
        time.task = UIApplication.shared.beginBackgroundTask(withName: "video-pair") {
            onEnd()
            time.giveBack()
        }
        return time
    }

    func giveBack() {
        guard task != .invalid else { return }
        UIApplication.shared.endBackgroundTask(task)
        task = .invalid
    }
}
