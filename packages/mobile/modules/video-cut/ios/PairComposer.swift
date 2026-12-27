import AVFoundation
import CoreImage

// No Expo import here: tests/PairComposerTests.swift runs this on macOS with generated clips.

/// Where a video is written before it is finished. A job clears its own folder, unless the app is killed first.
enum PairScratch {
    private static let prefix = "video-pair-"
    /// In the name of every folder of this launch, which tells them from what an earlier one left.
    private static let launch = prefix + UUID().uuidString

    static func folder(in parent: URL = FileManager.default.temporaryDirectory) -> URL {
        parent.appendingPathComponent("\(launch)-\(UUID().uuidString)", isDirectory: true)
    }

    /// Safe while a job runs: it leaves alone what this launch made.
    static func sweep(_ parent: URL = FileManager.default.temporaryDirectory) {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: parent.path)) ?? []
        for name in names where name.hasPrefix(prefix) && !name.hasPrefix(launch) {
            try? FileManager.default.removeItem(at: parent.appendingPathComponent(name))
        }
    }
}

/// Two videos drawn into one. `cancel` may arrive on any thread, before, during or after `run`.
///
/// Readers and a writer, and not an export session like a cut: with a reader a hold is simply not reading, while a
/// composition with many holds shows a wrong frame for a moment here and there.
final class PairJob: @unchecked Sendable {
    /// An encoder that takes nothing for this long has stopped.
    private static let patience: TimeInterval = 20
    private static let progressInterval: TimeInterval = 0.25

    private enum Stop { case cancelled, interrupted }

    private let lock = NSLock()
    private var stopped: Stop?
    /// Decoding, drawing and handing over. One frame after the other.
    private let work = DispatchQueue(label: "com.boardsesh.video-pair", qos: .userInitiated)

    private let longestEdge: Double

    init(longestEdge: Double = 1920) { self.longestEdge = longestEdge }

    /// Seen before the next frame.
    func cancel() { stop(.cancelled) }

    /// iOS takes the time away that it gave an app in the background.
    func interrupt() { stop(.interrupted) }

    private func stop(_ reason: Stop) {
        lock.lock()
        defer { lock.unlock() }
        stopped = stopped ?? reason
    }

    private func check() throws {
        lock.lock()
        defer { lock.unlock() }
        switch stopped {
        case .cancelled: throw VideoCutError.cancelled
        case .interrupted: throw VideoCutError.cut("The app was in the background for too long")
        case nil: break
        }
    }

    func run(_ request: PairRequest, onProgress: @escaping (Double) -> Void) async throws -> VideoCutResult {
        do {
            try check()
            try request.check()
            var readers: [PairReader] = []
            for side in request.sides {
                let source = try side.opened ?? AVURLAsset(url: VideoCutJob.localFile(side.sourceUri, inside: request.sourceRoots))
                readers.append(try await PairReader(source, from: side.segments[0].from, longestEdge: longestEdge))
                try check()
            }
            let painter = try PairPainter(request, readers: readers)
            let files = FileManager.default
            // A writer that is stopped leaves files of its own beside the one it was asked for.
            let scratch = PairScratch.folder()
            try files.createDirectory(at: scratch, withIntermediateDirectories: true)
            defer { try? files.removeItem(at: scratch) }
            let written = scratch.appendingPathComponent("\(UUID().uuidString).mp4")
            try await write(request, painter: painter, to: written, onProgress: onProgress)
            let result = try await VideoCutJob.describe(written)
            try check()
            try files.createDirectory(at: request.outputFolder, withIntermediateDirectories: true)
            let output = request.outputFolder.appendingPathComponent(written.lastPathComponent)
            try files.moveItem(at: written, to: output)
            return VideoCutResult(
                url: output, seconds: result.seconds, width: result.width, height: result.height, bytes: result.bytes
            )
        } catch {
            // What broke because it was stopped is not a failure of its own.
            try check()
            throw VideoCutError.from(error)
        }
    }

