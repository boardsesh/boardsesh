import Foundation
import Photos
import UniformTypeIdentifiers

// Real item providers and files, without a picker, a photo library or a simulator.

private final class Answers: @unchecked Sendable {
    private let lock = NSLock()
    private var found: [Result<LoadedVideo, IntakeFailure>] = []
    private let arrived = DispatchSemaphore(value: 0)

    func add(_ result: Result<LoadedVideo, IntakeFailure>) {
        lock.withLock { found.append(result) }
        arrived.signal()
    }

    func next() -> Result<LoadedVideo, IntakeFailure> {
        precondition(arrived.wait(timeout: .now() + 10) == .success, "no answer")
        return lock.withLock { found.removeFirst() }
    }

    var isEmpty: Bool { lock.withLock { found.isEmpty } }
}

private final class Steps: @unchecked Sendable {
    private let lock = NSLock()
    private var found: [Double] = []
    func add(_ step: Double) { lock.withLock { found.append(step) } }
    var all: [Double] { lock.withLock { found } }
}

/// Holds its file back until it is told to go on.
private final class SlowSource: @unchecked Sendable {
    private let lock = NSLock()
    private var latest = Progress(totalUnitCount: 100)
    private var completion: (@Sendable (URL?, Bool, Error?) -> Void)?
    private let asked = DispatchSemaphore(value: 0)

    func provider() -> NSItemProvider {
        let provider = NSItemProvider()
        provider.registerFileRepresentation(
            forTypeIdentifier: UTType.quickTimeMovie.identifier, fileOptions: [], visibility: .all
        ) { completion in
            // Foundation puts each one under the progress of its load, so it can't be used twice.
            let progress = Progress(totalUnitCount: 100)
            self.lock.withLock {
                self.completion = completion
                self.latest = progress
            }
            self.asked.signal()
            return progress
        }
        return provider
    }

    var progress: Progress { lock.withLock { latest } }

    func waitUntilAsked() {
        precondition(asked.wait(timeout: .now() + 10) == .success, "never asked")
    }

    func answer(_ url: URL?, _ error: Error? = nil) {
        lock.withLock { completion }?(url, false, error)
    }
}

@main
enum VideoIntakeTests {
    private static let files = FileManager.default

    private static func failure(_ result: Result<LoadedVideo, IntakeFailure>) -> IntakeFailure? {
        if case .failure(let failure) = result { return failure }
        return nil
    }

    private static func video(_ result: Result<LoadedVideo, IntakeFailure>) -> LoadedVideo {
        guard case .success(let video) = result else { preconditionFailure("no video") }
        return video
    }

    private static func contents(_ folder: URL) -> [String] {
        (try? files.contentsOfDirectory(atPath: folder.path)) ?? []
    }

    private static func throttle() {
        var throttle = ProgressThrottle()
        precondition(throttle.offer(0.1, at: 10) == .send(0.1))
        precondition(throttle.offer(0.1, at: 11) == .drop)
        precondition(throttle.offer(0.05, at: 11) == .drop)
        precondition(throttle.offer(.nan, at: 11) == .drop)
        precondition(throttle.offer(0.2, at: 11) == .send(0.2))
        guard case .later(let wait) = throttle.offer(0.3, at: 11.125) else { preconditionFailure("not held back") }
        precondition(abs(wait - 0.125) < 0.001)
        precondition(throttle.offer(0.4, at: 11.2) == .drop)
        precondition(throttle.due(at: 11.25) == 0.4)
        precondition(throttle.due(at: 11.3) == nil)
        precondition(throttle.offer(5, at: 12) == .send(1))
        // A `due` that comes late is not overtaken, and the value after it waits its own turn.
        var late = ProgressThrottle()
        precondition(late.offer(0.1, at: 0) == .send(0.1))
        guard case .later = late.offer(0.2, at: 0.1) else { preconditionFailure("not held back") }
        precondition(late.offer(0.3, at: 0.4) == .drop)
        precondition(late.due(at: 0.41) == 0.3)
        guard case .later = late.offer(0.4, at: 0.42) else { preconditionFailure("too early") }
        // Never more than four in a second, however fast they come.
        var fast = ProgressThrottle()
        var sent = 0
        var dueAt: TimeInterval?
        for step in 1...1000 {
            let now = Double(step) / 1000
            if let due = dueAt, now >= due {
                if fast.due(at: now) != nil { sent += 1 }
                dueAt = nil
            }
            switch fast.offer(Double(step) / 1000, at: now) {
            case .send: sent += 1
            case .later(let wait): dueAt = now + wait
            case .drop: break
            }
        }
        precondition((3...4).contains(sent))
    }

