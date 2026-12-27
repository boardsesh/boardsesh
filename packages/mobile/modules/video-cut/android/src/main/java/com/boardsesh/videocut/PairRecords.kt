package com.boardsesh.videocut

import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.records.Required

// The request of `composePair` as JS sends it. What the numbers mean is in ../src/pair.ts.
// A name that isn't the same there is refused here, and video-pair-android.test.ts compares them.

internal class PairRectRecord : Record {
    @Field @Required val left: Double = 0.0
    @Field @Required val top: Double = 0.0
    @Field @Required val width: Double = 1.0
    @Field @Required val height: Double = 1.0

    fun toRect() = PairRect(left, top, width, height)
}

internal class PairSegmentRecord : Record {
    @Field @Required val at: Double = 0.0
    @Field @Required val seconds: Double = 0.0
    @Field @Required val from: Double = 0.0
    @Field @Required val to: Double = 0.0

    fun toSegment() = PairSegment(at, seconds, from, to)
}

internal class PairKeyframeRecord : Record {
    @Field @Required val at: Double = 0.0
    @Field @Required val opacity: Double = 1.0
    @Field @Required val x: Double = 0.0
    @Field @Required val y: Double = 0.0
    @Field @Required val scale: Double = 1.0
    @Field @Required val turn: Double = 0.0

    fun toKeyframe() = PairKeyframe(at, opacity, x, y, scale, turn)
}

internal class PairSideRecord : Record {
    @Field @Required val sourceUri: String = ""
    @Field @Required val crop: PairRectRecord = PairRectRecord()
    @Field @Required val frame: PairRectRecord = PairRectRecord()
    @Field @Required val clip: PairRectRecord = PairRectRecord()
    @Field @Required val flipped: Boolean = false
    @Field @Required val segments: List<PairSegmentRecord> = emptyList()
    @Field val keyframes: List<PairKeyframeRecord>? = null

    fun toSide() = PairSide(
        sourceUri, crop.toRect(), frame.toRect(), clip.toRect(), flipped,
        segments.map(PairSegmentRecord::toSegment), keyframes.orEmpty().map(PairKeyframeRecord::toKeyframe),
    )
}

internal class PairRequestRecord : Record {
    @Field @Required val width: Int = 0
    @Field @Required val height: Int = 0
    @Field @Required val seconds: Double = 0.0
    @Field @Required val sides: List<PairSideRecord> = emptyList()
    @Field @Required val layers: List<LayerRecord> = emptyList()
    @Field val maxBytes: Long? = null

    fun toRequest() = PairRequest(
        width, height, seconds, sides.map(PairSideRecord::toSide), layers.map(LayerRecord::toLayer), maxBytes
    )
}