    private func write(
        _ request: PairRequest, painter: PairPainter, to output: URL, onProgress: @escaping (Double) -> Void
    ) async throws {
        let writer = try AVAssetWriter(outputURL: output, fileType: .mp4)
        writer.shouldOptimizeForNetworkUse = true
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: Int(request.size.width), AVVideoHeightKey: Int(request.size.height),
            AVVideoColorPropertiesKey: VideoCutJob.standardColour,
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: request.bitsPerSecond,
                AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
                AVVideoExpectedSourceFrameRateKey: PairRequest.frameRate,
            ],
        ])
        input.expectsMediaDataInRealTime = false
        let pixels = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
            kCVPixelBufferWidthKey as String: Int(request.size.width),
            kCVPixelBufferHeightKey as String: Int(request.size.height),
            kCVPixelBufferMetalCompatibilityKey as String: true,
        ])
        guard writer.canAdd(input) else { throw VideoCutError.cut("The phone cannot write this video") }
        writer.add(input)
        guard writer.startWriting() else { throw VideoCutError.from(writer.error) }
        writer.startSession(atSourceTime: .zero)
        do {
            try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, Error>) in
                work.async { [self] in
                    done.resume(with: Result {
                        try append(request, painter: painter, writer: writer, input: input, pixels: pixels, onProgress: onProgress)
                    })
                }
            }
        } catch {
            // Its error says more than ours about a frame that it would not take.
            let reason = writer.status == .failed ? writer.error ?? error : error
            writer.cancelWriting()
            throw reason
        }
        input.markAsFinished()
        writer.endSession(atSourceTime: CMTime(value: Int64(request.frameCount), timescale: PairRequest.frameRate))
        await writer.finishWriting()
        guard writer.status == .completed else { throw VideoCutError.from(writer.error) }
    }

    private func append(
        _ request: PairRequest, painter: PairPainter, writer: AVAssetWriter, input: AVAssetWriterInput,
        pixels: AVAssetWriterInputPixelBufferAdaptor, onProgress: (Double) -> Void
    ) throws {
        let now = { ProcessInfo.processInfo.systemUptime }
        var reported = -Double.infinity
        for frame in 0..<request.frameCount {
            try autoreleasepool {
                try check()
                let asked = now()
                // Not `requestMediaDataWhenReady`: that one never calls again after the writer has failed.
                while !input.isReadyForMoreMediaData {
                    guard writer.status == .writing else { throw VideoCutError.from(writer.error) }
                    guard now() - asked < Self.patience else { throw VideoCutError.cut("The encoder has stopped") }
                    try check()
                    Thread.sleep(forTimeInterval: 0.002)
                }
                var buffer: CVPixelBuffer?
                if let pool = pixels.pixelBufferPool { CVPixelBufferPoolCreatePixelBuffer(nil, pool, &buffer) }
                guard let buffer else { throw VideoCutError.cut("There is not enough memory for a frame") }
                try painter.paint(at: Double(frame) / Double(PairRequest.frameRate), into: buffer)
                guard pixels.append(buffer, withPresentationTime: CMTime(value: Int64(frame), timescale: PairRequest.frameRate))
                else { throw VideoCutError.from(writer.error) }
            }
            if now() - reported >= Self.progressInterval || frame == request.frameCount - 1 {
                reported = now()
                onProgress(Double(frame + 1) / Double(request.frameCount))
            }
        }
    }
}

/// Draws one frame of the finished video: black, both videos, the layers.
final class PairPainter {
    private let request: PairRequest
    private let readers: [PairReader]
    private let layers: LayerPainter
    private let context = LayerCompositor.makeContext()
    private let bounds: CGRect

    init(_ request: PairRequest, readers: [PairReader]) throws {
        self.request = request
        self.readers = readers
        bounds = CGRect(origin: .zero, size: request.size)
        layers = try LayerPainter(request.layers, frame: request.size, roots: request.sourceRoots)
    }

