import Foundation

/// How far the work is, for the system's card. It never goes back: the system takes a task that stands still or slips
/// for one that is stuck, and the climber may cancel it.
struct WorkProgress: Equatable {
    static let total: Int64 = 1000

    private(set) var completed: Int64 = 0

    /// The units for `fraction` when that is a step forward, else nil.
    mutating func advance(to fraction: Double) -> Int64? {
        guard fraction.isFinite else { return nil }
        let units = Int64((min(1, max(0, fraction)) * Double(Self.total)).rounded(.down))
        guard units > completed else { return nil }
        completed = units
        return units
    }
}

/// The one task that keeps the app running, as plain data. Nothing here touches the system, so it is tested without a
/// phone. `Task` is the system's task in the app and a stand-in in the tests.
///
/// A task is asked for (`begin`), then the system hands it over (`launched`), and it ends in one of two ways: the app
/// says it is done (`end`), or the system or the climber stops it (`expired`). Either can come before the handover.
/// After a stop JavaScript has a moment to save how far it got (`tellExpiring`). The task is completed once it says it
/// has (`flushed`), or when that moment is up. Meanwhile a new one can be asked for.
/// Whoever asked hears yes only once the task is handed over, and no when it is refused, ended, stopped or not handed
/// over in time (`timedOut`). A task handed over after that is completed at once, so no card stays behind.
struct WorkLedger<Task: AnyObject> {
    enum Effect {
        case retitle(Task, title: String, subtitle: String)
        case progress(Task, units: Int64)
        case complete(Task, succeeded: Bool)
        /// Answer everyone waiting on this task: kept running or not.
        case answer(id: Int, begun: Bool)
        /// Tell JS that this task was stopped, and call `flushed` when its moment is up.
        case tellExpiring(id: Int)
        /// Tell JS that this task no longer keeps the app running.
        case tellExpired(id: Int)
    }

    enum Begin: Equatable {
        /// Ask the system for a task under this number, and wait for its handover.
        case submit(id: Int)
        /// One is asked for already: wait for the same handover. It has the new words.
        case wait(id: Int)
        /// One runs already: yes at once. It has the new words.
        case running(id: Int)
    }

    private enum Phase {
        case idle
        case submitted(id: Int)
        case running(id: Int, task: Task)
    }

    private var phase = Phase.idle
    /// The tasks that were stopped, while JavaScript saves how far it got, by number. Not completed yet.
    private var stopped: [Int: Task] = [:]
    private var lastId = 0
    private var progress = WorkProgress()
    private var title = ""
    private var subtitle = ""
    /// The words changed after the request was made with them.
    private var isRetitled = false
    /// How each task that ended before the system handed it over ended, by number.
    private var endedEarly: [Int: Bool] = [:]
    /// The task was asked for with the GPU. Only true while it runs.
    private var askedForGpu = false

    /// The running task was asked for with the GPU.
    var usesGpu: Bool { isRunning && askedForGpu }

    /// Handed over by the system and not ended yet.
    var isRunning: Bool {
        if case .running = phase { return true }
        return false
    }

    mutating func begin(title: String, subtitle: String) -> (Begin, [Effect]) {
        switch phase {
        case .idle:
            lastId += 1
            phase = .submitted(id: lastId)
            progress = WorkProgress()
            self.title = title
            self.subtitle = subtitle
            isRetitled = false
            askedForGpu = false
            return (.submit(id: lastId), [])
        case .submitted(let id):
            return (.wait(id: id), retitled(title, subtitle))
        case .running(let id, _):
            return (.running(id: id), retitled(title, subtitle))
        }
    }

    /// The system took the request, with or without the GPU. It can have handed the task over already.
    mutating func accepted(id: Int, gpu: Bool) {
        switch phase {
        case .submitted(let current) where current == id: askedForGpu = gpu
        case .running(let current, _) where current == id: askedForGpu = gpu
        default: break
        }
    }

    /// The system would not take the request.
    mutating func refused(id: Int) -> [Effect] {
        guard case .submitted(let current) = phase, current == id else { return [] }
        phase = .idle
        return [.answer(id: id, begun: false)]
    }

    /// The system did not hand the task over in time. If it does later, the task is completed at once.
    mutating func timedOut(id: Int) -> [Effect] {
        guard case .submitted(let current) = phase, current == id else { return [] }
        endedEarly[id] = false
        phase = .idle
        return [.answer(id: id, begun: false)]
    }

    mutating func launched(id: Int, task: Task) -> [Effect] {
        guard case .submitted(let current) = phase, current == id else {
            // Ended, stopped or given up on before the handover, or a second handover: done at once.
            return [.complete(task, succeeded: endedEarly.removeValue(forKey: id) ?? false)]
        }
        phase = .running(id: id, task: task)
        var effects: [Effect] = [.answer(id: id, begun: true)]
        if isRetitled { effects.append(.retitle(task, title: title, subtitle: subtitle)) }
        if progress.completed > 0 { effects.append(.progress(task, units: progress.completed)) }
        return effects
    }

    mutating func update(fraction: Double, title: String?, subtitle: String?) -> [Effect] {
        if case .idle = phase { return [] }
        var effects = retitled(title ?? self.title, subtitle ?? self.subtitle)
        if let units = progress.advance(to: fraction), case .running(_, let task) = phase {
            effects.append(.progress(task, units: units))
        }
        return effects
    }

    /// With nothing running it is the end of a task that was just stopped: JavaScript finished within its moment.
    mutating func end(succeeded: Bool) -> [Effect] {
        switch phase {
        case .idle:
            defer { stopped = [:] }
            return stopped.values.map { .complete($0, succeeded: succeeded) }
        case .submitted(let id):
            endedEarly[id] = succeeded
            phase = .idle
            return [.answer(id: id, begun: false)]
        case .running(_, let task):
            phase = .idle
            let finish: [Effect] = succeeded ? [.progress(task, units: WorkProgress.total)] : []
            return finish + [.complete(task, succeeded: succeeded)]
        }
    }

    /// The system stopped the task, or the climber did in its card. Not called when the app was swiped away. It can
    /// come between the handover and `launched`: then the task is completed when `launched` comes.
    mutating func expired(id: Int) -> [Effect] {
        switch phase {
        case .running(let current, let task) where current == id:
            phase = .idle
            stopped[id] = task
            return [.tellExpiring(id: id)]
        case .submitted(let current) where current == id:
            endedEarly[id] = false
            phase = .idle
            return [.answer(id: id, begun: false)]
        default:
            return []
        }
    }

    /// JavaScript has saved how far it got, or its moment is up. Whichever comes second does nothing.
    mutating func flushed(id: Int) -> [Effect] {
        guard let task = stopped.removeValue(forKey: id) else { return [] }
        return [.complete(task, succeeded: false), .tellExpired(id: id)]
    }

    private mutating func retitled(_ title: String, _ subtitle: String) -> [Effect] {
        guard title != self.title || subtitle != self.subtitle else { return [] }
        self.title = title
        self.subtitle = subtitle
        guard case .running(_, let task) = phase else {
            isRetitled = true
            return []
        }
        return [.retitle(task, title: title, subtitle: subtitle)]
    }
}
