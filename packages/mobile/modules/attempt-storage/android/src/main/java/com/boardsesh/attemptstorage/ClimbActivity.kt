package com.boardsesh.attemptstorage

import com.boardsesh.attemptstorage.AttemptTurns.Companion.millis
import com.boardsesh.attemptstorage.AttemptTurns.Point
import com.boardsesh.attemptstorage.AttemptTurns.Proposal
import kotlin.math.abs
import kotlin.math.round

/** Leg position can reveal a pause with one hand still on the start. Only suggests breaks. */
internal class ClimbActivity {
    companion object {
        fun score(frame: PoseFrame): Double? = Input.from(frame)?.score
    }

    // Ridge regression from boardsesh-science/finish_detection/ground_model.py.
    // Unit display coordinates, y increasing down. The score is not a probability.
    private class Input(
        val hip: Point, val left: Point?, val right: Point?, val score: Double,
        val reaching: Boolean, val visibleLeg: Boolean, val highest: Double,
    ) {
        val gripping get() = left != null && right != null &&
            hip.y - highest >= 0.05 && hip.y - maxOf(left.y, right.y) >= 0.02

        fun matches(other: Input) = gripping && abs(hip.y - other.hip.y) <= 0.08 && sameHands(other.left, other.right)

        fun keepsGrip(frame: PoseFrame) = frame.people == 1 &&
            sameHands(Point.from(frame.leftWrist), Point.from(frame.rightWrist))

        // The same holds may be taken with opposite hands on the next try.
        private fun sameHands(first: Point?, second: Point?): Boolean {
            if (left == null || right == null || first == null || second == null) return false
            return (left.distance(first) <= 0.055 && right.distance(second) <= 0.055) ||
                (left.distance(second) <= 0.055 && right.distance(first) <= 0.055)
        }

        fun above(setup: Input) = highest <= setup.highest - 0.05 || hip.y <= setup.hip.y - 0.05

        fun below(reach: Input) = hip.y - reach.hip.y >= 0.10 && highest - reach.highest >= 0.15

        companion object {
            fun from(frame: PoseFrame): Input? {
                if (frame.people != 1) return null
                val root = Point.from(frame.torso) ?: return null
                val knees = frame.knees ?: return null
                val ankles = frame.ankles ?: return null
                val left = Point.from(frame.leftWrist)
                val right = Point.from(frame.rightWrist)
                val first = left ?: right ?: return null
                val last = right ?: first
                val highest = minOf(first.y, last.y)
                val high = root.y - highest
                val low = root.y - maxOf(first.y, last.y)
                val leftKnee = Point.from(knees.first)
                val rightKnee = Point.from(knees.second)
                val leftAnkle = Point.from(ankles.first)
                val rightAnkle = Point.from(ankles.second)
                val visibleLeg = leftKnee != null || rightKnee != null || leftAnkle != null || rightAnkle != null
                var activity = 1.4359588809393193
                activity -= 0.04587046203610358 * abs(root.x - 0.5)
                activity -= 1.5700957572713214 * root.y
                activity += 0.5612918957358916 * high + 1.761307951801691 * low
                if (left != null && right != null) activity -= 0.04586654845119
                activity += 0.6322400401725494 * abs(first.x - last.x)
                activity += contribution(
                    leftKnee, rightKnee, root, count = -0.09921925330298638, lift = 1.6013887259041775,
                    width = 0.27876762182912007, difference = 1.6139565216888976,
                )
                activity += contribution(
                    leftAnkle, rightAnkle, root, count = -0.0087178379341454, lift = 1.1050122737622983,
                    width = -0.4933373659641588, difference = 1.6147977237339297,
                )
                // Never infer climbing from leg occlusion alone.
                return Input(root, left, right, activity, high >= 0.10, visibleLeg, highest)
            }

            private fun contribution(
                left: Point?, right: Point?, hip: Point, count: Double, lift: Double, width: Double, difference: Double,
            ): Double {
                val first = left ?: right ?: return 0.0
                val second = right ?: first
                var total = count * (if (left != null && right != null) 2 else 1)
                total += lift * (hip.y - minOf(first.y, second.y))
                total += width * abs(first.x - second.x)
                total += difference * abs(first.y - second.y)
                return total
            }
        }
    }

    private class Travel {
        private var minX = 1.0
        private var minY = 1.0
        private var maxX = 0.0
        private var maxY = 0.0
        val moved get() = maxX - minX >= 0.05 || maxY - minY >= 0.05

        fun add(point: Point?) {
            if (point == null) return
            minX = minOf(minX, point.x)
            minY = minOf(minY, point.y)
            maxX = maxOf(maxX, point.x)
            maxY = maxOf(maxY, point.y)
        }
    }

    private class Movement {
        private val hip = Travel()
        private val left = Travel()
        private val right = Travel()
        val moved get() = hip.moved || left.moved || right.moved

        fun add(pose: Input) {
            hip.add(pose.hip)
            left.add(pose.left)
            right.add(pose.right)
        }
    }

