import ExpoModulesCore
import Photos
import UIKit
import UniformTypeIdentifiers

public class InstagramShareModule: Module {
    private static let story = "instagram-stories://share"
    private static let reel = "instagram-reels://share"

    public func definition() -> ModuleDefinition {
        Name("BoardseshInstagramShare")

        AsyncFunction("isAvailable") { (action: String) -> Bool in
            let scheme: String
            switch action {
            case "story": scheme = Self.story
            case "reel": scheme = Self.reel
            default: return false
            }
            guard let url = URL(string: scheme) else { return false }
            return UIApplication.shared.canOpenURL(url)
        }.runOnQueue(.main)

        AsyncFunction("save") { (imageUri: String, promise: Promise) in
            guard let image = Self.readAsset(imageUri, maxBytes: 10 * 1024 * 1024) else {
                promise.reject("ERR_IMAGE", "Cannot read local artwork")
                return
            }
            Self.saveToPhotos(image, promise: promise)
        }

        AsyncFunction("open") { (appID: String, imageUri: String, sticker: Bool, videoUri: String?, promise: Promise) in
            Self.share(appID: appID, imageUri: imageUri, sticker: sticker, videoUri: videoUri, caption: nil, promise: promise)
        }

        AsyncFunction("openReelWithCaption") {
            (appID: String, imageUri: String, videoUri: String, caption: String, promise: Promise) in
            Self.share(appID: appID, imageUri: imageUri, sticker: true, videoUri: videoUri, caption: caption, promise: promise)
        }
    }

    private static func share(
        appID: String, imageUri: String, sticker: Bool, videoUri: String?, caption: String?, promise: Promise
    ) {
        // Keep file I/O on Expo's module queue. Restrict both inputs to our
        // cache, where the artwork and expo-image-picker's local copy live.
        guard let image = Self.readAsset(imageUri, maxBytes: 10 * 1024 * 1024) else {
            promise.reject("ERR_IMAGE", "Cannot read local artwork")
            return
        }
        let video: Data?
        if let videoUri {
            // Map the local video so reading a large Reel doesn't require a full heap copy.
            guard sticker, let clip = Self.readAsset(videoUri, options: .alwaysMapped) else {
                promise.reject("ERR_VIDEO", "Cannot read local Reel video")
                return
            }
            video = clip
        } else {
            video = nil
        }
        DispatchQueue.main.async {
            Self.openInstagram(appID: appID, image: image, sticker: sticker, video: video, caption: caption, promise: promise)
        }
    }

    private static func readAsset(
        _ uri: String, maxBytes: Int = .max, options: Data.ReadingOptions = .mappedIfSafe
    ) -> Data? {
        guard let url = URL(string: uri), url.isFileURL,
              let cache = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else {
            return nil
        }
        let asset = url.resolvingSymlinksInPath()
        guard asset.path.hasPrefix(cache.resolvingSymlinksInPath().path + "/"),
              let properties = try? asset.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey]),
              properties.isRegularFile == true, let size = properties.fileSize,
              size > 0, size <= maxBytes else { return nil }
        return try? Data(contentsOf: asset, options: options)
    }

    private static func saveToPhotos(_ image: Data, promise: Promise) {
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else {
                promise.reject("ERR_PERMISSION", "Photo save permission denied")
                return
            }
            PHPhotoLibrary.shared().performChanges {
                // Preserve the original PNG alpha channel. No JPEG conversion.
                PHAssetCreationRequest.forAsset().addResource(with: .photo, data: image, options: nil)
            } completionHandler: { saved, _ in
                if saved {
                    promise.resolve()
                } else {
                    promise.reject("ERR_SAVE", "Could not save to Photos")
                }
            }
        }
    }

    @MainActor
    private static func openInstagram(
        appID: String, image: Data, sticker: Bool, video: Data?, caption: String?, promise: Promise
    ) {
        let scheme = video == nil ? "\(story)?source_application=\(appID)" : reel
        guard let url = URL(string: scheme), UIApplication.shared.canOpenURL(url) else {
            promise.reject("ERR_UNAVAILABLE", "Instagram editor unavailable")
            return
        }

        let items: [[String: Any]]
        if let video {
            // Meta's Swift Reels contract uses separate items, including the
            // app ID. Stories use a single item and the app ID in the URL.
            // Offer plain text for Paste on the first item. A separate write
            // to pasteboard.string would replace the entire Reel payload.
            var background = ["com.instagram.sharedSticker.backgroundVideo": video]
            if let caption {
                background[UTType.utf8PlainText.identifier] = Data(caption.utf8)
            }
            items = [
                background,
                ["com.instagram.sharedSticker.stickerImage": image],
                ["com.instagram.sharedSticker.appID": appID],
            ]
        } else if sticker {
            items = [[
                "com.instagram.sharedSticker.stickerImage": image,
                "com.instagram.sharedSticker.backgroundTopColor": "#302451",
                "com.instagram.sharedSticker.backgroundBottomColor": "#181225",
            ]]
        } else {
            items = [["com.instagram.sharedSticker.backgroundImage": image]]
        }
        let pasteboard = UIPasteboard.general
        pasteboard.setItems(items, options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(300)])
        let changeCount = pasteboard.changeCount
        UIApplication.shared.open(url, options: [:]) { opened in
            if opened {
                promise.resolve()
            } else {
                if pasteboard.changeCount == changeCount { pasteboard.items = [] }
                promise.reject("ERR_UNAVAILABLE", "Could not open Instagram")
            }
        }
    }
}
