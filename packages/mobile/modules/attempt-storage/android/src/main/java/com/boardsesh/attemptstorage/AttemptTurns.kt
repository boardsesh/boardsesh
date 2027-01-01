package com.boardsesh.attemptstorage

import java.util.BitSet
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.roundToLong

/** Source-clock edit suggestions only. A pause says nothing about identity or outcome. */
internal class AttemptTurns {
    companion object {
        fun millis(seconds: Double) = (seconds * 1000).roundToLong()
    }

    class Point(val x: Double, val y: Double) {
        fun distance(other: Point) = hypot(x - other.x, y - other.y)

        companion object {
            fun from(joint: DoubleArray?): Point? {
                if (joint == null || joint.size != 3 || joint[2] < 0.2 || joint.any { it !in 0.0..1.0 }) return null
                return Point(joint[0], joint[1])
            }
        }
    }

    class Position(val time: Double, val hip: Point, val left: Point?, val right: Point?) {
        val pairedReach: Boolean
            get() = left != null && right != null &&
                hip.y - maxOf(left.y, right.y) >= 0.09 && hip.y - minOf(left.y, right.y) >= 0.15

        fun hand(onLeft: Boolean) = if (onLeft) left else right

        fun posture(): Posture {
            val hands = listOfNotNull(left, right).map { hip.y - it.y }
            return when {
                hands.any { it >= 0.10 } -> Posture.Reach(hip.y, hands.size == 2 && hands.all { it >= 0.055 })
                hands.size == 2 && hands.all { it <= 0.05 } -> Posture.Low
                else -> Posture.Unknown
            }
        }

        companion object {
            fun from(frame: PoseFrame): Position? {
                if (frame.people != 1) return null
                return Position(
                    frame.t, Point.from(frame.torso) ?: return null,
                    Point.from(frame.left) ?: Point.from(frame.leftWrist),
                    Point.from(frame.right) ?: Point.from(frame.rightWrist),
                )
            }
        }
    }

    sealed interface Posture {
        object Unknown : Posture
        object Low : Posture
        class Reach(val hip: Double, val paired: Boolean) : Posture
    }

    // A shake-out can look like a short rest. Require the same setup and move on
    // either side of a visible release of both hands.
    private class Retries {
        private class Move(
            val heldLeft: Boolean, val hold: Point, val target: Point, val setup: Double, val reach: Double,
            val sawApproach: Boolean, val sustained: Boolean,
        ) {
            fun repeats(earlier: Move): Boolean =
                (sawApproach || earlier.sawApproach || (sustained && earlier.sustained)) &&
                    heldLeft == earlier.heldLeft && hold.distance(earlier.hold) <= 0.05 &&
                    target.distance(earlier.target) <= 0.08
        }

        private class Pause(val moves: List<Move>, val split: Double)

        private val history = ArrayDeque<Position>()
        private val recent = mutableListOf<Move>()
        private var pending: Pause? = null
        private var lowCount = 0
        private var firstLow = 0.0
        private var highestHand = 1.0
        val proposals = mutableListOf<Proposal>()

        // Trace one stationary hand back to four setup samples and require the hips to move too.
        private fun move(holdingLeft: Boolean, reach: Position, next: Position): Move? {
            val hold = reach.hand(holdingLeft) ?: return null
            val target = reach.hand(!holdingLeft) ?: return null
            val steady = next.hand(holdingLeft) ?: return null
            val second = next.hand(!holdingLeft) ?: return null
            if (hold.distance(target) < 0.15 || hold.distance(steady) > 0.06 || target.distance(second) > 0.10) {
                return null
            }
            var run = 0
            var sawApproach = false
            var sustained = true
            for (index in history.indices.reversed()) {
                val pose = history[index]
                val hand = pose.hand(holdingLeft) ?: return null
                if (hand.distance(hold) > 0.06) return null
                val onTarget = pose.hand(!holdingLeft)?.let { it.distance(target) <= 0.10 }
                if (onTarget == false) sawApproach = true
                if (index >= history.size - 3 && (!pose.pairedReach || onTarget != true)) sustained = false
                if (pose.hip.y - hand.y < 0.15 || hand.distance(hold) > 0.05 || onTarget == true) {
                    run = 0
                    continue
                }
                run++
                if (run >= 4 && reach.time - pose.time >= 2.5 && reach.hip.distance(pose.hip) >= 0.05) {
                    return Move(holdingLeft, hold, target, pose.time, reach.time, sawApproach, sustained)
                }
            }
            return null
        }

