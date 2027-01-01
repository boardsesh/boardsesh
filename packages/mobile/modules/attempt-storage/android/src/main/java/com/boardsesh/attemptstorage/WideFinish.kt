package com.boardsesh.attemptstorage

import kotlin.math.abs
import kotlin.math.hypot

/** Extra support for private review. Keep the original release and rank. */
internal object WideFinish {
    enum class Review { NONE, ASK, RECHECK }

    // Only the corroborating view of a wide shot may lose sight of one hand. Never borrow a
    // joint from a different view or frame.
    private class Sight(val left: FinishJoint?, val right: FinishJoint?, val hip: FinishJoint) {
        val both get() = left != null && right != null
        val closeTogether get() = left != null && right != null && left.distance(right) <= 0.12

        fun consistent(other: Sight): Boolean {
            // Reject alternating hands. Keep at least one side in view throughout.
            val sameLeft = left != null && other.left != null
            val sameRight = right != null && other.right != null
            if (!sameLeft && !sameRight) return false
            if (left != null && other.left != null && left.distance(other.left) > 0.04) return false
            if (right != null && other.right != null && right.distance(other.right) > 0.04) return false
            return true
        }

        fun paused(other: Sight) = consistent(other) && hip.distance(other.hip) <= 0.02
    }

    private fun sight(frame: PoseFrame, aspect: Double, high: Double): Sight? {
        if (frame.people != 1) return null
        val hip = FinishJoint.read(frame.torso, aspect) ?: return null
        val left = frame.finishLeft(aspect)
        val right = frame.finishRight(aspect)
        if (left == null && right == null) return null
        val lower = maxOf(left?.y ?: 0.0, right?.y ?: 0.0)
        return if (lower - high <= 0.055 && hip.y - lower > 0.09) Sight(left, right, hip) else null
    }

    private fun hands(frame: PoseFrame, aspect: Double, high: Double) =
        sight(frame, aspect, high)?.takeIf { it.both }

    fun bothHigh(frame: PoseFrame, aspect: Double, high: Double) = hands(frame, aspect, high) != null

    private fun secondPeak(frames: List<PoseFrame>): Double? = frames.mapNotNull { frame ->
        val left = frame.finishLeft(1.0)?.y
        val right = frame.finishRight(1.0)?.y
        if (left != null && right != null) minOf(left, right) else left ?: right
    }.sorted().getOrNull(1)

    // The model's height quantile can miss a final one-handed reach.
    fun recentHigh(frames: List<PoseFrame>, release: Double, high: Double): Double? {
        val peak = secondPeak(frames.filter { it.t in (release - 0.5)..(release + 0.125) && it.people == 1 })
        return peak?.let { minOf(it, high) }
    }

    private fun nearRelease(frames: List<PoseFrame>, release: Double): List<PoseFrame> =
        frames.filter { it.t in (release - ReachWindow.STANDARD.seconds)..(release + 0.125) }

    /** Check the neighbours of a disputed sample before requesting a second pass. Require the
     * reflected view to show a complete pause across the gap. Never use either disputed pose. */
    fun spansGap(
        frames: List<PoseFrame>,
        index: Int,
        release: Double,
        aspect: Double,
        reflection: List<PoseFrame>? = null,
    ): Boolean {
        if (index <= 0 || index >= frames.lastIndex || release - frames[index].t !in 0.25..1.4 ||
            frames[index].t - frames[index - 1].t > 0.2 || frames[index + 1].t - frames[index].t > 0.2
        ) return false
        val peak = secondPeak(nearRelease(frames, release).filter { it.people == 1 }) ?: return false
        if (peak > 0.4) return false
        val before = sight(frames[index - 1], aspect, peak) ?: return false
        val after = sight(frames[index + 1], aspect, peak) ?: return false
        if (!before.paused(after)) return false
        if (reflection == null) return true
        if (frames.size != reflection.size) return false
        fun aligned(position: Int, original: Sight): Sight? {
            val mirror = hands(reflection[position], aspect, peak) ?: return null
            if (hypot(mirror.hip.x + original.hip.x - aspect, mirror.hip.y - original.hip.y) > 0.04) return null
            return mirror
        }
        val first = aligned(index - 1, before) ?: return false
        val middle = hands(reflection[index], aspect, peak) ?: return false
        val last = aligned(index + 1, after) ?: return false
        return first.paused(middle) && last.paused(middle) && first.paused(last)
    }