    private static func errors() {
        func classify(_ domain: String, _ code: Int, under cause: NSError? = nil) -> IntakeFailure {
            let details = cause.map { [NSUnderlyingErrorKey: $0] } ?? [:]
            return IntakeFailure.classify(NSError(domain: domain, code: code, userInfo: details))
        }
        precondition(classify(NSURLErrorDomain, NSURLErrorNotConnectedToInternet) == .offline)
        precondition(classify(NSURLErrorDomain, NSURLErrorTimedOut) == .offline)
        precondition(classify(NSURLErrorDomain, NSURLErrorFileDoesNotExist) == .unreadable)
        precondition(classify(PHPhotosErrorDomain, PHPhotosError.networkAccessRequired.rawValue) == .offline)
        precondition(classify(PHPhotosErrorDomain, PHPhotosError.networkError.rawValue) == .offline)
        precondition(classify(PHPhotosErrorDomain, PHPhotosError.notEnoughSpace.rawValue) == .full)
        precondition(classify(PHPhotosErrorDomain, PHPhotosError.invalidResource.rawValue) == .unreadable)
        precondition(classify(NSCocoaErrorDomain, NSFileWriteOutOfSpaceError) == .full)
        precondition(classify(NSPOSIXErrorDomain, Int(ENOSPC)) == .full)
        precondition(classify(NSPOSIXErrorDomain, Int(ENETUNREACH)) == .offline)
        precondition(classify("CKErrorDomain", 3) == .offline)
        precondition(classify("CKErrorDomain", 25) == .unreadable)
        // The system giving up is no cancel of ours.
        precondition(classify(NSCocoaErrorDomain, NSUserCancelledError) == .unreadable)
        precondition(classify("SomethingNew", 3) == .unreadable)
        precondition(IntakeFailure.classify(nil) == .unreadable)
        let network = NSError(domain: NSURLErrorDomain, code: NSURLErrorNetworkConnectionLost)
        let wrapped = NSError(domain: "Wrapper", code: 1, userInfo: [NSUnderlyingErrorKey: network])
        precondition(classify("NSItemProviderErrorDomain", -1000, under: wrapped) == .offline)
        precondition(IntakeFailure.classify(IntakeFailure.full) == .full)
        phoneState()
    }

    /// What the error doesn't tell, the phone does: first its room, then its network.
    private static func phoneState() {
        let unknown = NSError(domain: "SomethingNew", code: 3)
        let download = NSError(domain: "CloudPhotoLibraryErrorDomain", code: 80)
        let wrapped = NSError(domain: PHPhotosErrorDomain, code: -1, userInfo: [NSUnderlyingErrorKey: download])
        let noRoom = NSError(domain: NSPOSIXErrorDomain, code: Int(ENOSPC))
        let noRoomForDownload = NSError(
            domain: download.domain, code: download.code, userInfo: [NSUnderlyingErrorKey: noRoom])
        precondition(IntakeFailure.classify(unknown, isFull: { true }, isOffline: { true }) == .full)
        precondition(IntakeFailure.classify(unknown, isOffline: { true }) == .offline)
        precondition(IntakeFailure.classify(nil, isOffline: { true }) == .offline)
        precondition(IntakeFailure.classify(wrapped) == .offline)
        precondition(IntakeFailure.classify(wrapped, isFull: { true }) == .full)
        precondition(IntakeFailure.classify(noRoomForDownload) == .full)
        let cloud = { (code: Int) in IntakeFailure.classify(NSError(domain: download.domain, code: code)) }
        precondition(cloud(81) == .offline && cloud(82) == .offline && cloud(1005) == .full)
        precondition(cloud(1006) == .unreadable)
        // An error that does tell is believed.
        precondition(IntakeFailure.classify(noRoom, isOffline: { true }) == .full)
        // The real reading, on whatever network this runs.
        _ = PhoneNetwork.isOffline()
    }

