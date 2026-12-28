import AVFoundation
import Foundation
import Vision

@main enum EndingScannerTests {
    private static func check(_ error: Error, expected: [String: Double]) async {
        let failed = Task<[String: Double], Error> { throw error }
        let result = await EndingScanner.result(for: failed)
        precondition(result == expected)
    }

    private static func reviewPasses() throws {
        func preview(_ score: Double?, _ time: Double? = 7) -> SendPreview {
            SendPreview(anchor: time, reason: "test", features: nil, score: score)
        }
        for first in [nil, preview(nil, nil), preview(nil), preview(0.49), preview(0.8)] {
            var calls = [Bool]()
            let result = try AttemptEnding.reviewPasses { reflected in
                calls.append(reflected)
                return first
            }
            precondition(calls == [false])
            if first == nil { precondition(result == ["reviewOnlyCrowded": 1]) }
            if first != nil && first?.anchor == nil { precondition(result.isEmpty) }
            precondition(result["rank"] == first?.score && result["mirrorSupport"] == nil)
            precondition(result["anchorMs"] == first?.anchor.map { $0 * 1000 })
        }
        for second in [preview(0.8, 7.25), preview(1, 6.75), preview(0.79),
                       preview(0.9, 7.251), preview(nil, nil), nil] {
            var calls = [Bool]()
            let result = try AttemptEnding.reviewPasses { reflected in
                calls.append(reflected)
                return reflected ? second : preview(0.5)
            }
            precondition(calls == [false, true])
            guard let second else {
                precondition(result == ["reviewOnlyCrowded": 1])
                continue
            }
            precondition(result["rank"] == 0.5 && result["anchorMs"] == 7000)
            let supported = second.anchor == 7.25 || second.anchor == 6.75
            precondition(result["mirrorSupport"] == (supported ? 1 : nil))
        }
        let interrupted = try AttemptEnding.reviewPasses { reflected in
            if reflected { throw NSError(domain: VNErrorDomain, code: VNErrorCode.outOfMemory.rawValue) }
            return preview(0.65)
        }
        precondition(interrupted == ["unavailable": 1, "rank": 0.65, "anchorMs": 7000])
        for failure: Error in [
            PoseError.unreadableVideo,
            NSError(domain: VNErrorDomain, code: VNErrorCode.invalidImage.rawValue),
            NSError(domain: VNErrorDomain, code: VNErrorCode.invalidFormat.rawValue)
        ] {
            for score in [0.32, 0.65] {
                let reading = try AttemptEnding.reviewPasses(matchReview: { _ in .recheck }) { reflected in
                    if reflected { throw failure }
                    return preview(score)
                }
                var manual = ["anchorMs": 7000, "rank": score]
                if score < 0.5 { manual["matchReview"] = 0 }
                precondition(reading == manual)
            }
        }
        do {
            _ = try AttemptEnding.reviewPasses { reflected in
                if reflected { throw CancellationError() }
                return preview(0.79)
            }
            fatalError("The retry must propagate cancellation")
        } catch is CancellationError {}
    }

    private static func orientations() throws {
        for (source, original, reflected) in [
            ([1, 0, 0, 1], CGImagePropertyOrientation.up, CGImagePropertyOrientation.upMirrored),
            ([-1, 0, 0, -1], .down, .downMirrored),
            ([0, 1, -1, 0], .right, .leftMirrored),
            ([0, -1, 1, 0], .left, .rightMirrored)
        ] {
            for reverse in [false, true] {
                let sign: CGFloat = reverse ? -1 : 1
                let matrix = CGAffineTransform(a: sign * CGFloat(source[0]), b: CGFloat(source[1]),
                                               c: sign * CGFloat(source[2]), d: CGFloat(source[3]), tx: 640, ty: 0)
                let normal = try displayOrientation(matrix)
                let flipped = try displayOrientation(matrix, reflected: true)
                precondition(normal == (reverse ? reflected : original))
                precondition(flipped == (reverse ? original : reflected))
            }
        }
    }

