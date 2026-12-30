import Foundation

/// One request for a part. `label` comes back with everything the system says about it, also after a relaunch.
struct PartRequest: Equatable {
    let label: PartLabel
    let file: URL
    let url: URL
    let network: UploadLedger.Network
    /// Nil for at once.
    let startsAt: Date?
}

struct PartLabel: Equatable {
    let postId: String
    let number: Int

    var text: String { "\(postId)/\(number)" }

    init(postId: String, number: Int) {
        self.postId = postId
        self.number = number
    }

    init?(text: String?) {
        guard let pieces = text?.split(separator: "/"), pieces.count == 2, let number = Int(pieces[1]) else { return nil }
        self.init(postId: String(pieces[0]), number: number)
    }
}

/// The system's side of sending: a background `URLSession` in the app, a stand-in in the tests.
protocol PartTransport: AnyObject {
    /// Returns the number of the request.
    func start(_ request: PartRequest) -> Int
    func cancel(_ task: Int)
    /// Every request the system still has.
    func live(_ answer: @escaping ([Int: PartLabel]) -> Void)
}

/**
 * Sends files in parts, whether JavaScript is there or not. The ledgers decide (`UploadLedger`); this cuts the part
 * files, hands them to the system, and writes down what came of it before anything else happens.
 *
 * Everything runs on `queue`, one step at a time. Cutting takes a step per part, so a question from JavaScript never
 * waits for more than one.
 */
final class PartUploads {
    /// What stays free on the phone.
    static let leaveFree: Int64 = 100 * 1024 * 1024
    /// Part files on the phone at once, of all uploads together: 64 MB next to the videos themselves. The next ones are
    /// cut as these land. With the app closed iOS starts it again when it has sent all of these.
    static let mostCut = 8
    /// Fewer for the ones that wait for Wi-Fi: they can stand there for days, and one that may go now needs room too.
    static let mostCutForWifi = 6
    /// JavaScript hears about bytes at most this often.
    static let tellEvery: TimeInterval = 0.25
    /// After a relaunch the system tells about requests that ended meanwhile. Only then is one it no longer has lost.
    static let relaunchGrace: TimeInterval = 3

    private let queue: DispatchQueue
    private let files: UploadFiles
    private let transport: PartTransport
    private let clock: () -> Double
    private let freeBytes: () -> Int64
    private var ledgers: [String: UploadLedger] = [:]
    private var isLoaded = false
    /// Some ledgers couldn't be read. What happened to them meanwhile isn't known.
    private var wasLocked = false
    /// The accounts to clear once they can be read: everyone's but this one.
    private var owedKeepOwner: String?
    /// Bytes on their way, by upload and part. Lost with the process: a part counts for good once it landed.
    private var inTheAir: [String: [Int: Int64]] = [:]
    private var lastTold: [String: Double] = [:]
    /// While parts are cut the app asks not to be suspended.
    private var isCutting = false
    /// Uploads whose last change isn't on the phone. Tried again at everything that happens.
    private var unsaved: Set<String> = []
    /// iOS started the app to tell what ended, and isn't done. A request it no longer has may just not be told yet.
    var isSystemTelling = false
    /// On a hotspot, in Low Data Mode or on mobile data. What may only use Wi-Fi stands still then.
    var isPathCostly = false {
        didSet { if isPathCostly != oldValue { ledgers.values.filter { !$0.isDone }.forEach { onChange($0.postId) } } }
    }

    /// Something changed about an upload.
    var onChange: (String) -> Void = { _ in }
    /// True while parts are being cut and handed over.
    var onBusy: (Bool) -> Void = { _ in }

    /// `clock` is in milliseconds since 1970.
    init(
        queue: DispatchQueue, files: UploadFiles, transport: PartTransport,
        clock: @escaping () -> Double = { Date().timeIntervalSince1970 * 1000 }, freeBytes: (() -> Int64)? = nil
    ) {
        self.queue = queue
        self.files = files
        self.transport = transport
        self.clock = clock
        self.freeBytes = freeBytes ?? files.freeBytes
    }