    private static func paths(_ scratch: URL) throws {
        let intake = IntakeFiles(caches: scratch, freeBytes: { _ in nil })
        for invalid in ["", ".", "..", "../x", "a/b", UUID().uuidString + "/..", "attempt-archive"] {
            precondition(intake.folder(of: invalid) == nil)
        }
        let job = UUID().uuidString.lowercased()
        precondition(intake.folder(of: job)?.deletingLastPathComponent().path == intake.root.path)
        try files.createDirectory(at: scratch, withIntermediateDirectories: true)
        let bystander = scratch.appendingPathComponent("keep")
        try Data("a".utf8).write(to: bystander)
        intake.remove(job: "..")
        intake.remove(job: job)
        precondition(files.fileExists(atPath: bystander.path))
        precondition(IntakeFiles.fileExtension(of: URL(fileURLWithPath: "/a/My Name.MP4")) == "mp4")
        precondition(IntakeFiles.fileExtension(of: URL(fileURLWithPath: "/a/b.sh")) == "mov")

        let named = scratch.appendingPathComponent("Secret name.MOV")
        try Data("abc".utf8).write(to: named)
        let adopted = try intake.adopt(named, job: job)
        precondition(adopted.bytes == 3 && !files.fileExists(atPath: named.path))
        precondition(!adopted.url.path.contains("Secret") && adopted.url.pathExtension == "mov")
        let empty = scratch.appendingPathComponent("empty.mov")
        try Data().write(to: empty)
        do {
            _ = try intake.adopt(empty, job: job)
            preconditionFailure("an empty file is no video")
        } catch IntakeFailure.unreadable {}
        precondition(contents(intake.folder(of: job)!).count == 1)

        try IntakeFiles(caches: scratch, freeBytes: { _ in 500_000_000 }).checkRoom()
        do {
            try IntakeFiles(caches: scratch, freeBytes: { _ in 499_999_999 }).checkRoom()
            preconditionFailure("the reserve was used")
        } catch IntakeFailure.full {}
        // The real reading, on whatever disk this runs.
        _ = try? IntakeFiles(caches: scratch).checkRoom()
    }

    private static func provider(_ text: String, in scratch: URL) throws -> NSItemProvider {
        let url = scratch.appendingPathComponent("\(UUID().uuidString).mov")
        try Data(text.utf8).write(to: url)
        let provider = NSItemProvider()
        provider.registerFileRepresentation(
            forTypeIdentifier: UTType.quickTimeMovie.identifier, fileOptions: [], visibility: .all
        ) { completion in
            completion(url, false, nil)
            return nil
        }
        return provider
    }

    private static func loading(_ scratch: URL) throws {
        let intake = IntakeFiles(caches: scratch, freeBytes: { _ in nil })
        let loads = IntakeLoads(files: intake) { _, _, _ in }
        let job = loads.open(try (0..<8).map { try provider("clip \($0)", in: scratch) })
        let folder = intake.folder(of: job)!

        for (unknownJob, index) in [(UUID().uuidString, 0), ("..", 0), (job, 8), (job, -1)] {
            let answers = Answers()
            loads.load(job: unknownJob, index: index, settle: answers.add)
            precondition(failure(answers.next()) == .lost)
        }

        // All at once, each to its own file.
        let parallel = (0..<8).map { _ in Answers() }
        DispatchQueue.concurrentPerform(iterations: 8) { loads.load(job: job, index: $0, settle: parallel[$0].add) }
        let videos = parallel.map { video($0.next()) }
        for (index, loaded) in videos.enumerated() {
            let text = try String(contentsOf: loaded.url, encoding: .utf8)
            precondition(text == "clip \(index)" && loaded.bytes == 6)
        }
        precondition(contents(folder).count == 8)

        // Loaded again, and one taken away before the release.
        let again = Answers()
        loads.load(job: job, index: 0, settle: again.add)
        precondition(video(again.next()).url != videos[0].url)
        let taken = scratch.appendingPathComponent("taken.mov")
        try files.moveItem(at: videos[1].url, to: taken)
        loads.release(job: job)
        loads.release(job: job)
        precondition(!files.fileExists(atPath: folder.path) && files.fileExists(atPath: taken.path))
        let released = Answers()
        loads.load(job: job, index: 0, settle: released.add)
        precondition(failure(released.next()) == .lost)

        let full = IntakeLoads(files: IntakeFiles(caches: scratch, freeBytes: { _ in 1 })) { _, _, _ in }
        let fullJob = full.open([try provider("clip", in: scratch)])
        let refused = Answers()
        full.load(job: fullJob, index: 0, settle: refused.add)
        precondition(failure(refused.next()) == .full)
    }