    private static func cooling() async throws {
        for heat: ProcessInfo.ThermalState in [.nominal, .fair, .serious, .critical] {
            let trim = try AttemptEnding.canSample(heat, optionalScan: true)
            precondition(trim == (heat == .nominal || heat == .fair))
            if heat != .critical {
                let finish = try AttemptEnding.canSample(heat, optionalScan: false)
                precondition(finish)
            }
        }
        for sawPair in [false, true] {
            let result = await EndingScanner.result(for: Task {
                _ = try AttemptEnding.canSample(.critical, optionalScan: false, sawPair: sawPair)
                fatalError("Critical heat must pause an unfinished ending")
            })
            var expected = ["unavailable": 1.0, "cooling": 1.0]
            if sawPair { expected["reviewOnlyInterrupted"] = 1 }
            precondition(result == expected)
        }
        let partial = try AttemptEnding.reviewPasses { reflected in
            if reflected { throw PoseError.cooling(sawPair: false) }
            return SendPreview(anchor: 7, reason: "test", features: nil, score: 0.65)
        }
        precondition(partial == ["unavailable": 1, "cooling": 1, "anchorMs": 7000, "rank": 0.65])
    }

    static func main() async throws {
        guard let memory = FinishMemory.read(), let current = memory["currentBytes"] else {
            fatalError("Expected the running test process to report its memory footprint")
        }
        precondition(current.isFinite && current > 0)
        if let lifetime = memory["lifetimePeakBytes"] {
            precondition(lifetime.isFinite && lifetime >= current)
        }
        try orientations()
        try await cooling()
        try reviewPasses()
        try WideFinishTests.run()
        try LateReachTests.run()
        try FramedFinishTests.run()
        AttemptFallTests.run()
        try AttemptTrimTests.run()
        HandReleaseTests.run()
        try AttemptTurnsTests.run()
        try ClimbActivityTests.run()
        try LongRecordingTests.run()
        try OpeningTrimTests.run()
        try IsolatedReplayTests.run()
        try await PoseComputeTests.run()
        let unavailable = ["unavailable": 1.0]
        for code in [VNErrorCode.internalError, .invalidModel, .outOfMemory, .unsupportedRevision] {
            let error = NSError(domain: VNErrorDomain, code: code.rawValue,
                                userInfo: [NSLocalizedDescriptionKey: "Private provider details"])
            await check(error, expected: unavailable)
        }
        await check(CancellationError(), expected: unavailable)
        let unreadable = ["unreadable": 1.0]
        for code in [VNErrorCode.invalidImage, .invalidFormat] {
            await check(NSError(domain: VNErrorDomain, code: code.rawValue), expected: unreadable)
        }
        await check(PoseError.interruptedAfterPair, expected: ["unavailable": 1, "reviewOnlyInterrupted": 1])
        await check(PoseError.unreadableVideo, expected: unreadable)
        await check(AttemptFailure.permission, expected: unreadable)
        await check(NSError(domain: AVFoundationErrorDomain, code: AVError.decoderNotFound.rawValue,
                            userInfo: [NSLocalizedDescriptionKey: "Private movie URL"]), expected: unreadable)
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
        precondition(scanner.start(latest, operation: { hint }) == nil)
        let opening = scanner.reserve()
        let reading = scanner.start(opening) {
            try await Task.sleep(nanoseconds: 1_000_000_000)
            return hint
        }
        precondition(scanner.start(opening, owner: "", id: "") == nil)
        scanner.cancel(opening)
        let cancelled = await EndingScanner.result(for: reading!)
        precondition(cancelled == unavailable)
        do {
            let remote = AVURLAsset(url: URL(string: "https://example.invalid/recording.mp4")!)
            _ = try await AttemptEnding.reviewOpened(remote)
            fatalError("Only local videos can be scanned")
        } catch AttemptFailure.permission {}
        print("Ending scanner response checks passed.")
    }
}
