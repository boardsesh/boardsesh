import Foundation
import UniformTypeIdentifiers

/// The picked videos of every open job, and the loads that are under way. Safe from any thread.
final class IntakeLoads: @unchecked Sendable {
    typealias Settle = (Result<LoadedVideo, IntakeFailure>) -> Void

    private struct Key: Hashable {
        let job: String
        let index: Int
    }

    /// Everything that changes is read and written under `lock`.
    private final class Load: @unchecked Sendable {
        let key: Key
        var callers: [Settle]
        var isOver = false
        var progress: Progress?
        var observation: NSKeyValueObservation?
        var throttle = ProgressThrottle()

        init(key: Key, caller: @escaping Settle) {
            self.key = key
            callers = [caller]
        }
    }

    private let files: IntakeFiles
    private let isOffline: () -> Bool
    private let report: (_ job: String, _ index: Int, _ fraction: Double) -> Void
    private let timer = DispatchQueue(label: "com.boardsesh.video-intake", qos: .utility)
    private let lock = NSLock()
    private var jobs: [String: [NSItemProvider]] = [:]
    private var running: [Key: Load] = [:]

    init(
        files: IntakeFiles,
        isOffline: @escaping () -> Bool = PhoneNetwork.isOffline,
        report: @escaping (_ job: String, _ index: Int, _ fraction: Double) -> Void
    ) {
        self.files = files
        self.isOffline = isOffline
        self.report = report
    }

    func open(_ providers: [NSItemProvider]) -> String {
        let job = UUID().uuidString.lowercased()
        lock.withLock { jobs[job] = providers }
        return job
    }

    func load(job: String, index: Int, settle: @escaping Settle) {
        let key = Key(job: job, index: index)
        let start: (NSItemProvider, Load)?? = lock.withLock {
            guard let providers = jobs[job], providers.indices.contains(index) else { return .some(nil) }
            if let load = running[key] {
                load.callers.append(settle)
                return nil
            }
            let load = Load(key: key, caller: settle)
            running[key] = load
            return (providers[index], load)
        }
        guard let start else { return }
        guard let (provider, load) = start else { return settle(.failure(.lost)) }
        do {
            try files.checkRoom()
        } catch {
            finish(load, .failure(reason(for: error)))
            return
        }
        let progress = provider.loadFileRepresentation(forTypeIdentifier: Self.movieType(of: provider)) { url, error in
            self.arrived(load, url: url, error: error)
        }
        follow(load, progress)
    }

    func cancel(job: String, index: Int? = nil) {
        let loads = lock.withLock {
            running.values.filter { $0.key.job == job && (index == nil || $0.key.index == index) }
        }
        for load in loads {
            // Settle first. The item provider may answer a cancel right away, late, or not at all.
            finish(load, .failure(.cancelled))
            lock.withLock { load.progress }?.cancel()
        }
    }

    func release(job: String) {
        lock.withLock { jobs[job] = nil }
        cancel(job: job)
        files.remove(job: job)
    }

    func releaseAll() {
        lock.withLock { Array(jobs.keys) }.forEach(release)
    }

    private func arrived(_ load: Load, url: URL?, error: Error?) {
        guard !lock.withLock({ load.isOver }) else { return }
        guard let url else {
            finish(load, .failure(reason(for: error)))
            return
        }
        do {
            let video = try files.adopt(url, job: load.key.job)
            if finish(load, .success(video)) { return }
            // Cancelled during the move. A release may have removed the folder before the move made it again.
            try? FileManager.default.removeItem(at: video.url)
            if lock.withLock({ jobs[load.key.job] == nil }) { files.remove(job: load.key.job) }
        } catch {
            finish(load, .failure(reason(for: error)))
        }
    }

    private func reason(for error: Error?) -> IntakeFailure {
        IntakeFailure.classify(error, isFull: files.isFull, isOffline: isOffline)
    }

    /// False when it was over already. Whoever ends it first decides what its callers hear.
    @discardableResult
    private func finish(_ load: Load, _ result: Result<LoadedVideo, IntakeFailure>) -> Bool {
        let ended: ([Settle], NSKeyValueObservation?)? = lock.withLock {
            guard !load.isOver else { return nil }
            load.isOver = true
            if running[load.key] === load { running[load.key] = nil }
            defer {
                load.callers = []
                load.observation = nil
            }
            return (load.callers, load.observation)
        }
        guard let (callers, observation) = ended else { return false }
        observation?.invalidate()
        callers.forEach { $0(result) }
        return true
    }

    private func follow(_ load: Load, _ progress: Progress) {
        let isOver = lock.withLock {
            load.progress = progress
            return load.isOver
        }
        if isOver {
            progress.cancel()
            return
        }
        let observation = progress.observe(\.fractionCompleted) { [weak self, weak load] progress, _ in
            guard let self, let load, !progress.isIndeterminate else { return }
            self.moved(load, to: progress.fractionCompleted)
        }
        let isLate = lock.withLock {
            if !load.isOver { load.observation = observation }
            return load.isOver
        }
        if isLate { observation.invalidate() }
    }

    private func moved(_ load: Load, to fraction: Double) {
        let decision = lock.withLock {
            load.isOver ? .drop : load.throttle.offer(fraction, at: ProcessInfo.processInfo.systemUptime)
        }
        switch decision {
        case .send(let step):
            report(load.key.job, load.key.index, step)
        case .later(let wait):
            timer.asyncAfter(deadline: .now() + wait) { [weak self] in self?.sendLast(of: load) }
        case .drop:
            break
        }
    }

    private func sendLast(of load: Load) {
        let step = lock.withLock {
            load.isOver ? nil : load.throttle.due(at: ProcessInfo.processInfo.systemUptime)
        }
        if let step { report(load.key.job, load.key.index, step) }
    }

    /// The first type is the closest one to the file as it was filmed.
    private static func movieType(of provider: NSItemProvider) -> String {
        provider.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .movie) == true }
            ?? UTType.movie.identifier
    }
}
