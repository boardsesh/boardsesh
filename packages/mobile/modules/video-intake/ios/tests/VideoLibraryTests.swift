import AVFoundation
import Foundation
import Photos

// What can be known without a photo library: real files and compositions, on a Mac. A phone does the rest.

private func check(_ holds: Bool, _ message: @autoclosure () -> String = "", line: Int = #line) {
    precondition(holds, "line \(line): \(message())")
}

private func code(_ body: () async throws -> Void) async -> LibraryFailure? {
    do { try await body() } catch { return error as? LibraryFailure }
    return nil
}

private func makeClip(in folder: URL, seconds: Int, keyInterval: Int = 1) async throws -> URL {
    let url = folder.appendingPathComponent("\(UUID().uuidString).mov")
    let writer = try AVAssetWriter(outputURL: url, fileType: .mov)
    let picture = AVAssetWriterInput(mediaType: .video, outputSettings: [
        AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 160, AVVideoHeightKey: 120,
        AVVideoCompressionPropertiesKey: [AVVideoMaxKeyFrameIntervalKey: keyInterval],
    ])
    let pixels = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: picture, sourcePixelBufferAttributes: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
        kCVPixelBufferWidthKey as String: 160, kCVPixelBufferHeightKey as String: 120,
    ])
    writer.add(picture)
    check(writer.startWriting(), "\(String(describing: writer.error))")
    writer.startSession(atSourceTime: .zero)
    for frame in 0..<(seconds * 30) {
        while !picture.isReadyForMoreMediaData { try await Task.sleep(nanoseconds: 1_000_000) }
        var buffer: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, pixels.pixelBufferPool!, &buffer)
        mark(buffer!, frame)
        check(pixels.append(buffer!, withPresentationTime: CMTime(value: Int64(frame), timescale: 30)))
    }
    picture.markAsFinished()
    writer.endSession(atSourceTime: CMTime(value: Int64(seconds), timescale: 1))
    await writer.finishWriting()
    check(writer.status == .completed, "\(String(describing: writer.error))")
    return url
}

// Eight bars identify the source frame even after compression. Equal lengths can hide a reordered edit.
private func mark(_ buffer: CVPixelBuffer, _ frame: Int) {
    CVPixelBufferLockBaseAddress(buffer, [])
    defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
    let base = CVPixelBufferGetBaseAddress(buffer)!
    for row in 0..<120 {
        let bytes = base.advanced(by: row * CVPixelBufferGetBytesPerRow(buffer))
        for bit in 0..<8 {
            memset(bytes.advanced(by: bit * 80), frame & (1 << bit) == 0 ? 0 : 255, 80)
        }
    }
}

private func frameNumbers(_ asset: AVAsset) async throws -> [Int] {
    let reader = try AVAssetReader(asset: asset)
    let track = try await asset.loadTracks(withMediaType: .video)[0]
    let frames = AVAssetReaderTrackOutput(track: track, outputSettings: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
    ])
    reader.add(frames)
    check(reader.startReading())
    var numbers = [Int]()
    while let sample = frames.copyNextSampleBuffer() {
        let buffer = CMSampleBufferGetImageBuffer(sample)!
        CVPixelBufferLockBaseAddress(buffer, .readOnly)
        defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
        let row = CVPixelBufferGetBaseAddress(buffer)!.advanced(by: 60 * CVPixelBufferGetBytesPerRow(buffer))
        var number = 0
        for bit in 0..<8 where row.load(fromByteOffset: bit * 80 + 40, as: UInt8.self) > 127 {
            number |= 1 << bit
        }
        numbers.append(number)
    }
    check(reader.status == .completed)
    return numbers
}

private func edited(
    _ clip: URL, _ pieces: [Range<Int>], stretch: Bool, trackIndex: Int = 0, rotation: CGAffineTransform = .identity
) async throws -> AVComposition {
    let asset = AVURLAsset(url: clip)
    let track = try await asset.loadTracks(withMediaType: .video)[trackIndex]
    let edit = AVMutableComposition()
    let video = edit.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
    video.preferredTransform = rotation
    let time = { (frame: Int) in CMTime(value: Int64(frame), timescale: 30) }
    try withExtendedLifetime(asset) {
        for piece in pieces {
            let range = CMTimeRange(start: time(piece.lowerBound), end: time(piece.upperBound))
            try video.insertTimeRange(range, of: track, at: edit.duration)
        }
    }
    if stretch {
        edit.scaleTimeRange(CMTimeRange(start: time(10), duration: time(20)), toDuration: time(80))
    }
    return edit
}

