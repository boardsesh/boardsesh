package com.boardsesh.attemptstorage

import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.pow

/** Private review only. Times are on the original video, positions in the upright picture. */
internal data class SendPreview(
    val anchor: Double?,
    val reason: String,
    val features: DoubleArray? = null,
    val score: Double? = null,
)

internal enum class ReachWindow(val seconds: Double) {
    STANDARD(2.5),
    LATE(1.75),
}

/** The two v3 fits share the same columns, but each must see its own reach interval. */
internal data class SendRanker(
    val weights: DoubleArray,
    val bias: Double,
    val lookback: ReachWindow = ReachWindow.STANDARD,
) {
    companion object {
        // Same order as SendRanker.swift and boardsesh-science/native/send-ranker.json.
        val columns = listOf(
            "highHand", "overhead", "fall", "rise", "hipRange", "handRange", "pairedAtTop", "handLevel",
            "separation", "pairedLate", "gapLate", "extension", "hipMotion", "bothHigh", "closeLate",
        )
        val model = SendRanker(
            weights = doubleArrayOf(
                7.569338786171495, 7.156609965827812, 2.314605114757047, 7.053950968476771,
                -14.583268483600866, -10.385451920961758, -4.45385191308399, 5.949310138325357,
                -6.602381853726008, -4.38443467574293, -0.6313077325443787, 2.372058343448074,
                -36.33922935349647, 1.115730612758977, 0.37037969949671556,
            ),
            bias = -7.899332491446504,
        )
    }

    fun rank(features: DoubleArray, window: ReachWindow = ReachWindow.STANDARD): Double {
        require(window == lookback && features.size == columns.size && weights.size == columns.size)
        var logit = bias
        for (index in weights.indices) logit += weights[index] * features[index]
        require(logit.isFinite())
        return 1.0 / (1.0 + exp(-logit))
    }
}

// Measure distances in units of picture height. The same visibility rule applies to both passes.
internal class FinishJoint(val x: Double, val y: Double) {
    fun distance(other: FinishJoint): Double = hypot(x - other.x, y - other.y)

    companion object {
        fun read(point: DoubleArray?, aspect: Double): FinishJoint? {
            if (point == null || point.size != 3 || point[2] < 0.2 || point.any { it !in 0.0..1.0 }) return null
            return FinishJoint(point[0] * aspect, point[1])
        }
    }
}

// Wrist fallback only on the same side, in the same frame.
internal fun PoseFrame.finishLeft(aspect: Double) =
    FinishJoint.read(left, aspect) ?: FinishJoint.read(leftWrist, aspect)

internal fun PoseFrame.finishRight(aspect: Double) =
    FinishJoint.read(right, aspect) ?: FinishJoint.read(rightWrist, aspect)

private class Observation(
    val time: Double,
    val hip: FinishJoint?,
    val left: FinishJoint?,
    val right: FinishJoint?,
) {
    fun reach(): Reach? {
        if (hip == null || left == null || right == null) return null
        return Reach(time, hip, left, right)
    }
}

private class Reach(val time: Double, hip: FinishJoint, left: FinishJoint, right: FinishJoint) {
    val gap = abs(left.y - right.y)
    val low = maxOf(left.y, right.y)
    val extensionHeight = hip.y - low
    val separation = left.distance(right)
}

internal fun List<Double>.quantile(fraction: Double): Double = sorted()[((size - 1) * fraction).toInt()]

// Largest short downward hip movement with another low sighting, favouring the later of similar drops.
private fun descent(track: List<Observation>): Double? {
    var best = 0.0
    var selected: Double? = null
    for (i in 0 until track.size - 4) {
        val start = track[i].hip ?: continue
        if (start.y > 0.8) continue
        for (j in i + 3 until minOf(i + 7, track.size - 1)) {
            val elapsed = track[j].time - track[i].time
            if (elapsed !in 0.3..0.8 || track[j + 1].time - track[j].time > 0.2) continue
            val end = track[j].hip ?: continue
            val next = track[j + 1].hip ?: continue
            val distance = minOf(end.y, next.y) - start.y
            if (distance < 0.09) continue
            val merit = distance * (0.8 + 0.2 * i / track.size) / elapsed.pow(0.35)
            if (merit > best) {
                best = merit
                selected = track[i].time
            }
        }
    }
    return selected
}

