import Foundation

// A phone for `PartUploadsTests.swift`: the app's uploads on a real folder, with a system and a clock of its own.

var failures = 0

func check(_ condition: Bool, _ what: String, line: UInt = #line) {
    if !condition {
        failures += 1
        print("FAIL line \(line): \(what)")
    }
}

let part: Int64 = 1000
let minute = 60_000.0

/// The system: it holds requests, and outlives the app.
final class FakeSystem: PartTransport {
    var requests: [Int: PartRequest] = [:]
    var cancelled: [Int] = []
    private var last = 0

    func start(_ request: PartRequest) -> Int {
        last += 1
        requests[last] = request
        return last
    }

    func cancel(_ task: Int) {
        if requests.removeValue(forKey: task) != nil { cancelled.append(task) }
    }

    func live(_ answer: @escaping ([Int: PartLabel]) -> Void) { answer(requests.mapValues(\.label)) }

    func task(_ number: Int) -> Int? { requests.first { $0.value.label.number == number }?.key }
    var numbers: [Int] { requests.values.map(\.label.number).sorted() }
}

/// One phone. `open` starts the app on it, and a second time it is a relaunch.
final class Phone {
    let home: URL
    let files: UploadFiles
    let system = FakeSystem()
    var now = 1_000_000.0
    var free: Int64 = 1 << 40
    var told: [String] = []
    var queue = DispatchQueue(label: "app")
    private(set) var app: PartUploads!

    init() {
        home = FileManager.default.temporaryDirectory.appendingPathComponent("uploads-\(UUID().uuidString)")
        files = UploadFiles(root: home.appendingPathComponent("support"), documents: home.appendingPathComponent("docs"))
        try? FileManager.default.createDirectory(at: files.documents, withIntermediateDirectories: true)
        open()
    }

    deinit { try? FileManager.default.removeItem(at: home) }

    func open() {
        queue = DispatchQueue(label: "app")
        app = PartUploads(
            queue: queue, files: files, transport: system, clock: { [unowned self] in self.now },
            freeBytes: { [unowned self] in self.free }
        )
        app.onChange = { [unowned self] in self.told.append($0) }
    }

    /// Until nothing is left to cut. Each part takes a turn on the queue.
    func settle() { for _ in 0..<60 { queue.sync {} } }

    func video(_ bytes: Int64) -> (id: String, file: String) {
        let id = UUID().uuidString.lowercased()
        let content = Data((0..<bytes).map { UInt8($0 % 251) })
        try? content.write(to: files.documents.appendingPathComponent("\(id).mp4"))
        return (id, "\(id).mp4")
    }

    func handOver(
        _ video: (id: String, file: String), _ bytes: Int64, missing: [Int], lost: [Int] = [], owner: String = "alex",
        network: UploadLedger.Network = .any, links: String = "1", lasts: Double = 60 * minute
    ) {
        let handover = UploadHandover(
            postId: video.id, owner: owner, file: video.file, bytes: bytes, partSize: part,
            parts: missing.map { .init(number: $0, url: "https://parts/\($0)?\(links)", isLost: lost.contains($0)) },
            network: network, expiresAt: now + lasts, retryAfter: [1000, 3000]
        )
        queue.sync { try! app.handOver(handover) }
        settle()
    }

    func answer(_ id: String, _ number: Int, _ answer: PartAnswer) {
        guard let task = system.task(number) else { return check(false, "part \(number) is on its way") }
        system.requests[task] = nil
        queue.sync { app.ended(PartLabel(postId: id, number: number), task: task, answer: answer) }
        settle()
    }

    func reconcile() {
        queue.sync { app.reconcile() }
        settle()
    }

    func ledger(_ id: String, owner: String = "alex") -> UploadLedger? {
        queue.sync { app.read(id, owner: owner)?.ledger }
    }

    func goesOnAlone(_ id: String) -> Bool? { queue.sync { app.read(id, owner: "alex")?.goesOnAlone } }

    /// What is written down, whatever the app knows.
    func saved(_ id: String) -> UploadLedger? { files.load().ledgers.first { $0.postId == id } }

    func waitsFor(_ id: String) -> PartUploads.Wait? { queue.sync { app.read(id, owner: "alex")?.waitsFor } }

    /// Restarted and not unlocked: the ledger is there, and nobody can read it.
    func lock(_ id: String, _ isLocked: Bool) {
        let file = files.root.appendingPathComponent(id).appendingPathComponent("ledger.json").path
        try? FileManager.default.setAttributes([.posixPermissions: isLocked ? 0 : 0o600], ofItemAtPath: file)
    }

    /// No ledger can be written, as on a full phone. It can still be read.
    func canWrite(_ id: String, _ isIt: Bool) {
        let folder = files.root.appendingPathComponent(id).path
        try? FileManager.default.setAttributes([.posixPermissions: isIt ? 0o700 : 0o500], ofItemAtPath: folder)
    }

    func partFiles(_ id: String) -> [String] {
        let names = try? FileManager.default.contentsOfDirectory(atPath: files.root.appendingPathComponent(id).path)
        return (names ?? []).filter { $0.hasPrefix("part-") }.sorted()
    }
}
