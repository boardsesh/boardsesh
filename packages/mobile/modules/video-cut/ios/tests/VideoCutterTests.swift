import AVFoundation
import Foundation

// Compiled on macOS together with the production cutter, VideoLayersTests.swift and VideoZoomTests.swift.
// Every frame of the generated clip carries its own number as brightness, so a cut
// can be checked frame by frame and not just by its length.

private let frameRate: Int32 = 30
private let clipFrames = 120

func expect(_ condition: Bool, _ message: String, line: UInt = #line) {
    precondition(condition, "line \(line): \(message)")
}

func brightness(ofFrame frame: Int) -> UInt8 { UInt8(20 + frame) }

func scratchFolder(_ name: String) throws -> URL {
    let folder = FileManager.default.temporaryDirectory
        .appendingPathComponent("video-cut-tests-\(UUID().uuidString)")
        .appendingPathComponent(name)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    return folder
}

/// 4 seconds, landscape samples flagged as portrait, one keyframe, with a tone when asked.
/// A frame left out of `frames` keeps the one before it on screen, or delays the start of the picture.
/// `shown` is the part of the stored picture that players show, if not all of it. The rest is white.
/// `grainy` covers every frame in noise of its own, which is all an encoder has to write in a clip this plain.
func makeClip(
    in folder: URL, sound: Bool, frames: [Int] = Array(0..<clipFrames), colour: [String: String] = [:],
    shown: CGRect? = nil, grainy: Bool = false
) async throws -> URL {
    let url = folder.appendingPathComponent("\(sound ? "with sound" : "silent") \(UUID().uuidString).mp4")
    let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
    var settings: [String: Any] = [
        AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 320, AVVideoHeightKey: 240,
        AVVideoCompressionPropertiesKey: [AVVideoMaxKeyFrameIntervalKey: clipFrames],
    ]
    if !colour.isEmpty { settings[AVVideoColorPropertiesKey] = colour }
    if let shown {
        settings[AVVideoCleanApertureKey] = [
            AVVideoCleanApertureWidthKey: shown.width, AVVideoCleanApertureHeightKey: shown.height,
            AVVideoCleanApertureHorizontalOffsetKey: shown.midX - 160, AVVideoCleanApertureVerticalOffsetKey: shown.midY - 120,
        ]
    }
    let picture = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
    picture.transform = CGAffineTransform(rotationAngle: .pi / 2)
    let pixels = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: picture, sourcePixelBufferAttributes: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
        kCVPixelBufferWidthKey as String: 320, kCVPixelBufferHeightKey as String: 240,
    ])
    writer.add(picture)
    let tone = AVAssetWriterInput(mediaType: .audio, outputSettings: [
        AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48_000, AVNumberOfChannelsKey: 1,
    ])
    if sound { writer.add(tone) }
    // Otherwise each input waits for the other one to catch up, and this loop feeds them in turn.
    picture.expectsMediaDataInRealTime = true
    tone.expectsMediaDataInRealTime = true
    expect(writer.startWriting(), "writer did not start: \(String(describing: writer.error))")
    writer.startSession(atSourceTime: .zero)
    for frame in 0..<clipFrames {
        if sound, frame % 30 == 0 {
            while !tone.isReadyForMoreMediaData { try await wait(for: writer) }
            expect(tone.append(try oneSecondTone(from: frame / 30)), "append sound")
        }
        guard frames.contains(frame) else { continue }
        while !picture.isReadyForMoreMediaData { try await wait(for: writer) }
        var buffer: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, pixels.pixelBufferPool!, &buffer)
        fill(buffer!, brightness: brightness(ofFrame: frame), in: shown ?? CGRect(x: 0, y: 0, width: 320, height: 240))
        if grainy { addGrain(to: buffer!, seed: UInt32(frame)) }
        expect(pixels.append(buffer!, withPresentationTime: CMTime(value: Int64(frame), timescale: frameRate)), "append")
    }
    picture.markAsFinished()
    if sound { tone.markAsFinished() }
    writer.endSession(atSourceTime: CMTime(value: Int64(clipFrames), timescale: frameRate))
    await writer.finishWriting()
    expect(writer.status == .completed, "clip was not written: \(String(describing: writer.error))")
    return url
}

/// A writer that failed is never ready again.
private func wait(for writer: AVAssetWriter) async throws {
    expect(writer.status == .writing, "the clip stopped: \(String(describing: writer.error))")
    try await Task.sleep(nanoseconds: 1_000_000)
}