    /// Times never go back.
    func paint(at time: Double, into output: CVPixelBuffer) throws {
        var image = CIImage(color: .black).cropped(to: bounds)
        for (side, reader) in zip(request.sides, readers) {
            image = try picture(of: side, from: reader, at: time).composited(over: image)
        }
        if let above = try layers.picture(at: time) {
            image = CIImage(cvPixelBuffer: above, options: LayerCompositor.raw).composited(over: image)
        }
        // Core Image goes by the matrix to turn the frame into YCbCr, and the encoder converts nothing any more.
        for (key, value) in [
            (kCVImageBufferColorPrimariesKey, kCVImageBufferColorPrimaries_ITU_R_709_2),
            (kCVImageBufferTransferFunctionKey, kCVImageBufferTransferFunction_ITU_R_709_2),
            (kCVImageBufferYCbCrMatrixKey, kCVImageBufferYCbCrMatrix_ITU_R_709_2),
        ] { CVBufferSetAttachment(output, key, value, .shouldPropagate) }
        let target = CIRenderDestination(pixelBuffer: output)
        target.colorSpace = nil
        // Not `render(_:to:)`, which says nothing when iOS refuses the GPU to an app in the background.
        do {
            _ = try context.startTask(toRender: image, from: bounds, to: target, at: .zero).waitUntilCompleted()
        } catch {
            throw VideoCutError.from(error)
        }
    }

    private func picture(of side: PairSide, from reader: PairReader, at time: Double) throws -> CIImage {
        let source = try reader.picture(at: side.sourceTime(at: time))
        let place = side.place(at: time)
        let stored = CIImage(cvPixelBuffer: source, options: LayerCompositor.raw)
        let area = CGRect(
            x: reader.cleanArea.minX * stored.extent.width, y: reader.cleanArea.minY * stored.extent.height,
            width: reader.cleanArea.width * stored.extent.width, height: reader.cleanArea.height * stored.extent.height
        )
        // Core Image counts up from the bottom, everything in the plan down from the top.
        let toNatural = CGAffineTransform(translationX: -area.minX, y: -area.minY).concatenating(CGAffineTransform(
            a: reader.naturalSize.width / area.width, b: 0, c: 0, d: -reader.naturalSize.height / area.height,
            tx: 0, ty: reader.naturalSize.height
        ))
        let toCanvas = side.toCanvas(request.size, place: place).concatenating(upwards)
        let toPlace = toNatural
            .concatenating(side.toCrop(natural: reader.naturalSize, preferred: reader.preferredTransform))
            .concatenating(toCanvas)
        // Without edges of its own, or the outer pixels would blend with nothing. The shape of the frame cuts it out.
        let picture = stored.cropped(to: area).clampedToExtent().transformed(by: toPlace, highQualityDownsample: true)
        let frame = shape(toCanvas, pixels: CGSize(
            width: side.frame.width * bounds.width * place.scale, height: side.frame.height * bounds.height * place.scale
        ), opacity: place.opacity)
        let clip = CGRect(
            x: side.clip.minX * bounds.width, y: side.clip.minY * bounds.height,
            width: side.clip.width * bounds.width, height: side.clip.height * bounds.height
        )
        // Half a pixel stays half covered: only the extent of a cropped picture is whole pixels.
        return picture.cut(by: frame).cropped(to: clip.applying(upwards)).cropped(to: bounds)
    }

    private var upwards: CGAffineTransform { CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: 0, ty: bounds.height) }

    /// A white rect that `place` moves from 0...1 to the canvas. As large as it is drawn, so its edges
    /// are one pixel soft when they lie between two.
    private func shape(_ place: CGAffineTransform, pixels: CGSize, opacity: Double) -> CIImage {
        let size = CGSize(width: max(1, pixels.width.rounded()), height: max(1, pixels.height.rounded()))
        return CIImage(color: CIColor(red: 1, green: 1, blue: 1, alpha: opacity))
            .cropped(to: CGRect(origin: .zero, size: size))
            .transformed(by: CGAffineTransform(scaleX: 1 / size.width, y: 1 / size.height).concatenating(place))
    }
}

private extension CIImage {
    /// What `shape` covers of this picture, as strongly as it does.
    func cut(by shape: CIImage) -> CIImage {
        applyingFilter("CISourceInCompositing", parameters: [kCIInputBackgroundImageKey: shape])
    }
}