    private static func cancelling(_ scratch: URL) throws {
        let intake = IntakeFiles(caches: scratch, freeBytes: { _ in nil })
        // Online, so that the lost connection below has to come out of the error itself.
        let loads = IntakeLoads(files: intake, isOffline: { false }) { _, _, _ in }
        let slow = SlowSource()
        let job = loads.open([slow.provider(), try provider("other", in: scratch)])
        let first = Answers()
        let joined = Answers()
        loads.load(job: job, index: 0, settle: first.add)
        slow.waitUntilAsked()
        loads.load(job: job, index: 0, settle: joined.add)
        let other = Answers()
        loads.load(job: job, index: 1, settle: other.add)
        _ = video(other.next())
        precondition(first.isEmpty && joined.isEmpty)

        loads.cancel(job: job, index: 1)
        precondition(first.isEmpty)
        loads.cancel(job: job, index: 0)
        precondition(failure(first.next()) == .cancelled && failure(joined.next()) == .cancelled)
        // The file still arrives. It is not kept, and nobody hears a second answer.
        let late = scratch.appendingPathComponent("late.mov")
        try Data("late".utf8).write(to: late)
        slow.answer(late)
        Thread.sleep(forTimeInterval: 0.3)
        precondition(first.isEmpty && contents(intake.folder(of: job)!).count == 1)

        // The same item loads again after the cancel, fails, and loads again after that.
        let retry = Answers()
        loads.load(job: job, index: 0, settle: retry.add)
        slow.waitUntilAsked()
        slow.answer(nil, NSError(domain: NSURLErrorDomain, code: NSURLErrorNotConnectedToInternet))
        precondition(failure(retry.next()) == .offline)
        loads.load(job: job, index: 0, settle: retry.add)
        slow.waitUntilAsked()
        slow.answer(late)
        precondition(video(retry.next()).bytes == 4)

        // A release stops what is under way.
        loads.load(job: job, index: 0, settle: retry.add)
        slow.waitUntilAsked()
        loads.release(job: job)
        precondition(failure(retry.next()) == .cancelled)
        slow.answer(late)
        Thread.sleep(forTimeInterval: 0.3)
        precondition(!files.fileExists(atPath: intake.folder(of: job)!.path))
    }

    private static func progress(_ scratch: URL) throws {
        let steps = Steps()
        let loads = IntakeLoads(files: IntakeFiles(caches: scratch, freeBytes: { _ in nil })) { _, _, fraction in
            steps.add(fraction)
        }
        let slow = SlowSource()
        let job = loads.open([slow.provider()])
        let answers = Answers()
        loads.load(job: job, index: 0, settle: answers.add)
        slow.waitUntilAsked()
        let startedAt = ProcessInfo.processInfo.systemUptime
        for percent in 1...50 {
            slow.progress.completedUnitCount = Int64(percent)
            Thread.sleep(forTimeInterval: 0.01)
        }
        Thread.sleep(forTimeInterval: 0.4)
        let seen = steps.all
        // Counted over the time it really took: a busy machine sleeps longer than it is asked to.
        let quarters = (ProcessInfo.processInfo.systemUptime - startedAt) / ProgressThrottle.interval
        precondition(!seen.isEmpty && Double(seen.count) <= quarters + 1, "\(seen) in \(quarters)")
        precondition(seen == seen.sorted() && seen.allSatisfy { $0 > 0 && $0 <= 1 }, "\(seen)")
        loads.cancel(job: job)
        precondition(failure(answers.next()) == .cancelled)
        precondition(slow.progress.isCancelled)
        slow.progress.completedUnitCount = 90
        Thread.sleep(forTimeInterval: 0.4)
        precondition(steps.all == seen)
        loads.releaseAll()
    }

    static func main() throws {
        let scratch = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? files.removeItem(at: scratch) }
        throttle()
        errors()
        try paths(scratch)
        try loading(scratch)
        try cancelling(scratch)
        try progress(scratch)
        print("Video intake throttle, errors, paths, loads, cancels and progress passed")
    }
}