    // MARK: On `queue`

    /// Picks up what an earlier run of the app left. Nothing happens on a phone with no upload.
    func wake() {
        load()
        guard !ledgers.isEmpty else { return }
        // Any question connects to the system's requests, and it tells what ended meanwhile.
        transport.live { _ in }
        queue.asyncAfter(deadline: .now() + Self.relaunchGrace) { [weak self] in
            guard let self, !self.isSystemTelling else { return }
            self.reconcile()
        }
        pump()
    }

    /// iOS told everything that ended while the app was closed. `done` runs once what follows from it was begun.
    func systemToldAll(_ done: @escaping () -> Void) {
        isSystemTelling = false
        reconcile(done)
    }

    /// Compares the ledgers with what the system really has.
    func reconcile(_ done: @escaping () -> Void = {}) {
        load()
        // Only what was on its way by now: one that begins during the question isn't in the answer.
        let asked = ledgers.mapValues(\.tasks)
        transport.live { [weak self] live in
            self?.queue.async {
                guard let self else { return }
                if self.isLoaded {
                    for (task, label) in live where self.ledgers[label.postId] == nil { self.transport.cancel(task) }
                }
                for (postId, tasks) in asked {
                    let lost = tasks.filter { live[$0.value] != PartLabel(postId: postId, number: $0.key) }
                    if self.ledgers[postId]?.forget(lost) == true { self.keep(postId) }
                }
                self.pump()
                done()
            }
        }
    }

    func handOver(_ handover: UploadHandover) throws {
        load()
        // Taken for a new one, it would lose the ledger and the parts that are there.
        guard isLoaded else { throw UploadFileTrouble.locked }
        let postId = handover.postId
        if var ledger = ledgers[postId], ledger.isSameFile(as: handover) {
            let stopped = ledger.take(handover)
            try files.save(ledger)
            ledgers[postId] = ledger
            stopped.forEach(transport.cancel)
        } else {
            cancel(postId)
            let ledger = UploadLedger(handover)
            try files.save(ledger)
            ledgers[postId] = ledger
        }
        unsaved.remove(postId)
        pump()
    }

    struct State {
        let ledger: UploadLedger
        let inTheAir: Int64
        let goesOnAlone: Bool
        let waitsFor: Wait?
    }

    /// Why nothing of an upload goes out now, in the words JavaScript has for it.
    enum Wait: String { case wifi, room }

    /// Goes on alone: the system has the rest of it, or has something and starts the app again to cut what comes next.
    func read(_ postId: String, owner: String) -> State? {
        load()
        guard let ledger = ledgers[postId], ledger.owner == owner else { return nil }
        // iOS only starts the app when everything it has is sent. Behind parts that wait for Wi-Fi that can take days.
        let isBehindWifi = ledger.network == .any && ledgers.values.contains { $0.network == .unmetered && $0.isSending }
        let isNextCut = ledger.waiting.isEmpty || (partsWithSystem > 0 && !isBehindWifi)
        let goesOnAlone = ledger.trouble == nil && isNextCut
        let bytes = inTheAir[postId]?.values.reduce(0, +) ?? 0
        return State(ledger: ledger, inTheAir: bytes, goesOnAlone: goesOnAlone, waitsFor: waitsFor(ledger))
    }

    private func waitsFor(_ ledger: UploadLedger) -> Wait? {
        guard ledger.trouble == nil, !ledger.isDone else { return nil }
        if ledger.network == .unmetered && isPathCostly { return .wifi }
        // Not one part is with the system, and none is about to be.
        guard !ledger.isSending, !isCutting, partsWithSystem > 0 else { return nil }
        let isOnlyWifi = !ledgers.values.contains { $0.network == .any && $0.isSending }
        return isPathCostly && isOnlyWifi ? .wifi : .room
    }