    private class Hold(
        val time: Double,
        val direct: Sight,
        val mirror: Sight? = null,
        val distinctWrists: Boolean = false,
    )

    // Limit total drift over a continuous hold, including movement too small to notice from
    // just two adjacent frames. All three paths compare against the entire surviving interval.
    private inline fun MutableList<Hold>.keepSteady(time: Double, matches: (Hold) -> Boolean) {
        if (isNotEmpty() && time - last().time > 0.2) clear()
        val moved = indexOfLast { !matches(it) }
        if (moved >= 0) subList(0, moved + 1).clear()
    }

    // An uncertain clock can put a send under a logged attempt. Even without a rank, a high
    // pause deserves a question. It cannot raise the send priority.
    fun review(frames: List<PoseFrame>, aspect: Double, first: SendPreview): Review {
        val release = first.anchor ?: return Review.NONE
        if (!release.isFinite() || !aspect.isFinite() || aspect <= 0 || (first.score ?: 0.0) !in 0.0..<0.5 ||
            frames.any { it.people > 1 }
        ) return Review.NONE
        if (first.score != null && matchTimes(frames, aspect, first).isNotEmpty()) return Review.RECHECK

        val recent = nearRelease(frames, release)
        val peak = secondPeak(recent) ?: return Review.NONE
        if (peak > 0.4) return Review.NONE
        val steady = mutableListOf<Hold>()
        for (frame in recent) {
            val pair = hands(frame, aspect, peak)
            if (pair == null) {
                steady.clear()
                continue
            }
            steady.keepSteady(frame.t) { it.direct.paused(pair) }
            if (steady.size >= 2 && frame.t - steady.first().time >= 0.2) return Review.ASK
            steady += Hold(frame.t, pair)
        }
        return Review.NONE
    }

    private class Dimensions(val reach: Double, val high: Double, val rise: Double)

    // A single bent arm can look small. Estimate reach from the 90th percentile wrist
    // distance through release and require a fall at least as large.
    private fun dimensions(frames: List<PoseFrame>, preview: SendPreview, aspect: Double): Dimensions? {
        val anchor = preview.anchor ?: return null
        val features = preview.features ?: return null
        if (features.size != SendRanker.columns.size) return null
        val distances = mutableListOf<Double>()
        var samples = 0
        for (frame in frames) {
            if (frame.t > anchor + 0.125 || frame.people != 1) continue
            val hip = FinishJoint.read(frame.torso, aspect) ?: continue
            val before = distances.size
            FinishJoint.read(frame.leftWrist, aspect)?.let { distances += hip.distance(it) }
            FinishJoint.read(frame.rightWrist, aspect)?.let { distances += hip.distance(it) }
            if (distances.size > before) samples++
        }
        if (samples < 8) return null
        val reach = distances.quantile(0.9)
        fun feature(name: String) = features[SendRanker.columns.indexOf(name)]
        if (reach !in 0.12..0.20 || !(feature("fall") >= reach)) return null
        return Dimensions(reach, 1 - feature("highHand"), feature("rise"))
    }

    private fun separateWrists(frame: PoseFrame, aspect: Double, reach: Double): Boolean {
        val left = FinishJoint.read(frame.leftWrist, aspect) ?: return false
        val right = FinishJoint.read(frame.rightWrist, aspect) ?: return false
        return left.distance(right) >= 0.05 * reach
    }

    // A climb can start too high to see a full rise. Look for a match and guard against a
    // single visible arm being counted twice.
    private fun matchTimes(frames: List<PoseFrame>, aspect: Double, preview: SendPreview): Set<Double> {
        val release = preview.anchor ?: return emptySet()
        if (!aspect.isFinite() || aspect <= 0 || !release.isFinite() || frames.any { it.people > 1 }) return emptySet()
        val size = dimensions(frames, preview, aspect) ?: return emptySet()
        val high = recentHigh(frames, release, size.high) ?: return emptySet()
        val times = mutableSetOf<Double>()
        val steady = mutableListOf<Hold>()
        for (frame in frames) {
            if (frame.t !in (release - 1.4 - 1e-6)..(release + 0.125)) continue
            val pair = hands(frame, aspect, high)
            if (pair == null || !pair.closeTogether) {
                steady.clear()
                continue
            }
            steady.keepSteady(frame.t) { it.direct.consistent(pair) }
            val separate = separateWrists(frame, aspect, size.reach)
            if (steady.isNotEmpty() && frame.t - steady.first().time >= 0.4 && frame.t >= release - 0.25 &&
                separate && steady.last().distinctWrists
            ) times += frame.t
            steady += Hold(frame.t, pair, distinctWrists = separate)
        }
        return times
    }

