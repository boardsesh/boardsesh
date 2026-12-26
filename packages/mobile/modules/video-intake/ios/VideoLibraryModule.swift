import ExpoModulesCore
import Photos

private let progressEvent = "onVideoOpenProgress"

public final class VideoLibraryModule: Module {
    private let saves = LibrarySaves()
    private let run = UUID()
    private var prompts: LibraryPrompts?

    // The library answers on the thread that asks, and Expo's own is shared by every module.
    private let work = DispatchQueue(label: "com.boardsesh.video-library.work", qos: .userInitiated, attributes: .concurrent)
    // Two saves with one key must not overtake each other, also when the JS was reloaded in between.
    private static let writing = DispatchQueue(label: "com.boardsesh.video-library.writing", qos: .userInitiated)

    public func definition() -> ModuleDefinition {
        Name("BoardseshVideoLibrary")

        Events(progressEvent)

        OnCreate { OpenVideos.shared.sweep() }

        AsyncFunction("access") { LibraryAccess.now.rawValue }

        AsyncFunction("ask") { (readChosen: Bool) async -> [String: Any?] in
            let (access, chosen) = await self.shown().ask(readChosen: readChosen)
            return ["access": access.rawValue, "chosen": chosen.map(LibraryVideos.describe)]
        }

        AsyncFunction("extend") { () async throws -> [String: Any?] in
            try await self.coded {
                guard let presenter = await MainActor.run(body: { self.appContext?.utilities?.currentViewController() }) else {
                    throw LibraryFailure.unavailable
                }
                let ids = try await self.shown().extend(from: presenter)
                let found = LibraryVideos.find(ids)
                let chosen = ids.compactMap { found[$0] }
                return ["chosen": chosen.map(LibraryVideos.describe), "skipped": ids.count - chosen.count]
            }
        }

        // The holder matters on Android only, which counts the links of an app.
        AsyncFunction("link") { (job: String, _: String, promise: Promise) in
            self.perform(on: self.work, promise) {
                guard let ids = PickedIds.shared.of(job: job) else { throw LibraryFailure.gone }
                let found = LibraryVideos.find(ids.compactMap { $0 })
                return ids.enumerated().map { index, id -> [String: Any?] in
                    guard let asset = id.flatMap({ found[$0] }) else { return ["index": index, "reason": "access"] }
                    return ["index": index, "video": LibraryVideos.describe(asset)]
                }
            }
        }

        AsyncFunction("look") { (links: [String], promise: Promise) in
            self.perform(on: self.work, promise) { LibraryVideos.look(links) }
        }

        AsyncFunction("still") { (link: String, atMs: Double?, edge: Int) async throws -> [String: Any] in
            try await self.coded { ["uri": try await LibraryStills.write(link: link, atMs: atMs, edge: edge).absoluteString] }
        }

        AsyncFunction("open") { (handle: String, link: String, network: Bool) async throws -> [String: Any] in
            try await self.coded {
                try await OpenVideos.shared.open(handle, owner: self.run, link: link, network: network) { fraction in
                    self.sendEvent(progressEvent, ["handle": handle, "fraction": fraction])
                }
            }
        }

        AsyncFunction("release") { (handle: String) in OpenVideos.shared.release(handle, owner: self.run) }

        AsyncFunction("held") { (_: String) -> [String] in [] }

        AsyncFunction("forget") { (_: String, _: [String]) in }

        AsyncFunction("room") { () -> [String: Int]? in nil }

        AsyncFunction("save") { (key: String, uri: String, takenMs: Double, _: String, promise: Promise) in
            self.perform(on: Self.writing, promise) {
                LibraryVideos.describe(try self.saves.save(key: key, uri: uri, takenMs: takenMs))
            }
        }

        AsyncFunction("saved") { (key: String, promise: Promise) in
            self.perform(on: Self.writing, promise) {
                try self.saves.saved(key: key)
                return nil
            }
        }

        AsyncFunction("makeAlbum") { (title: String, promise: Promise) in
            self.perform(on: Self.writing, promise) { try self.saves.makeAlbum(title) }
        }

        AsyncFunction("fillAlbum") { (album: String, add: [String], remove: [String], promise: Promise) in
            self.perform(on: Self.writing, promise) { try self.saves.fillAlbum(album, add: add, remove: remove) }
        }

        AsyncFunction("sharedIds") { (links: [String], promise: Promise) in
            self.perform(on: self.work, promise) { LibraryVideos.sharedIds(links) }
        }

        AsyncFunction("fromSharedIds") { (ids: [String], promise: Promise) in
            self.perform(on: self.work, promise) { LibraryVideos.fromSharedIds(ids) }
        }

        OnDestroy {
            OpenVideos.shared.releaseAll(of: self.run)
            let open = self.prompts
            Task { @MainActor in open?.close() }
        }
    }

    @MainActor
    private func shown() -> LibraryPrompts {
        if let prompts { return prompts }
        let made = LibraryPrompts()
        prompts = made
        return made
    }

    private func perform(on queue: DispatchQueue, _ promise: Promise, _ body: @escaping () throws -> Any?) {
        queue.async {
            do { promise.resolve(try body()) } catch {
                promise.reject(LibraryFailure.classify(error, isOffline: LibraryFailure.noNetworkNeeded).rawValue, "The library did not answer")
            }
        }
    }

    private func coded<Answer>(_ body: () async throws -> Answer) async throws -> Answer {
        do { return try await body() } catch {
            throw Exception(
                name: "VideoLibraryException", description: "The library did not answer",
                code: LibraryFailure.classify(error, isOffline: LibraryFailure.noNetworkNeeded).rawValue
            )
        }
    }
}