private func fill(_ buffer: CVPixelBuffer, brightness: UInt8, in shown: CGRect) {
    CVPixelBufferLockBaseAddress(buffer, [])
    for (plane, byte) in [(0, UInt8(235)), (1, UInt8(128))] {
        let bytes = CVPixelBufferGetBytesPerRowOfPlane(buffer, plane) * CVPixelBufferGetHeightOfPlane(buffer, plane)
        memset(CVPixelBufferGetBaseAddressOfPlane(buffer, plane)!, Int32(byte), bytes)
    }
    let light = CVPixelBufferGetBaseAddressOfPlane(buffer, 0)!
    for row in Int(shown.minY)..<Int(shown.maxY) {
        memset(light + row * CVPixelBufferGetBytesPerRowOfPlane(buffer, 0) + Int(shown.minX), Int32(brightness), Int(shown.width))
    }
    CVPixelBufferUnlockBaseAddress(buffer, [])
}

private func addGrain(to buffer: CVPixelBuffer, seed: UInt32) {
    CVPixelBufferLockBaseAddress(buffer, [])
    defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
    let light = CVPixelBufferGetBaseAddressOfPlane(buffer, 0)!.assumingMemoryBound(to: UInt8.self)
    var state = seed &* 7919 &+ 1
    for index in 0..<CVPixelBufferGetBytesPerRowOfPlane(buffer, 0) * CVPixelBufferGetHeightOfPlane(buffer, 0) {
        state = state &* 1_664_525 &+ 1_013_904_223
        light[index] = light[index] &+ UInt8(state >> 27)
    }
}

private func oneSecondTone(from second: Int) throws -> CMSampleBuffer {
    let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 48_000, channels: 1, interleaved: true)!
    let samples: [Int16] = (0..<48_000).map { Int16(8_000 * sin(Double($0) * 2 * .pi * 440 / 48_000)) }
    var block: CMBlockBuffer?
    CMBlockBufferCreateWithMemoryBlock(
        allocator: nil, memoryBlock: nil, blockLength: samples.count * 2, blockAllocator: nil,
        customBlockSource: nil, offsetToData: 0, dataLength: samples.count * 2, flags: 0, blockBufferOut: &block)
    CMBlockBufferReplaceDataBytes(with: samples, blockBuffer: block!, offsetIntoDestination: 0, dataLength: samples.count * 2)
    var sample: CMSampleBuffer?
    CMAudioSampleBufferCreateReadyWithPacketDescriptions(
        allocator: nil, dataBuffer: block!, formatDescription: format.formatDescription, sampleCount: samples.count,
        presentationTimeStamp: CMTime(value: Int64(second), timescale: 1), packetDescriptions: nil, sampleBufferOut: &sample)
    return sample!
}

/// The brightness of every frame stored in the file, read past any edit list.
private func storedFrames(_ url: URL) async throws -> [UInt8] {
    let asset = AVURLAsset(url: url)
    let track = try await asset.loadTracks(withMediaType: .video)[0]
    let reader = try AVAssetReader(asset: asset)
    let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
    ])
    reader.add(output)
    reader.startReading()
    var found: [UInt8] = []
    while let sample = output.copyNextSampleBuffer() {
        guard let image = CMSampleBufferGetImageBuffer(sample) else { continue }
        CVPixelBufferLockBaseAddress(image, .readOnly)
        let row = CVPixelBufferGetBytesPerRowOfPlane(image, 0) * (CVPixelBufferGetHeightOfPlane(image, 0) / 2)
        let middle = CVPixelBufferGetBaseAddressOfPlane(image, 0)!.advanced(by: row + CVPixelBufferGetWidthOfPlane(image, 0) / 2)
        found.append(middle.load(as: UInt8.self))
        CVPixelBufferUnlockBaseAddress(image, .readOnly)
    }
    return found
}

private func soundTracks(_ url: URL) async throws -> Int {
    try await AVURLAsset(url: url).loadTracks(withMediaType: .audio).count
}

/// What the app asks for. The clips here are far smaller, so it must not change a thing about them.
let roomyLimit = 45_000_000

func code(_ body: () async throws -> Void) async -> String {
    do {
        try await body()
        return "none"
    } catch {
        return (error as? VideoCutError)?.code ?? "\(error)"
    }
}

private func testRange() async throws {
    for (start, end) in [(2.0, 2.0), (3, 2), (.nan, 2), (1, .nan), (1, .infinity), (-0.1, 2), (4, 4.05), (1, 4.2)] {
        let got = await code { _ = try VideoCutEdit.range(start: start, end: end, clipSeconds: 4) }
        expect(got == "ERR_RANGE", "\(start) to \(end) gave \(got)")
    }
    let rounded = try VideoCutEdit.range(start: 1, end: 4.05, clipSeconds: 4)
    expect(rounded.end.seconds == 4, "a rounded clip length means the end of the clip")
}