        private fun lowered(pose: Position): Boolean {
            if (pose.left == null || pose.right == null || pose.hip.y - minOf(pose.left.y, pose.right.y) > 0.08) {
                lowCount = 0
                return false
            }
            if (lowCount == 0) {
                firstLow = pose.time
                highestHand = 1.0
            }
            lowCount++
            highestHand = minOf(highestHand, pose.left.y, pose.right.y)
            if (lowCount == 4) {
                // Both hands dropped at least 10% of the picture below the lower hold.
                val moves = recent.filter {
                    firstLow - it.reach <= 1.6 && highestHand >= maxOf(it.hold.y, it.target.y) + 0.10
                }
                pending = if (moves.isEmpty()) null else Pause(moves, (firstLow + pose.time) / 2)
                history.clear()
                recent.clear()
            }
            return lowCount >= 4
        }

        fun observe(pose: Position?) {
            if (pose == null) {
                history.clear()
                recent.clear()
                pending = null
                lowCount = 0
                return
            }
            if (lowered(pose)) return
            val previous = history.lastOrNull()
            if (pose.pairedReach && previous?.pairedReach == true) {
                recent.removeAll { previous.time - it.reach > 1.6 }
                checkMove(true, previous, pose)
                checkMove(false, previous, pose)
            }
            // At 4 Hz keep eight seconds of coordinates.
            history.addLast(pose)
            if (history.size > 33) history.removeFirst()
        }

        private fun checkMove(left: Boolean, previous: Position, pose: Position) {
            val next = move(left, previous, pose) ?: return
            recent.add(next)
            val pause = pending ?: return
            if (next.reach - pause.split > 15) return
            val earliest = proposals.lastOrNull()?.after ?: 0L
            val earlier = pause.moves.firstOrNull { millis(it.setup) >= earliest && next.repeats(it) } ?: return
            val before = millis(earlier.setup)
            val split = millis(pause.split)
            // Adjacent retries can share the middle try's setup if both previews fit.
            val setup = millis(next.setup)
            val after = if (setup - split >= 2500) setup else millis(next.reach)
            if (split - before < 2500 || after - split < 2500) return
            proposals.add(Proposal(before, split, after, millis(pose.time)))
            pending = null
        }
    }

    private class Reaches {
        var first: Double? = null
        var last: Double? = null
        private var raised = 0
        private var paired = 0
        private var minHip = 1.0
        private var maxHip = 0.0

        fun add(time: Double, reach: Posture.Reach) {
            if (first == null) first = time
            last = time
            raised++
            if (reach.paired) paired++
            minHip = minOf(reach.hip, minHip)
            maxHip = maxOf(reach.hip, maxHip)
        }

        fun supported(requireMovement: Boolean, minimumSpan: Double): Boolean {
            val start = first ?: return false
            val end = last ?: return false
            return raised >= 4 && paired >= 2 && end - start >= minimumSpan &&
                (!requireMovement || maxHip - minHip >= 0.05)
        }
    }