private func silence(_ url: URL) throws {
    let format = AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 1)!
    let audio = try AVAudioFile(forWriting: url, settings: format.settings)
    let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 144_000)!
    buffer.frameLength = buffer.frameCapacity
    buffer.floatChannelData![0].update(repeating: 0, count: Int(buffer.frameLength))
    try audio.write(from: buffer)
}

/// A single movie with either one picture and sound or two different pictures in parallel.
private func extraTrack(_ clip: URL, sound: Bool, in folder: URL, pictureSeconds: Int64 = 3) async throws -> URL {
    let other = folder.appendingPathComponent("\(UUID().uuidString).caf")
    if sound { try silence(other) }
    let primary = AVURLAsset(url: clip)
    let extra = sound ? AVURLAsset(url: other) : primary
    let tracks = [
        try await primary.loadTracks(withMediaType: .video)[0],
        try await extra.loadTracks(withMediaType: sound ? .audio : .video)[0]
    ]
    let movie = AVMutableComposition()
    let duration = CMTime(value: 3, timescale: 1)
    try withExtendedLifetime((primary, extra)) {
        for (index, track) in tracks.enumerated() {
            let start = index == 0 || sound ? CMTime.zero : duration
            let length = index == 0 ? CMTime(value: pictureSeconds, timescale: 1) : duration
            let part = CMTimeRange(start: start, duration: length)
            let lane = movie.addMutableTrack(withMediaType: track.mediaType, preferredTrackID: kCMPersistentTrackID_Invalid)!
            try lane.insertTimeRange(part, of: track, at: .zero)
        }
    }
    let file = folder.appendingPathComponent("\(UUID().uuidString).mov")
    let session = AVAssetExportSession(asset: movie, presetName: AVAssetExportPresetPassthrough)!
    session.outputURL = file
    session.outputFileType = .mov
    await session.export()
    check(session.status == .completed, "\(String(describing: session.error))")
    return file
}

/// Like the slow motion of Photos: normal at the ends, and the middle stretched.
private func slowMotion(of clip: URL, from start: Double, to end: Double) async throws -> AVComposition {
    let asset = AVURLAsset(url: clip)
    let track = try await asset.loadTracks(withMediaType: .video)[0]
    let whole = AVMutableComposition()
    let video = whole.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
    let time = { (seconds: Double) in CMTime(seconds: seconds, preferredTimescale: 600) }
    // A track is no use without its asset, and doesn't hold on to it.
    try withExtendedLifetime(asset) {
        try video.insertTimeRange(CMTimeRange(start: time(start), end: time(end)), of: track, at: .zero)
    }
    video.scaleTimeRange(CMTimeRange(start: time(1), duration: time(1)), toDuration: time(4))
    return whole
}

@main
enum VideoLibraryTests {
    private static let files = FileManager.default

    private static func links() {
        let id = "9F983DBA-EC35-42B8-8773-B597CF782EDD/L0/001"
        check(LibraryVideos.id(of: LibraryVideos.link(id)) == id)
        for other in ["", "ph://", id, "file:///a.mov", "content://media/1"] { check(LibraryVideos.id(of: other) == nil, other) }
        check([.notDetermined, .authorized, .limited, .restricted, .denied].map { LibraryAccess($0) }
            == [.unasked, .all, .limited, .blocked, .denied])
        check([LibraryAccess.unasked, .all, .limited, .denied, .blocked].map(\.canRead) == [false, true, true, false, false])
    }

