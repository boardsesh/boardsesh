import Foundation
import UniformTypeIdentifiers

/// One video that can be copied. `arrived` is called once, and the file is gone as soon as it returns.
/// After a cancel it may come late, or not at all. `folder` is the one of its job, for a source that writes the file
/// itself, so that the job's name is enough to delete whatever is left of it.
protocol IntakeSource {
    func load(into folder: URL, _ arrived: @escaping @Sendable (URL?, Error?) -> Void) -> Progress
}

/// One of the phone's picker.
extension NSItemProvider: IntakeSource {
    func load(into _: URL, _ arrived: @escaping @Sendable (URL?, Error?) -> Void) -> Progress {
        // The first type is the closest one to the file as it was filmed.
        let type = registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .movie) == true }
        return loadFileRepresentation(forTypeIdentifier: type ?? UTType.movie.identifier, completionHandler: arrived)
    }
}

/// A video that we write ourselves. `write` runs again for every load, so one that failed can be tried again, and one
/// that went away says so.
struct WrittenSource: IntakeSource {
    let write: (IncomingFile) throws -> Void

    private static let work = DispatchQueue(
        label: "com.boardsesh.video-intake.streams", qos: .userInitiated, attributes: .concurrent)

    func load(into folder: URL, _ arrived: @escaping @Sendable (URL?, Error?) -> Void) -> Progress {
        let progress = Progress(totalUnitCount: 1000)
        // Weak, because the progress holds the file for as long as it can be cancelled.
        let file = IncomingFile(folder: folder, arrived: arrived) { [weak progress] in
            progress?.completedUnitCount = Int64((min(max($0, 0), 1) * 1000).rounded())
        }
        progress.cancellationHandler = { file.stop(IntakeFailure.cancelled) }
        Self.work.async { file.attempt { try write(file) } }
        return progress
    }
}

/// One file on its way. It is gone once it was handed over, or didn't make it. Safe from any thread.
final class IncomingFile: @unchecked Sendable {
    private let folder: URL
    private let arrived: @Sendable (URL?, Error?) -> Void
    let moved: (Double) -> Void
    /// Everything that changes is read and written under it.
    private let lock = NSLock()
    private var file: URL?
    private var handle: FileHandle?
    private var stops: [() -> Void] = []
    private var isOver = false

    init(folder: URL, arrived: @escaping @Sendable (URL?, Error?) -> Void, moved: @escaping (Double) -> Void) {
        self.folder = folder
        self.arrived = arrived
        self.moved = moved
    }

    /// Where somebody else can write it. The folder is never made here: once its job is over it has to stay away.
    func place(_ fileExtension: String) throws -> URL {
        try lock.withLock {
            if isOver { throw IntakeFailure.cancelled }
            let place = folder.appendingPathComponent("\(UUID().uuidString.lowercased()).\(fileExtension)")
            file = place
            return place
        }
    }

    /// For one that comes in pieces, with `add`.
    func open(_ fileExtension: String) throws {
        let place = try place(fileExtension)
        try lock.withLock {
            if isOver { throw IntakeFailure.cancelled }
            try Data().write(to: place)
            handle = try FileHandle(forWritingTo: place)
        }
    }

    func add(_ piece: Data) {
        let failure = lock.withLock { () -> Error? in
            guard !isOver, let handle else { return nil }
            do {
                try handle.write(contentsOf: piece)
                return nil
            } catch {
                return error
            }
        }
        if let failure { stop(failure) }
    }

    /// How to stop what was just started for it. At once when it is over already.
    func onStop(_ stop: @escaping () -> Void) {
        let isLate = lock.withLock { () -> Bool in
            if !isOver { stops.append(stop) }
            return isOver
        }
        if isLate { stop() }
    }

    func attempt(_ step: () throws -> Void) {
        do { try step() } catch { end(error) }
    }

    /// Whoever wrote it is through.
    func end(_ error: Error?) { finish(error, isStopped: true) }

    func stop(_ error: Error) { finish(error, isStopped: false) }

    /// Whoever ends it first decides. One that ended by itself has nothing left to stop.
    private func finish(_ error: Error?, isStopped: Bool) {
        let ended = lock.withLock { () -> (handle: FileHandle?, stops: [() -> Void])? in
            guard !isOver else { return nil }
            isOver = true
            defer { stops = [] }
            return (handle, stops)
        }
        let file = lock.withLock { self.file }
        // Also after it was stopped: whoever writes it can have gone on for a moment.
        defer { if let file { try? FileManager.default.removeItem(at: file) } }
        guard let ended else { return }
        if !isStopped { ended.stops.forEach { $0() } }
        var reason = error
        do { try ended.handle?.close() } catch { reason = reason ?? error }
        if let file, reason == nil { arrived(file, nil) } else { arrived(nil, reason) }
    }
}