private func testSize() {
    for (from, to) in [
        (CGSize(width: 3840, height: 2160), CGSize(width: 1920, height: 1080)),
        (CGSize(width: 2160, height: 3840), CGSize(width: 1080, height: 1920)),
        (CGSize(width: 1080, height: 1440), CGSize(width: 1080, height: 1440)),
        (CGSize(width: 1080, height: 2400), CGSize(width: 864, height: 1920)),
        (CGSize(width: 641, height: 479), CGSize(width: 640, height: 478)),
    ] {
        expect(VideoCutEdit.renderSize(for: from) == to, "\(from) became \(VideoCutEdit.renderSize(for: from))")
    }
}

private func testSourceFolder() async throws {
    let inside = try scratchFolder("inside")
    let outside = inside.deletingLastPathComponent().appendingPathComponent("inside-not")
    try FileManager.default.createDirectory(at: outside, withIntermediateDirectories: true)
    let mine = inside.appendingPathComponent("my clip #1.mp4")
    let other = outside.appendingPathComponent("other.mp4")
    try Data([1]).write(to: mine)
    try Data([1]).write(to: other)
    let link = inside.appendingPathComponent("link.mp4")
    try FileManager.default.createSymbolicLink(at: link, withDestinationURL: other)
    let linkedFolder = inside.appendingPathComponent("linked")
    try FileManager.default.createSymbolicLink(at: linkedFolder, withDestinationURL: outside)

    _ = try VideoCutJob.localFile(mine.absoluteString, inside: [inside])
    let refused = [
        other.absoluteString, link.absoluteString, linkedFolder.appendingPathComponent("other.mp4").absoluteString,
        inside.appendingPathComponent("../inside-not/other.mp4").absoluteString,
        inside.appendingPathComponent("missing.mp4").absoluteString, inside.absoluteString, "https://example.com/a.mp4", "",
    ]
    for uri in refused {
        let got = await code { _ = try VideoCutJob.localFile(uri, inside: [inside]) }
        expect(got == "ERR_SOURCE", "\(uri) gave \(got)")
    }
    try FileManager.default.removeItem(at: inside.deletingLastPathComponent())
}

private func testErrors() {
    let full = NSError(domain: NSPOSIXErrorDomain, code: Int(ENOSPC))
    let nested = NSError(domain: AVFoundationErrorDomain, code: -11800, userInfo: [NSUnderlyingErrorKey: full])
    expect(VideoCutError.from(nested).code == "ERR_NO_SPACE", "a nested full disk")
    expect(VideoCutError.from(NSError(domain: AVFoundationErrorDomain, code: -11800)).code == "ERR_CUT", "a plain failure")
    expect(VideoCutError.from(nil).code == "ERR_CUT", "no error at all")
    let plain = NSError(domain: NSCocoaErrorDomain, code: NSFileWriteNoPermissionError)
    let named = NSError(domain: NSCocoaErrorDomain, code: NSFileReadNoPermissionError, userInfo: [NSFilePathErrorKey: "/a/IMG_1234.MOV"])
    let reason = "\(VideoCutError.from(named))"
    expect(!reason.contains("IMG_1234") && reason.contains("257"), "a reason with the name of a file: \(reason)")
    for (failure, want) in [(plain, "ERR_SNAPSHOT"), (nested, "ERR_NO_SPACE"), (VideoCutError.source(""), "ERR_SOURCE")]
        as [(Error, String)] {
        let got = VideoCutError.from(failure, else: VideoCutError.snapshot).code
        expect(got == want, "\(failure) gave \(got)")
    }
}

