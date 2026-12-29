package com.boardsesh.attemptstorage

import kotlin.math.min

/** Only native, in memory. Each point is x, y (from the top of the upright picture), confidence. */
internal data class PoseFrame(
    val t: Double,
    val people: Int,
    val left: DoubleArray? = null,
    val right: DoubleArray? = null,
    val torso: DoubleArray? = null,
    val leftWrist: DoubleArray? = null,
    val rightWrist: DoubleArray? = null,
    val knees: Pair<DoubleArray?, DoubleArray?>? = null,
    val ankles: Pair<DoubleArray?, DoubleArray?>? = null,
    var confirmedReachTime: Double? = null,
)

/** MoveNet MultiPose Lightning v1: six rows of 17 y/x/score triples, box and person score. */
internal class PoseInput(width: Int, height: Int) {
    // Preserve aspect, pad only to the next multiple of 32. Never stretch a portrait movie into a square.
    private val scale = 256f / maxOf(width, height)
    val pictureWidth = width * scale
    val pictureHeight = height * scale
    val columns = padded(pictureWidth)
    val rows = padded(pictureHeight)

    private fun padded(length: Float) = (kotlin.math.ceil(length / 32).toInt() * 32).coerceIn(32, 256)

    fun read(predictions: Array<FloatArray>, time: Double, legs: Boolean): PoseFrame {
        val people = predictions.filter { it[55] >= 0.2f }
        // Never choose the most prominent person or use any joints from a crowded picture.
        val body = people.singleOrNull() ?: return PoseFrame(time, people.size)
        fun point(index: Int): DoubleArray? {
            val offset = index * 3
            val y = body[offset] * rows / pictureHeight
            val x = body[offset + 1] * columns / pictureWidth
            val confidence = body[offset + 2]
            if (x !in 0f..1f || y !in 0f..1f || !(confidence > 0 && confidence <= 1)) return null
            return doubleArrayOf(x.toDouble(), y.toDouble(), confidence.toDouble())
        }
        val left = point(9)
        val right = point(10)
        return PoseFrame(
            time, 1,
            left = along(left, point(7), -0.32),
            right = along(right, point(8), -0.32),
            torso = along(point(11), point(12), 0.5),
            leftWrist = left, rightWrist = right,
            knees = if (legs) point(13) to point(14) else null,
            ankles = if (legs) point(15) to point(16) else null,
        )
    }

    // Same palm estimate as iOS. A palm outside the picture leaves only the wrist as evidence.
    private fun along(first: DoubleArray?, second: DoubleArray?, fraction: Double): DoubleArray? {
        if (first == null || second == null) return null
        val x = first[0] + fraction * (second[0] - first[0])
        val y = first[1] + fraction * (second[1] - first[1])
        if (x !in 0.0..1.0 || y !in 0.0..1.0) return null
        return doubleArrayOf(x, y, min(first[2], second[2]))
    }
}
