package com.boardsesh.videocut

import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

// The request of `composePair` as JS sends it. What the numbers mean is in ../src/pair.ts.

internal class PairRectRecord : Record {
    @Field val left: Double = 0.0
    @Field val top: Double = 0.0
    @Field val width: Double = 1.0
    @Field val height: Double = 1.0

    fun toRect() = PairRect(left, top, width, height)
}

internal class PairSegmentRecord : Record {
    @Field val at: Double = 0.0
    @Field val seconds: Double = 0.0
    @Field val from: Double = 0.0
    @Field val to: Double = 0.0

    fun toSegment() = PairSegment(at, seconds, from, to)
}

internal class PairKeyframeRecord : Record {
    @Field val at: Double = 0.0
    @Field val opacity: Double = 1.0
    @Field val x: Double = 0.0
    @Field val y: Double = 0.0
    @Field val scale: Double = 1.0
    @Field val turn: Double = 0.0

    fun toKeyframe() = PairKeyframe(at, opacity, x, y, scale, turn)
}

internal class PairSideRecord : Record {
    @Field val sourceUri: String = ""
    @Field val crop: PairRectRecord = PairRectRecord()
    @Field val frame: PairRectRecord = PairRectRecord()
    @Field val clip: PairRectRecord = PairRectRecord()
    @Field val flipped: Boolean = false
    @Field val segments: List<PairSegmentRecord> = emptyList()
    @Field val keyframes: List<PairKeyframeRecord>? = null

    fun toSide() = PairSide(
        sourceUri, crop.toRect(), frame.toRect(), clip.toRect(), flipped,
        segments.map(PairSegmentRecord::toSegment), keyframes.orEmpty().map(PairKeyframeRecord::toKeyframe),
    )
}

internal class PairRequestRecord : Record {
    @Field val width: Int = 0
    @Field val height: Int = 0
    @Field val seconds: Double = 0.0
    @Field val sides: List<PairSideRecord> = emptyList()
    @Field val layers: List<LayerRecord> = emptyList()
    @Field val maxBytes: Long? = null

    fun toRequest() = PairRequest(
        width, height, seconds, sides.map(PairSideRecord::toSide), layers.map(LayerRecord::toLayer), maxBytes
    )
}