private func testCut() async throws {
    let folder = try scratchFolder("clips")
    let output = folder.appendingPathComponent("video-cut")
    func request(_ source: URL, _ start: Double, _ end: Double, muted: Bool = false) -> VideoCutRequest {
        VideoCutRequest(sourceUri: source.absoluteString, start: start, end: end, muted: muted,
                        sourceRoots: [folder], outputFolder: output, maxBytes: roomyLimit)
    }
    let clip = try await makeClip(in: folder, sound: true)

    // From the middle of frame 37 up to the start of frame 75.
    let cut = try await VideoCutJob().run(request(clip, 1.25, 2.5)) { _ in }
    expect(abs(cut.seconds - 1.25) < 0.01, "length was \(cut.seconds)")
    expect(cut.width == 240 && cut.height == 320, "portrait became \(cut.width) x \(cut.height)")
    expect(cut.bytes > 0 && cut.url.deletingLastPathComponent().path == output.path, "wrote \(cut)")
    let frames = try await storedFrames(cut.url)
    expect(frames.count == 38, "a copied clip keeps hidden frames, this one has \(frames.count)")
    expect(abs(Int(frames[0]) - Int(brightness(ofFrame: 37))) <= 1, "first frame \(frames[0])")
    expect(abs(Int(frames[37]) - Int(brightness(ofFrame: 74))) <= 1, "last frame \(frames[37])")
    let heard = try await soundTracks(cut.url)
    expect(heard == 1, "sound was lost")

    let muted = try await VideoCutJob().run(request(clip, 0, 1, muted: true)) { _ in }
    let mutedSound = try await soundTracks(muted.url)
    expect(mutedSound == 0, "the muted cut has sound")
    let silent = try await VideoCutJob().run(request(try await makeClip(in: folder, sound: false), 0, 1)) { _ in }
    expect(abs(silent.seconds - 1) < 0.01, "a clip without sound was \(silent.seconds)")

    let kept = try FileManager.default.contentsOfDirectory(atPath: output.path).count
    let early = VideoCutJob()
    early.cancel()
    let cancelledEarly = await code { _ = try await early.run(request(clip, 0, 4)) { _ in } }
    expect(cancelledEarly == "ERR_CANCELLED", "cancel before the start gave \(cancelledEarly)")
    let outOfRange = await code { _ = try await VideoCutJob().run(request(clip, 1, 9)) { _ in } }
    expect(outOfRange == "ERR_RANGE", "past the clip gave \(outOfRange)")
    let left = try FileManager.default.contentsOfDirectory(atPath: output.path).count
    expect(left == kept, "a failed cut left a file behind")
    try FileManager.default.removeItem(at: folder.deletingLastPathComponent())
}

/// Frames that do not simply follow each other 30 times a second from the start of the file.
private func testUnevenPicture() async throws {
    let folder = try scratchFolder("uneven")
    func cut(_ source: URL, _ start: Double, _ end: Double) async throws -> VideoCutResult {
        let request = VideoCutRequest(sourceUri: source.absoluteString, start: start, end: end, muted: false,
                                      sourceRoots: [folder], outputFolder: folder.appendingPathComponent("video-cut"),
                                      maxBytes: roomyLimit)
        return try await VideoCutJob().run(request) { _ in }
    }
    func pictureSeconds(_ url: URL) async throws -> Double {
        try await AVURLAsset(url: url).loadTracks(withMediaType: .video)[0].load(.timeRange).duration.seconds
    }

    // Frame 29 stays up from about 1 s until frame 90 replaces it at 3 s.
    for sound in [true, false] {
        let still = try await makeClip(in: folder, sound: sound, frames: Array(0..<30) + Array(90..<clipFrames))
        for (start, end) in [(0.5, 2.5), (1.5, 2.55), (0.5, 3)] {
            let result = try await cut(still, start, end)
            let length = end - start
            expect(abs(result.seconds - length) < 0.005, "\(start) to \(end) of a still was \(result.seconds)")
            let picture = try await pictureSeconds(result.url)
            expect(abs(picture - length) < 0.005, "\(start) to \(end) of a still has \(picture) of picture")
            let frames = try await storedFrames(result.url)
            expect(frames.count == Int((length * 30 - 0.01).rounded(.up)), "a still was written as \(frames.count) frames")
            expect(abs(Int(frames.last!) - Int(brightness(ofFrame: 29))) <= 1, "the still became \(frames.last!)")
        }
    }

    // The picture starts at 0.5 s, the sound at 0.
    let late = try await makeClip(in: folder, sound: true, frames: Array(15..<clipFrames))
    let result = try await cut(late, 0, 2)
    expect(abs(result.seconds - 1.5) < 0.005, "a late picture gave \(result.seconds)")
    let frames = try await storedFrames(result.url)
    expect(abs(Int(frames[0]) - Int(brightness(ofFrame: 15))) <= 1, "a late picture opens on \(frames[0])")
    let beforePicture = await code { _ = try await cut(late, 0, 0.4) }
    expect(beforePicture == "ERR_RANGE", "a range before the picture gave \(beforePicture)")
    try FileManager.default.removeItem(at: folder.deletingLastPathComponent())
}

