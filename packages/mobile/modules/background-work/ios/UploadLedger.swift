import Foundation

/// What JavaScript hands over: one file, and the parts of it that the server still misses.
struct UploadHandover {
    struct Part {
        let number: Int
        let url: String
        /// The ledger said it had landed, and the server doesn't have it.
        let isLost: Bool
    }

    let postId: String
    let owner: String
    /// Relative to the documents folder, which moves with an app update.
    let file: String
    let bytes: Int64
    let partSize: Int64
    let parts: [Part]
    let network: UploadLedger.Network
    /// Milliseconds since 1970, like every time in here.
    let expiresAt: Double
    let retryAfter: [Double]
}

/// How a request for one part ended.
enum PartAnswer: Equatable {
    case status(Int, tag: String?)
    /// No answer. The word is the kind of error, never its text: that can hold a link.
    case broken(String)
    /// The system or the climber stopped the app. That says nothing about the connection.
    case stopped
}

/**
 * One file on its way, as it is saved on the phone. Plain data and what can happen to it: nothing here touches the
 * network, the disk or the clock. `PartLedger.kt` is the same for Android.
 *
 * A part waits, is being sent, or is done. A link is only kept for as long as its part may still need it.
 */
struct UploadLedger: Codable, Equatable {
    enum Network: String, Codable { case any, unmetered }
    enum PartState: String, Codable { case waiting, sending, done }
    enum Trouble: String, Codable {
        /// The server turned a part down for good. Only new links can help, and only JavaScript can ask for them.
        case refused
        case expired
        case phoneFull = "phone-full"
        case fileGone = "file-gone"
    }

    struct Part: Codable, Equatable {
        let number: Int
        var state: PartState
        var url: String?
        var tag: String?
        var tries = 0
        /// The kind of the last thing that went wrong: `status-503`, or the word of an error.
        var lastTrouble: String?
        /// The system's number for the request that sends it now.
        var task: Int?
        /// That request doesn't begin before this.
        var startsAt: Double = 0
    }

    static let currentVersion = 1

    var version = currentVersion
    let postId: String
    let owner: String
    let file: String
    let bytes: Int64
    let partSize: Int64
    private(set) var network: Network
    private(set) var expiresAt: Double
    private(set) var retryAfter: [Double]
    /// Goes in a row that broke off without a part landing.
    private(set) var failedTries = 0
    /// Nothing is tried again before this.
    private(set) var notBefore: Double = 0
    private(set) var trouble: Trouble?
    private(set) var parts: [Part]

    init(_ handover: UploadHandover) {
        postId = handover.postId
        owner = handover.owner
        file = handover.file
        bytes = handover.bytes
        partSize = handover.partSize
        network = handover.network
        expiresAt = handover.expiresAt
        retryAfter = handover.retryAfter
        let missing = Dictionary(handover.parts.map { ($0.number, $0.url) }, uniquingKeysWith: { first, _ in first })
        let count = Int((handover.bytes + handover.partSize - 1) / handover.partSize)
        parts = count < 1 ? [] : (1...count).map { number in
            Part(number: number, state: missing[number] == nil ? .done : .waiting, url: missing[number])
        }
    }

    func offset(of number: Int) -> Int64 { Int64(number - 1) * partSize }
    func length(of number: Int) -> Int64 { min(partSize, bytes - offset(of: number)) }

    var landed: [Int] { parts.filter { $0.state == .done }.map(\.number) }
    var isDone: Bool { parts.allSatisfy { $0.state == .done } }
    var isSending: Bool { parts.contains { $0.state == .sending } }
    var waiting: [Part] { parts.filter { $0.state == .waiting } }

    /// Whether a handover is about the same file, so what landed still counts.
    func isSameFile(as handover: UploadHandover) -> Bool {
        postId == handover.postId && owner == handover.owner && file == handover.file && bytes == handover.bytes
            && partSize == handover.partSize
    }

