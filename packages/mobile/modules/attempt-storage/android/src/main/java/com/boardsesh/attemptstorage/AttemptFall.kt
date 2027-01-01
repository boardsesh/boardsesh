package com.boardsesh.attemptstorage

import com.boardsesh.attemptstorage.AttemptTrim.handHeights
import com.boardsesh.attemptstorage.AttemptTrim.height
import com.boardsesh.attemptstorage.AttemptTrim.leftHand
import com.boardsesh.attemptstorage.AttemptTrim.millis
import com.boardsesh.attemptstorage.AttemptTrim.reach
import com.boardsesh.attemptstorage.AttemptTrim.rightHand
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

internal object AttemptFall {
    // An early crouch can leave too little history to score. Don't replace a verified
    // landing, score, warning or cut with this last-resort replay.
    fun afterSetup(replay: Map<String, Double>, ending: List<PoseFrame>, duration: Double): Map<String, Double> {
        val anchor = replay["anchorMs"] ?: return replay
        if (replay.size != 1 || !anchor.isFinite() || anchor < 0 || anchor >= 1000 ||
            !duration.isFinite() || duration <= 5 || duration > 19 || ending.isEmpty() ||
            ending.first().t < 0 || ending.first().t >= 0.25 || ending.last().t >= duration ||
            duration - ending.last().t >= 0.25 || ending.any { it.people !in 0..1 || !it.t.isFinite() } ||
            ending.zipWithNext().any { (before, after) -> after.t <= before.t || after.t - before.t > 0.2 }
        ) return replay
        val later = sustainedReach(ending, anchor / 1000, duration) ?: return replay
        // Keep a last-frame replay within either timeline even with a 50 ms library discrepancy.
        return mapOf("anchorMs" to min(millis(later), millis(duration) - 51))
    }

    private fun sustainedReach(frames: List<PoseFrame>, anchor: Double, duration: Double): Double? {
        val opening = frames.takeWhile { it.t < 1 }.mapNotNull(::reach)
        val before = opening.takeWhile { it.time <= anchor + 0.001 }
        if (before.size >= 2 || before.any { it.paired } || opening.count { it.paired } >= 2) return null
        val effort = frames.dropWhile { it.t < 1 }
        val reaches = effort.mapNotNull(::reach)
        val start = reaches.firstOrNull() ?: return null
        if (start.time > 1.6) return null
        val high = effort.filter { frame ->
            val hip = height(frame.torso) ?: return@filter false
            frame.people == 1 && handHeights(frame).any { it <= hip - 0.15 }
        }
        val last = high.lastOrNull() ?: return null
        if (last.t < 5 || duration - last.t > 3 || high.size < 2 || last.t - high[high.lastIndex - 1].t > 0.2) return null
        val climbing = reaches.takeWhile { it.time <= last.t }
        if (climbing.count { last.t - it.time <= 1.6 && it.paired } < 2 ||
            climbing.zipWithNext().any { (prior, next) -> next.time - prior.time > 0.6 }
        ) return null

        // A landing can hide both hands. Keep tracking the hips between reaches.
        var highest = start.hip
        for (frame in effort) {
            if (frame.t !in start.time..last.t || frame.people != 1) continue
            val hip = height(frame.torso) ?: continue
            if (hip > highest + 0.12) return null
            highest = min(highest, hip)
        }

        // Require both hands down twice, unless the recording ends with a hand still up.
        var lowered = false
        val firstReach = opening.firstOrNull()?.time ?: start.time
        for (frame in frames) {
            if (frame.t < firstReach) continue
            val hands = handHeights(frame)
            val hip = height(frame.torso)
            val down = frame.people == 1 && hands.size == 2 && hip != null && hands.all { it >= hip - 0.075 }
            if (lowered && down) {
                if (frame.t <= last.t || frame.t - last.t > 1 || reaches.any { it.time > frame.t && it.paired }) return null
                return last.t
            }
            lowered = down
        }
        return last.t.takeIf { duration - it < 0.25 }
    }

    private fun dropped(hand: (PoseFrame) -> Double?, hip: Double, frames: List<PoseFrame>): Boolean {
        val start = frames.firstOrNull() ?: return false
        val raised = hand(start) ?: return false
        var previous = start.t
        var lowered = false
        for (index in 1 until frames.size) {
            val frame = frames[index]
            val elapsed = frame.t - start.t
            if (elapsed > 0.8 || frame.t - previous > 0.2 || frame.people != 1) break
            previous = frame.t
            val low = height(frame.torso)
            val palm = hand(frame)
            if (elapsed < 0.30 || low == null || low < hip + 0.04 || palm == null || palm < raised + 0.12) {
                lowered = false
                continue
            }
            // Confirm the same hand and hips in two consecutive observations.
            if (lowered && palm >= low - 0.10) return true
            lowered = true
        }
        return false
    }

    fun dropsFromWall(frames: List<PoseFrame>, hip: Double) =
        dropped(::leftHand, hip, frames) || dropped(::rightHand, hip, frames)

