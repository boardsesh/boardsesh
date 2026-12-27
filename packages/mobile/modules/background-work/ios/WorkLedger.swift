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
struct WorkLedger<Task: AnyObject> {
    enum Effect {
        case retitle(Task, title: String, subtitle: String)
        case progress(Task, units: Int64)
        case complete(Task, succeeded: Bool)
        /// Tell JS that the app is no longer kept running.
        case tellExpired
    }

    enum Begin: Equatable {
        /// Ask the system for a task under this number.
        case submit(id: Int)
        /// One is asked for or running already. It has the new words.
        case already
    }

    private enum Phase {
        case idle
        case submitted(id: Int)
        case running(id: Int, task: Task)
    }

    private var phase = Phase.idle
    private var lastId = 0
    private var progress = WorkProgress()
    private var title = ""
    private var subtitle = ""
    /// The words changed after the request was made with them.
    private var isRetitled = false
    /// How each task that ended before the system handed it over ended, by number.
    private var endedEarly: [Int: Bool] = [:]

    /// The running task was asked for with the GPU.
    private(set) var usesGpu = false

    /// Asked for or running. The system starts one it accepted at once.
    var isRunning: Bool { currentId != nil }

    private var currentId: Int? {
        switch phase {
        case .idle: return nil
        case .submitted(let id): return id
        case .running(let id, _): return id
        }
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
            usesGpu = false
            return (.submit(id: lastId), [])
        case .submitted:
            return (.already, retitled(title, subtitle))
        case .running:
            return (.already, retitled(title, subtitle))
        }
    }

    /// The system took the request, with or without the GPU. It can have handed the task over already.
    mutating func accepted(id: Int, gpu: Bool) {
        guard currentId == id else { return }
        usesGpu = gpu
    }

    /// The system would not take the request.
    mutating func refused(id: Int) {
        guard case .submitted(let current) = phase, current == id else { return }
        phase = .idle
        usesGpu = false
    }

    mutating func launched(id: Int, task: Task) -> [Effect] {
        guard case .submitted(let current) = phase, current == id else {
            // Ended before the handover, or a second handover: done at once.
            return [.complete(task, succeeded: endedEarly.removeValue(forKey: id) ?? false)]
        }
        phase = .running(id: id, task: task)
        var effects: [Effect] = []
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

    mutating func end(succeeded: Bool) -> [Effect] {
        switch phase {
        case .idle:
            return []
        case .submitted(let id):
            endedEarly[id] = succeeded
            phase = .idle
            usesGpu = false
            return []
        case .running(_, let task):
            phase = .idle
            usesGpu = false
            let finish: [Effect] = succeeded ? [.progress(task, units: WorkProgress.total)] : []
            return finish + [.complete(task, succeeded: succeeded)]
        }
    }

    /// The system stopped the task, or the climber did in its card. Not called when the app was swiped away.
    mutating func expired(id: Int) -> [Effect] {
        guard case .running(let current, let task) = phase, current == id else { return [] }
        phase = .idle
        usesGpu = false
        return [.complete(task, succeeded: false), .tellExpired]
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
