import Foundation

// Runs on a Mac without a simulator: the ledger, the files and the uploads with a system and a server of its own.
// See "Test the native uploader" in .github/workflows/ios-rn-ci.yml.

private var failures = 0

private func check(_ condition: Bool, _ what: String, line: UInt = #line) {
    if !condition {
        failures += 1
        print("FAIL line \(line): \(what)")
    }
}

private let part: Int64 = 1000
private let minute = 60_000.0

/// The system: it holds requests, and outlives the app.
private final class FakeSystem: PartTransport {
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
private final class Phone {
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
        queue.sync { app.ledger(id, owner: owner)?.ledger }
    }

    func partFiles(_ id: String) -> [String] {
        let names = try? FileManager.default.contentsOfDirectory(atPath: files.root.appendingPathComponent(id).path)
        return (names ?? []).filter { $0.hasPrefix("part-") }.sorted()
    }
}

private let landed = PartAnswer.status(200, tag: "\"tag\"")

@main
struct PartUploadsTests {
    static func main() {
        sendsEveryPartAtOnce()
        goesOnAfterTheAppWasClosed()
        swipedAway()
        neverStartedAgainIsFound()
        theServerDecides()
        anotherChoiceOfNetwork()
        triesAgain()
        turnedDown()
        linksRunOut()
        filesGoMissing()
        noRoom()
        accountsStayApart()
        cancelLeavesNothing()
        ledgerOnDisk()
        answers()
        if failures > 0 {
            print("\(failures) failed")
            exit(1)
        }
        print("The native uploader: all passed")
    }

    static func sendsEveryPartAtOnce() {
        let phone = Phone()
        let video = phone.video(2500)
        phone.handOver(video, 2500, missing: [1, 2, 3])
        check(phone.system.numbers == [1, 2, 3], "all of them are the system's")
        check(phone.ledger(video.id)?.goesOnAlone == true, "nothing is left for the app")
        let whole = try? Data(contentsOf: phone.files.documents.appendingPathComponent(video.file))
        let cut = [1, 2, 3].compactMap { phone.system.requests[phone.system.task($0) ?? 0] }
            .compactMap { try? Data(contentsOf: $0.file) }.reduce(Data(), +)
        check(cut == whole, "the parts are the video")
        phone.answer(video.id, 2, landed)
        check(phone.partFiles(video.id) == ["part-1", "part-3"], "a part that landed takes no more room")
        check(phone.ledger(video.id)?.parts[1].url == nil, "and its link is gone")
        check(phone.ledger(video.id)?.parts[1].tag == "\"tag\"", "its tag stays")
        phone.answer(video.id, 1, landed)
        phone.answer(video.id, 3, landed)
        check(phone.ledger(video.id)?.isDone == true, "done")
        check(phone.system.requests.isEmpty, "nothing is sent twice")
    }

    static func goesOnAfterTheAppWasClosed() {
        let phone = Phone()
        let video = phone.video(3000)
        phone.handOver(video, 3000, missing: [1, 2, 3])
        phone.answer(video.id, 1, landed)
        // The system closed the app, sent the rest, and tells the next run of the app.
        phone.open()
        phone.answer(video.id, 2, landed)
        phone.answer(video.id, 3, landed)
        check(phone.ledger(video.id)?.isDone == true, "it is done before JavaScript asked anything")
        phone.reconcile()
        check(phone.system.requests.isEmpty, "and nothing goes out again")
    }

    static func swipedAway() {
        let phone = Phone()
        let video = phone.video(3000)
        phone.handOver(video, 3000, missing: [1, 2, 3])
        phone.answer(video.id, 1, landed)
        // iOS cancels all of it, and says so at the next start.
        phone.open()
        phone.answer(video.id, 2, .stopped)
        phone.answer(video.id, 3, .stopped)
        check(phone.system.numbers == [2, 3], "only what is missing goes out again")
        check(phone.ledger(video.id)?.failedTries == 0, "it was not the connection")
    }

    static func neverStartedAgainIsFound() {
        let phone = Phone()
        let video = phone.video(3000)
        phone.handOver(video, 3000, missing: [1, 2, 3])
        let stray = phone.system.start(PartRequest(
            label: PartLabel(postId: UUID().uuidString, number: 1), file: phone.home, url: phone.home, network: .any,
            startsAt: nil
        ))
        phone.system.requests[phone.system.task(2)!] = nil
        phone.open()
        phone.queue.sync { phone.app.wake() }
        phone.settle()
        check(phone.system.numbers == [1, 1, 3], "it first lets the system tell")
        phone.reconcile()
        check(phone.system.cancelled == [stray], "a request without a ledger is stopped")
        check(phone.system.numbers == [1, 2, 3], "a request the system lost goes out again")
    }