    private class Effort {
        var first: Long? = null
        var last: Long? = null
        private var count = 0
        private var sustained = false
        private val movement = Movement()
        val tail = ArrayDeque<Long>()
        var after: Long? = null
        var earlyPair: Long? = null
        var preview = Movement()

        // Require actual movement before advancing a preview to a short effort.
        fun checkPreview(pose: Input, time: Long) {
            val pair = earlyPair ?: return
            if (time - pair <= 1250) preview.add(pose)
        }

        fun add(pose: Input, time: Long, split: Long?) {
            if (first == null) first = time
            count++
            movement.add(pose)
            // At 4 Hz the last 12 reaches include the nearest one with 2.5 s clearance.
            tail.addLast(time)
            if (tail.size > 12) tail.removeFirst()
            if (tail.size >= 4 && time - tail[tail.size - 4] <= 900) sustained = true
            if (split != null && time - split >= 2500) {
                if (after == null) after = time
                if (earlyPair == null) {
                    val previous = last
                    if (previous != null && previous - split >= 2500 && time - previous <= 500) {
                        earlyPair = time
                    } else {
                        preview = Movement()
                    }
                    preview.add(pose)
                }
            }
            last = time
        }

        fun supported(): Boolean {
            val start = first ?: return false
            val end = last ?: return false
            return count >= 8 && end - start >= 1750 && sustained && movement.moved
        }
    }

    private data class Pause(var first: Long = 0, var last: Long = 0, var count: Int = 0) {
        val midpoint get() = round((first + last) / 2.0).toLong()

        fun add(time: Long) {
            if (count == 0 || time - last > 400) {
                count = 0
                first = time
            }
            last = time
            count++
        }
    }

    private var effort = Effort()
    private var previous: List<Long> = emptyList()
    private var previousStart: Long? = null
    private var low = Pause()
    private var longest: Pause? = null
    private var firstReturn: Long? = null
    private val breaks = mutableListOf<Proposal>()
    private val drops = DropReturns()

    private fun proposal(): Proposal? {
        val split = longest?.midpoint ?: return null
        val start = previousStart ?: return null
        val before = previous.lastOrNull { it <= split - 2500 } ?: return null
        val after = effort.after ?: return null
        val confirmed = effort.last ?: return null
        return Proposal(before, split, firstReturn ?: after, confirmed, precedingEffortStart = start)
    }

    private fun endEffort() {
        if (effort.supported()) {
            proposal()?.let { breaks.add(it) }
            previous = effort.tail
            previousStart = effort.first
            longest = null
            firstReturn = null
        } else if (firstReturn == null && effort.preview.moved) {
            // A brief try may be previewed when a later sustained effort confirms the restart.
            firstReturn = effort.earlyPair
        }
        effort = Effort()
    }

    fun observe(frame: PoseFrame) {
        // The activity fit rounds to nearest even, unlike the other turn checks.
        val time = round(frame.t * 1000).toLong()
        val last = effort.last
        if (last != null && (time - last > 1250 || frame.people > 1)) endEffort()
        if (frame.people > 1) {
            previous = emptyList()
            previousStart = null
            longest = null
            firstReturn = null
        }
        val pose = Input.from(frame)
        drops.observe(frame, pose, time)
        if (pose != null && pose.visibleLeg && pose.score <= 0.3) {
            low.add(time)
            // Never average two separate pauses, there may be a try in between.
            if (low.count >= 6 && low.count > (longest?.count ?: 0)) {
                longest = low.copy()
                firstReturn = null
            }
        } else {
            low = Pause()
            if (pose != null && pose.reaching && pose.score > 0.3) {
                effort.checkPreview(pose, time)
                if (pose.score >= 0.7) effort.add(pose, time, longest?.midpoint)
            }
        }
    }

    fun proposals(duration: Double): List<Proposal> {
        // Preview windows on a short middle effort can compete. Retain only non-overlapping suggestions.
        val accepted = mutableListOf<Proposal>()
        val latest = millis(duration) - 1
        fun consider(proposal: Proposal) {
            if (proposal.after < latest && proposal.before >= (accepted.lastOrNull()?.after ?: 0L)) {
                accepted.add(proposal)
            }
        }
        for (candidate in breaks) consider(candidate)
        if (effort.supported()) proposal()?.let(::consider)
        return accepted
    }

    fun returnsAfterDrop(duration: Double) = drops.proposals.filter { it.after < millis(duration) - 1 }

    // Sit starts can keep one hand above the hips even on the mat. Look for a rapid
    // fall followed by the same two holds and another move away from those holds.
    private class Sample(val time: Long, val pose: Input?)

    private class Retry(val setup: Input, val start: Long) {
        var cue = start
        var lastMove: Long? = null
        var lastSeen = start
    }

    private class Drop(val before: Long, val split: Long, val setups: List<Input>) {
        var retry: Retry? = null

