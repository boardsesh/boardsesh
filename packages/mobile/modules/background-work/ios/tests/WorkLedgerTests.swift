import Foundation

// The task that keeps the app running, without a phone: the system's task is a stand-in here.

private final class FakeTask {}

private enum Seen: Equatable {
    case retitle(String, String)
    case progress(Int64)
    case complete(Bool)
    case answer(Int, Bool)
    case expiring(Int)
    case expired(Int)
}

private func seen(_ effects: [WorkLedger<FakeTask>.Effect], on task: FakeTask? = nil) -> [Seen] {
    effects.map { effect in
        switch effect {
        case .retitle(let target, let title, let subtitle):
            precondition(task == nil || target === task, "another task")
            return .retitle(title, subtitle)
        case .progress(let target, let units):
            precondition(task == nil || target === task, "another task")
            return .progress(units)
        case .complete(let target, let succeeded):
            precondition(task == nil || target === task, "another task")
            return .complete(succeeded)
        case .answer(let id, let begun):
            return .answer(id, begun)
        case .tellExpiring(let id):
            return .expiring(id)
        case .tellExpired(let id):
            return .expired(id)
        }
    }
}

@main
enum WorkLedgerTests {
    static func progress() {
        var progress = WorkProgress()
        precondition(progress.advance(to: 0.4) == 400)
        // Never back, and never the same step twice.
        precondition(progress.advance(to: 0.3) == nil)
        precondition(progress.advance(to: 0.4) == nil)
        precondition(progress.advance(to: 0.4005) == nil)
        precondition(progress.advance(to: .nan) == nil)
        precondition(progress.advance(to: .infinity) == nil)
        precondition(progress.advance(to: 7) == 1000)
        precondition(progress.advance(to: 1) == nil)
        precondition(progress.completed == WorkProgress.total)
        var fresh = WorkProgress()
        precondition(fresh.advance(to: -1) == nil, "zero is no step")
    }

    static func oneTaskAtATime() {
        var ledger = WorkLedger<FakeTask>()
        precondition(!ledger.isRunning)
        precondition(seen(ledger.update(fraction: 0.5, title: "t", subtitle: "s")).isEmpty, "nothing to update")
        let (first, none) = ledger.begin(title: "Posting", subtitle: "Getting 1 of 2 ready")
        precondition(first == .submit(id: 1) && none.isEmpty)
        precondition(!ledger.isRunning, "not running until the system hands it over")
        // Before the handover: kept for it.
        precondition(seen(ledger.update(fraction: 0.25, title: nil, subtitle: "Uploading 1 of 2")).isEmpty)
        let (again, quiet) = ledger.begin(title: "Posting", subtitle: "Uploading 1 of 2")
        precondition(again == .wait(id: 1) && quiet.isEmpty)
        ledger.accepted(id: 1, gpu: true)
        precondition(!ledger.usesGpu, "no GPU before the handover")
        let task = FakeTask()
        let handedOver = seen(ledger.launched(id: 1, task: task), on: task)
        precondition(handedOver == [.answer(1, true), .retitle("Posting", "Uploading 1 of 2"), .progress(250)], "\(handedOver)")
        precondition(ledger.isRunning && ledger.usesGpu)
        precondition(seen(ledger.update(fraction: 0.2, title: nil, subtitle: nil)).isEmpty, "never back")
        precondition(seen(ledger.update(fraction: 0.6, title: nil, subtitle: nil), on: task) == [.progress(600)])
        let (third, retitled) = ledger.begin(title: "Posting", subtitle: "Uploading 2 of 2")
        precondition(third == .running(id: 1) && seen(retitled, on: task) == [.retitle("Posting", "Uploading 2 of 2")])
        precondition(seen(ledger.end(succeeded: true), on: task) == [.progress(1000), .complete(true)])
        precondition(!ledger.isRunning && !ledger.usesGpu)
        precondition(seen(ledger.end(succeeded: true)).isEmpty, "once")
        precondition(seen(ledger.expired(id: 1)).isEmpty, "a task that was completed is not stopped again")
        // The next one starts from nothing.
        let (next, _) = ledger.begin(title: "Posting", subtitle: "Getting 1 of 1 ready")
        precondition(next == .submit(id: 2))
        let other = FakeTask()
        precondition(seen(ledger.launched(id: 2, task: other)) == [.answer(2, true)])
        precondition(!ledger.usesGpu, "asked for without the GPU")
        precondition(seen(ledger.update(fraction: 0.1, title: nil, subtitle: nil), on: other) == [.progress(100)])
        precondition(seen(ledger.end(succeeded: false), on: other) == [.complete(false)])
    }

    static func handedOverDuringSubmit() {
        var ledger = WorkLedger<FakeTask>()
        _ = ledger.begin(title: "Posting", subtitle: "Uploading")
        let task = FakeTask()
        precondition(seen(ledger.launched(id: 1, task: task)) == [.answer(1, true)])
        ledger.accepted(id: 1, gpu: true)
        precondition(ledger.usesGpu, "the system can hand the task over before submit returns")
        precondition(seen(ledger.launched(id: 1, task: FakeTask())) == [.complete(false)], "a second handover")
        precondition(ledger.isRunning)
    }

