import ExpoModulesCore
import Foundation

public class VideoCutModule: Module {
    private let lock = NSLock()
    private var jobs: [String: VideoCutJob] = [:]

    public func definition() -> ModuleDefinition {
        Name("BoardseshVideoCut")

        Events("onCutProgress")

        // Synchronous, so a cut can be cancelled before its async call has started.
        Function("reserveCut") { () -> String in
            let id = UUID().uuidString
            self.locked { self.jobs[id] = VideoCutJob() }
            return id
        }

        AsyncFunction("cut") {
            (id: String, sourceUri: String, start: Double, end: Double, muted: Bool) async throws -> [String: Any] in
            guard let job = self.locked({ self.jobs[id] }) else { throw Self.exception(.cancelled) }
            defer { self.locked { self.jobs[id] = nil } }
            let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)
            let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)
            guard let cache = caches.first else { throw Self.exception(.cut("The cache folder is missing")) }
            let request = VideoCutRequest(
                sourceUri: sourceUri, start: start, end: end, muted: muted,
                sourceRoots: caches + documents,
                outputFolder: cache.appendingPathComponent("video-cut", isDirectory: true)
            )
            do {
                let result = try await job.run(request) { fraction in
                    self.sendEvent("onCutProgress", ["id": id, "fraction": fraction])
                }
                return [
                    "uri": result.url.absoluteString,
                    "seconds": result.seconds,
                    "width": result.width,
                    "height": result.height,
                    "bytes": result.bytes,
                ]
            } catch {
                throw Self.exception(VideoCutError.from(error))
            }
        }

        // Safe for an id that has finished: it only drops the reservation.
        Function("cancelCut") { (id: String) in
            self.locked { self.jobs.removeValue(forKey: id) }?.cancel()
        }

        OnDestroy {
            let running = self.locked { () -> [VideoCutJob] in
                defer { self.jobs = [:] }
                return Array(self.jobs.values)
            }
            running.forEach { $0.cancel() }
        }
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
