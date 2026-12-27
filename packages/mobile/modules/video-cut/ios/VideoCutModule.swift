import ExpoModulesCore
import Foundation
import VideoIntakeModulePod

private struct FrameRecord: Record {
    @Field var width = 0
    @Field var height = 0
    @Field var fill = true
    @Field var focusX = 0.5
    @Field var focusY = 0.5

    var frame: VideoFrame {
        VideoFrame(width: width, height: height, fills: fill, focus: CGPoint(x: focusX, y: focusY))
    }
}

struct LayerRecord: Record {
    @Field var imageUri = ""
    @Field var centerX = 0.5
    @Field var centerY = 0.5
    @Field var width = 0.0
    @Field var rotationDegrees = 0.0
    @Field var startSeconds = 0.0
    @Field var endSeconds: Double?

    var layer: VideoLayer {
        VideoLayer(
            imageUri: imageUri, center: CGPoint(x: centerX, y: centerY), width: width,
            rotationDegrees: rotationDegrees, start: startSeconds, end: endSeconds
        )
    }
}

private struct ReservedCut {
    let job = VideoCutJob()
    let pair = PairJob()
    var maxBytes: Int?
    var opening: VideoOpening?
    var zoom = 1.0

    /// Only one of them runs.
    func cancel() {
        job.cancel()
        pair.cancel()
    }
}

public class VideoCutModule: Module {
    private let lock = NSLock()
    private var cuts: [String: ReservedCut] = [:]

    public func definition() -> ModuleDefinition {
        Name("BoardseshVideoCut")

        Events("onCutProgress")

        // Synchronous, so a cut can be cancelled before its async call has started.
        Function("reserveCut") { () -> String in
            let id = UUID().uuidString
            self.locked { self.cuts[id] = ReservedCut() }
            return id
        }

        // Before `cut` or `edit`. Its own function and not one more argument for those: a build that
        // doesn't know the limit refuses the argument, while JS can see that this function is missing.
        Function("limitCut") { (id: String, maxBytes: Int) in
            self.locked { self.cuts[id]?.maxBytes = maxBytes }
        }

        // Before `edit`, and its own function for the same reason. JS never asks a build without it for one.
        Function("openWith") { (id: String, imageUri: String, seconds: Double) in
            self.locked { self.cuts[id]?.opening = VideoOpening(imageUri: imageUri, seconds: seconds) }
        }

        // Before `edit`, and its own function for the same reason: one more field in the frame would be left out
        // in silence by a build that doesn't know it.
        Function("zoomTo") { (id: String, zoom: Double) in
            self.locked { self.cuts[id]?.zoom = zoom }
        }

        AsyncFunction("cut") {
            (id: String, sourceUri: String, start: Double, end: Double, muted: Bool) async throws -> [String: Any] in
            try await self.run(id, sourceUri: sourceUri, start: start, end: end, muted: muted)
        }

        // Its own function and not more arguments for `cut`: JS tells by its presence whether this
        // build can draw layers. An older build refuses more arguments, but not in a way JS can tell apart.
        AsyncFunction("edit") {
            (id: String, sourceUri: String, start: Double, end: Double, muted: Bool,
             frame: FrameRecord?, layers: [LayerRecord]) async throws -> [String: Any] in
            try await self.run(
                id, sourceUri: sourceUri, start: start, end: end, muted: muted,
                frame: frame?.frame, layers: layers.map(\.layer)
            )
        }

        AsyncFunction("composePair") { (id: String, pair: PairRecord) async throws -> [String: Any] in
            try await self.compose(id, pair)
        }

        AsyncFunction("saveVideo") { (uri: String) async throws in
            do {
                try await PhotoSaver.save(try VideoCutJob.localFile(uri, inside: Self.ownFolders))
            } catch {
                throw Self.exception(VideoCutError.from(error))
            }
        }

        AsyncFunction("snapshotView") { (tag: Int, width: Int) async throws -> [String: Any] in
            do {
                let image = try await MainActor.run {
                    guard let view = self.appContext?.findView(withTag: tag, ofType: UIView.self) else {
                        throw VideoCutError.snapshot("The view is not on the screen")
                    }
                    return try ViewSnapshot.draw(view, width: width)
                }
                let file = try ViewSnapshot.write(image, to: try Self.cacheFolder("view-snapshot"))
                return ["uri": file.absoluteString, "width": image.width, "height": image.height]
            } catch {
                throw Self.exception(VideoCutError.from(error, else: VideoCutError.snapshot))
            }
        }

        // Safe for an id that has finished: it only drops the reservation.
        Function("cancelCut") { (id: String) in
            self.locked { self.cuts.removeValue(forKey: id) }?.cancel()
        }

        // A video of two is large, and only an app that was killed leaves part of one.
        OnCreate { DispatchQueue.global(qos: .utility).async { PairScratch.sweep() } }

        OnDestroy {
            let running = self.locked { () -> [ReservedCut] in
                defer { self.cuts = [:] }
                return Array(self.cuts.values)
            }
            running.forEach { $0.cancel() }
        }
    }

    private func run(
        _ id: String, sourceUri: String, start: Double, end: Double, muted: Bool,
        frame: VideoFrame? = nil, layers: [VideoLayer] = []
    ) async throws -> [String: Any] {
        guard let reserved = locked({ cuts[id] }) else { throw Self.exception(.cancelled) }
        defer { locked { cuts[id] = nil } }
        do {
            var zoomed = frame
            zoomed?.zoom = reserved.zoom
            let request = VideoCutRequest(
                sourceUri: sourceUri, opened: OpenVideos.shared.asset(for: sourceUri), start: start, end: end, muted: muted,
                sourceRoots: Self.ownFolders,
                outputFolder: try Self.cacheFolder("video-cut"), maxBytes: reserved.maxBytes,
                frame: zoomed, layers: layers, opening: reserved.opening
            )
            let result = try await reserved.job.run(request) { fraction in
                self.sendEvent("onCutProgress", ["id": id, "fraction": fraction])
            }
            return Self.answer(result)
        } catch {
            throw Self.exception(VideoCutError.from(error))
        }
    }

    private func compose(_ id: String, _ pair: PairRecord) async throws -> [String: Any] {
        guard let job = locked({ cuts[id]?.pair }) else { throw Self.exception(.cancelled) }
        defer { locked { cuts[id] = nil } }
        // Enough to finish what is nearly done. iOS allows no drawing in the background, so anything else fails there.
        let time = await BackgroundTime.take { job.interrupt() }
        defer { Task { @MainActor in time.giveBack() } }
        do {
            let request = pair.request(sourceRoots: Self.ownFolders, outputFolder: try Self.cacheFolder("video-cut"))
            return Self.answer(try await job.run(request) { fraction in
                self.sendEvent("onCutProgress", ["id": id, "fraction": fraction])
            })
        } catch {
            throw Self.exception(VideoCutError.from(error))
        }
    }

    private static func answer(_ result: VideoCutResult) -> [String: Any] {
        [
            "uri": result.url.absoluteString,
            "seconds": result.seconds,
            "width": result.width,
            "height": result.height,
            "bytes": result.bytes,
        ]
    }

    /// Where a video and a picture may come from.
    private static var ownFolders: [URL] {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)
            + FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)
    }

    private static func cacheFolder(_ name: String) throws -> URL {
        try FileManager.default.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent(name, isDirectory: true)
    }

    private static func exception(_ error: VideoCutError) -> Exception {
        Exception(name: "VideoCutException", description: error.message, code: error.code)
    }

    private func locked<Value>(_ body: () -> Value) -> Value {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }
}
