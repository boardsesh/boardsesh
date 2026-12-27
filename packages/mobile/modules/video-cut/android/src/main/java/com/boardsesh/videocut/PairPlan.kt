package com.boardsesh.videocut

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.roundToLong
import kotlin.math.sin

// The sums of a comparison's export, without any Android media API, so plain JVM tests cover them. What every number
// means is in ../src/pair.ts, and why in docs/product/compare-export-native.md.

internal const val PAIR_FRAMES_PER_SECOND = 30

/** Shares of a width and a height from the top left. */
internal data class PairRect(val left: Double, val top: Double, val width: Double, val height: Double)

/** `at` and `seconds` are on the clock of the finished video, `from` and `to` on that of the source. */
internal data class PairSegment(val at: Double, val seconds: Double, val from: Double, val to: Double)

/** `turn` is clockwise, in degrees. */
internal data class PairKeyframe(
    val at: Double, val opacity: Double, val x: Double, val y: Double, val scale: Double, val turn: Double
)

internal data class PairSide(
    val sourceUri: String,
    val crop: PairRect,
    val frame: PairRect,
    val clip: PairRect,
    val flipped: Boolean,
    val segments: List<PairSegment>,
    val keyframes: List<PairKeyframe>,
) {
    /** The part of the source that shows at a moment. A segment starts on its own first moment, the last one never ends. */
    fun sourceSecondsAt(time: Double): Double {
        val segment = segments.lastOrNull { it.at <= time + SAME_MOMENT } ?: segments.first()
        return min(segment.to, segment.from + max(0.0, time - segment.at))
    }

    /** The newest frame that may show at a moment, which is what a paused player shows. */
    fun latestFrameUs(time: Double): Long = (sourceSecondsAt(time) * MICROS).roundToLong() + FRAME_SLACK_US

    /** Straight lines between keyframes, and still before the first and after the last. */
    fun placeAt(time: Double): PairKeyframe {
        val before = keyframes.indexOfLast { it.at <= time + SAME_MOMENT }
        val from = keyframes.getOrNull(before) ?: return keyframes.firstOrNull() ?: IN_PLACE
        val to = keyframes.getOrNull(before + 1) ?: return from
        val share = ((time - from.at) / (to.at - from.at)).coerceIn(0.0, 1.0)
        fun between(value: (PairKeyframe) -> Double) = value(from) + (value(to) - value(from)) * share
        return PairKeyframe(
            time, between { it.opacity }, between { it.x }, between { it.y }, between { it.scale }, between { it.turn }
        )
    }

    fun smallestScale(): Double = keyframes.minOfOrNull { it.scale } ?: 1.0
}

internal data class PairRequest(
    val width: Int, val height: Int, val seconds: Double, val sides: List<PairSide>, val layers: List<VideoLayer>,
    val maxBytes: Long?,
) {
    val frames get() = max(1, (seconds * PAIR_FRAMES_PER_SECOND).roundToInt())

    /** JS has checked all of it with better words. This keeps a wrong request from running off or crashing. */
    fun check() {
        VideoFrame(width, height, fills = false, focusX = 0.5, focusY = 0.5).check()
        if (!(seconds > 0 && seconds <= MOST_SECONDS + 0.002)) throw rangeError("The finished video is too long or empty")
        if (sides.size != 2) throw rangeError("A comparison has two videos")
        for (side in sides) {
            val isForward = side.segments.zipWithNext().all { (one, next) -> next.at >= one.at && next.from >= one.from }
            if (side.segments.isEmpty() || !isForward || side.segments.any { it.from > it.to }) {
                throw rangeError("The parts of a video have to follow each other")
            }
        }
    }

    private companion object {
        const val MOST_SECONDS = 180.0
    }
}

/** Whether to look for a frame to start from again, instead of decoding everything on the way. */
internal fun isJump(readUs: Long, latestUs: Long): Boolean = latestUs - readUs > JUMP_US

/**
 * Whether a frame need not be drawn, because `followingUs`, which is in the decoder already, is due as well. Close to
 * the goal all are drawn: should a decoder leave one out, then the one before it is there.
 */
internal fun isPassedBy(frameUs: Long, followingUs: Long?, latestUs: Long): Boolean =
    followingUs != null && followingUs <= latestUs && latestUs - frameUs > PASSED_BY_US

/** Exactly 30 a second: the times don't add up their own rounding. */
internal fun pairFrameUs(frame: Int): Long = (frame * MICROS / PAIR_FRAMES_PER_SECOND).roundToLong()