    private static func failures() {
        let online = { false }
        check(LibraryFailure.classify(LibraryFailure.cloud) == .cloud)
        check(LibraryFailure.classify(URLError(.notConnectedToInternet), isOffline: online) == .offline)
        check(LibraryFailure.classify(CocoaError(.fileWriteOutOfSpace), isOffline: online) == .full)
        check(LibraryFailure.classify(IntakeFailure.lost, isOffline: online) == .unreadable)
        check(LibraryFailure.classify(nil, isOffline: { true }) == .offline)
        check(LibraryFailure.classify(CancellationError(), isOffline: { true }) == .cancelled)
        // No signal, and still not to blame.
        for refused in [PHPhotosError.accessRestricted, .accessUserDenied] {
            let error = NSError(domain: "Some", code: 1, userInfo: [
                NSUnderlyingErrorKey: NSError(domain: PHPhotosErrorDomain, code: refused.rawValue),
            ])
            check(LibraryFailure.classify(error, isOffline: { true }) == .access, "\(refused)")
        }
        let invalid = NSError(domain: PHPhotosErrorDomain, code: PHPhotosError.invalidResource.rawValue)
        check(LibraryFailure.classify(invalid, isOffline: LibraryFailure.noNetworkNeeded) == .unreadable)
    }

    private static func speed(_ scratch: URL) async throws {
        let clip = try await makeClip(in: scratch, seconds: 6)
        let copy = scratch.appendingPathComponent("copy.mov")
        let never = { () throws -> URL in preconditionFailure("made a copy") }

        let plain = try await RealSpeed.video(of: AVURLAsset(url: clip), makeFile: never)
        check(plain.asset.url == clip && !plain.isCopy)
        let unedited = try await OpenVideos.details(plain)
        check(unedited["slowMotionDurationMs"] == nil)

        // Stretched to 9 seconds, and we want the 6 that were filmed.
        let slow = try await slowMotion(of: clip, from: 0, to: 6)
        check(abs(slow.duration.seconds - 9) < 0.05, "\(slow.duration.seconds)")
        let real = try await RealSpeed.video(of: slow, makeFile: never)
        check(real.asset.url == clip && !real.isCopy)
        let borrowed = try await OpenVideos.details(real)
        check(borrowed["durationMs"] as? Int == 6000 && borrowed["slowMotionDurationMs"] as? Int == 9000)

        let trimmed = try await RealSpeed.video(of: slowMotion(of: clip, from: 1, to: 5)) { copy }
        let length = try await trimmed.asset.load(.duration).seconds
        check(trimmed.isCopy && trimmed.asset.url == copy && abs(length - 4) < 0.1, "\(length)")
        let cut = try await OpenVideos.details(trimmed)
        check(cut["durationMs"] as? Int == 4000 && cut["slowMotionDurationMs"] as? Int == 7000)
        // The 9-second edit can only explain a 6-second movie. A shorter file could be incomplete.
        let wrong = RealSpeed.Video(asset: trimmed.asset, isCopy: true, slowMotion: real.slowMotion)
        let mismatched = try await OpenVideos.details(wrong)
        check(mismatched["slowMotionDurationMs"] == nil)
        // Three seconds of sound can conceal a picture that stopped after two.
        let short = try await extraTrack(clip, sound: true, in: scratch, pictureSeconds: 2)
        let three = try await slowMotion(of: clip, from: 0, to: 3)
        let threeTracks = try await three.loadTracks(withMediaType: .video)
        let timing = RealSpeed.SlowMotion(threeTracks[0].segments, duration: three.duration)
        check(timing?.originalDurationMs(openedMs: 3000) == 6000)
        let longSound = RealSpeed.Video(asset: AVURLAsset(url: short), isCopy: true, slowMotion: timing)
        let soundDetails = try await OpenVideos.details(longSound)
        check(soundDetails["durationMs"] as? Int == 3000 && soundDetails["slowMotionDurationMs"] == nil)
        let gap = slow.mutableCopy() as! AVMutableComposition
        gap.insertEmptyTimeRange(CMTimeRange(start: .zero, duration: CMTime(value: 1, timescale: 1)))
        let track = try await gap.loadTracks(withMediaType: .video)[0]
        check(RealSpeed.SlowMotion(track.segments, duration: gap.duration) == nil)

        let two = AVMutableComposition()
        let video = two.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)!
        for source in [clip, try await makeClip(in: scratch, seconds: 1)] {
            let asset = AVURLAsset(url: source)
            let track = try await asset.loadTracks(withMediaType: .video)[0]
            try withExtendedLifetime(asset) {
                let second = CMTimeRange(start: .zero, duration: CMTime(value: 1, timescale: 1))
                try video.insertTimeRange(second, of: track, at: two.duration)
            }
        }
        let several = await code { _ = try await RealSpeed.video(of: two, makeFile: never) }
        check(several == .unreadable, "\(String(describing: several))")

