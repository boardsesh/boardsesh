package com.boardsesh.attemptstorage

import com.boardsesh.attemptstorage.AttemptTurns.Companion.millis
import com.boardsesh.attemptstorage.AttemptTurns.Position
import com.boardsesh.attemptstorage.AttemptTurns.Posture
import com.boardsesh.attemptstorage.AttemptTurns.Proposal
import kotlin.math.abs

/** A walk out and an entry at either edge, too close together for the five-second empty-wall check. */
internal class AttemptChangeover {
    private class Effort {
        var start: Double? = null
        var last: Double? = null
        private var raised = 0
        private var paired = 0
        private var minX = 1.0
        private var maxX = 0.0
        private var minY = 1.0
        private var maxY = 0.0

        fun add(pose: Position, both: Boolean) {
            if (start == null) start = pose.time
            last = pose.time
            raised++
            if (both) paired++
            minX = minOf(minX, pose.hip.x)
            maxX = maxOf(maxX, pose.hip.x)
            minY = minOf(minY, pose.hip.y)
            maxY = maxOf(maxY, pose.hip.y)
        }

        fun supported(): Boolean {
            val first = start ?: return false
            val end = last ?: return false
            if (end - first < 2.5 || raised < 6 || paired < 3) return false
            // A steep wall can show mostly sideways travel.
            return maxY - minY >= 0.08 || (maxY - minY >= 0.04 && maxX - minX >= 0.12)
        }
    }

    // Both hands down through a continuous walk. Allow small steps but no
    // jumps, changes of direction or guesses about a missing hand.
    private class Walk {
        private class Steps(val first: Double) {
            private var previous = first
            var count = 1

            fun advance(x: Double): Boolean {
                val step = x - previous
                if (abs(step) > 0.15 || (previous - first) * step < 0) return false
                count++
                previous = x
                return true
            }
        }

        private var steps: Steps? = null
        private var exitLeft: Boolean? = null
        private var walkingUntil = 0.0
        private var backInCenter = 0
        private var elevated = false
        private var needsDrop = false
        private var lowSamples = 0
        var lastEdge: Double? = null
            private set
        private var lastReach: Double? = null
        val before get() = if (needsDrop) null else lastReach

        fun observe(pose: Position?, posture: Posture, reach: Double?): Walk {
            if (pose == null) {
                backInCenter = 0
                lowSamples = 0
                elevated = false
                steps = null
                return this
            }
            val x = pose.hip.x
            if (posture == Posture.Low && reach != null && pose.time - reach <= 3) {
                val path = steps?.takeIf { it.advance(x) } ?: Steps(x)
                steps = path
                if (path.count >= 4 && abs(x - path.first) >= 0.10) {
                    lastReach = reach
                    exitLeft = x < path.first
                    walkingUntil = pose.time + 1
                    lastEdge = null
                    backInCenter = 0
                    needsDrop = false
                }
            } else {
                steps = null
            }
            val left = exitLeft ?: return this
            // Successive high reaches could still be climbing. Even an arm
            // swing needs two consecutive samples with both hands down.
            if (posture is Posture.Reach) {
                val high = posture.paired || listOfNotNull(pose.left, pose.right).any { pose.hip.y - it.y >= 0.15 }
                if (high && elevated) return Walk()
                elevated = high
                needsDrop = true
                lowSamples = 0
            } else {
                elevated = false
                if (posture == Posture.Low) {
                    lowSamples++
                    if (lowSamples >= 2) needsDrop = false
                } else {
                    lowSamples = 0
                }
            }
            val distance = if (left) x else 1 - x
            if (distance <= 0.20 && (lastEdge != null || pose.time <= walkingUntil)) lastEdge = pose.time
            // One estimate can jump back to the middle. Two invalidate the exit.
            backInCenter = if (distance >= 0.35) backInCenter + 1 else 0
            return if (backInCenter >= 2) Walk() else this
        }
    }

    private class Arrival(val before: Double, val split: Double, val arrival: Double) {
        private var samples = 0
        private var previousEdge: Boolean? = null
        var entered = false

        fun observe(pose: Position?) {
            if (samples >= 4) return
            samples++
            val x = pose?.hip?.x
            if (x == null || (x > 0.20 && x < 0.80)) {
                previousEdge = null
                return
            }
            val left = x <= 0.20
            if (previousEdge == left) entered = true
            previousEdge = left
        }
    }

    private var sides = Array(2) { Effort() }
    private var walk = Walk()
    private var vacant = 0
    private var lastBody: Double? = null
    private var pending: Arrival? = null
    val proposals = mutableListOf<Proposal>()

    private fun separate(time: Double) {
        pending = null
        val previous = lastBody
        val before = walk.before
        val edge = walk.lastEdge
        if (vacant >= 4 && previous != null && time - previous < 5 && before != null && edge != null &&
            previous - edge <= 0.8 && previous - before <= 7
        ) {
            pending = Arrival(before, (previous + time) / 2, time)
        }
        sides = Array(2) { Effort() }
        walk = Walk()
        vacant = 0
    }

    fun observe(frame: PoseFrame, pose: Position?, posture: Posture, phase: Int) {
        if (frame.people == 0) {
            vacant++
            return
        }
        if (vacant > 0 || frame.people != 1) separate(frame.t)
        lastBody = frame.t
        if (frame.people != 1) {
            pending = null
            return
        }
        val central = pose != null && pose.hip.x in 0.25..0.75
        if (pending?.entered == false && central) pending = null
        pending?.observe(pose)

        val before = if (sides.all { it.supported() }) sides.mapNotNull { it.last }.maxOrNull() else null
        walk = walk.observe(pose, posture, before)
        if (pose == null || !central || posture !is Posture.Reach) return
        walk = Walk()
        val first = sides.mapNotNull { it.start }.minOrNull() ?: frame.t
        if (sides.any { frame.t - (it.last ?: first) > 2.1 }) {
            pending = null
            sides = Array(2) { Effort() }
        }
        sides[phase].add(pose, posture.paired)
        val entry = pending ?: return
        if (!sides.all { it.supported() }) return
        val after = sides.mapNotNull { it.start }.minOrNull() ?: return
        pending = null
        if (!entry.entered || after - entry.arrival > 4) return
        val left = millis(entry.before)
        val split = millis(entry.split)
        val confirmed = millis(frame.t)
        if (split - left < 2500 || confirmed - split < 2500) return
        // Keep the cut in the vacant interval. For a quick entry use the
        // confirming reach for the second preview instead of the first one.
        val firstReach = millis(after)
        val right = if (firstReach - split >= 2500) firstReach else confirmed
        proposals.add(Proposal(left, split, right, confirmed))
    }
}
