package com.boardsesh.attemptstorage

import com.boardsesh.attemptstorage.AttemptTrim.handHeights
import com.boardsesh.attemptstorage.AttemptTrim.height
import com.boardsesh.attemptstorage.AttemptTrim.reach
import kotlin.math.max
import kotlin.math.min

/** A low effort can end in standing up, hiding the hip drop. Offer only a replay. */
internal object HandRelease {
    private fun raised(frame: PoseFrame): Double? {
        if (frame.people != 1) return null
        val hip = height(frame.torso) ?: return null
        val hands = handHeights(frame)
        if (hands.size != 2) return null
        return hands.max().takeIf { it <= hip - 0.10 }
    }

    // Compare opposite extremes so swapping wrists or just standing taller can't create a release.
    private fun loweredAt(ending: List<PoseFrame>, index: Int, raised: Double): Double? {
        val time = ending[index].t
        var consecutive = 0
        var previous = time
        for (next in index + 1 until ending.size) {
            val sample = ending[next]
            if (sample.t - time > 1 || sample.t - previous > 0.2 || sample.people != 1) break
            val hip = height(sample.torso)
            val hands = handHeights(sample)
            val lowered = hip != null && hands.size == 2 && hands.min() >= max(hip - 0.075, raised + 0.05)
            consecutive = if (lowered) consecutive + 1 else 0
            if (consecutive == 3) return sample.t
            previous = sample.t
        }
        return null
    }

    fun find(ending: List<PoseFrame>, lead: List<PoseFrame>?, duration: Double): Double? {
        val history = AttemptTrim.observations(lead.orEmpty(), ending, duration) ?: return null
        if (duration < 5 || ending.isEmpty() || ending.first().t - max(0.0, duration - 19) >= 0.25 ||
            duration - ending.last().t >= 0.25
        ) return null
        var release: Double? = null
        var firstLowering = Double.POSITIVE_INFINITY
        for (index in 1 until ending.size) {
            val prior = ending[index - 1]
            val current = ending[index]
            if (current.t - prior.t > 0.2) continue
            val before = raised(prior) ?: continue
            val now = raised(current) ?: continue
            val lowered = loweredAt(ending, index, max(before, now)) ?: continue
            // Several views may describe the same transition. A new reach after
            // the first confirmed lowering can belong to another try.
            if (current.t > firstLowering) return null
            release = current.t
            firstLowering = min(firstLowering, lowered)
        }
        val candidate = release ?: return null
        val earlier = history.mapNotNull { reach(it)?.time }.takeWhile { it < candidate } + candidate
        if (earlier.zipWithNext().any { (first, second) -> second - first > 2.1 }) return null
        val effort = ending.filter { it.t in candidate - 4..candidate && reach(it) != null }
        if (effort.size < 12 || candidate - effort.first().t < 2.5 ||
            effort.zipWithNext().any { (first, second) -> second.t - first.t > 1.05 }
        ) return null
        val retry = ending.filter { it.t > firstLowering }.mapNotNull(::reach)
        if (AttemptLanding.firstReach(retry) != null) return null
        return candidate
    }
}