    class Proposal(
        val before: Long, val split: Long, val after: Long, val confirmedAt: Long,
        val precedingEffortStart: Long? = null,
    ) {
        companion object {
            // Keep existing cuts and cues when detectors find the same rest. Only compare with
            // other detectors since adjacent retries from a single one can share a setup.
            fun adding(extras: List<Proposal>, existing: List<Proposal>): List<Proposal> {
                if (existing.isEmpty()) return extras
                if (extras.isEmpty()) return existing
                val merged = mutableListOf<Proposal>()
                var index = 0
                for (extra in extras) {
                    while (index < existing.size && existing[index].split <= extra.split) {
                        merged.add(existing[index++])
                    }
                    val preceding = existing.getOrNull(index - 1)
                    if (preceding != null && preceding.confirmedAt > extra.before) {
                        // A quiet-wall detector can pool short gestures across a moving gap.
                        // Only another independent effort after its cue counts here.
                        val start = extra.precedingEffortStart ?: continue
                        if (start < preceding.after || start > extra.before) continue
                    }
                    if (index < existing.size && extra.confirmedAt > existing[index].before) continue
                    merged.add(extra)
                }
                merged.addAll(existing.subList(index, existing.size))
                return merged
            }
        }
    }

    // Require sustained reaching on both interleaved clocks, and for a visible rest,
    // enough movement to rule out somebody pointing out holds.
    private class Breaks(private val requireMovement: Boolean) {
        private class Mark(val before: Double, val split: Double)

        private var sides = Array(2) { Reaches() }
        private var pending: Mark? = null
        val proposals = mutableListOf<Proposal>()
        val last get() = sides.mapNotNull { it.last }.maxOrNull()
        private val first get() = sides.mapNotNull { it.first }.minOrNull()

        fun longestGap(time: Double): Double {
            val start = first ?: return 0.0
            return time - minOf(sides[0].last ?: start, sides[1].last ?: start)
        }

        private fun supported(minimumSpan: Double = 2.0) = sides.all { it.supported(requireMovement, minimumSpan) }

        fun separate(split: Double?, minimumSpan: Double = 2.0) {
            pending = if (split != null && supported(minimumSpan)) last?.let { Mark(it, split) } else null
            sides = Array(2) { Reaches() }
        }

        fun reach(phase: Int, time: Double, reach: Posture.Reach) {
            sides[phase].add(time, reach)
            val mark = pending ?: return
            if (!supported()) return
            pending = null
            val before = millis(mark.before)
            val after = millis(first ?: return)
            if (after - before < 5000) return
            val split = millis(mark.split).coerceIn(before + 2500, after - 2500)
            proposals.add(Proposal(before, split, after, millis(time)))
        }
    }

    // Longest uninterrupted run with both hands down. Missing joints do not count.
    private class Rest {
        private var start = 0.0
        private var length = 0
        private var longest = 0
        private var lower = 0.0
        private var upper = 0.0
        var lastWalkOff: Double? = null

        fun observe(posture: Posture, time: Double) {
            if (posture != Posture.Low) {
                length = 0
                return
            }
            if (length == 0) start = time
            length++
            if (length >= 6) lastWalkOff = time
            if (length > longest) {
                longest = length
                lower = start
                upper = time
            }
        }

        fun split(before: Double, after: Double): Double? {
            if (longest < 8) return null
            val point = maxOf(before + 2.5, minOf((lower + upper) / 2, after - 2.5))
            return point.takeIf { it >= lower + 0.2 && it <= upper - 0.2 }
        }
    }

    // A moving camera can disturb the middle of a long stretch of empty wall.
    // Require seven consecutive still samples on each clock for an off-centre cut.
    private class StillWall {
        private var start = 0.0
        private var length = 0
        private var longest = 0
        private var middle: Double? = null
        private val motion = BitSet()
        private var samples = 0

        fun observe(time: Double, moving: Boolean) {
            if (moving) motion.set(samples)
            samples++
            if (moving) {
                length = 0
                return
            }
            if (length == 0) start = time
            length++
            if (length >= 14 && length > longest) {
                longest = length
                middle = (start + time) / 2
            }
        }

        fun quietMiddle(): Boolean {
            val start = samples / 2 - 4
            if (start < 0 || start + 8 > samples) return false
            val firstMotion = motion.nextSetBit(start)
            return firstMotion < 0 || firstMotion >= start + 8
        }