        let stopped = scratch.appendingPathComponent("stopped.mov")
        let part = try await slowMotion(of: clip, from: 1, to: 5)
        let copying = Task { try await RealSpeed.video(of: part) { stopped } }
        copying.cancel()
        let end = await code { _ = try await copying.value }
        check(end == nil || end == .cancelled, "\(String(describing: end))")
        check(!files.fileExists(atPath: stopped.path), "left a copy that nobody waits for")
    }

    private static func edits(_ scratch: URL) async throws {
        let clip = try await makeClip(in: scratch, seconds: 6, keyInterval: 30)
        let selections = [
            [1..<180], [0..<179], [2..<178], [0..<60, 120..<180], [90..<180, 0..<90],
            [13..<76, 13..<76], [7..<63, 91..<173]
        ]
        for pieces in selections {
            let composition = try await edited(clip, pieces, stretch: true)
            let copy = scratch.appendingPathComponent("\(UUID().uuidString).mov")
            let video = try await RealSpeed.video(of: composition) { copy }
            let frames = try await frameNumbers(video.asset)
            let expected = pieces.flatMap { $0 }
            check(frames == expected, "edit \(pieces): \(frames.count) frames instead of \(expected.count)")
            let details = try await OpenVideos.details(video)
            let normalMs = Int((Double(expected.count) * 1000 / 30).rounded())
            check(details["slowMotionDurationMs"] as? Int == normalMs + 2000, "edit \(pieces)")
            check(video.isCopy && video.asset.url == copy)
        }
    }

    private static func fullLengthChanges(_ scratch: URL) async throws {
        let clip = try await makeClip(in: scratch, seconds: 6)
        let copy = { scratch.appendingPathComponent("\(UUID().uuidString).mov") }
        let sound = try await extraTrack(clip, sound: true, in: scratch)
        check(try await AVURLAsset(url: sound).loadTracks(withMediaType: .audio).count == 1)
        let silent = try await edited(sound, [0..<90], stretch: true)
        let muted = try await RealSpeed.video(of: silent, makeFile: copy)
        let keptSilent = try await muted.asset.loadTracks(withMediaType: .audio).isEmpty

        let movie = AVURLAsset(url: sound)
        let volumeEdit = AVMutableComposition()
        let range = CMTimeRange(start: .zero, duration: try await movie.load(.duration))
        try await volumeEdit.insertTimeRange(range, of: movie, at: .zero)
        let original = try await RealSpeed.video(of: volumeEdit, makeFile: copy)
        check(!original.isCopy, "copied an unchanged picture and soundtrack")
        let audio = try await volumeEdit.loadTracks(withMediaType: .audio)[0]
        audio.preferredVolume = 0
        let quiet = try await RealSpeed.video(of: volumeEdit, makeFile: copy)
        check(try await quiet.asset.loadTracks(withMediaType: .audio).isEmpty, "restored a muted track")
        check(try await volumeEdit.loadTracks(withMediaType: .audio).count == 1, "changed the input")

        let angle = CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: 120, ty: 0)
        let portrait = try await edited(clip, [0..<180], stretch: false, rotation: angle)
        let rotated = try await RealSpeed.video(of: portrait, makeFile: copy)
        let transform = try await rotated.asset.loadTracks(withMediaType: .video)[0].load(.preferredTransform)

        let pair = try await extraTrack(clip, sound: false, in: scratch)
        check(try await AVURLAsset(url: pair).loadTracks(withMediaType: .video).count == 2)
        let last = try await edited(pair, [0..<90], stretch: false, trackIndex: 1)
        let second = try await RealSpeed.video(of: last, makeFile: copy)
        let frames = try await frameNumbers(second.asset)
        check(keptSilent && transform == angle && frames == Array(90..<180),
              "muted \(keptSilent), portrait \(transform == angle), second view \(frames == Array(90..<180))")
    }

    /// Nothing here may reach a library, or make macOS ask for one.
    private static func withoutAccess(_ scratch: URL) async throws {
        guard !LibraryAccess.now.canRead else { return print("Skipped: this Mac lets the tests read its library") }
        let saves = LibrarySaves(support: scratch)
        let (old, new) = (UUID(), UUID())
        let clip = try await makeClip(in: scratch, seconds: 1)
        let save = await code { _ = try saves.save(key: UUID().uuidString, uri: clip.absoluteString, takenMs: 0) }
        let album = await code { _ = try saves.makeAlbum("Boardsesh") }
        let fill = await code { _ = try saves.fillAlbum("id", add: [], remove: []) }
        let open = await code { _ = try await OpenVideos.shared.open("one", owner: new, link: "ph://1", network: false) { _ in } }
        check([save, album, fill, open] == [.access, .access, .access, .access], "\([save, album, fill, open])")
        check(!files.fileExists(atPath: saves.journal.path), "a note without a save")
        check(LibraryVideos.look(["ph://1"]).first?["state"] as? String == "access")
        check(LibraryVideos.chosenInThePrompt().isEmpty && LibraryVideos.find(["1"]).isEmpty)
        let again = LibraryCopies.items(["1", "2"])
        check(again.compactMap { $0["index"] as? Int } == [0, 1])
        check(again.compactMap { $0["reason"] as? String } == ["access", "access"])
        let gone = await withCheckedContinuation { waiting in
            _ = LibraryCopies.source("1", files: IntakeFiles(caches: scratch)).load { waiting.resume(returning: $1) }
        }
        check(gone as? IntakeFailure == .lost)

        // A release that overtakes its opening still counts.
        OpenVideos.shared.release("two", owner: new)
        // The JS that was there before the reload goes away late, and has no say over the new one's.
        OpenVideos.shared.releaseAll(of: old)
        let late = await code { _ = try await OpenVideos.shared.open("two", owner: new, link: "ph://1", network: false) { _ in } }
        check(late == .cancelled, "\(String(describing: late))")
    }

    private static func notes(_ scratch: URL) throws {
        let saves = LibrarySaves(support: scratch)
        let key = UUID().uuidString
        try files.createDirectory(at: saves.journal, withIntermediateDirectories: true)
        let note = saves.journal.appendingPathComponent(key.lowercased())
        try Data("id".utf8).write(to: note)
        for bad in ["", "..", "../../x", "a/b"] {
            do {
                try saves.saved(key: bad)
                preconditionFailure("took \(bad)")
            } catch { check(error as? LibraryFailure == .unavailable) }
        }
        check(files.fileExists(atPath: note.path))
        try saves.saved(key: key)
        check(!files.fileExists(atPath: note.path))
        try saves.saved(key: key)
    }

    private static func ownFiles(_ scratch: URL) throws {
        let mine = scratch.appendingPathComponent("mine.mov")
        try Data([1]).write(to: mine)
        let away = scratch.appendingPathComponent("away.mov")
        try files.createSymbolicLink(at: away, withDestinationURL: URL(fileURLWithPath: "/bin/ls"))
        let home = scratch.resolvingSymlinksInPath()
        check(try LibrarySaves.ownFile(mine.absoluteString, home: home).lastPathComponent == "mine.mov")
        for bad in ["", "ph://1", "https://boardsesh.com/a.mov", "file:///bin/ls", away.absoluteString, scratch.absoluteString,
                    scratch.appendingPathComponent("none.mov").absoluteString] {
            let took = try? LibrarySaves.ownFile(bad, home: home)
            check(took == nil, "took \(bad)")
        }
    }

    static func main() async throws {
        let scratch = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try files.createDirectory(at: scratch, withIntermediateDirectories: true)
        defer { try? files.removeItem(at: scratch) }
        links()
        failures()
        try await speed(scratch)
        try await edits(scratch)
        try await fullLengthChanges(scratch)
        try await withoutAccess(scratch)
        try notes(scratch)
        try ownFiles(scratch)
        print("Video library links, failures, real speed, access, notes and files passed")
    }
}
