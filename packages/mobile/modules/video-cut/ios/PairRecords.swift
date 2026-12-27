import ExpoModulesCore
import VideoIntakeModulePod

// The request of `composePair` as JS sends it. src/pair.ts says what everything means.

struct PairRectRecord: Record {
    @Field var left = 0.0
    @Field var top = 0.0
    @Field var width = 0.0
    @Field var height = 0.0

    var rect: CGRect { CGRect(x: left, y: top, width: width, height: height) }
}

struct PairSegmentRecord: Record {
    @Field var at = 0.0
    @Field var seconds = 0.0
    @Field var from = 0.0
    @Field var to = 0.0
}

struct PairKeyframeRecord: Record {
    @Field var at = 0.0
    @Field var opacity = 1.0
    @Field var x = 0.0
    @Field var y = 0.0
    @Field var scale = 1.0
    @Field var turn = 0.0
}

struct PairSideRecord: Record {
    @Field var sourceUri = ""
    @Field var crop = PairRectRecord()
    @Field var frame = PairRectRecord()
    @Field var clip = PairRectRecord()
    @Field var flipped = false
    @Field var segments: [PairSegmentRecord] = []
    @Field var keyframes: [PairKeyframeRecord]?

    var side: PairSide {
        PairSide(
            sourceUri: sourceUri, opened: OpenVideos.shared.asset(for: sourceUri), crop: crop.rect, frame: frame.rect,
            clip: clip.rect, flipped: flipped,
            segments: segments.map { PairSegment(at: $0.at, seconds: $0.seconds, from: $0.from, to: $0.to) },
            keyframes: (keyframes ?? []).map {
                PairKeyframe(at: $0.at, opacity: $0.opacity, x: $0.x, y: $0.y, scale: $0.scale, turn: $0.turn)
            }
        )
    }
}

struct PairRecord: Record {
    @Field var width = 0
    @Field var height = 0
    @Field var seconds = 0.0
    @Field var sides: [PairSideRecord] = []
    @Field var layers: [LayerRecord] = []
    @Field var maxBytes: Int?

    func request(sourceRoots: [URL], outputFolder: URL) -> PairRequest {
        PairRequest(
            size: CGSize(width: width, height: height), seconds: seconds, sides: sides.map(\.side),
            layers: layers.map(\.layer), maxBytes: maxBytes, sourceRoots: sourceRoots, outputFolder: outputFolder
        )
    }
}