        fun confirm(pose: Input, time: Long, recent: List<Sample>): Proposal? {
            if (time - split < 2500) return null
            if (retry?.let { time - it.lastSeen > 1250 } == true) retry = null
            val effort = retry
            if (effort == null) {
                if (time - split <= 21000 && pose.gripping &&
                    setups.any { pose.matches(it) && DropReturns.steady(recent, recent.lastIndex, it) }
                ) {
                    // The matching tolerance can exceed the size of the move. Measure
                    // from the actual returning grip instead of the original one.
                    retry = Retry(pose, time)
                }
                return null
            }
            if (time - effort.start <= 1000 && pose.matches(effort.setup)) effort.cue = time
            val moved = pose.reaching && pose.score >= 0.60 && pose.above(effort.setup)
            if (moved || pose.matches(effort.setup)) effort.lastSeen = time
            val previous = effort.lastMove
            effort.lastMove = if (moved) time else null
            if (!moved || previous == null || time - previous > 500) return null
            return Proposal(before, split, effort.cue, time)
        }
    }

    private class DropReturns {
        private val history = ArrayDeque<Sample>()
        private var pending: Drop? = null
        private var lastLanding: Long? = null
        val proposals = mutableListOf<Proposal>()

        companion object {
            fun steady(frames: List<Sample>, through: Int, setup: Input): Boolean =
                (maxOf(0, through - 5)..through).count { frames[it].pose?.matches(setup) == true } >= 4
        }

        private fun landing(reach: Input, setup: Input, ground: Int): Long? {
            var paired = false
            var leg = false
            var released = 0
            var last: Long? = null
            for (index in ground until history.size) {
                val sample = history[index]
                val pose = sample.pose ?: continue
                // Never cut inside a return to the same setup.
                if (pose.matches(setup)) break
                if (pose.score > 0.55 || pose.hip.y - reach.hip.y < 0.10 || pose.hip.y - setup.hip.y < 0.04) continue
                if (pose.visibleLeg) leg = true
                if (!pose.below(reach) || pose.highest - setup.highest < 0.06) continue
                released++
                if (pose.left != null && pose.right != null) paired = true
                last = sample.time
            }
            return if (released >= 3 && paired && leg) last else null
        }

        // Eight samples leave room for missing wrists on impact, but at least one
        // must show both hands down. A hip dip alone could be a rest on the wall.
        private fun drop(): Drop? {
            val ground = history.size - 8
            if (ground < 4 || lastLanding?.let { history[ground].time - it < 2000 } == true) return null
            val first = history[ground].pose ?: return null
            for (peak in ground - 1 downTo ground - 4) {
                val reach = history[peak].pose ?: continue
                if (reach.hip.y - reach.highest < 0.12 || reach.score < 0.5 || !first.below(reach)) continue
                val setups = mutableListOf<Input>()
                var lastSeen = history[peak].time
                var cut: Long? = null
                for (index in peak - 1 downTo maxOf(0, peak - 72)) {
                    val setup = history[index].pose ?: continue
                    if (lastSeen - history[index].time > 1250) break
                    lastSeen = history[index].time
                    if (!setup.gripping || !reach.above(setup) || !steady(history, index, setup)) continue
                    if ((maxOf(0, peak - 3) until peak).none {
                            val prior = history[it].pose
                            prior != null && prior.reaching && prior.above(setup)
                        }
                    ) continue
                    val end = landing(reach, setup, ground) ?: continue
                    setups.add(setup)
                    cut = minOf(cut ?: end, end)
                }
                val split = cut ?: continue
                val before = history.subList(maxOf(0, peak - 24), peak).lastOrNull {
                    it.time >= lastSeen && split - it.time >= 2500 && it.pose?.gripping == true
                } ?: continue
                if (before.time < (proposals.lastOrNull()?.after ?: 0L)) continue
                return Drop(before.time, split, setups)
            }
            return null
        }

        fun observe(frame: PoseFrame, pose: Input?, time: Long) {
            if (frame.people > 1) {
                history.clear()
                pending = null
                lastLanding = null
                return
            }
            history.addLast(Sample(time, pose))
            // 18 seconds of setups, five samples of lead-in, fall and landing.
            if (history.size > 90) history.removeFirst()
            drop()?.let {
                pending = it
                lastLanding = history[history.size - 8].time
            }
            val candidate = pending ?: return
            if (time - candidate.split > 41000) {
                pending = null
                return
            }
            // A missing hip can't start or confirm a retry. Both wrists can still
            // confirm the continuity of a grip that was already observed.
            val retry = candidate.retry
            if (retry != null && time - retry.lastSeen <= 1250 && retry.setup.keepsGrip(frame)) retry.lastSeen = time
            if (pose == null) return
            val proposal = candidate.confirm(pose, time, history) ?: return
            proposals.add(proposal)
            pending = null
            while (history.isNotEmpty() && history.first().time <= proposal.split) history.removeFirst()
        }
    }
}
