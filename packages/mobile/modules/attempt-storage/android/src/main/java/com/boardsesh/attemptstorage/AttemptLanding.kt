package com.boardsesh.attemptstorage

import com.boardsesh.attemptstorage.AttemptTrim.Detail
import com.boardsesh.attemptstorage.AttemptTrim.Reach
import com.boardsesh.attemptstorage.AttemptTrim.handHeights
import com.boardsesh.attemptstorage.AttemptTrim.height
import com.boardsesh.attemptstorage.AttemptTrim.observations
import com.boardsesh.attemptstorage.AttemptTrim.reach
import com.boardsesh.attemptstorage.AttemptTrim.separateVisit
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/** A missed reach at 2 Hz may get one more look at the ending cadence. */
internal class ReachGap {
    private var prior: PoseFrame? = null
    private var missed = 0.0
    private var remaining = 8

    fun observe(frame: PoseFrame, previous: PoseFrame?) {
        prior = null
        if (remaining <= 0 || frame.people != 0 || previous == null ||
            frame.t - previous.t > 0.6 || reach(previous) == null
        ) return
        missed = frame.t
        prior = previous
    }

    fun due(time: Double) = prior != null && time - missed in 0.125..0.2

    fun confirm(frame: PoseFrame): Boolean {
        val previous = prior ?: return false
        val scheduled = due(frame.t)
        prior = null
        if (!scheduled) return false
        remaining--
        if (reach(frame)?.paired != true) return false
        val before = previous.torso ?: return false
        val after = frame.torso ?: return false
        return hypot(before[0] - after[0], before[1] - after[1]) <= 0.1
    }
}

internal object AttemptLanding {
    // With no reliable pull-on, keep the entire opening. Confirm raised hands, a drop, then
    // hands near the waist and nobody left on the wall in any sample from any pass.
    fun emptyAfterLanding(
        detail: List<PoseFrame>, release: Double, lead: List<PoseFrame>, ending: List<PoseFrame>,
    ): Double? {
        if (release < 2.5) return null
        val landing = landingTime(detail, release, 0.0) ?: return null
        val last = detail.firstOrNull { abs(it.t - release) < 0.002 } ?: return null
        val high = height(last.torso) ?: return null
        val raised = detail.filter { last.t - it.t in 0.0..0.5 }
        if (raised.zipWithNext().none { (prior, next) ->
                next.t - prior.t in 0.05..0.2 && reach(prior)?.paired == true && reach(next)?.paired == true
            }
        ) return null

        fun lowHands(frame: PoseFrame): Int {
            if (frame.t <= last.t || frame.t > landing + 0.75 || frame.people != 1) return 0
            val hip = height(frame.torso) ?: return 0
            if (hip < high + 0.12) return 0
            val hands = handHeights(frame)
            return if (hands.all { it >= hip - 0.075 }) hands.size else 0
        }

        // Bridge one lost wrist only if the other hand and hips stay low in that frame.
        val settled = (1 until detail.size).any { index ->
            val current = detail[index]
            if (lowHands(current) != 2) return@any false
            val previous = lowHands(detail[index - 1])
            val gap = if (previous == 1) 2 else 1
            if (previous == 0 || index < gap) return@any false
            val prior = detail[index - gap]
            val expected = if (gap == 1) 0.05..0.2 else 0.2..0.3
            prior.t >= release + 0.3 && lowHands(prior) == 2 && current.t - prior.t in expected
        }
        if (!settled) return null
        val passes = listOf(detail, lead, ending)
        val firstDown = passes.mapNotNull { pass -> pass.firstOrNull { lowHands(it) == 2 }?.t }.minOrNull() ?: return null
        val end = max(release + 2, landing + 1.25)
        if (detail.last().t < end - 0.25 || separateVisit(lead, release)) return null
        for (samples in passes) {
            for (frame in samples) {
                if (frame.t >= end - 0.25) {
                    if (frame.people != 0) return null
                } else if (frame.t >= firstDown && (reach(frame) != null || handHeights(frame).any { it <= high })) {
                    return null
                }
            }
        }
        return end
    }

    // A sit start can follow the initial reach. Require two views of the crouch and two raised pairs.
    fun seatedLanding(
        ending: List<PoseFrame>, climb: List<Reach>, start: Reach, release: Double, landing: Double,
    ): Boolean {
        if (release - start.time < 5) return false
        val seated = climb.filter { it.time - start.time in 0.25..1.6 && it.paired && it.hip >= start.hip + 0.055 }
        val low = seated.zipWithNext { first, second ->
            if (second.time - first.time in 0.25..0.75) min(first.hip, second.hip) else null
        }.filterNotNull().maxOrNull() ?: return false
        val raised = ending.filter { it.t <= release + 0.001 }.takeLast(2).mapNotNull(::reach)
        if (raised.size != 2) return false
        val (prior, last) = raised
        if (abs(last.time - release) >= 0.002 || last.time - prior.time !in 0.05..0.2 ||
            !prior.paired || !last.paired || low - max(prior.hip, last.hip) < 0.10
        ) return false

        // Once hands settle, protect the next paired reach or a hand returning to wall height.
        var settled = false
        var observed = last.time
        for (frame in ending) {
            if (frame.t <= last.time) continue
            if (frame.t - observed > 1.05) return false
            val hands = handHeights(frame)
            val high = hands.minOrNull() ?: continue
            if (settled && high <= last.hip) return false
            val hip = height(frame.torso) ?: continue
            observed = frame.t
            if (settled) {
                val next = reach(frame) ?: continue
                if (next.paired || hands.size < 2) return false
            } else if (hip >= last.hip + 0.12 && hands.size == 2 && high >= hip - 0.075) {
                if (frame.t - landing > 0.75) return false
                settled = true
            }
        }
        return settled
    }

