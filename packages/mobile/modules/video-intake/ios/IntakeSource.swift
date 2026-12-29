import Foundation
import UniformTypeIdentifiers

/// One video that can be copied. `arrived` is called once, and the file is gone as soon as it returns.
/// After a cancel it may come late, or not at all.
protocol IntakeSource {
    func load(_ arrived: @escaping @Sendable (URL?, Error?) -> Void) -> Progress
}

/// One of the phone's picker.
extension NSItemProvider: IntakeSource {
    func load(_ arrived: @escaping @Sendable (URL?, Error?) -> Void) -> Progress {
        // The first type is the closest one to the file as it was filmed.
        let type = registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .movie) == true }
        return loadFileRepresentation(forTypeIdentifier: type ?? UTType.movie.identifier, completionHandler: arrived)
    }
}

/// A video that is handed over in pieces, as the library does.
struct MovieStream {
    let fileExtension: String
    /// Starts it, and answers how to stop it. `ended` comes after the last piece.
    let start: (
        _ moved: @escaping (Double) -> Void, _ piece: @escaping (Data) -> Void, _ ended: @escaping (Error?) -> Void
    ) -> () -> Void
}

/// Looked up again for every load, so one that failed can be tried again, and one that went away says so.
struct StreamedSource: IntakeSource {
    let files: IntakeFiles
    let open: () throws -> MovieStream

    private static let work = DispatchQueue(
        label: "com.boardsesh.video-intake.streams", qos: .userInitiated, attributes: .concurrent)

    func load(_ arrived: @escaping @Sendable (URL?, Error?) -> Void) -> Progress {
        let progress = Progress(totalUnitCount: 1000)
        let copy = StreamedCopy(files: files, arrived: arrived)
        progress.cancellationHandler = { copy.end(IntakeFailure.cancelled) }
        Self.work.async {
            copy.begin(open) { progress.completedUnitCount = Int64((min(max($0, 0), 1) * 1000).rounded()) }
        }
        return progress
    }
}

/// Writes the pieces into a folder of its own next to those of the jobs, where the sweep after a launch finds it.
private final class StreamedCopy: @unchecked Sendable {
    private let files: IntakeFiles
    private let arrived: @Sendable (URL?, Error?) -> Void
    private let id = UUID().uuidString.lowercased()
    /// Everything that changes is read and written under it.
    private let lock = NSLock()
    private var file: URL?
    private var handle: FileHandle?
    private var stop: (() -> Void)?
    private var isOver = false
    /// It ended before there was a way to stop the pieces.
    private var isStopOwed = false

    init(files: IntakeFiles, arrived: @escaping @Sendable (URL?, Error?) -> Void) {
        self.files = files
        self.arrived = arrived
    }

    func begin(_ open: () throws -> MovieStream, moved: @escaping (Double) -> Void) {
        guard !lock.withLock({ isOver }) else { return }
        do {
            let stream = try open()
            try lock.withLock { if !isOver { try makeFile(stream.fileExtension) } }
            let stop = stream.start(moved, write) { self.end($0, isStopped: true) }
            let isLate = lock.withLock { () -> Bool in
                self.stop = stop
                return isStopOwed
            }
            if isLate { stop() }
        } catch {
            end(error)
        }
    }

    /// Whoever ends it first decides. One that ended by itself has nothing left to stop.
    func end(_ error: Error?, isStopped: Bool = false) {
        let isMine = lock.withLock { () -> Bool in
            guard !isOver else { return false }
            isOver = true
            isStopOwed = !isStopped && stop == nil
            return true
        }
        guard isMine else { return }
        let (file, handle, stop) = lock.withLock { (self.file, self.handle, self.stop) }
        if !isStopped { stop?() }
        var reason = error
        do { try handle?.close() } catch { reason = reason ?? error }
        if let file, reason == nil { arrived(file, nil) } else { arrived(nil, reason) }
        files.remove(job: id)
    }

    private func makeFile(_ fileExtension: String) throws {
        guard let folder = files.folder(of: id) else { throw IntakeFailure.unreadable }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let video = folder.appendingPathComponent("video.\(fileExtension)")
        try Data().write(to: video)
        file = video
        handle = try FileHandle(forWritingTo: video)
    }

    private func write(_ piece: Data) {
        let failure = lock.withLock { () -> Error? in
            guard !isOver, let handle else { return nil }
            do {
                try handle.write(contentsOf: piece)
                return nil
            } catch {
                return error
            }
        }
        if let failure { end(failure) }
    }
}
