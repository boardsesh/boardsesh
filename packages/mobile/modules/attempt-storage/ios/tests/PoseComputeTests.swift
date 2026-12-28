import Foundation
import Vision

// Which processor reads the poses of a video, without a phone: the devices are stand-ins here.

@main enum PoseComputeTests {
    static func choice() {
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
    }

    static func devices() {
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

    static func waitsForTheApp() {
        // No processor it may use behind: paused like a Vision interruption, never skipped as unreadable.
        precondition(AttemptEnding.visionInterrupted(PoseError.needsApp))
        precondition(!AttemptEnding.visionInterrupted(PoseError.unreadableVideo))
    }

    static func oneDevicePerVideo() async throws {
        // The scanner asks once per video and every read in it sees that choice.
        let scanner = EndingScanner(compute: { .cpu })
        let token = scanner.reserve()
        guard let task = scanner.start(token, operation: {
            let first = PoseCompute.current
            await Task.yield()
            precondition(PoseCompute.current == first, "the same device for the whole video")
            return ["device": first == .cpu ? 1 : 0]
        }) else { preconditionFailure("started") }
        precondition(try await task.value == ["device": 1])
        precondition(PoseCompute.current == .automatic, "outside a read Vision decides")
        let result = await EndingScanner.result(for: Task<[String: Double], Error> { throw PoseError.needsApp })
        precondition(result == ["unavailable": 1])
    }

    static func main() async throws {
        choice()
        devices()
        waitsForTheApp()
        try await oneDevicePerVideo()
        print("PoseComputeTests passed")
    }
}