    fun landingTime(samples: List<PoseFrame>, release: Double, initialHip: Double): Double? {
        val high = height(samples.firstOrNull { abs(it.t - release) < 0.002 }?.torso) ?: return null
        val threshold = high + max(0.12, (initialHip - high) * 0.60)
        var consecutive = 0
        for (frame in samples) {
            if (frame.t !in release + 0.30..release + 2) continue
            val hip = height(frame.torso)
            consecutive = if (frame.people == 1 && hip != null && hip >= threshold) consecutive + 1 else 0
            if (consecutive == 3) return frame.t
        }
        return null
    }

    // A sit start can leave the hips lower than they will be when standing on the mat.
    fun uprightLanding(samples: List<PoseFrame>, release: Double, initialHip: Double): Double? {
        val first = samples.firstOrNull { abs(it.t - release) < 0.002 } ?: return null
        val high = height(first.torso) ?: return null
        if (initialHip - high < 0.25) return null
        val raised = handHeights(first)
        if (raised.size != 2) return null
        val lowerHand = raised.max()
        if (lowerHand > high - 0.10) return null

        var previous = first.t
        var firstDown: Double? = null
        var downSince: Double? = null
        var count = 0
        for (frame in samples) {
            if (frame.t <= first.t || frame.t > release + 2) continue
            if (frame.t - previous > 0.2 || frame.people != 1) return null
            previous = frame.t
            val hands = handHeights(frame)
            val hip = height(frame.torso)
            if (hip == null || hip < high + 0.12 || hands.size != 2 ||
                hands.min() < max(hip - 0.075, lowerHand + 0.12)
            ) {
                downSince = null
                count = 0
                continue
            }
            // Don't erase a quick retry if a later series of hands-down samples confirms the landing.
            val earliest = firstDown ?: frame.t
            firstDown = earliest
            if (frame.t < release + 0.3) continue
            if (downSince == null) downSince = frame.t
            count++
            if (count >= 3 && frame.t - downSince >= 0.25) {
                val later = samples.filter { it.t > earliest }.mapNotNull(::reach)
                if (later.any { it.paired } || later.size > 1) return null
                return frame.t
            }
        }
        return null
    }

    // Three reaches in 1.6 seconds with at least one pair. A near-duplicate across
    // sampling clocks contributes its hands but counts as one observation.
    fun firstReach(reaches: List<Reach>): Int? {
        for (index in reaches.indices) {
            var previous = Double.NEGATIVE_INFINITY
            var count = 0
            var paired = false
            for (candidate in index until reaches.size) {
                val next = reaches[candidate]
                if (next.time - reaches[index].time > 1.6) break
                if (next.time - previous >= 0.25) {
                    if (count == 3) break
                    previous = next.time
                    count++
                }
                paired = paired || next.paired
            }
            if (count == 3 && paired) return index
        }
        return null
    }

    // A fast landing can fit between sparse observations. Spend the unused close
    // read on the last reach. Offer only a manual replay when both scans agree.
    fun reviewLastReach(
        lead: List<PoseFrame>, ending: List<PoseFrame>, detail: (Double, Double) -> Detail?, checkCancellation: () -> Unit,
    ): Map<String, Double> {
        if (ending.any { it.people != 0 }) return emptyMap()
        val last = lead.lastOrNull { it.people == 1 } ?: return emptyMap()
        if (separateVisit(lead, last.t)) return emptyMap()
        val candidate = lead.asReversed().asSequence().mapNotNull(::reach).firstOrNull { it.paired } ?: return emptyMap()
        if (last.t - candidate.time > 3) return emptyMap()
        val recent = lead.filter { candidate.time - it.t in 0.0..2.0 }.mapNotNull(::reach)
        if (firstReach(recent) == null) return emptyMap()

        val stop = floor(candidate.time * 2) / 2 + 4.5
        val start = max(0.0, stop - 19)
        checkCancellation()
        val dense = detail(start, stop) ?: return emptyMap()
        checkCancellation()
        val release = dense.release
        if ((dense.score ?: 0.0) !in 0.3..1.0 || !release.isFinite() || release < 2.5 ||
            abs(release - candidate.time) > 1 || observations(lead.takeWhile { it.t < start }, dense.frames, stop) == null
        ) return emptyMap()
        val paired = dense.frames.filter { release - it.t in 0.0..1.5 && reach(it)?.paired == true }
        if (paired.isEmpty() || paired.last().t - paired.first().t < 0.25) return emptyMap()

        // Even a brief paired retry after hands go down makes the replay ambiguous.
        val down = dense.frames.firstOrNull { frame ->
            val hip = height(frame.torso) ?: return@firstOrNull false
            val hands = handHeights(frame)
            frame.t > release && hands.size == 2 && hands.all { it >= hip - 0.075 }
        }
        val cutoff = min(release + 0.5, down?.t ?: Double.POSITIVE_INFINITY)
        var earliest = Double.POSITIVE_INFINITY
        var latest = Double.NEGATIVE_INFINITY
        for (samples in listOf(lead, dense.frames)) {
            for (frame in samples) {
                if (frame.t < cutoff) continue
                val next = reach(frame) ?: continue
                earliest = min(earliest, next.time)
                latest = max(latest, next.time)
                if (next.paired || latest - earliest >= 0.25) return emptyMap()
            }
        }
        return mapOf("anchorMs" to AttemptTrim.millis(release), "matchReview" to 0.0)
    }
}