    static func refusedAndEndedEarly() {
        var ledger = WorkLedger<FakeTask>()
        _ = ledger.begin(title: "Posting", subtitle: "Uploading")
        precondition(seen(ledger.refused(id: 1)) == [.answer(1, false)])
        precondition(seen(ledger.refused(id: 1)).isEmpty, "once")
        let (asked, _) = ledger.begin(title: "Posting", subtitle: "Uploading")
        precondition(asked == .submit(id: 2))
        ledger.accepted(id: 2, gpu: false)
        precondition(seen(ledger.end(succeeded: true)) == [.answer(2, false)])
        precondition(!ledger.isRunning)
        // Handed over after it ended: completed at once, the way it ended.
        precondition(seen(ledger.launched(id: 2, task: FakeTask())) == [.complete(true)])
        precondition(seen(ledger.launched(id: 9, task: FakeTask())) == [.complete(false)], "one nobody asked for")
    }

    static func timingOut() {
        var ledger = WorkLedger<FakeTask>()
        _ = ledger.begin(title: "Posting", subtitle: "Uploading")
        precondition(seen(ledger.timedOut(id: 1)) == [.answer(1, false)])
        precondition(!ledger.isRunning)
        // Handed over late: completed at once, so no card stays behind.
        precondition(seen(ledger.launched(id: 1, task: FakeTask())) == [.complete(false)])
        // A timer for a task that was handed over in time does nothing.
        _ = ledger.begin(title: "Posting", subtitle: "Uploading")
        let task = FakeTask()
        _ = ledger.launched(id: 2, task: task)
        precondition(seen(ledger.timedOut(id: 2)).isEmpty)
        precondition(ledger.isRunning)
    }

    static func expiring() {
        var ledger = WorkLedger<FakeTask>()
        _ = ledger.begin(title: "Posting", subtitle: "Uploading")
        let task = FakeTask()
        _ = ledger.launched(id: 1, task: task)
        precondition(seen(ledger.expired(id: 7)).isEmpty, "another task")
        // JavaScript has a moment to save how far it got before the task is completed.
        precondition(seen(ledger.expired(id: 1), on: task) == [.expiring(1)])
        precondition(!ledger.isRunning)
        precondition(seen(ledger.expired(id: 1)).isEmpty, "stopped once")
        precondition(seen(ledger.flushed(id: 7)).isEmpty, "another task")
        precondition(seen(ledger.flushed(id: 1), on: task) == [.complete(false), .expired(1)])
        precondition(seen(ledger.flushed(id: 1)).isEmpty, "the moment that runs out after JavaScript answered")
        precondition(seen(ledger.update(fraction: 0.9, title: nil, subtitle: nil)).isEmpty)
        precondition(seen(ledger.end(succeeded: true)).isEmpty, "already completed")
        precondition(seen(ledger.expired(id: 1)).isEmpty, "once")
    }

    static func endingWithinTheMoment() {
        var ledger = WorkLedger<FakeTask>()
        _ = ledger.begin(title: "Posting", subtitle: "Uploading")
        let task = FakeTask()
        _ = ledger.launched(id: 1, task: task)
        _ = ledger.expired(id: 1)
        // The work was done after all: the task ends the way it ended, and nothing more is said about it.
        precondition(seen(ledger.end(succeeded: true), on: task) == [.complete(true)])
        precondition(seen(ledger.flushed(id: 1)).isEmpty)
    }

    static func beginningWithinTheMoment() {
        var ledger = WorkLedger<FakeTask>()
        _ = ledger.begin(title: "Posting", subtitle: "Uploading")
        let task = FakeTask()
        _ = ledger.launched(id: 1, task: task)
        _ = ledger.expired(id: 1)
        let (next, _) = ledger.begin(title: "Posting", subtitle: "Uploading")
        precondition(next == .submit(id: 2))
        let other = FakeTask()
        precondition(seen(ledger.launched(id: 2, task: other)) == [.answer(2, true)])
        precondition(seen(ledger.flushed(id: 1), on: task) == [.complete(false), .expired(1)])
        precondition(ledger.isRunning, "the new one is not touched")
        precondition(seen(ledger.end(succeeded: false), on: other) == [.complete(false)])
    }

    static func expiringBeforeLaunch() {
        var ledger = WorkLedger<FakeTask>()
        _ = ledger.begin(title: "Posting", subtitle: "Uploading")
        // The handler is set before the ledger hears of the handover, so an expiry can come first.
        precondition(seen(ledger.expired(id: 1)) == [.answer(1, false)])
        precondition(!ledger.isRunning)
        precondition(seen(ledger.launched(id: 1, task: FakeTask())) == [.complete(false)], "completed on launch")
        precondition(!ledger.isRunning)
    }

    static func main() {
        progress()
        oneTaskAtATime()
        handedOverDuringSubmit()
        refusedAndEndedEarly()
        timingOut()
        expiring()
        endingWithinTheMoment()
        beginningWithinTheMoment()
        expiringBeforeLaunch()
        print("Background work progress, handover, refusal, early end, time-out and expiry passed")
    }
}
