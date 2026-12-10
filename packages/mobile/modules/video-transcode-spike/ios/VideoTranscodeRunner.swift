// Kept separate from Expo so the exact export implementation can be exercised
// by a small simulator harness as well as the app's development screen.
#if DEBUG
import AVFoundation
import Foundation

struct VideoTranscodeFailure: Error {
    let code: String
    let message: String
}

struct VideoTranscodeMetadata {
    let durationSeconds: Double
    let bytes: Int64
    let width: Int
    let height: Int
    let videoCodec: String
    let audioCodec: String?

    var dictionary: [String: Any] {
        [
            "durationSeconds": durationSeconds, "bytes": bytes,
            "width": width, "height": height, "videoCodec": videoCodec,
            "audioCodec": audioCodec as Any? ?? NSNull(),
        ]
    }
}

// Every mutable runner/job field is accessed exclusively on `queue`. Async
// metadata tasks only return immutable results to that queue before touching it.
final class VideoTranscodeRunner: @unchecked Sendable {
    private final class Job: @unchecked Sendable {
        let completion: (Result<[String: Any], VideoTranscodeFailure>) -> Void
        let startedAt = ProcessInfo.processInfo.systemUptime
        let thermalBefore = VideoTranscodeRunner.thermalState()
        var exportStartedAt: TimeInterval?
        var exportElapsedSeconds: TimeInterval = 0
        var exporter: AVAssetExportSession?
        var preparation: Task<Void, Never>?
        var outputURL: URL?
        var cancelled = false

        init(completion: @escaping (Result<[String: Any], VideoTranscodeFailure>) -> Void) {
            self.completion = completion
        }
    }

    private let queue = DispatchQueue(label: "com.boardsesh.video-transcode-spike")
    private var currentJob: Job?
    let outputDirectory: URL

    init(outputDirectory: URL? = nil) {
        self.outputDirectory = outputDirectory ?? FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("video-transcode-spike", isDirectory: true)
    }

    func transcode(
        sourceURI: String,
        preset: String,
        completion: @escaping (Result<[String: Any], VideoTranscodeFailure>) -> Void
    ) {
        queue.async {
            guard self.currentJob == nil else {
                completion(.failure(.init(code: "E_BUSY", message: "A video export is already running.")))
                return
            }
            guard let sourceURL = URL(string: sourceURI), sourceURL.isFileURL,
                  FileManager.default.isReadableFile(atPath: sourceURL.path),
                  !self.isWithinOutputDirectory(sourceURL) else {
                completion(.failure(.init(code: "E_SOURCE", message: "Choose a readable local source video outside the export cache.")))
                return
            }
            let nativePreset: String
            switch preset {
            case "720p": nativePreset = AVAssetExportPreset1280x720
            case "1080p": nativePreset = AVAssetExportPreset1920x1080
            default:
                completion(.failure(.init(code: "E_PRESET", message: "Choose the 720p or 1080p export preset.")))
                return
            }

            let job = Job(completion: completion)
            self.currentJob = job
            let asset = AVURLAsset(url: sourceURL)
            job.preparation = Task {
                do {
                    let source = try await Self.inspect(asset: asset, url: sourceURL)
                    guard source.durationSeconds <= 600 else {
                        throw VideoTranscodeFailure(code: "E_DURATION", message: "This spike accepts videos up to 10 minutes long.")
                    }
                    self.queue.async {
                        job.preparation = nil
                        if job.cancelled {
                            self.finish(job, result: .failure(Self.cancelledFailure))
                            return
                        }
                        self.beginExport(job, asset: asset, source: source, preset: preset, nativePreset: nativePreset)
                    }
                } catch {
                    self.queue.async {
                        job.preparation = nil
                        self.finish(job, result: .failure(job.cancelled ? Self.cancelledFailure : Self.failure(error, fallbackCode: "E_SOURCE")))
                    }
                }
            }
        }
    }

    func progress(completion: @escaping ([String: Any]) -> Void) {
        queue.async {
            guard let job = self.currentJob else {
                completion(["phase": "idle", "progress": 0])
                return
            }
            completion([
                "phase": job.cancelled ? "cancelling" : (job.exporter == nil ? "preparing" : "exporting"),
                "progress": Double(job.exporter?.progress ?? 0),
            ])
        }
    }

    func cancel(completion: @escaping () -> Void = {}) {
        queue.async {
            self.currentJob?.cancelled = true
            self.currentJob?.preparation?.cancel()
            self.currentJob?.exporter?.cancelExport()
            completion()
        }
    }