    var postIds: [String] {
        load()
        return Array(ledgers.keys)
    }

    func cancel(_ postId: String) {
        load()
        let tasks = ledgers.removeValue(forKey: postId)?.parts.compactMap(\.task) ?? []
        inTheAir[postId] = nil
        lastTold[postId] = nil
        unsaved.remove(postId)
        // The record first: closed in between, the next start finds requests without a ledger and stops them.
        files.remove(postId)
        tasks.forEach(transport.cancel)
        // It made room for another.
        pump()
    }

    func clear(keepOwner: String?) {
        load()
        ledgers.values.filter { $0.owner != keepOwner }.map(\.postId).forEach(cancel)
        guard !isLoaded else { return }
        if keepOwner == nil {
            // Whoever they are from, nobody is signed in any more. The system's requests follow once it answers.
            files.removeAll()
            reconcile()
        } else {
            owedKeepOwner = keepOwner
        }
    }

    func climberIsBack() {
        load()
        for postId in ledgers.keys {
            guard var ledger = ledgers[postId], ledger.failedTries > 0 else { continue }
            let stopped = ledger.tryNow(at: clock())
            ledgers[postId] = ledger
            keep(postId)
            stopped.forEach(transport.cancel)
        }
        pump()
    }

    // MARK: From the transport, on `queue`

    func sent(_ label: PartLabel, task: Int, bytes: Int64) {
        guard let part = ledgers[label.postId]?.parts.first(where: { $0.number == label.number }), part.task == task
        else { return }
        inTheAir[label.postId, default: [:]][label.number] = bytes
        let now = clock()
        if now - (lastTold[label.postId] ?? 0) >= Self.tellEvery * 1000 {
            lastTold[label.postId] = now
            onChange(label.postId)
        }
    }

    func ended(_ label: PartLabel, task: Int, answer: PartAnswer) {
        load()
        guard var ledger = ledgers[label.postId] else { return }
        let others = ledger.parts.filter { $0.number != label.number }.compactMap(\.task)
        guard ledger.ended(label.number, task: task, answer: answer, now: clock()) else { return }
        ledgers[label.postId] = ledger
        inTheAir[label.postId]?[label.number] = nil
        keep(label.postId)
        if ledger.landed.contains(label.number) { files.removePart(ledger, label.number) }
        if ledger.trouble != nil {
            inTheAir[label.postId] = nil
            others.forEach(transport.cancel)
        }
        onChange(label.postId)
        // A part that left made room for the next one, of this video or another.
        pump()
    }

    // MARK: Cutting

    private func load() {
        guard !isLoaded else { return }
        let found = files.load()
        isLoaded = found.isWhole
        for ledger in found.ledgers where ledgers[ledger.postId] == nil { ledgers[ledger.postId] = ledger }
        guard isLoaded else { return wasLocked = true }
        if let keepOwner = owedKeepOwner {
            owedKeepOwner = nil
            ledgers.values.filter { $0.owner != keepOwner }.map(\.postId).forEach(cancel)
        }
        if wasLocked {
            wasLocked = false
            // What ended while they couldn't be read was told to nobody.
            queue.async { [weak self] in self?.reconcile() }
        }
    }

    /**
     * Nothing goes on without its ledger: a part that landed would leave its link on the phone. When it can't be saved
     * the upload stops as on a full phone, which it nearly always is, and gives back the room of its parts. What is on
     * the phone is then out of date, so `pump` saves it again at everything that happens.
     */
    private func keep(_ postId: String) {
        guard var ledger = ledgers[postId], !save(ledger) else { return }
        let tasks = ledger.trouble == nil && !ledger.isDone ? ledger.stop(.phoneFull) : []
        ledgers[postId] = ledger
        inTheAir[postId] = nil
        files.removeParts(ledger)
        tasks.forEach(transport.cancel)
        _ = save(ledger)
        onChange(postId)
    }

