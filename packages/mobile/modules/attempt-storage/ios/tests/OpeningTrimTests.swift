import AVFoundation

enum OpeningTrimTests {
    private static func frame(_ time: Double, people: Int = 0) -> PoseFrame {
        PoseFrame(t: time, people: people, left: nil, right: nil,
                  torso: people == 1 ? [0.5, 0.6, 1] : nil)
    }

    private static func picture(_ cells: [Int], level: UInt8 = 23, width: Int = 64) -> CVPixelBuffer {
        var buffer: CVPixelBuffer?
        let status = CVPixelBufferCreate(nil, width, 64, kCVPixelFormatType_32BGRA, nil, &buffer)
        precondition(status == kCVReturnSuccess)
        let image = buffer!
        precondition(CVPixelBufferLockBaseAddress(image, []) == kCVReturnSuccess)
        defer { CVPixelBufferUnlockBaseAddress(image, []) }
        let stride = CVPixelBufferGetBytesPerRow(image)
        let pixels = CVPixelBufferGetBaseAddress(image)!.assumingMemoryBound(to: UInt8.self)
        pixels.initialize(repeating: 0, count: 64 * stride)
        for cell in cells {
            let offset = (cell / 64) * stride + (cell % 64) * 4
            for channel in 0...2 { pixels[offset + channel] = level }
        }
        return image
    }

    private static func motionChecks() {
        let corner = [3900, 3901, 3902, 3964, 3965, 3966]
        let spread = (0..<25).map { 4 * ($0 % 16) + 256 * ($0 / 16) }
        for cells in [corner, spread] {
            var opening = OpeningMotion()
            opening.observe(picture([]), frame: frame(0))
            opening.observe(picture(cells, level: 22), frame: frame(0.5))
            opening.observe(picture(Array(cells.dropLast())), frame: frame(1))
            precondition(opening.firstChange == nil)
            opening.observe(picture(cells), frame: frame(1.5, people: 1))
            opening.observe(picture([]), frame: frame(2))
            precondition(opening.firstChange == 1.5)
        }
        for (image, pose) in [(picture([]), frame(0, people: 1)), (picture([]), frame(0.25)),
                              (picture([], width: 48), frame(0))] {
            var opening = OpeningMotion()
            opening.observe(image, frame: pose)
            opening.observe(picture([]), frame: frame(0.5))
            opening.observe(picture(corner), frame: frame(1))
            precondition(opening.firstChange == nil)
        }
    }

    static func run() throws {
        motionChecks()
        let ending = stride(from: 401.0, to: 420, by: 0.125).map { frame($0) }
        let lead = stride(from: 0.0, to: 401, by: 0.5).map { frame($0, people: $0 >= 125 ? 1 : 0) }
        func scan(_ motion: Double?, _ earlier: [PoseFrame]?, _ result: [String: Double] = [:]) throws -> [String: Double] {
            try AttemptTrim.suggest(result, ending: ending, duration: 420,
                detail: { _, _ in fatalError("No drop to verify") }, firstMotion: { motion }) { earlier }
        }
        let cut = try scan(123.0019, lead)
        precondition(cut == ["setupStartMs": 121001, "setupDurationMs": 420000])
        let weak = ["anchorMs": 410000.0, "rank": 0.24]
        let withReplay = try scan(125, lead, weak)
        precondition(withReplay == weak.merging(["setupStartMs": 123000, "setupDurationMs": 420000]) { _, _ in
            fatalError("Must not replace the replay")
        })
        for time: Double? in [nil, 0, 2.999, 122.99, 125.5, .nan, .infinity] {
            let withheld = try scan(time, lead, weak)
            precondition(withheld == weak)
        }
        var crowded = lead
        crowded[500] = frame(250, people: 2)
        var stray = lead
        stray[4] = frame(2, people: 1)
        let one = lead.map { $0.t > 125 ? frame($0.t) : $0 }
        for incomplete in [nil, [], crowded, stray, one, lead.filter { $0.t != 75 }] {
            let withheld = try scan(125, incomplete)
            precondition(withheld.isEmpty)
        }
    }
}
