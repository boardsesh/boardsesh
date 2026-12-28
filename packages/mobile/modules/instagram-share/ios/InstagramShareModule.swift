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
            guard let image = Self.readImage(imageUri, promise: promise) else { return }
            Self.saveToPhotos(image, promise: promise)
        }

        AsyncFunction("open") { (appID: String, imageUri: String, sticker: Bool, videoUri: String?, promise: Promise) in
            Self.open(appID: appID, imageUri: imageUri, sticker: sticker, videoUri: videoUri, promise: promise)
        }

        AsyncFunction("openReelWithCaption") {
            (appID: String, imageUri: String, videoUri: String, caption: String, promise: Promise) in
            Self.openReel(appID: appID, videoUri: videoUri, stickerUri: imageUri, caption: caption, promise: promise)
        }

        AsyncFunction("openReel") {
            (appID: String, videoUri: String, stickerUri: String?, caption: String?, promise: Promise) in
            Self.openReel(appID: appID, videoUri: videoUri, stickerUri: stickerUri, caption: caption, promise: promise)
        }
    }

    private enum Handoff {
        case story(image: Data, sticker: Bool)
        case reel(video: Data, sticker: Data?, caption: String?)
    }

    // Keep file I/O on Expo's module queue. Restrict every input to our
    // cache, where the artwork and expo-image-picker's local copy live.
    private static func open(
        appID: String, imageUri: String, sticker: Bool, videoUri: String?, promise: Promise
    ) {
        if sticker, let videoUri {
            openReel(appID: appID, videoUri: videoUri, stickerUri: imageUri, caption: nil, promise: promise)
            return
        }
        guard let image = readImage(imageUri, promise: promise) else { return }
        // This method always rejected a video without a sticker. openReel takes one.
        guard videoUri == nil else {
            promise.reject("ERR_VIDEO", "Cannot read local Reel video")
            return
        }
        DispatchQueue.main.async {
            Self.openInstagram(appID: appID, handoff: .story(image: image, sticker: sticker), promise: promise)
        }
    }

    private static func openReel(
        appID: String, videoUri: String, stickerUri: String?, caption: String?, promise: Promise
    ) {
        let sticker: Data?
        if let stickerUri {
            guard let image = readImage(stickerUri, promise: promise) else { return }
            sticker = image
        } else {
            sticker = nil
        }
        // Map the local video so reading a large Reel doesn't require a full heap copy.
        guard let video = readAsset(videoUri, options: .alwaysMapped) else {
            promise.reject("ERR_VIDEO", "Cannot read local Reel video")
            return
        }
        DispatchQueue.main.async {
            Self.openInstagram(
                appID: appID, handoff: .reel(video: video, sticker: sticker, caption: caption), promise: promise
            )
        }
    }

    private static func readImage(_ uri: String, promise: Promise) -> Data? {
        guard let image = readAsset(uri, maxBytes: 10 * 1024 * 1024) else {
            promise.reject("ERR_IMAGE", "Cannot read local artwork")
            return nil
        }
        return image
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
    private static func openInstagram(appID: String, handoff: Handoff, promise: Promise) {
        let scheme: String
        let items: [[String: Any]]
        switch handoff {
        case let .story(image, sticker):
            scheme = "\(story)?source_application=\(appID)"
            if sticker {
                items = [[
                    "com.instagram.sharedSticker.stickerImage": image,
                    "com.instagram.sharedSticker.backgroundTopColor": "#302451",
                    "com.instagram.sharedSticker.backgroundBottomColor": "#181225",
                ]]
            } else {
                items = [["com.instagram.sharedSticker.backgroundImage": image]]
            }
        case let .reel(video, sticker, caption):
            scheme = reel
            // Meta's Swift Reels contract uses separate items, including the
            // app ID, and leaves the sticker's item out when there isn't one.
            // Stories use a single item and the app ID in the URL.
            // Offer plain text for Paste on the first item. A separate write
            // to pasteboard.string would replace the entire Reel payload.
            var background = ["com.instagram.sharedSticker.backgroundVideo": video]
            if let caption {
                background[UTType.utf8PlainText.identifier] = Data(caption.utf8)
            }
            var layers: [[String: Any]] = [background]
            if let sticker {
                layers.append(["com.instagram.sharedSticker.stickerImage": sticker])
            }
            layers.append(["com.instagram.sharedSticker.appID": appID])
            items = layers
        }

        guard let url = URL(string: scheme), UIApplication.shared.canOpenURL(url) else {
            promise.reject("ERR_UNAVAILABLE", "Instagram editor unavailable")
            return
        }
        // The app can leave the foreground between reading the Reel and reaching the main queue.
        if case .reel = handoff, UIApplication.shared.applicationState != .active {
            promise.reject("ERR_UNAVAILABLE", "Return to Boardsesh to share the video")
            return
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
