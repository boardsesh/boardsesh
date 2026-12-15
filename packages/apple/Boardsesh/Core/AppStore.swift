import SwiftUI
import CryptoKit

private struct Journal: Codable {
    var playlists: [DevicePlaylist]?
    var board = BoardConfig()
    var queue: [Climb] = []
    var current: Climb?
    var favorites: [Climb] = []
    var creations: [Climb] = []
    var ticks: [Tick] = []
    var recording: RecordedSession?
    var sessions: [RecordedSession] = []
}

@MainActor @Observable
final class AppStore {
    let account: AccountSession
    let userId: String?
    let api: GraphQLClient
    let wall = WallConnection()
    var userName: String? { account.userName }
    var token: String? { account.token }
    var showSettings = false
    var storageError: String?
    private static let writer = DispatchQueue(label: "com.boardsesh.swiftui.journal")
    private let url: URL
    private var writable = true
    private var journal: Journal {
        didSet { save() }
    }

    init(account: AccountSession, directory: URL = .applicationSupportDirectory) {
        self.account = account
        userId = account.userID
        api = GraphQLClient(account: account, owner: account.userID)
        let key = account.userID.map { "account-" + SHA256.hash(data: Data($0.utf8)).map { String(format: "%02x", $0) }.joined() } ?? "guest"
        #if DEBUG
        let directory = ProcessInfo.processInfo.arguments.contains("-NativeUITests")
            ? URL.temporaryDirectory.appending(path: UUID().uuidString) : directory
        #endif
        let file = directory.appending(path: "\(key).json")
        url = file
        do {
            journal = try Self.writer.sync {
                guard FileManager.default.fileExists(atPath: file.path) else { return Journal() }
                return try JSONDecoder().decode(Journal.self, from: Data(contentsOf: file))
            }
        } catch {
            journal = Journal()
            writable = false
            storageError = "Couldn’t open your saved logbook. Saving is paused to protect the original."
        }
    }

    private func save() {
        guard writable else { return }
        Self.writer.async { [journal, url, weak self] in
            do {
                try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
                try JSONEncoder().encode(journal).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            } catch {
                Task { @MainActor in self?.storageError = error.localizedDescription }
            }
        }
    }

    var playlists: [DevicePlaylist] {
        get { journal.playlists ?? [] }
        set { journal.playlists = newValue }
    }
    var board: BoardConfig {
        get { journal.board }
        set {
            if journal.board.hardwareKey != newValue.hardwareKey {
                wall.disconnect()
                journal.current = nil
            }
            journal.board = newValue
        }
    }
    var queue: [Climb] {
        get { journal.queue }
        set { journal.queue = newValue }
    }
    var current: Climb? {
        get { journal.current }
        set {
            journal.current = newValue
            if let newValue { wall.light(newValue) } else { wall.invalidateLighting() }
        }
    }
    var favorites: [Climb] {
        get { journal.favorites }
        set { journal.favorites = newValue }
    }
    var creations: [Climb] {
        get { journal.creations }
        set { journal.creations = newValue }
    }
    var ticks: [Tick] {
        get { journal.ticks }
        set {
            var update = journal
            if update.recording != nil, update.recording?.pausedAt == nil {
                let existing = Set(update.ticks.map(\.id))
                update.recording?.tickIDs.formUnion(newValue.filter {
                    !existing.contains($0.id) && $0.date >= (journal.recording?.start ?? .distantFuture)
                }.map(\.id))
            }
            update.ticks = newValue
            journal = update
        }
    }
    var recording: RecordedSession? {
        get { journal.recording }
        set { journal.recording = newValue }
    }
    var sessions: [RecordedSession] { journal.sessions }

    func recordHealthExport(sessionID: UUID, workoutID: UUID) {
        guard let index = journal.sessions.firstIndex(where: { $0.id == sessionID }) else { return }
        journal.sessions[index].healthWorkoutID = workoutID
    }

    func finishRecording() {
        guard var session = recording else { return }
        session.end = session.pausedAt ?? Date()
        var update = journal
        update.sessions.insert(session, at: 0)
        update.recording = nil
        journal = update
    }

    func enqueue(contentsOf climbs: [Climb]) {
        var seen = Set(queue.map(\.id))
        queue.append(contentsOf: climbs.filter { seen.insert($0.id).inserted })
    }

    func enqueue(_ climb: Climb) {
        if !queue.contains(where: { $0.id == climb.id }) { queue.append(climb) }
    }

    func play(_ climb: Climb) {
        enqueue(climb)
        current = climb
    }

    func toggleFavorite(_ climb: Climb) {
        if isFavorite(climb) {
            favorites.removeAll { $0.id == climb.id }
        } else {
            favorites.append(climb)
        }
    }

    func isFavorite(_ climb: Climb) -> Bool { favorites.contains { $0.id == climb.id } }
}
