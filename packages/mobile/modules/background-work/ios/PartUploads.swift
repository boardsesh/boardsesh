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
    /// Bytes on their way, by upload and part. Lost with the process: a part counts for good once it landed.
    private var inTheAir: [String: [Int: Int64]] = [:]
    private var lastTold: [String: Double] = [:]
    /// The uploads with parts to cut. While there are any, the app asks not to be suspended.
    private var cutting: Set<String> = []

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
        queue.asyncAfter(deadline: .now() + Self.relaunchGrace) { [weak self] in self?.reconcile() }
        ledgers.keys.forEach(pump)
    }

    /// Compares the ledgers with what the system really has.
    func reconcile() {
        // Only what was on its way by now: one that begins during the question isn't in the answer.
        let asked = ledgers.mapValues(\.tasks)
        transport.live { [weak self] live in
            self?.queue.async {
                guard let self else { return }
                for (task, label) in live where self.ledgers[label.postId] == nil { self.transport.cancel(task) }
                for (postId, tasks) in asked {
                    let lost = tasks.filter { live[$0.value] != PartLabel(postId: postId, number: $0.key) }
                    if self.ledgers[postId]?.forget(lost) == true { self.keep(postId) }
                    self.pump(postId)
                }
            }
        }
    }

    func handOver(_ handover: UploadHandover) throws {
        load()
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
        pump(postId)
    }

    func ledger(_ postId: String, owner: String) -> (ledger: UploadLedger, inTheAir: Int64)? {
        load()
        guard let ledger = ledgers[postId], ledger.owner == owner else { return nil }
        return (ledger, inTheAir[postId]?.values.reduce(0, +) ?? 0)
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
        // The record first: closed in between, the next start finds requests without a ledger and stops them.
        files.remove(postId)
        tasks.forEach(transport.cancel)
    }

    func clear(keepOwner: String?) {
        load()
        ledgers.values.filter { $0.owner != keepOwner }.map(\.postId).forEach(cancel)
    }

    func climberIsBack() {
        load()
        for postId in ledgers.keys {
            guard var ledger = ledgers[postId], ledger.failedTries > 0 else { continue }
            let stopped = ledger.tryNow(at: clock())
            ledgers[postId] = ledger
            keep(postId)
            stopped.forEach(transport.cancel)
            pump(postId)
        }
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
        ledgers.keys.forEach(pump)
    }

    // MARK: Cutting

    private func load() {
        guard !isLoaded else { return }
        isLoaded = true
        ledgers = Dictionary(files.load().map { ($0.postId, $0) }, uniquingKeysWith: { first, _ in first })
    }

    /// Not saved only costs a part sent twice, after the app was closed.
    private func keep(_ postId: String) {
        if let ledger = ledgers[postId] { try? files.save(ledger) }
    }

    private func pump(_ postId: String) {
        guard cutting.insert(postId).inserted else { return }
        if cutting.count == 1 { onBusy(true) }
        queue.async { [weak self] in self?.handOverNext(postId) }
    }

    private func rest(_ postId: String) {
        cutting.remove(postId)
        if cutting.isEmpty { onBusy(false) }
    }

    /// Cuts one part, hands it to the system, and comes back for the next.
    private func handOverNext(_ postId: String) {
        guard let ledger = ledgers[postId], let part = ledger.next, let url = part.url.flatMap(URL.init(string:)) else {
            return rest(postId)
        }
        if ledger.isExpired(at: clock()) { return stop(postId, .expired) }
        if !files.isCut(ledger, part.number) {
            guard freeBytes() - ledger.length(of: part.number) > Self.leaveFree else {
                // One that is on its way gives its room back when it lands.
                return ledgers.values.contains(where: \.isSending) ? rest(postId) : stop(postId, .phoneFull)
            }
            do {
                try files.cut(ledger, part.number)
            } catch {
                return stop(postId, error as? UploadFileTrouble == .fileGone ? .fileGone : .phoneFull)
            }
        }
        let startsAt = max(ledger.notBefore, clock())
        let task = transport.start(PartRequest(
            label: PartLabel(postId: postId, number: part.number), file: files.partFile(ledger, part.number), url: url,
            network: ledger.network,
            startsAt: ledger.notBefore > clock() ? Date(timeIntervalSince1970: startsAt / 1000) : nil
        ))
        ledgers[postId]?.started(part.number, task: task, startsAt: startsAt)
        keep(postId)
        if ledgers[postId]?.goesOnAlone == true { onChange(postId) }
        queue.async { [weak self] in self?.handOverNext(postId) }
    }

    private func stop(_ postId: String, _ trouble: UploadLedger.Trouble) {
        let tasks = ledgers[postId]?.stop(trouble) ?? []
        inTheAir[postId] = nil
        keep(postId)
        tasks.forEach(transport.cancel)
        onChange(postId)
        rest(postId)
    }
}