    func cleanupOutputs(completion: @escaping (VideoTranscodeFailure?) -> Void) {
        queue.async {
            guard self.currentJob == nil else {
                completion(.init(code: "E_BUSY", message: "Wait for the active export before clearing generated videos."))
                return
            }
            do {
                guard FileManager.default.fileExists(atPath: self.outputDirectory.path) else {
                    completion(nil)
                    return
                }
                for fileURL in try FileManager.default.contentsOfDirectory(at: self.outputDirectory, includingPropertiesForKeys: nil) {
                    // This directory is private to this spike, and only its UUID
                    // MP4 outputs are ours to remove. Source files are never here.
                    if fileURL.pathExtension == "mp4", UUID(uuidString: fileURL.deletingPathExtension().lastPathComponent) != nil {
                        try FileManager.default.removeItem(at: fileURL)
                    }
                }
                completion(nil)
            } catch {
                completion(Self.failure(error, fallbackCode: "E_CLEANUP"))
            }
        }
    }

    func validatedOutputURL(_ uri: String) -> URL? {
        guard let url = URL(string: uri), url.isFileURL,
              isWithinOutputDirectory(url), url.pathExtension == "mp4",
              UUID(uuidString: url.deletingPathExtension().lastPathComponent) != nil,
              FileManager.default.isReadableFile(atPath: url.path) else { return nil }
        return url
    }

    private func isWithinOutputDirectory(_ url: URL) -> Bool {
        url.resolvingSymlinksInPath().deletingLastPathComponent().standardizedFileURL ==
            outputDirectory.resolvingSymlinksInPath().standardizedFileURL
    }

    private func beginExport(
        _ job: Job,
        asset: AVURLAsset,
        source: VideoTranscodeMetadata,
        preset: String,
        nativePreset: String
    ) {
        guard let exporter = AVAssetExportSession(asset: asset, presetName: nativePreset),
              exporter.supportedFileTypes.contains(.mp4) else {
            finish(job, result: .failure(.init(code: "E_UNSUPPORTED", message: "AVFoundation cannot export this source as MP4 with that preset.")))
            return
        }
        do {
            try FileManager.default.createDirectory(at: outputDirectory, withIntermediateDirectories: true)
        } catch {
            finish(job, result: .failure(Self.failure(error, fallbackCode: "E_OUTPUT")))
            return
        }
        let outputURL = outputDirectory.appendingPathComponent("\(UUID().uuidString).mp4")
        job.outputURL = outputURL
        job.exporter = exporter
        exporter.outputURL = outputURL
        exporter.outputFileType = .mp4
        exporter.shouldOptimizeForNetworkUse = true
        exporter.metadata = []
        job.exportStartedAt = ProcessInfo.processInfo.systemUptime

        // The callback API keeps this spike compatible with iOS 16.4. These
        // presets produce H.264/AAC; AVFoundation chooses the actual bitrate.
        exporter.exportAsynchronously {
            self.queue.async {
                job.exportElapsedSeconds = ProcessInfo.processInfo.systemUptime - (job.exportStartedAt ?? job.startedAt)
                if job.cancelled || exporter.status == .cancelled {
                    self.finish(job, result: .failure(Self.cancelledFailure))
                } else if exporter.status == .completed {
                    self.inspectCompletedExport(job, source: source, preset: preset, outputURL: outputURL)
                } else {
                    let failure = exporter.error.map { Self.failure($0, fallbackCode: "E_EXPORT") }
                        ?? VideoTranscodeFailure(code: "E_EXPORT", message: "AVFoundation did not complete the export.")
                    self.finish(job, result: .failure(failure))
                }
            }
        }
    }

    private func inspectCompletedExport(_ job: Job, source: VideoTranscodeMetadata, preset: String, outputURL: URL) {
        job.preparation = Task {
            do {
                let output = try await Self.inspect(asset: AVURLAsset(url: outputURL), url: outputURL)
                guard output.videoCodec == "avc1", output.audioCodec == nil || output.audioCodec == "aac " else {
                    throw VideoTranscodeFailure(code: "E_CODEC", message: "The export did not produce the expected H.264/AAC codecs.")
                }
                self.queue.async {
                    job.preparation = nil
                    if job.cancelled {
                        self.finish(job, result: .failure(Self.cancelledFailure))
                        return
                    }
                    let operatingSystem = ProcessInfo.processInfo.operatingSystemVersion
                    self.finish(job, result: .success([
                        "preset": preset, "outputUri": outputURL.absoluteString,
                        "source": source.dictionary, "output": output.dictionary,
                        "elapsedSeconds": ProcessInfo.processInfo.systemUptime - job.startedAt,
                        "exportElapsedSeconds": job.exportElapsedSeconds,
                        "simulator": Self.isSimulator, "deviceModel": Self.deviceModel(),
                        "osVersion": "\(operatingSystem.majorVersion).\(operatingSystem.minorVersion).\(operatingSystem.patchVersion)",
                        "thermalStateBefore": job.thermalBefore, "thermalStateAfter": Self.thermalState(),
                    ]))
                }
            } catch {
                self.queue.async {
                    job.preparation = nil
                    self.finish(job, result: .failure(job.cancelled ? Self.cancelledFailure : Self.failure(error, fallbackCode: "E_OUTPUT")))
                }
            }
        }
    }

