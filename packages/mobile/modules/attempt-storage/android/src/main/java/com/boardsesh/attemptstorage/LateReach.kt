package com.boardsesh.attemptstorage

import kotlin.math.abs

/** A quick match can leave much of the previous move in the usual 2.5 second window.
 * Read an uncertain finish again on the existing samples, keeping the original release. */
internal object LateReach {
    // boardsesh-science/native/late-reach.json, fitted on the shorter window.
    val model = SendRanker(
        weights = doubleArrayOf(
            6.778751347832011, 6.768560372160885, 2.3610220410306235,
            7.201343253623065, -22.385936981881716, -9.023059873019232,
            -4.962818987662911, -1.082775330459473, -4.643134042296223,
            -3.6937227658866667, -0.19635363656434135, 2.015102505873229,
            -66.12414959143614, 0.7600257191014481, 0.2647536784801569,
        ),
        bias = -6.7867117931636205,
        lookback = ReachWindow.LATE,
    )

    fun supports(
        original: List<PoseFrame>,
        reflected: List<PoseFrame>,
        width: Int,
        height: Int,
        start: Double,
        duration: Double,
        first: SendPreview,
        second: SendPreview,
        weights: SendRanker = model,
    ): Boolean {
        val release = first.anchor ?: return false
        val other = second.anchor ?: return false
        if (abs(release - other) > 0.25 || (first.score ?: 0.0) !in 0.5..<0.8 ||
            (second.score ?: 0.0) !in 0.5..<0.8 || !alignedViews(original, reflected)
        ) return false

        fun highHand(frames: List<PoseFrame>, at: Double): Double? {
            val late = try {
                sendPreview(frames, width, height, start, duration, weights, ReachWindow.LATE)
            } catch (_: IllegalArgumentException) {
                return null
            }
            if (late.anchor != at || (late.score ?: 0.0) !in 0.8..1.0) return null
            val high = late.features?.firstOrNull() ?: return null
            return WideFinish.recentHigh(frames, at, 1 - high)
        }

        val high = highHand(original, release) ?: return false
        val mirrored = highHand(reflected, other) ?: return false
        return highPair(original, reflected, width.toDouble() / height, release, other, high, mirrored)
    }

    // Both hands must be high in the same two adjacent frames in both views.
    fun highPair(
        original: List<PoseFrame>,
        reflected: List<PoseFrame>,
        aspect: Double,
        release: Double,
        other: Double,
        high: Double,
        mirrored: Double,
    ): Boolean {
        if (abs(release - other) > 0.25) return false
        val later = maxOf(release, other)
        val interval = (later - 0.5)..(minOf(release, other) + 0.125)
        var previous: Double? = null
        for ((index, frame) in original.withIndex()) {
            if (frame.t !in interval) continue
            if (!WideFinish.bothHigh(frame, aspect, high) ||
                !WideFinish.bothHigh(reflected[index], aspect, mirrored)
            ) {
                previous = null
                continue
            }
            if (previous != null && frame.t - previous <= 0.2 && frame.t >= later - 0.25) return true
            previous = frame.t
        }
        return false
    }
}
