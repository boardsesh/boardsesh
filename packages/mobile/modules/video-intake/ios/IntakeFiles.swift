import Foundation

struct LoadedVideo {
    let url: URL
    let bytes: Int64
}

/// `Caches/VideoIntake/<job>/<a new id>.<ext>`. No name from the phone's library ends up in a path.
struct IntakeFiles {
    static let reserve: Int64 = 500_000_000

    let root: URL
    private let freeBytes: (URL) -> Int64?

    init(caches: URL? = nil, freeBytes: @escaping (URL) -> Int64? = IntakeFiles.freeBytes) {
        let folder = caches ?? FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        root = folder.appendingPathComponent("VideoIntake", isDirectory: true)
        self.freeBytes = freeBytes
    }

    /// nil for anything that is not one of our ids, so a job never names a folder outside `root`.
    func folder(of job: String) -> URL? {
        guard UUID(uuidString: job) != nil else { return nil }
        return root.appendingPathComponent(job, isDirectory: true)
    }

    func makeFolder(of job: String) throws -> URL {
        guard let folder = folder(of: job) else { throw IntakeFailure.lost }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    func isFull() -> Bool {
        // Unknown is not full. Writing says so itself when it is.
        guard let free = freeBytes(root.deletingLastPathComponent()) else { return false }
        return free < Self.reserve
    }

    /// Before a load only: the system writes the file itself, and says no size beforehand.
    func checkRoom() throws {
        if isFull() { throw IntakeFailure.full }
    }

    /// The system deletes `arrived` as soon as its handler returns, so this has to finish inside it.
    func adopt(_ arrived: URL, job: String) throws -> LoadedVideo {
        let folder = try makeFolder(of: job)
        let files = FileManager.default
        let id = UUID().uuidString.lowercased()
        let video = folder.appendingPathComponent("\(id).\(Self.fileExtension(of: arrived))")
        do {
            try files.moveItem(at: arrived, to: video)
        } catch {
            try? files.removeItem(at: video)
            let partial = folder.appendingPathComponent("\(id).part")
            do {
                try files.copyItem(at: arrived, to: partial)
                try files.moveItem(at: partial, to: video)
            } catch {
                try? files.removeItem(at: partial)
                throw error
            }
        }
        let found = try video.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
        guard found.isRegularFile == true, let bytes = found.fileSize, bytes > 0 else {
            try? files.removeItem(at: video)
            throw IntakeFailure.unreadable
        }
        return LoadedVideo(url: video, bytes: Int64(bytes))
    }

    /// Files that were moved elsewhere are simply no longer in the folder.
    func remove(job: String) {
        guard let folder = folder(of: job) else { return }
        try? FileManager.default.removeItem(at: folder)
    }

    static func fileExtension(of url: URL) -> String {
        let found = url.pathExtension.lowercased()
        return ["mov", "mp4", "m4v"].contains(found) ? found : "mov"
    }

    private static func freeBytes(at folder: URL) -> Int64? {
        let keys: Set<URLResourceKey> = [
            .volumeAvailableCapacityForImportantUsageKey, .volumeAvailableCapacityKey,
        ]
        guard let found = try? folder.resourceValues(forKeys: keys) else { return nil }
        // 0 is also what a volume says that doesn't know "important usage".
        if let important = found.volumeAvailableCapacityForImportantUsage, important > 0 { return important }
        return found.volumeAvailableCapacity.map(Int64.init)
    }
}