    static func theServerDecides() {
        let phone = Phone()
        let video = phone.video(4000)
        phone.handOver(video, 4000, missing: [1, 2, 3, 4])
        phone.answer(video.id, 1, landed)
        phone.answer(video.id, 2, landed)
        let third = phone.system.task(3)
        // Part 1 is lost. Part 2 landed after the server was asked. Part 4 is there, and its answer got lost.
        phone.handOver(video, 4000, missing: [1, 2, 3], lost: [1], links: "2")
        check(phone.system.numbers == [1, 3], "the lost one goes again, the others don't")
        check(phone.system.task(3) == third, "one on its way is left alone")
        check(phone.ledger(video.id)?.landed == [2, 4], "what the server has is done")
        phone.handOver(video, 4000, missing: [1, 2, 3], links: "3")
        check(phone.system.numbers == [1, 3], "handed over twice is handed over once")
    }

    static func anotherChoiceOfNetwork() {
        let phone = Phone()
        let video = phone.video(2000)
        phone.handOver(video, 2000, missing: [1, 2], network: .unmetered)
        check(phone.system.requests.values.allSatisfy { $0.network == .unmetered }, "Wi-Fi only")
        phone.handOver(video, 2000, missing: [1, 2], network: .any)
        check(phone.system.cancelled.count == 2, "a request keeps its network, so those stop")
        check(phone.system.numbers == [1, 2], "and go out again")
        check(phone.system.requests.values.allSatisfy { $0.network == .any }, "over anything")
    }

    static func triesAgain() {
        let phone = Phone()
        let video = phone.video(2000)
        phone.handOver(video, 2000, missing: [1, 2])
        phone.answer(video.id, 1, .status(503, tag: nil))
        phone.answer(video.id, 2, .broken("network-1005"))
        check(phone.ledger(video.id)?.failedTries == 1, "together they are one go")
        let later = Date(timeIntervalSince1970: (phone.now + 1000) / 1000)
        check(phone.system.requests.values.allSatisfy { $0.startsAt == later }, "the system waits, not the app")
        phone.now += 1000
        phone.answer(video.id, 1, .status(429, tag: nil))
        check(phone.ledger(video.id)?.failedTries == 2, "the next go")
        phone.now += 3000
        phone.answer(video.id, 1, .broken("network-1005"))
        check(phone.ledger(video.id)?.notBefore == phone.now + 3000, "the last pause repeats")
        check(phone.ledger(video.id)?.parts[0].lastTrouble == "network-1005", "and what it was is written down")
        phone.queue.sync { phone.app.climberIsBack() }
        phone.settle()
        check(phone.system.numbers == [1, 2], "with the climber back it goes at once")
        check(phone.system.requests[phone.system.task(1)!]?.startsAt == nil, "without a pause")
        phone.answer(video.id, 1, landed)
        check(phone.ledger(video.id)?.failedTries == 0, "a part that lands starts the count over")
    }

    static func turnedDown() {
        let phone = Phone()
        let video = phone.video(3000)
        phone.handOver(video, 3000, missing: [1, 2, 3])
        phone.answer(video.id, 1, landed)
        phone.answer(video.id, 2, .status(404, tag: nil))
        check(phone.ledger(video.id)?.trouble == .refused, "it stops")
        check(phone.system.requests.isEmpty, "the others too, and nothing is tried again")
        check(phone.ledger(video.id)?.parts.allSatisfy { $0.url == nil } == true, "the dead links are gone")
        phone.handOver(video, 3000, missing: [2, 3], links: "2")
        check(phone.system.numbers == [2, 3], "new links carry it on")
        check(phone.ledger(video.id)?.landed == [1], "with what landed")
    }

    static func linksRunOut() {
        let phone = Phone()
        let video = phone.video(2000)
        phone.handOver(video, 2000, missing: [1, 2], lasts: 10 * minute)
        phone.answer(video.id, 1, landed)
        phone.now += 11 * minute
        phone.open()
        phone.answer(video.id, 2, .stopped)
        check(phone.ledger(video.id)?.trouble == .expired, "an old link is not tried")
        check(phone.system.requests.isEmpty, "nothing goes out")
        check(phone.ledger(video.id)?.landed == [1], "what landed stays")
        phone.handOver(video, 2000, missing: [2], links: "2")
        check(phone.system.numbers == [2], "the next start sends the rest")
    }

    static func filesGoMissing() {
        let phone = Phone()
        let video = phone.video(2000)
        phone.handOver(video, 2000, missing: [1, 2])
        let ledger = phone.ledger(video.id)!
        try? FileManager.default.removeItem(at: phone.files.partFile(ledger, 1))
        phone.answer(video.id, 1, .broken("network-1100"))
        check(phone.partFiles(video.id) == ["part-1", "part-2"], "a part file that went is cut again")
        try? FileManager.default.removeItem(at: phone.files.partFile(ledger, 1))
        try? FileManager.default.removeItem(at: phone.files.documents.appendingPathComponent(video.file))
        phone.answer(video.id, 1, .broken("network-1100"))
        check(phone.ledger(video.id)?.trouble == .fileGone, "without the video there is nothing to cut")
    }

