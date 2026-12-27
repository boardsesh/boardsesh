import BackgroundTasks
import ExpoModulesCore
import Foundation
import UIKit

private let expiredEvent = "onExpired"

/**
 * Keeps the app running in the background for work the climber started, with iOS 26's continued processing task.
 * The system shows a card with our title, subtitle and progress, where the climber can stop it. Nothing before
 * iOS 26: every function then says no.
 *
 * Each task has an identifier of its own under the wildcard in `BGTaskSchedulerPermittedIdentifiers`. It is
 * registered right before it is submitted, as Apple's guide to long-running tasks does, and never twice: the system
 * kills an app that registers an identifier a second time.
 */
public final class BackgroundWorkModule: Module {
    private let lock = NSLock()
    /// Guarded by `lock`. The system calls back on queues of its own.
    private var ledger = WorkLedger<BGTask>()

    public func definition() -> ModuleDefinition {
        Name("BoardseshBackgroundWork")

        Events(expiredEvent)

        Function("isAvailable") { () -> Bool in
            if #available(iOS 26.0, *) { return true }
            return false
        }

        Function("canUseGpu") { () -> Bool in
            self.locked { self.ledger.isRunning && self.ledger.usesGpu }
        }

        Function("isRunning") { () -> Bool in
            self.locked { self.ledger.isRunning }
        }

        // On the main queue, to see whether the app is in front: a request has to come from there.
        AsyncFunction("begin") { (title: String, subtitle: String, promise: Promise) in
            MainActor.assumeIsolated {
                guard #available(iOS 26.0, *) else { return promise.resolve(false) }
                promise.resolve(self.begin(title: title, subtitle: subtitle))
            }
        }
        .runOnQueue(.main)

        Function("update") { (fraction: Double, title: String?, subtitle: String?) in
            self.perform(self.locked { self.ledger.update(fraction: fraction, title: title, subtitle: subtitle) })
        }

        Function("end") { (succeeded: Bool) in
            self.perform(self.locked { self.ledger.end(succeeded: succeeded) })
        }

        OnDestroy {
            self.perform(self.locked { self.ledger.end(succeeded: false) })
        }
    }

    @available(iOS 26.0, *)
    @MainActor
    private func begin(title: String, subtitle: String) -> Bool {
        guard UIApplication.shared.applicationState != .background else { return false }
        let (step, effects) = locked { ledger.begin(title: title, subtitle: subtitle) }
        perform(effects)
        guard case .submit(let id) = step else { return true }
        // A device without background GPU, or an app without the entitlement, still gets network and CPU.
        let tries = BGTaskScheduler.supportedResources.contains(.gpu) ? [true, false] : [false]
        guard let gpu = tries.first(where: { submit(id: id, title: title, subtitle: subtitle, gpu: $0) }) else {
            locked { ledger.refused(id: id) }
            return false
        }
        locked { ledger.accepted(id: id, gpu: gpu) }
        return true
    }

    @available(iOS 26.0, *)
    private func submit(id: Int, title: String, subtitle: String, gpu: Bool) -> Bool {
        let base = Bundle.main.bundleIdentifier ?? "com.boardsesh.app"
        let identifier = "\(base).posting.\(UUID().uuidString)"
        let registered = BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: nil) { [weak self] task in
            // First, or the system marks the task as failed instead of warning us.
            task.expirationHandler = { [weak self] in
                guard let self else { return }
                self.perform(self.locked { self.ledger.expired(id: id) })
            }
            guard let self else { return task.setTaskCompleted(success: false) }
            self.perform(self.locked { self.ledger.launched(id: id, task: task) })
        }
        // False when the identifier is not under `BGTaskSchedulerPermittedIdentifiers`.
        guard registered else { return false }
        let request = BGContinuedProcessingTaskRequest(identifier: identifier, title: title, subtitle: subtitle)
        // Started now or not at all. Queued, it could start later with the app in the background, which helps nobody.
        request.strategy = .fail
        if gpu { request.requiredResources = .gpu }
        do {
            try BGTaskScheduler.shared.submit(request)
            return true
        } catch {
            return false
        }
    }

    /// Outside the lock: an expiration handler takes it too, and may run while the system completes a task.
    private func perform(_ effects: [WorkLedger<BGTask>.Effect]) {
        for effect in effects {
            switch effect {
            case .retitle(let task, let title, let subtitle):
                if #available(iOS 26.0, *) {
                    (task as? BGContinuedProcessingTask)?.updateTitle(title, subtitle: subtitle)
                }
            case .progress(let task, let units):
                if #available(iOS 26.0, *), let continued = task as? BGContinuedProcessingTask {
                    continued.progress.totalUnitCount = WorkProgress.total
                    continued.progress.completedUnitCount = units
                }
            case .complete(let task, let succeeded):
                task.setTaskCompleted(success: succeeded)
            case .tellExpired:
                sendEvent(expiredEvent, [:])
            }
        }
    }

    private func locked<Value>(_ body: () -> Value) -> Value {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }
}
