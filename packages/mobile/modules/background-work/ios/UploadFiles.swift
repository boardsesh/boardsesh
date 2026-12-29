import Foundation

enum UploadFileTrouble: Error, Equatable {
    /// The video is gone, or shorter than it was.
    case fileGone
    case notWritten
    /// Not one of the app's own files, or an id that is no id.
    case notOurs
    /// The phone was restarted and not unlocked yet, so nobody knows what is there.
    case locked
}

/**
 * The ledgers and the part files, one folder per upload. A background session only takes a whole file, so each part
 * needs one of its own (`Only upload tasks from a file are supported`, Apple). They are in Application Support: the
 * system may empty the caches folder with the app closed, while it still sends from it. Kept out of backups.
 */
struct UploadFiles {
    private static let ledgerName = "ledger.json"
    private static let chunk = 1 << 20

    let root: URL
    let documents: URL
    private var files: FileManager { .default }

    /**
     * Ledgers this version can't make sense of go, with their parts. One that the phone won't open stays: after a
     * restart nobody can read it until the climber unlocked the phone once. Then `isWhole` says to ask again later.
     */
    func load() -> (ledgers: [UploadLedger], isWhole: Bool) {
        let folders = (try? files.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []
        var isWhole = true
        let ledgers = folders.compactMap { folder -> UploadLedger? in
            let file = folder.appendingPathComponent(Self.ledgerName)
            let saved = try? Data(contentsOf: file)
            if saved == nil && files.fileExists(atPath: file.path) {
                isWhole = false
                return nil
            }
            let ledger = saved.flatMap { try? JSONDecoder().decode(UploadLedger.self, from: $0) }
            guard let ledger, ledger.version == UploadLedger.currentVersion, ledger.postId == folder.lastPathComponent
            else {
                try? files.removeItem(at: folder)
                return nil
            }
            return ledger
        }
        return (ledgers, isWhole)
    }

    /// All of it or none: written next to the old one, which it then replaces.
    func save(_ ledger: UploadLedger) throws {
        let folder = try folder(of: ledger.postId)
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        var excluded = root
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? excluded.setResourceValues(values)
        var options: Data.WritingOptions = [.atomic]
        #if os(iOS)
        // Readable with the phone locked: the system wakes the app in a pocket.
        options.insert(.completeFileProtectionUntilFirstUserAuthentication)
        #endif
        try JSONEncoder().encode(ledger).write(to: folder.appendingPathComponent(Self.ledgerName), options: options)
    }

    func remove(_ postId: String) {
        if let folder = try? folder(of: postId) { try? files.removeItem(at: folder) }
    }

    /// Everything, also what can't be read now.
    func removeAll() {
        try? files.removeItem(at: root)
    }

    func partFile(_ ledger: UploadLedger, _ number: Int) -> URL {
        root.appendingPathComponent(ledger.postId).appendingPathComponent("part-\(number)")
    }

    func removePart(_ ledger: UploadLedger, _ number: Int) {
        try? files.removeItem(at: partFile(ledger, number))
    }

    func removeParts(_ ledger: UploadLedger) {
        ledger.parts.forEach { removePart(ledger, $0.number) }
    }

    func isCut(_ ledger: UploadLedger, _ number: Int) -> Bool {
        size(of: partFile(ledger, number)) == ledger.length(of: number)
    }

    func isWhole(_ ledger: UploadLedger) -> Bool { size(of: source(ledger)) == ledger.bytes }

    func freeBytes() -> Int64 {
        let values = try? documents.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        return values?.volumeAvailableCapacityForImportantUsage ?? 0
    }

    /// Copies one part out of the video, a megabyte at a time.
    func cut(_ ledger: UploadLedger, _ number: Int) throws {
        guard isWhole(ledger), let video = try? FileHandle(forReadingFrom: source(ledger)) else {
            throw UploadFileTrouble.fileGone
        }
        defer { try? video.close() }
        let target = partFile(ledger, number)
        let unfinished = target.appendingPathExtension("new")
        try? files.removeItem(at: target)
        try? files.removeItem(at: unfinished)
        do {
            try files.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
            guard files.createFile(atPath: unfinished.path, contents: nil) else { throw UploadFileTrouble.notWritten }
            let part = try FileHandle(forWritingTo: unfinished)
            defer { try? part.close() }
            try video.seek(toOffset: UInt64(ledger.offset(of: number)))
            var left = Int(ledger.length(of: number))
            while left > 0 {
                let copied = try autoreleasepool { () -> Int in
                    guard let bytes = try video.read(upToCount: min(left, Self.chunk)) else { return 0 }
                    try part.write(contentsOf: bytes)
                    return bytes.count
                }
                guard copied > 0 else { throw UploadFileTrouble.fileGone }
                left -= copied
            }
            try files.moveItem(at: unfinished, to: target)
        } catch {
            try? files.removeItem(at: unfinished)
            throw error as? UploadFileTrouble ?? .notWritten
        }
    }

    /// The path inside the documents folder. That folder moves with an app update, so a whole path would break.
    func relativePath(_ file: String) throws -> String {
        let path = (URL(string: file)?.isFileURL == true ? URL(string: file)! : URL(fileURLWithPath: file))
            .standardizedFileURL.resolvingSymlinksInPath().path
        let home = documents.standardizedFileURL.resolvingSymlinksInPath().path + "/"
        guard path.hasPrefix(home) else { throw UploadFileTrouble.notOurs }
        return String(path.dropFirst(home.count))
    }

    private func source(_ ledger: UploadLedger) -> URL { documents.appendingPathComponent(ledger.file) }

    /// The id becomes a folder's name, so it may not lead anywhere else.
    private func folder(of postId: String) throws -> URL {
        guard UUID(uuidString: postId) != nil else { throw UploadFileTrouble.notOurs }
        return root.appendingPathComponent(postId)
    }

    private func size(of file: URL) -> Int64? {
        (try? files.attributesOfItem(atPath: file.path))?[.size] as? Int64
    }
}
