import Foundation
import Vision

@main enum EndingScannerTests {
    private static func check(_ error: Error, expected: [String: Double]) async {
        let failed = Task<[String: Double], Error> { throw error }
        let result = await EndingScanner.result(for: failed)
        precondition(result == expected)
    }

    static func main() async {
        let unavailable = ["unavailable": 1.0]
        for code in [VNErrorCode.internalError, .invalidModel, .outOfMemory, .unsupportedRevision] {
            let error = NSError(domain: VNErrorDomain, code: code.rawValue,
                                userInfo: [NSLocalizedDescriptionKey: "Private provider details"])
            await check(error, expected: unavailable)
        }
        await check(CancellationError(), expected: unavailable)
        for code in [VNErrorCode.invalidImage, .invalidFormat] {
            await check(NSError(domain: VNErrorDomain, code: code.rawValue), expected: [:])
        }
        await check(PoseError.unreadableVideo, expected: [:])
        await check(AttemptFailure.permission, expected: [:])
        let hint = ["anchorMs": 4200.0, "rank": 0.8]
        for reading in [[:], hint] {
            let result = await EndingScanner.result(for: Task { reading })
            precondition(result == reading)
        }

        let scanner = EndingScanner()
        let earlier = scanner.reserve()
        let latest = scanner.reserve()
        precondition(scanner.start(earlier, owner: "", id: "") == nil)
        scanner.cancel(latest)
        precondition(scanner.start(latest, owner: "", id: "") == nil)
        print("Ending scanner response checks passed.")
    }
}