internal fun pairBitsPerSecond(maxBytes: Long?, seconds: Double): Int =
    if (maxBytes == null) MOST_BITS_PER_SECOND.toInt()
    else min(MOST_BITS_PER_SECOND, 0.92 * 8 * maxBytes / seconds).toInt()

/**
 * Four corners of a picture on the canvas, for a triangle strip. `positions` are in canvas pixels from the top left.
 * `locals` are the same corners seen from the middle of the picture, before it was turned. They reach a pixel past its
 * edges, so a pixel that is covered in part can be drawn in part.
 */
internal class PairQuad(val positions: FloatArray, val locals: FloatArray, val halfWidth: Double, val halfHeight: Double)

internal fun quadOf(frame: PairRect, place: PairKeyframe, canvasWidth: Int, canvasHeight: Int): PairQuad {
    val centerX = (frame.left + frame.width / 2 + place.x) * canvasWidth
    val centerY = (frame.top + frame.height / 2 + place.y) * canvasHeight
    val halfWidth = frame.width * canvasWidth * place.scale / 2
    val halfHeight = frame.height * canvasHeight * place.scale / 2
    val (cosine, sine) = (place.turn * PI / 180).let { cos(it) to sin(it) }
    val positions = FloatArray(8)
    val locals = FloatArray(8)
    listOf(-1 to -1, 1 to -1, -1 to 1, 1 to 1).forEachIndexed { corner, (across, down) ->
        val x = across * (halfWidth + 1)
        val y = down * (halfHeight + 1)
        locals[2 * corner] = x.toFloat()
        locals[2 * corner + 1] = y.toFloat()
        // Down is positive here, so this turns clockwise.
        positions[2 * corner] = (centerX + x * cosine - y * sine).toFloat()
        positions[2 * corner + 1] = (centerY + x * sine + y * cosine).toFloat()
    }
    return PairQuad(positions, locals, halfWidth, halfHeight)
}

/**
 * Takes a point of the cropped upright picture, both from its top left, to where a decoder's texture has it: before the
 * turn that the file asks for, and counted from the bottom. As OpenGL wants a matrix, one column after the other.
 */
internal fun storedFromUpright(crop: PairRect, rotationDegrees: Int): FloatArray {
    fun stored(across: Double, down: Double): Pair<Double, Double> {
        val x = crop.left + across * crop.width
        val y = crop.top + down * crop.height
        val (storedX, storedY) = when (rotationDegrees) {
            90 -> y to 1 - x
            180 -> 1 - x to 1 - y
            270 -> 1 - y to x
            else -> x to y
        }
        return storedX to 1 - storedY
    }
    val (originX, originY) = stored(0.0, 0.0)
    val (acrossX, acrossY) = stored(1.0, 0.0)
    val (downX, downY) = stored(0.0, 1.0)
    return floatArrayOf(
        (acrossX - originX).toFloat(), (acrossY - originY).toFloat(), 0f, 0f,
        (downX - originX).toFloat(), (downY - originY).toFloat(), 0f, 0f,
        0f, 0f, 1f, 0f,
        originX.toFloat(), originY.toFloat(), 0f, 1f,
    )
}

/** How large the crop of a source is kept: its own pixels, halved until neither edge is over 1920. */
internal fun keptSize(crop: PairRect, uprightWidth: Int, uprightHeight: Int): Pair<Int, Int> {
    val width = abs(crop.width) * uprightWidth
    val height = abs(crop.height) * uprightHeight
    // By half each time: one bilinear sample then reads every pixel.
    var share = 1.0
    while (max(width, height) * share > MAX_LONG_EDGE) share /= 2
    fun edge(length: Double) = max(1, ceil(length * share - 0.01).toInt())
    return edge(width) to edge(height)
}

/** One sample would skip pixels of a picture that is drawn at less than half its size. */
internal fun shrinksALot(side: PairSide, keptWidth: Int, canvasWidth: Int): Boolean =
    side.frame.width * canvasWidth * side.smallestScale() * 2 < keptWidth

internal val IN_PLACE = PairKeyframe(at = 0.0, opacity = 1.0, x = 0.0, y = 0.0, scale = 1.0, turn = 0.0)
private const val MICROS = 1_000_000.0
private const val FRAME_SLACK_US = 1_000L
private const val JUMP_US = 1_000_000L
private const val PASSED_BY_US = 100_000L
private const val MOST_BITS_PER_SECOND = 8_000_000.0

/** The times come from sums in JS, which can put the start of a segment a hair after the frame that is on it. */
private const val SAME_MOMENT = 1e-6
