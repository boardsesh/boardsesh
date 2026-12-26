import Foundation
import Photos

/// Everything we write to the library: a video the app filmed, and an album of our own. Nothing here deletes a
/// video, and nothing should. `video-library-promise.test.ts` keeps it that way.
struct LibrarySaves {
    /// `<key>` holds the id that Photos gave a video before it was in the library.
    let journal: URL

    init(support: URL? = nil) {
        let folder = support ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        journal = folder.appendingPathComponent("VideoLibrary/saving", isDirectory: true)
    }

    /// Not on the main thread. The file stays.
    func save(key: String, uri: String, takenMs: Double) throws -> PHAsset {
        guard LibraryAccess.now.canRead else { throw LibraryFailure.access }
        let note = try note(for: key)
        // The app was ended after Photos took the video, and before anybody stored its link.
        let reserved = (try? String(contentsOf: note, encoding: .utf8)) ?? ""
        if !reserved.isEmpty, let known = Self.wait(for: reserved) { return known }
        let file = try Self.ownFile(uri)
        do {
            try FileManager.default.createDirectory(at: journal, withIntermediateDirectories: true)
            // Before anything is in the library: without a note a second try could make a second video.
            try Data().write(to: note)
            var id: String?
            try PHPhotoLibrary.shared().performChangesAndWait {
                let request = PHAssetCreationRequest.forAsset()
                request.creationDate = Date(timeIntervalSince1970: takenMs / 1000)
                request.addResource(with: .video, fileURL: file, options: nil)
                id = request.placeholderForCreatedAsset?.localIdentifier
                try? id.map { try Data($0.utf8).write(to: note, options: .atomic) }
            }
            guard let id, let asset = LibraryVideos.find([id])[id] else { throw LibraryFailure.unavailable }
            return asset
        } catch {
            throw LibraryFailure.classify(error, isOffline: LibraryFailure.noNetworkNeeded)
        }
    }

    /// Photos can still be taking in a video whose save nobody waits for any more.
    private static func wait(for id: String) -> PHAsset? {
        for _ in 0..<20 {
            if let asset = LibraryVideos.find([id])[id] { return asset }
            Thread.sleep(forTimeInterval: 0.25)
        }
        return LibraryVideos.find([id])[id]
    }

    func saved(key: String) throws {
        let note = try note(for: key)
        try? FileManager.default.removeItem(at: note)
    }

    func makeAlbum(_ title: String) throws -> String {
        guard LibraryAccess.now == .all else { throw LibraryFailure.access }
        var id: String?
        do {
            try PHPhotoLibrary.shared().performChangesAndWait {
                id = PHAssetCollectionChangeRequest.creationRequestForAssetCollection(withTitle: title)
                    .placeholderForCreatedAssetCollection.localIdentifier
            }
        } catch {
            throw LibraryFailure.classify(error, isOffline: LibraryFailure.noNetworkNeeded)
        }
        guard let id else { throw LibraryFailure.unavailable }
        return id
    }

    /// Found by the id from `makeAlbum`, and never by its title. What is in it stays unread.
    func fillAlbum(_ id: String, add: [String], remove: [String]) throws -> Bool {
        guard LibraryAccess.now == .all else { throw LibraryFailure.access }
        guard let album = PHAssetCollection.fetchAssetCollections(withLocalIdentifiers: [id], options: nil).firstObject else {
            return false
        }
        let found = LibraryVideos.find((add + remove).compactMap(LibraryVideos.id))
        let videos = { (links: [String]) in links.compactMap(LibraryVideos.id).compactMap { found[$0] } }
        do {
            try PHPhotoLibrary.shared().performChangesAndWait {
                let request = PHAssetCollectionChangeRequest(for: album)
                request?.addAssets(videos(add) as NSArray)
                request?.removeAssets(videos(remove) as NSArray)
            }
        } catch {
            throw LibraryFailure.classify(error, isOffline: LibraryFailure.noNetworkNeeded)
        }
        return true
    }

    private func note(for key: String) throws -> URL {
        guard UUID(uuidString: key) != nil else { throw LibraryFailure.unavailable }
        return journal.appendingPathComponent(key.lowercased())
    }

    /// Only a file of the app itself.
    static func ownFile(_ uri: String, home: URL = URL(fileURLWithPath: NSHomeDirectory())) throws -> URL {
        guard let url = URL(string: uri), url.isFileURL else { throw LibraryFailure.unreadable }
        let file = url.standardizedFileURL.resolvingSymlinksInPath()
        guard file.path.hasPrefix(home.resolvingSymlinksInPath().path + "/"),
              (try? file.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true
        else { throw LibraryFailure.unreadable }
        return file
    }
}