    // Missing joints alone cannot establish a fall. Require a continuous climb
    // and a measured descent just before the climber leaves the frame.
    fun fallBeforeExit(ending: List<PoseFrame>, anchor: Double): Double? {
        val start = ending.indexOfFirst { reach(it) != null }
        if (start < 0) return null
        val climb = ending.drop(start).takeWhile { reach(it) != null }
        if (climb.size < 2) return null
        val prior = climb[climb.lastIndex - 1]
        val last = climb.last()
        if (last.t - climb.first().t < 2.5 || anchor - last.t < 5 ||
            climb.zipWithNext().any { (before, after) -> after.t - before.t > 0.2 }
        ) return null

        // Allow one last glimpse without a torso before three empty samples.
        var after = ending.drop(start + climb.size)
        val next = after.firstOrNull()
        if (next != null && next.people == 1 && height(next.torso) == null) after = after.drop(1)
        if (after.size < 3 || after.take(3).any { it.people != 0 } || after[2].t - last.t > 0.6 ||
            !looksLikeWalkBack(after, last.t, anchor)
        ) return null
        val highest = climb.mapNotNull { height(it.torso) }.minOrNull() ?: return null
        val firstLow = height(prior.torso) ?: return null
        val secondLow = height(last.torso) ?: return null
        if (secondLow < firstLow) return null
        for ((before, release) in climb.zipWithNext()) {
            if (last.t - release.t !in 0.3..1.0) continue
            val first = reach(before) ?: continue
            val second = reach(release) ?: continue
            if (!first.paired || !second.paired || abs(first.hip - second.hip) > 0.04 ||
                second.hip > highest + 0.04 || firstLow - second.hip < 0.09
            ) continue
            fun followsHip(hand: (PoseFrame) -> Double?): Boolean {
                val raised = hand(before) ?: return false
                val high = hand(release) ?: return false
                val lower = hand(prior) ?: return false
                val low = hand(last) ?: return false
                return min(lower, low) - max(raised, high) >= 0.12
            }
            if (followsHip(::leftHand) || followsHip(::rightHand)) return release.t
        }
        return null
    }

    private fun looksLikeWalkBack(frames: List<PoseFrame>, fall: Double, anchor: Double): Boolean {
        var previousReach = fall
        val unclear = mutableListOf<Double>()
        var handsDown = 0
        for (frame in frames) {
            if (frame.people != 1) continue
            val hands = handHeights(frame)
            val hip = height(frame.torso)
            if (hip == null || hands.isEmpty()) {
                // Five unclear samples within a second can hide a second effort.
                unclear += frame.t
                if (unclear.size >= 5 && frame.t - unclear[unclear.size - 5] <= 1) return false
                continue
            }
            if (frame.t in anchor - 0.3..anchor + 0.001 && hands.all { it >= hip - 0.075 }) handsDown++
            val next = reach(frame) ?: continue
            if (next.paired || next.time - previousReach <= 2.1) return false
            if (next.time in anchor - 1.6..anchor + 0.8 &&
                (next.time <= anchor + 0.3 || hands.any { it < hip - 0.12 })
            ) return false
            previousReach = next.time
        }
        return handsDown >= 2
    }

    // A hand can already be raised on the approach to a sit start. Never
    // bridge a prior paired reach or a separate visit.
    fun seatedReplay(ending: List<PoseFrame>, lead: List<PoseFrame>, anchor: Double, duration: Double): Double? {
        val drop = ending.firstOrNull { abs(it.t - anchor) < 0.002 } ?: return null
        val standing = height(drop.torso) ?: return null
        if (drop.people != 1 || duration - anchor < 5 || AttemptTrim.observations(lead, ending, duration) == null) return null
        val frames = lead + ending
        val approach = frames.takeWhile { it.t <= drop.t }.mapNotNull(::reach)
        if (approach.isEmpty() || approach.any { it.paired || drop.t - it.time > 2.5 || abs(it.hip - standing) > 0.075 }) {
            return null
        }
        val reaches = ending.dropWhile { it.t <= drop.t }.mapNotNull(::reach)
        val paired = reaches.filter { it.paired }
        val first = paired.firstOrNull() ?: return null
        val pull = paired.firstOrNull { it.hip >= standing + 0.09 } ?: return null
        val last = paired.last()
        if (pull.time - first.time > 1 || pull.time - drop.t > 4 || AttemptTrim.separateVisit(frames, pull.time) ||
            last.time - pull.time < 5 || paired.count { last.time - it.time <= 2.5 } < 2
        ) return null
        val low = reaches.filter { it.time - pull.time in 0.0..1.6 }.maxOfOrNull { it.hip } ?: return null
        if (reaches.none { it.time > pull.time + 1.6 && it.time <= last.time && low - it.hip >= 0.05 }) return null

        // A visible hand can bridge a missing hip, but a long gap or rest can hide a retry.
        var seen = first.time
        var lastHip = first.hip
        var previousLowHands = 0
        var settled = false
        for (frame in ending) {
            if (frame.t < first.time) continue
            val hip = height(frame.torso)
            val hands = handHeights(frame)
            if (frame.t <= last.time) {
                if (frame.t - seen > 2.1) return null
                if (frame.people == 1 && hip != null) lastHip = hip
                if (frame.people == 1 && hands.any { it <= lastHip - 0.075 }) seen = frame.t
            } else if ((settled || frame.t - last.time > 1.5) && reach(frame) != null) {
                return null
            }
            // At least one of the two samples must show both hands at the waist.
            val down = frame.people == 1 && hip != null && hands.all { it >= hip - 0.075 }
            val lowHands = if (down) hands.size else 0
            if (previousLowHands + lowHands >= 3 && !settled) {
                if (frame.t <= last.time || frame.t - last.time > 2.1) return null
                settled = true
            }
            previousLowHands = lowHands
        }
        return last.time.takeIf { settled }
    }
}
