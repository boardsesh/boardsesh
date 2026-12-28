import Foundation
import Vision

// Which processor reads the poses of a video, and what happens when the app moves mid-read, without a phone: the
// devices are stand-ins here. Run from EndingScannerTests.

enum PoseComputeTests {
    static func run() async throws {
        choice()
        devices()
        waitsForTheApp()
        moves()
        try await oneDevicePerVideo()
        try await stopsWhenTheAppMoves()
    }

    private static func choice() {
        // In front Vision decides, as it always did, whatever the entitlement.
        for allowed in [true, false] {
            for hasInference in [true, false] {
                precondition(PoseCompute.choose(isBackground: false, inferenceAllowed: allowed,
                                                hasInference: hasInference) == .automatic)
            }
        }
        // Behind, the Neural Engine only with Background Inference on iOS 27. Everything else reads on the CPU.
        precondition(PoseCompute.choose(isBackground: true, inferenceAllowed: true, hasInference: true) == .neuralEngine)
        precondition(PoseCompute.choose(isBackground: true, inferenceAllowed: true, hasInference: false) == .cpu)
        precondition(PoseCompute.choose(isBackground: true, inferenceAllowed: false, hasInference: true) == .cpu)
        precondition(PoseCompute.choose(isBackground: true, inferenceAllowed: false, hasInference: false) == .cpu)
        precondition([PoseCompute.automatic, .cpu, .neuralEngine].map(\.code) == [0, 1, 2])
    }

    private static func devices() {
        let all: [PoseCompute.Kind] = [.gpu, .neuralEngine, .cpu]
        precondition(PoseCompute.pick(.automatic, from: all) == nil, "Vision decides")
        precondition(PoseCompute.pick(.cpu, from: all) == 2)
        precondition(PoseCompute.pick(.neuralEngine, from: all) == 1)
        // A stage without a Neural Engine reads on the CPU, never on the GPU.
        precondition(PoseCompute.pick(.neuralEngine, from: [.gpu, .cpu]) == 1)
        precondition(PoseCompute.pick(.neuralEngine, from: [.gpu]) == nil)
        precondition(PoseCompute.pick(.cpu, from: [.gpu, .neuralEngine, .other]) == nil)
        precondition(PoseCompute.pick(.cpu, from: []) == nil)
    }

    private static func waitsForTheApp() {
        // No processor it may use behind: paused like a Vision interruption, never skipped as unreadable.
        precondition(AttemptEnding.visionInterrupted(PoseError.needsApp))
        precondition(!AttemptEnding.visionInterrupted(PoseError.unreadableVideo))
    }

    private static func moves() {
        let hint = ["anchorMs": 4200.0, "rank": 0.8]
        // A read that started in front stops once, when the app goes behind, and keeps nothing it saw.
        var front = ScanRead()
        front.start(on: .automatic)
        precondition(front.enteredBackground())
        precondition(!front.enteredBackground(), "stopped once")
        precondition(front.annotate(hint, finished: false) == ["unavailable": 1, "movedAway": 1, "device": 0])
        // It came to its end just before the app moved: read on one processor, so it stands.
        precondition(front.annotate(hint, finished: true) == hint.merging(["device": 0]) { $1 })
        // A read that started behind goes on where it started, and says where.
        for device in [PoseCompute.cpu, .neuralEngine] {
            var behind = ScanRead()
            behind.start(on: device)
            precondition(!behind.enteredBackground())
            precondition(behind.annotate(hint, finished: true) == hint.merging(["device": device.code]) { $1 })
        }
        // A new read forgets the move. Nothing started: the reading as it was.
        front.start(on: .automatic)
        precondition(!front.movedAway && front.annotate(hint, finished: true)["movedAway"] == nil)
        precondition(ScanRead().annotate(hint, finished: true) == hint)
        var idle = ScanRead()
        precondition(!idle.enteredBackground())
    }

    private static func oneDevicePerVideo() async throws {
        // The scanner asks once per video and every read in it sees that choice.
        let scanner = EndingScanner(compute: { .cpu })
        let token = scanner.reserve()
        guard let task = scanner.start(token, operation: {
            let first = PoseCompute.current
            await Task.yield()
            precondition(PoseCompute.current == first, "the same device for the whole video")
            return ["seen": first == .cpu ? 1 : 0]
        }) else { preconditionFailure("started") }
        let value = try await task.value
        precondition(value == ["seen": 1])
        precondition(PoseCompute.current == .automatic, "outside a read Vision decides")
        // The bridge hears which device read it. The app going behind does not stop a read on the CPU.
        scanner.appEnteredBackground()
        let answer = await scanner.result(for: task, token: token)
        precondition(answer == ["seen": 1, "device": 1])
        let result = await EndingScanner.result(for: Task<[String: Double], Error> { throw PoseError.needsApp })
        precondition(result == ["unavailable": 1])
    }

    private final class Flag: @unchecked Sendable {
        private let lock = NSLock()
        private var isSet = false
        func set() { lock.lock(); isSet = true; lock.unlock() }
        var value: Bool { lock.lock(); defer { lock.unlock() }; return isSet }
    }

    private static func stopsWhenTheAppMoves() async throws {
        let scanner = EndingScanner(compute: { .automatic })
        let token = scanner.reserve()
        let started = Flag()
        guard let task = scanner.start(token, operation: {
            started.set()
            try await Task.sleep(nanoseconds: 5_000_000_000)
            return ["rank": 0.9]
        }) else { preconditionFailure("started") }
        while !started.value { try await Task.sleep(nanoseconds: 1_000_000) }
        await MainActor.run { scanner.appEnteredBackground() }
        let answer = await scanner.result(for: task, token: token)
        precondition(answer == ["unavailable": 1, "movedAway": 1, "device": 0])
        // Another token's read says nothing about the move: it is the reading alone.
        let later = scanner.reserve()
        let superseded = await scanner.result(for: task, token: later)
        precondition(superseded == ["unavailable": 1])
    }
}