    static func noRoom() {
        let phone = Phone()
        let video = phone.video(3000)
        let queueTurns = PartUploads.leaveFree + 1500
        phone.free = queueTurns
        phone.app.onChange = { _ in }
        phone.free = PartUploads.leaveFree
        phone.handOver(video, 3000, missing: [1, 2, 3])
        check(phone.ledger(video.id)?.trouble == .phoneFull, "a full phone says so")
        phone.free = queueTurns
        phone.handOver(video, 3000, missing: [1, 2, 3])
        check(phone.system.numbers == [1, 2, 3], "and goes on once there is room")

        let other = phone.video(1000)
        phone.free = 0
        phone.handOver(other, 1000, missing: [1])
        check(phone.ledger(other.id)?.trouble == nil, "one that can wait for room waits")
        check(phone.ledger(other.id)?.goesOnAlone == false, "and says it still needs the app")
        phone.free = queueTurns
        let task = phone.system.requests.first { $0.value.label.postId == video.id && $0.value.label.number == 2 }!.key
        phone.system.requests[task] = nil
        phone.queue.sync { phone.app.ended(PartLabel(postId: video.id, number: 2), task: task, answer: landed) }
        phone.settle()
        check(phone.ledger(other.id)?.goesOnAlone == true, "a part that left made it")
    }

    static func accountsStayApart() {
        let phone = Phone()
        let video = phone.video(1000)
        phone.handOver(video, 1000, missing: [1])
        check(phone.ledger(video.id, owner: "kim") == nil, "nobody else hears of it")
        let theirs = phone.video(1000)
        phone.handOver(theirs, 1000, missing: [1], owner: "kim")
        phone.queue.sync { phone.app.clear(keepOwner: "kim") }
        check(phone.queue.sync { phone.app.postIds } == [theirs.id], "the account that left takes its own along")
        check(phone.system.requests.values.map(\.label.postId) == [theirs.id], "and what it had on its way")
        phone.queue.sync { phone.app.clear(keepOwner: nil) }
        check(phone.system.requests.isEmpty, "nobody signed in, nothing on its way")
        check(phone.files.load().isEmpty, "and nothing on the phone")
    }

    static func cancelLeavesNothing() {
        let phone = Phone()
        let video = phone.video(2000)
        phone.handOver(video, 2000, missing: [1, 2])
        let task = phone.system.task(1)!
        phone.queue.sync { phone.app.cancel(video.id) }
        check(phone.system.requests.isEmpty, "the system stops")
        check(phone.partFiles(video.id).isEmpty && phone.files.load().isEmpty, "the files are gone")
        phone.queue.sync { phone.app.ended(PartLabel(postId: video.id, number: 1), task: task, answer: .stopped) }
        phone.settle()
        check(phone.system.requests.isEmpty, "a late word brings nothing back")
    }

    static func ledgerOnDisk() {
        let phone = Phone()
        let video = phone.video(1000)
        phone.handOver(video, 1000, missing: [1])
        check(phone.files.load() == [phone.ledger(video.id)!], "what is saved is what is known")
        let folder = phone.files.root.appendingPathComponent(video.id)
        try? Data("{".utf8).write(to: folder.appendingPathComponent("ledger.json"))
        phone.open()
        check(phone.queue.sync { phone.app.postIds }.isEmpty, "a broken one is dropped")
        phone.reconcile()
        check(phone.partFiles(video.id).isEmpty, "with its parts")
        check((try? phone.files.relativePath(phone.home.appendingPathComponent("docs/a/b.mp4").absoluteString)) == "a/b.mp4",
              "a video is named from the documents folder")
        check((try? phone.files.relativePath("file:///etc/hosts")) == nil, "nothing outside it is sent")
        check((try? phone.files.relativePath(phone.home.appendingPathComponent("docs/../x").path)) == nil, "nor around it")
    }

    static func answers() {
        let link = URL(string: "https://parts/secret")!
        let response = HTTPURLResponse(url: link, statusCode: 200, httpVersion: nil, headerFields: ["ETag": "\"a\""])
        check(UploadSession.answer(response, nil) == .status(200, tag: "\"a\""), "a taken part")
        let lost = URLError(.networkConnectionLost, userInfo: [NSURLErrorFailingURLErrorKey: link])
        check(UploadSession.answer(nil, lost) == .broken("network-1005"), "a lost connection, without the link")
        check(UploadSession.answer(nil, URLError(.cancelled)) == .stopped, "a stop")
        check(UploadLedger.isRefusal(400) && UploadLedger.isRefusal(404) && UploadLedger.isRefusal(403), "for good")
        check(![408, 425, 429, 500, 503, 302].contains(where: UploadLedger.isRefusal), "passing")
    }
}