        fun split(left: Double, right: Double) = middle?.takeIf { it - left >= 2.5 && right - it >= 2.5 }
    }

    private val empty = Breaks(requireMovement = false)
    private val visible = Breaks(requireMovement = true)
    private val departure = Breaks(requireMovement = true)
    private val still = Breaks(requireMovement = true)
    private val retries = Retries()
    private val changeover = AttemptChangeover()
    private val activity = ClimbActivity()
    private var wall = StillWall()
    private var returned: Double? = null
    private var rest = Rest()
    private var previousBody: Double? = null
    var nextSlot = 0
        private set

    fun add(frame: PoseFrame, moving: Boolean) {
        val time = frame.t
        require(time.isFinite() && time >= 0 && floor(time * 4 + 1e-8) == nextSlot.toDouble() && frame.people >= 0)
        val phase = nextSlot++ % 2
        val position = Position.from(frame)
        retries.observe(position)
        val posture = position?.posture() ?: Posture.Unknown
        changeover.observe(frame, position, posture, phase)
        activity.observe(frame)
        rest.observe(posture, time)
        val previous = previousBody
        if (frame.people == 0) {
            if (previous != null) wall.observe(time, moving)
            return
        }
        if (previous != null && time - previous >= 5) {
            val midpoint = (previous + time) / 2
            val quietCenter = wall.quietMiddle()
            if (quietCenter) empty.separate(midpoint)
            still.separate(if (quietCenter) null else wall.split(previous, time))
            // A visible walk-off can corroborate a short try even if the light changed.
            val walkedAway = rest.lastWalkOff?.let { previous - it <= 2 } == true &&
                departure.last?.let { previous - it < 5 } == true
            departure.separate(if (walkedAway) midpoint else null, minimumSpan = 1.5)
            returned = time
        }
        if (frame.people > 1) {
            empty.separate(null)
            visible.separate(null)
            still.separate(null)
            departure.separate(null)
            returned = null
            rest = Rest()
        } else if (posture is Posture.Reach) {
            empty.reach(phase, time, posture)
            val before = visible.last
            if (before != null && time - before >= 5) visible.separate(rest.split(before, time))
            // Don't pool short gestures across a second rest or a delayed return.
            if (departure.longestGap(time) > 2.1 || returned?.let { time - it >= 5 } == true) {
                departure.separate(null)
            }
            returned = null
            rest = Rest()
            visible.reach(phase, time, posture)
            if (still.longestGap(time) >= 5) still.separate(null)
            still.reach(phase, time, posture)
            departure.reach(phase, time, posture)
        }
        wall = StillWall()
        previousBody = time
    }

    fun finish(duration: Double): Map<String, Double> {
        require(nextSlot > 0 && duration.isFinite() && duration > (nextSlot - 1) / 4.0 && duration < (nextSlot + 1) / 4.0)
        val durationMs = millis(duration)
        val rests = Proposal.adding(visible.proposals, empty.proposals)
        val walks = Proposal.adding(departure.proposals, rests)
        val walls = Proposal.adding(still.proposals, walks)
        val repeats = Proposal.adding(retries.proposals, walls)
        // The final reach can confirm a changeover. Keep its cue inside the movie
        // even with 1 ms of difference between the listing and the opened file.
        val changes = changeover.proposals.filter { it.after < durationMs - 1 }
        val handovers = Proposal.adding(changes, repeats)
        val steps = Proposal.adding(activity.proposals(duration), handovers)
        val proposals = Proposal.adding(activity.returnsAfterDrop(duration), steps)
        return buildMap {
            for ((index, proposal) in proposals.withIndex()) {
                put("before$index", proposal.before.toDouble())
                put("split$index", proposal.split.toDouble())
                put("after$index", proposal.after.toDouble())
            }
            put("count", proposals.size.toDouble())
            put("durationMs", durationMs.toDouble())
        }
    }
}