    private func save(_ ledger: UploadLedger) -> Bool {
        do {
            try files.save(ledger)
            unsaved.remove(ledger.postId)
            return true
        } catch {
            unsaved.insert(ledger.postId)
            return false
        }
    }

    private var partsWithSystem: Int { ledgers.values.reduce(0) { $0 + $1.parts.filter { $0.state == .sending }.count } }

    /// How many more parts may be cut for this one now.
    private func turnsLeft(_ ledger: UploadLedger) -> Int {
        (ledger.network == .any ? Self.mostCut : Self.mostCutForWifi) - partsWithSystem
    }

    /// The one handed over first goes first, so one video is done before the next begins.
    private var nextUpload: UploadLedger? {
        ledgers.values.filter { $0.next != nil && turnsLeft($0) > 0 }
            .min { ($0.expiresAt, $0.postId) < ($1.expiresAt, $1.postId) }
    }

    private func pump() {
        unsaved.compactMap { ledgers[$0] }.forEach { _ = save($0) }
        guard !isCutting, nextUpload != nil else { return }
        isCutting = true
        onBusy(true)
        queue.async { [weak self] in self?.handOverNext() }
    }

    /// One part per turn on the queue, until none is left to cut.
    private func handOverNext() {
        if cutNext() { return queue.async { [weak self] in self?.handOverNext() } }
        isCutting = false
        onBusy(false)
        // They got no turn, and can say why.
        ledgers.values.filter { $0.next != nil && !$0.isSending }.forEach { onChange($0.postId) }
    }

    /// Cuts one part and hands it to the system. False when there is nothing to do before something ends.
    private func cutNext() -> Bool {
        guard let ledger = nextUpload, let part = ledger.next else { return false }
        let postId = ledger.postId
        guard !ledger.isExpired(at: clock()), let url = part.url.flatMap(URL.init(string:)) else {
            stop(postId, .expired)
            return true
        }
        if !files.isCut(ledger, part.number) {
            guard hasRoom(for: ledger) else {
                // One that is on its way gives its room back when it lands.
                if partsWithSystem > 0 { return false }
                stop(postId, .phoneFull)
                return true
            }
            do {
                try files.cut(ledger, part.number)
            } catch {
                stop(postId, error as? UploadFileTrouble == .fileGone ? .fileGone : .phoneFull)
                return true
            }
        }
        let now = clock()
        let startsAt = max(ledger.notBefore, now)
        let isFirst = partsWithSystem == 0
        let task = transport.start(PartRequest(
            label: PartLabel(postId: postId, number: part.number), file: files.partFile(ledger, part.number), url: url,
            network: ledger.network, startsAt: startsAt > now ? Date(timeIntervalSince1970: startsAt / 1000) : nil
        ))
        ledgers[postId]?.started(part.number, task: task, startsAt: startsAt)
        keep(postId)
        // From the first one on, all that wait go on without the app too.
        if isFirst { ledgers.keys.forEach(onChange) } else if ledgers[postId]?.waiting.isEmpty == true { onChange(postId) }
        return true
    }

    /// Room for all the parts it will have on the phone together, so it doesn't stop halfway.
    private func hasRoom(for ledger: UploadLedger) -> Bool {
        let ahead = ledger.waiting.prefix(turnsLeft(ledger)).map(\.number)
        let needed = ahead.reduce(Int64(0)) { $0 + (files.isCut(ledger, $1) ? 0 : ledger.length(of: $1)) }
        return freeBytes() - needed > Self.leaveFree
    }

    private func stop(_ postId: String, _ trouble: UploadLedger.Trouble) {
        guard var ledger = ledgers[postId] else { return }
        let tasks = ledger.stop(trouble)
        ledgers[postId] = ledger
        inTheAir[postId] = nil
        keep(postId)
        if trouble == .phoneFull { files.removeParts(ledger) }
        tasks.forEach(transport.cancel)
        onChange(postId)
    }
}