    fun confirmsMatch(
        original: List<PoseFrame>,
        reflected: List<PoseFrame>,
        aspect: Double,
        first: SendPreview,
        second: SendPreview,
    ): Boolean {
        val release = first.anchor ?: return false
        val other = second.anchor ?: return false
        if (abs(release - other) > 0.25 || !alignedViews(original, reflected)) return false
        val matches = matchTimes(original, aspect, first)
        return matches.isNotEmpty() && matchTimes(reflected, aspect, second).any { it in matches }
    }

    private class View(val frames: List<PoseFrame>, val high: Double, val reach: Double)

    // One fixed view must see the entire hold. Allow one hand to be obscured on the other
    // side only with stricter peak and distinct-wrist checks.
    private fun continuousHold(
        clear: View,
        other: View,
        aspect: Double,
        interval: ClosedFloatingPointRange<Double>,
        release: Double,
        allowObscured: Boolean,
    ): Boolean {
        val steady = mutableListOf<Hold>()
        for ((index, frame) in clear.frames.withIndex()) {
            if (frame.t !in interval) continue
            val alternate = other.frames[index]
            val pair = hands(frame, aspect, clear.high)
            val mirror = sight(alternate, aspect, other.high)
            if (pair == null || mirror == null || (!allowObscured && !mirror.both)) {
                steady.clear()
                continue
            }
            steady.keepSteady(frame.t) { it.direct.consistent(pair) && it.mirror?.consistent(mirror) == true }
            val distinct = allowObscured && separateWrists(frame, aspect, clear.reach) &&
                separateWrists(alternate, aspect, other.reach)
            steady += Hold(frame.t, pair, mirror, distinct)
            if (frame.t - steady.first().time < 0.4 || frame.t < release - 0.25) continue
            if (!allowObscured) return true
            val confirmed = steady.filter { it.distinctWrists }
            if (confirmed.size >= 2 && confirmed.last().time >= release - 0.5) return true
        }
        return false
    }

    fun supports(
        original: List<PoseFrame>,
        reflected: List<PoseFrame>,
        aspect: Double,
        first: SendPreview,
        second: SendPreview,
    ): Boolean {
        val release = first.anchor ?: return false
        val other = second.anchor ?: return false
        if (!aspect.isFinite() || aspect <= 0 || !release.isFinite() || !other.isFinite() ||
            abs(release - other) > 0.25 || (first.score ?: 0.0) !in 0.5..<0.8 ||
            (second.score ?: 0.0) !in 0.5..<0.8 || !alignedViews(original, reflected)
        ) return false
        val direct = dimensions(original, first, aspect) ?: return false
        val mirror = dimensions(reflected, second, aspect) ?: return false
        if (direct.rise < direct.reach || mirror.rise < mirror.reach) return false

        // An earlier pause followed by a final one-handed move is easy to mistake for a finish.
        // Require the high pause to reach within 250 ms of both releases.
        val later = maxOf(release, other)
        val interval = (later - 1.4 - 1e-6)..(minOf(release, other) + 0.125)
        val front = View(original, direct.high, direct.reach)
        val flipped = View(reflected, mirror.high, mirror.reach)
        if (continuousHold(front, flipped, aspect, interval, later, allowObscured = false)) return true
        val peak = recentHigh(original, release, direct.high) ?: return false
        val otherPeak = recentHigh(reflected, other, mirror.high) ?: return false
        val strict = View(original, peak, direct.reach)
        val strictMirror = View(reflected, otherPeak, mirror.reach)
        return continuousHold(strict, strictMirror, aspect, interval, later, allowObscured = true) ||
            continuousHold(strictMirror, strict, aspect, interval, later, allowObscured = true)
    }
}

/** Extra evidence only counts when both passes saw the same timeline without a bystander. */
internal fun alignedViews(original: List<PoseFrame>, reflected: List<PoseFrame>): Boolean =
    original.size == reflected.size && original.indices.all { index ->
        val frame = original[index]
        val mirror = reflected[index]
        frame.t.isFinite() && frame.t == mirror.t && frame.people <= 1 && mirror.people <= 1 &&
            (index == 0 || frame.t > original[index - 1].t)
    }