    private func finish(_ job: Job, result: Result<[String: Any], VideoTranscodeFailure>) {
        guard currentJob === job else { return }
        var finalResult = result
        if case .failure = result, let outputURL = job.outputURL, FileManager.default.fileExists(atPath: outputURL.path) {
            do {
                try FileManager.default.removeItem(at: outputURL)
            } catch {
                finalResult = .failure(.init(code: "E_CLEANUP", message: "Export failed and its partial output could not be removed. Clear generated videos before retrying."))
            }
        }
        currentJob = nil
        job.exporter = nil
        job.preparation = nil
        job.completion(finalResult)
    }

    private static func inspect(asset: AVURLAsset, url: URL) async throws -> VideoTranscodeMetadata {
        let duration = try await asset.load(.duration).seconds
        guard duration.isFinite, duration > 0 else {
            throw VideoTranscodeFailure(code: "E_DURATION", message: "The video must have a finite, positive duration.")
        }
        guard let videoTrack = try await asset.loadTracks(withMediaType: .video).first else {
            throw VideoTranscodeFailure(code: "E_VIDEO", message: "The selected file has no readable video track.")
        }
        let size = try await videoTrack.load(.naturalSize)
        let transform = try await videoTrack.load(.preferredTransform)
        let displayedBounds = CGRect(origin: .zero, size: size).applying(transform)
        let width = abs(displayedBounds.width).rounded()
        let height = abs(displayedBounds.height).rounded()
        guard width.isFinite, height.isFinite, width > 0, height > 0,
              width <= 65536, height <= 65536 else {
            throw VideoTranscodeFailure(code: "E_DIMENSIONS", message: "The source has unsupported video dimensions.")
        }
        let videoDescriptions = try await videoTrack.load(.formatDescriptions)
        let audioTrack = try await asset.loadTracks(withMediaType: .audio).first
        let audioDescriptions = try await audioTrack?.load(.formatDescriptions)
        let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
        guard let bytes = (attributes[.size] as? NSNumber)?.int64Value, bytes > 0 else {
            throw VideoTranscodeFailure(code: "E_BYTES", message: "The video file is empty or unreadable.")
        }
        return VideoTranscodeMetadata(
            durationSeconds: duration, bytes: bytes, width: Int(width), height: Int(height),
            videoCodec: videoDescriptions.first.map { fourCC(CMFormatDescriptionGetMediaSubType($0)) } ?? "unknown",
            audioCodec: audioDescriptions?.first.map { fourCC(CMFormatDescriptionGetMediaSubType($0)) }
        )
    }

    private static func fourCC(_ code: FourCharCode) -> String {
        let bytes = [UInt8((code >> 24) & 255), UInt8((code >> 16) & 255), UInt8((code >> 8) & 255), UInt8(code & 255)]
        return String(bytes: bytes, encoding: .ascii) ?? "unknown"
    }

    private static let cancelledFailure = VideoTranscodeFailure(code: "E_CANCELLED", message: "Video export cancelled.")

    private static func failure(_ error: Error, fallbackCode: String) -> VideoTranscodeFailure {
        if let knownFailure = error as? VideoTranscodeFailure { return knownFailure }
        // Native descriptions can contain a local filename or media metadata.
        // Keep diagnostic domain/code, never interpolate the description.
        let nativeError = error as NSError
        return .init(code: fallbackCode, message: "Video operation failed (\(nativeError.domain):\(nativeError.code)).")
    }

    private static func thermalState() -> String {
        switch ProcessInfo.processInfo.thermalState {
        case .nominal: return "nominal"
        case .fair: return "fair"
        case .serious: return "serious"
        case .critical: return "critical"
        @unknown default: return "unknown"
        }
    }

    private static var isSimulator: Bool {
        #if targetEnvironment(simulator)
        return true
        #else
        return false
        #endif
    }

    private static func deviceModel() -> String {
        #if targetEnvironment(simulator)
        return ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] ?? "simulator"
        #else
        var system = utsname()
        uname(&system)
        let capacity = MemoryLayout.size(ofValue: system.machine)
        return withUnsafePointer(to: &system.machine) {
            $0.withMemoryRebound(to: CChar.self, capacity: capacity) {
                String(cString: $0)
            }
        }
        #endif
    }
}
#endif