    /**
     * The server's word on the same file, with new links. Returns the requests to stop.
     *
     * A part on its way goes on: its link still works. A part that landed after the server was asked stays landed. When
     * the climber chose another network, everything on its way starts again, because a request keeps the one it had.
     */
    mutating func take(_ handover: UploadHandover) -> [Int] {
        var stopped: [Int] = []
        let missing = Dictionary(handover.parts.map { ($0.number, $0) }, uniquingKeysWith: { first, _ in first })
        let isOtherNetwork = handover.network != network
        for index in parts.indices {
            guard let wanted = missing[parts[index].number] else {
                stopped += [parts[index].task].compactMap { $0 }
                finish(at: index, tag: parts[index].tag)
                continue
            }
            switch parts[index].state {
            case .done where !wanted.isLost:
                continue
            case .sending where !isOtherNetwork:
                parts[index].url = wanted.url
            case .sending, .done, .waiting:
                stopped += [parts[index].task].compactMap { $0 }
                wait(at: index)
                parts[index].url = wanted.url
                parts[index].tag = nil
            }
        }
        // The server asks for one this never had. It goes too, or the video would never be whole.
        let known = Set(parts.map(\.number))
        parts += missing.values.filter { !known.contains($0.number) && $0.number > 0 && length(of: $0.number) > 0 }
            .map { Part(number: $0.number, state: .waiting, url: $0.url) }
        parts.sort { $0.number < $1.number }
        network = handover.network
        expiresAt = handover.expiresAt
        retryAfter = handover.retryAfter
        trouble = nil
        failedTries = 0
        notBefore = 0
        return stopped
    }

    /// The part to send next, or nil when none waits or nothing may go out any more.
    var next: Part? { trouble == nil ? parts.first { $0.state == .waiting && $0.url != nil } : nil }

    /// The links ran out for what still has to start. What is on its way got in with a link that worked.
    func isExpired(at now: Double) -> Bool { next != nil && max(now, notBefore) >= expiresAt }

    mutating func started(_ number: Int, task: Int, startsAt: Double) {
        guard let index = parts.firstIndex(where: { $0.number == number && $0.state == .waiting }) else { return }
        parts[index].state = .sending
        parts[index].task = task
        parts[index].startsAt = startsAt
        parts[index].tries += 1
    }

    /// False when it changes nothing: an answer to a request that was given up on.
    mutating func ended(_ number: Int, task: Int, answer: PartAnswer, now: Double) -> Bool {
        guard let index = parts.firstIndex(where: { $0.number == number }), parts[index].state != .done else {
            return false
        }
        if case .status(200..<300, let tag) = answer {
            // Whichever request it was: the server has the part.
            finish(at: index, tag: tag)
            failedTries = 0
            notBefore = 0
            return true
        }
        guard parts[index].state == .sending, parts[index].task == task else { return false }
        wait(at: index)
        switch answer {
        case .stopped:
            parts[index].lastTrouble = "stopped"
        case .status(let status, _):
            parts[index].lastTrouble = "status-\(status)"
            if Self.isRefusal(status) {
                _ = stop(.refused)
            } else {
                backOff(now: now)
            }
        case .broken(let kind):
            parts[index].lastTrouble = kind
            backOff(now: now)
        }
        return true
    }

    /// Nothing more goes out until JavaScript hands it over again. Returns the requests to stop.
    mutating func stop(_ reason: Trouble) -> [Int] {
        let tasks = parts.compactMap(\.task)
        trouble = reason
        for index in parts.indices where parts[index].state != .done {
            wait(at: index)
            parts[index].url = nil
        }
        return tasks
    }

    /// Requests the system no longer knows: the app was gone when they ended. By part, because a new run of the app can
    /// give an old number to another part. True when there were any.
    mutating func forget(_ lost: [Int: Int]) -> Bool {
        var isChanged = false
        for index in parts.indices {
            guard let task = parts[index].task, lost[parts[index].number] == task else { continue }
            wait(at: index)
            isChanged = true
        }
        return isChanged
    }

    /// The request that sends each part now.
    var tasks: [Int: Int] {
        Dictionary(parts.compactMap { part in part.task.map { (part.number, $0) } }, uniquingKeysWith: { first, _ in first })
    }

    /// The climber is looking: what waits for its next go gets one now. Returns the requests to stop.
    mutating func tryNow(at now: Double) -> [Int] {
        failedTries = 0
        notBefore = 0
        var stopped: [Int] = []
        for index in parts.indices where parts[index].startsAt > now {
            stopped += [parts[index].task].compactMap { $0 }
            wait(at: index)
        }
        return stopped
    }

    /// Too busy, too slow or our own trouble passes. Any other 4xx says the same the next time.
    static func isRefusal(_ status: Int) -> Bool {
        (400..<500).contains(status) && ![408, 425, 429].contains(status)
    }

    private mutating func wait(at index: Int) {
        parts[index].state = .waiting
        parts[index].task = nil
        parts[index].startsAt = 0
    }

    private mutating func finish(at index: Int, tag: String?) {
        wait(at: index)
        parts[index].state = .done
        parts[index].url = nil
        parts[index].tag = tag
    }

    /// Several parts that break off together are one go: only the first of them counts.
    private mutating func backOff(now: Double) {
        guard now >= notBefore, let last = retryAfter.last else { return }
        let pause = failedTries < retryAfter.count ? retryAfter[failedTries] : last
        failedTries += 1
        notBefore = now + pause
    }
}
