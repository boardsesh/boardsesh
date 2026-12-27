import Photos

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