private fun describe(track: List<Observation>, release: Double, lookback: Double): DoubleArray? {
    // A match can hide one wrist. Keep that sample for the motion and height distributions.
    val window = track.filter { it.time in (release - lookback)..(release + 0.125) }
    val hips = window.mapNotNull { it.hip?.y }
    val hands = window.flatMap { listOfNotNull(it.left?.y, it.right?.y) }
    val reaches = window.mapNotNull { it.reach() }
    val recent = reaches.filter { it.time >= release - 1.4 - 1e-6 }
    if (hips.size < 8 || hands.size < 8 || reaches.size < 3 || recent.isEmpty() ||
        reaches.last().time - reaches.first().time < 0.2 ||
        reaches.map { it.extensionHeight }.quantile(0.9) < 0.06
    ) return null

    val earlier = track.filter { it.time < release - lookback }.mapNotNull { it.hip?.y }
    val landing = track.filter { it.time >= release + 0.25 && it.time < release + 1.5 }.mapNotNull { it.hip?.y }
    val motion = window.zipWithNext { start, end ->
        if (end.time - start.time <= 0.2 && start.hip != null && end.hip != null) start.hip.distance(end.hip)
        else null
    }.filterNotNull()
    if (motion.size < 3 || landing.size < 2) return null
    val overhead = window.flatMap { sample ->
        val hip = sample.hip ?: return@flatMap emptyList()
        listOfNotNull(sample.left, sample.right).map { hip.y - it.y }
    }
    val high = hands.quantile(0.08)
    val peakHip = hips.quantile(0.1)
    val bothHigh = reaches.count { it.low - high <= 0.055 && it.extensionHeight > 0.09 }
    val close = recent.count { it.separation <= 0.12 && it.extensionHeight > 0.09 }
    return doubleArrayOf(
        1 - high,
        overhead.quantile(0.8),
        maxOf(0.0, landing.quantile(0.8) - peakHip),
        if (earlier.isEmpty()) 0.0 else maxOf(0.0, earlier.quantile(0.85) - peakHip),
        hips.quantile(0.85) - peakHip,
        hands.quantile(0.65) - high,
        window.mapNotNull { sample ->
            if (sample.left == null || sample.right == null) null else maxOf(sample.left.y, sample.right.y)
        }.quantile(0.15) - high,
        reaches.map { it.gap }.quantile(0.3),
        reaches.map { it.separation }.quantile(0.25),
        recent.map { it.low }.quantile(0.35) - high,
        recent.map { it.gap }.quantile(0.5),
        reaches.map { it.extensionHeight }.quantile(0.8),
        motion.quantile(0.65),
        bothHigh.toDouble() / reaches.size,
        close.toDouble() / recent.size,
    )
}

/** Run on the 8 Hz ending or detail samples. Leave an unscored release available for manual review. */
internal fun sendPreview(
    frames: List<PoseFrame>,
    width: Int,
    height: Int,
    start: Double,
    duration: Double,
    model: SendRanker? = null,
    window: ReachWindow = ReachWindow.STANDARD,
): SendPreview {
    require(width > 0 && height > 0 && start.isFinite() && start >= 0 && duration.isFinite() && duration > 0)
    val lower = start + maxOf(0.0, duration - 19)
    var previous = Double.NEGATIVE_INFINITY
    val track = ArrayList<Observation>()
    val aspect = width.toDouble() / height
    for (frame in frames) {
        require(frame.t.isFinite() && frame.t > previous && frame.t >= start &&
            frame.t < start + duration + 1e-6 && frame.people >= 0)
        previous = frame.t
        if (frame.t < lower) continue
        if (frame.people > 1) return SendPreview(null, "multiple_people")
        track += if (frame.people == 1) {
            Observation(
                frame.t, FinishJoint.read(frame.torso, aspect), frame.finishLeft(aspect), frame.finishRight(aspect),
            )
        } else Observation(frame.t, null, null, null)
    }
    if (track.isEmpty() || track.first().time - lower >= 0.25 || start + duration - track.last().time >= 0.25) {
        return SendPreview(null, "incomplete")
    }
    val release = descent(track) ?: return SendPreview(null, "no_release")
    val features = describe(track, release, window.seconds) ?: return SendPreview(release, "sparse")
    return SendPreview(release, "ranked", features, model?.rank(features, window))
}