/// A limit takes detail away and never the end of a climb. One with room to spare changes nothing.
private func testLimit() async throws {
    let folder = try scratchFolder("limit")
    let clip = try await makeClip(in: folder, sound: true, grainy: true)
    func cut(_ maxBytes: Int?) async throws -> VideoCutResult {
        let request = VideoCutRequest(
            sourceUri: clip.absoluteString, start: 0, end: 4, muted: false, sourceRoots: [folder],
            outputFolder: folder.appendingPathComponent("video-cut"), maxBytes: maxBytes
        )
        return try await VideoCutJob().run(request) { _ in }
    }
    let free = try await cut(nil)
    for (limit, most) in [(free.bytes * 4, free.bytes * 21 / 20), (free.bytes / 3, free.bytes * 3 / 4)] {
        let result = try await cut(limit)
        expect(result.bytes <= most, "at most \(limit) bytes gave \(result.bytes), and \(free.bytes) without a limit")
        expect(abs(result.seconds - 4) < 0.01, "at most \(limit) bytes gave \(result.seconds) seconds")
        expect(result.width == 240 && result.height == 320, "a limit made it \(result.width) x \(result.height)")
        let frames = try await storedFrames(result.url).count
        expect(frames == clipFrames, "at most \(limit) bytes gave \(frames) frames")
        let heard = try await soundTracks(result.url)
        expect(heard == 1, "at most \(limit) bytes gave \(heard) sound tracks")
    }
    try FileManager.default.removeItem(at: folder.deletingLastPathComponent())
}

/// A copy is as long as its sound. That must not hide a picture that ends before the climb does.
private func testWhole() async throws {
    let folder = try scratchFolder("whole")
    let clip = AVURLAsset(url: try await makeClip(in: folder, sound: true))
    for (seconds, whole) in [(4.0, true), (3.95, true), (3.8, false), (2, false)] {
        let copy = AVMutableComposition()
        for (kind, length) in [(AVMediaType.video, seconds), (.audio, 4)] {
            let track = copy.addMutableTrack(withMediaType: kind, preferredTrackID: kCMPersistentTrackID_Invalid)!
            let stretch = CMTimeRange(start: .zero, duration: CMTime(seconds: length, preferredTimescale: 600))
            try track.insertTimeRange(stretch, of: try await clip.loadTracks(withMediaType: kind)[0], at: .zero)
        }
        expect(copy.duration.seconds == 4, "the copy is \(copy.duration.seconds) seconds long")
        let got = try await VideoCutJob.isWhole(copy, asked: 4)
        expect(got == whole, "\(seconds) of 4 seconds of picture counted as \(got ? "whole" : "cut short")")
    }
    try FileManager.default.removeItem(at: folder.deletingLastPathComponent())
}

/// Names a test when it starts. One that never ends says so, shows what every thread waits for, and fails:
/// all of them together take half a minute. On a thread of its own, because a stuck test can hold up any queue.
private func run(_ name: String, limit seconds: Int = 180, _ test: () async throws -> Void) async throws {
    // With names as arguments only those run.
    guard CommandLine.arguments.count == 1 || CommandLine.arguments.contains(name) else { return }
    note("\(name) started")
    let done = DispatchSemaphore(value: 0)
    Thread.detachNewThread {
        guard done.wait(timeout: .now() + .seconds(seconds)) == .timedOut else { return }
        note("\(name) is still running after \(seconds) seconds")
        let threads = Process()
        threads.executableURL = URL(fileURLWithPath: "/usr/bin/sample")
        threads.arguments = ["\(ProcessInfo.processInfo.processIdentifier)", "2", "-file", "/dev/stderr"]
        if (try? threads.run()) != nil { threads.waitUntilExit() }
        note("\(name) FAILED: it never ended")
        exit(1)
    }
    try await test()
    done.signal()
}

/// Straight out, so that it is in the log of a run that gets cancelled too.
private func note(_ line: String) { FileHandle.standardError.write(Data("\(line)\n".utf8)) }

@main
private struct VideoCutterTests {
    static func main() async throws {
        try await run("testRange", testRange)
        try await run("testSize", testSize)
        try await run("testSourceFolder", testSourceFolder)
        try await run("testErrors", testErrors)
        try await run("testCut", testCut)
        try await run("testUnevenPicture", testUnevenPicture)
        try await run("testLimit", testLimit)
        try await run("testWhole", testWhole)
        try await run("testLayers", testLayers)
        try await run("testZoomPlacement", testZoomPlacement)
        try await run("testZoom", testZoom)
        try await run("testOpening", testOpening)
        try await run("testCancel", testCancel)
        try await run("testPairPlan", testPairPlan)
        try await run("testPairTimes", testPairTimes)
        try await run("testPairStarts", testPairStarts)
        try await run("testPairPlaces", testPairPlaces)
        try await run("testPairColours", testPairColours)
        try await run("testPairFile", testPairFile)
        try await run("testPairStops", testPairStops)
        print("VideoCutterTests passed")
    }
}
