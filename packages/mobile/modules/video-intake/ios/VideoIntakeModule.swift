import ExpoModulesCore
import Foundation
import UIKit

private let progressEvent = "onVideoIntakeProgress"
private let frameWordsQueue = DispatchQueue(label: "com.boardsesh.video-intake.words", qos: .userInitiated)

public final class VideoIntakeModule: Module {
    private var picker: VideoPicker?
    /// On the main thread only.
    private var jobs: Set<String> = []

    private let files = IntakeFiles()
    // The library answers on the thread that asks, and Expo's own is shared by every module.
    private let work = DispatchQueue(label: "com.boardsesh.video-intake.work", qos: .userInitiated)

    private lazy var loads = IntakeLoads(files: files) { [weak self] job, index, fraction in
        self?.sendEvent(progressEvent, ["job": job, "index": index, "fraction": fraction, "bytes": nil])
    }

    public func definition() -> ModuleDefinition {
        Name("BoardseshVideoIntake")

        Events(progressEvent)

        // The player and image manipulator both own upright image references.
        // Do not open a second file or send a native error containing picture details.
        AsyncFunction("readFrameWords") { (still: SharedRef<UIImage>) -> [String] in
            guard let image = still.ref.cgImage else { return [] }
            return (try? FrameWords.lines(image)) ?? []
        }.runOnQueue(frameWordsQueue)

        OnCreate {
            _ = self.loads
        }

        // The owner matters on Android only, where a pick can outlive the app.
        AsyncFunction("pick") { (_: String, limit: Int, promise: Promise) in
            MainActor.assumeIsolated { self.pick(limit: limit, promise: promise) }
        }
        .runOnQueue(.main)

        AsyncFunction("load") { (job: String, index: Int, promise: Promise) in
            self.loads.load(job: job, index: index) { result in
                switch result {
                case .success(let video):
                    promise.resolve(["uri": video.url.absoluteString, "bytes": video.bytes] as [String: Any])
                case .failure(let failure):
                    promise.reject(failure.rawValue, "The video did not load")
                }
            }
        }

        AsyncFunction("cancel") { (job: String, index: Int?) in
            self.loads.cancel(job: job, index: index)
        }

        AsyncFunction("release") { (job: String) in
            PickedIds.shared.forget(jobs: [job])
            self.loads.release(job: job)
        }

        AsyncFunction("pending") { (_: String) -> [String: Any]? in
            nil
        }

        AsyncFunction("reopen") { (ids: [String], promise: Promise) in
            self.work.async {
                let items = LibraryCopies.items(ids)
                let job = self.loads.open(ids.map(LibraryCopies.source))
                promise.resolve(["job": job, "items": items] as [String: Any])
            }
        }

        OnDestroy {
            self.loads.releaseAll()
            let open = self.picker
            self.picker = nil
            Task { @MainActor in
                open?.close()
                PickedIds.shared.forget(jobs: self.jobs)
            }
        }
    }

    @MainActor
    private func pick(limit: Int, promise: Promise) {
        guard picker == nil else {
            promise.reject("busy", "Another pick is open")
            return
        }
        guard let presenter = appContext?.utilities?.currentViewController() else {
            promise.reject("unavailable", "The picker could not be shown")
            return
        }
        let opening = VideoPicker { [weak self] answer in
            guard let self else { return }
            self.picker = nil
            switch answer {
            case .chosen(let picked):
                let ids = picked.map(\.id)
                let job = self.loads.open(picked.map(\.provider))
                self.jobs.insert(job)
                PickedIds.shared.keep(ids, job: job)
                self.work.async {
                    // The picker names every video, also those that we may not read.
                    let readable = LibraryVideos.find(ids.compactMap { $0 })
                    // An item provider knows no size, date or length before the file is there.
                    let items = ids.enumerated().map { index, id -> [String: Any] in
                        guard let id, readable[id] != nil else { return ["index": index] }
                        return ["index": index, "assetId": id]
                    }
                    promise.resolve(["job": job, "items": items] as [String: Any])
                }
            case .dismissed:
                promise.resolve(nil)
            case .refused:
                promise.reject("unavailable", "The picker could not be shown")
            }
        }
        picker = opening
        opening.open(from: presenter, limit: limit)
    }
}
