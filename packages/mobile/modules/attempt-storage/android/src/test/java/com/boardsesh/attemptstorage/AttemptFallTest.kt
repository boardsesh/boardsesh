package com.boardsesh.attemptstorage

import kotlin.math.max
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Replay-only recovery cases from AttemptFallTests and HandReleaseTests on iOS. */
class AttemptFallTest {
    private fun body(time: Double, hip: Double, left: Double, right: Double): PoseFrame = PoseFrame(
        time, 1, doubleArrayOf(0.4, left, 1.0), doubleArrayOf(0.6, right, 1.0), doubleArrayOf(0.5, hip, 1.0),
    )

    private fun movie(seconds: Int, sample: (Double) -> PoseFrame) = List(seconds * 8) { sample(it / 8.0) }

    @Test
    fun usesAFallBeforeWalkingBackToTheCamera() {
        val frames = movie(19) { time ->
            when {
                time < 2 -> PoseFrame(time, 0)
                time < 8.625 -> {
                    val hip = max(0.46, 0.8 - (time - 2) * 0.07)
                    body(time, hip, hip - 0.25, hip - 0.22)
                }
                time == 8.625 -> body(time, 0.59, 0.37, 0.29)
                time == 8.75 -> body(time, 0.68, 0.48, 0.33)
                time < 12 -> PoseFrame(time, 0)
                else -> {
                    val hip = if (time <= 16) 0.51 else 0.85
                    body(time, hip, if (time == 16.5) hip - 0.11 else hip, hip)
                }
            }
        }
        val late = mapOf("anchorMs" to 16000.0)
        val replay = mapOf("anchorMs" to 7750.0)
        fun checked(ending: List<PoseFrame>, hint: Map<String, Double> = late) = AttemptTrim.checkReplay(hint, ending, 19.0)
        assertEquals(replay, checked(frames))
        assertEquals(replay + ("matchReview" to 0.0), checked(frames, late + ("matchReview" to 0.0)))
        assertEquals(replay, checked(frames.map {
            it.copy(left = null, right = null, leftWrist = it.right, rightWrist = it.left)
        }))
        assertEquals(replay, checked(frames.map { if (it.t == 8.875) PoseFrame(it.t, 1) else it }))
        for (hint in listOf(late + ("rank" to 0.1), late + ("matchReview" to 1.0), late + ("unavailable" to 1.0))) {
            assertEquals(hint, checked(frames, hint))
        }
        for (change in listOf(
            body(8.625, 0.48, 0.37, 0.29), // Only one low hip.
            body(8.75, 0.68, 0.25, 0.48), // Different hands drop.
            PoseFrame(6.0, 0), PoseFrame(14.0, 2), body(12.0, 0.7, 0.5, 0.5), body(16.5, 0.7, 0.5, 0.7),
        )) {
            assertEquals(late, checked(frames.map { if (it.t == change.t) change else it }))
        }
        assertEquals(late, checked(frames.filterNot { it.t == 7.0 }))
        assertEquals(late, checked(frames.map { if (it.t in 12.0..15.0) it.copy(torso = null) else it }))
    }

    @Test
    fun initialCrouchCanGiveWayToASustainedReachButNeverOverridesAnExistingScore() {
        val setup = mapOf("anchorMs" to 0.0)
        val frames = movie(14) { time ->
            when {
                time < 1 -> body(time, 0.7, 0.65, 0.67)
                time < 6 -> body(time, 0.8, 0.68, 0.74)
                time <= 11 -> body(time, 0.68, 0.42, 0.48)
                time <= 12 -> body(time, 0.68, 0.42, 0.48).copy(right = null)
                else -> body(time, 0.66, 0.65, 0.65)
            }
        }
        fun replay(ending: List<PoseFrame>, hint: Map<String, Double> = setup) =
            AttemptTrim.checkReplay(hint, ending, 14.0)

        assertEquals(mapOf("anchorMs" to 12000.0), replay(frames))
        assertEquals(mapOf("anchorMs" to 8875.0), AttemptTrim.checkReplay(setup, frames.take(72), 9.0))
        assertEquals(mapOf("anchorMs" to 8824.0), AttemptTrim.checkReplay(setup, frames.take(72), 8.8751))
        for (hint in listOf(setup + ("rank" to 0.9), setup + ("matchReview" to 0.0), setup + ("unavailable" to 1.0))) {
            assertEquals(hint, replay(frames, hint))
        }
        assertEquals(setup, replay(frames.drop(3)))
        assertEquals(setup, replay(frames.dropLast(3)))
        assertEquals(setup, replay(frames.filterNot { it.t == 8.0 }))
        assertEquals(setup, replay(frames.map { if (it.t in 7.0..8.0) PoseFrame(it.t, 0) else it }))
        assertEquals(setup, replay(frames.map { if (it.t == 11.0) PoseFrame(it.t, 2) else it }))
        assertEquals(setup, replay(frames.map { if (it.t > 12) PoseFrame(it.t, 0) else it }))
    }

    @Test
    fun standingUpFromATraverseOffersOnlyAReplayAndNeverAbsorbsARetry() {
        fun traverse(time: Double): PoseFrame =
            if (time in 2.0..7.0) body(time, 0.72, 0.54, 0.51) else body(time, 0.65, 0.67, 0.65)
        val frames = movie(14, ::traverse)
        val manual = mapOf("anchorMs" to 750.0, "matchReview" to 0.0)
        fun replay(ending: List<PoseFrame>, hint: Map<String, Double> = emptyMap()) =
            AttemptTrim.checkReplay(hint, ending, 14.0)
        val recovered = mapOf("anchorMs" to 7000.0)
        assertEquals(recovered, replay(frames))
        assertEquals(recovered + ("matchReview" to 0.0), replay(frames, manual))
        assertEquals(recovered, replay(frames.map {
            it.copy(left = null, right = null, leftWrist = it.right, rightWrist = it.left)
        }))
        for (hint in listOf(
            mapOf("anchorMs" to 6000.0), manual + ("rank" to 0.95), manual + ("matchReview" to 1.0),
            mapOf("reviewOnlyCrowded" to 1.0), mapOf("unavailable" to 1.0),
        )) assertEquals(hint, replay(frames, hint))

        for (invalid in listOf(
            frames.map { if (it.t in 9.0..12.0) body(it.t, 0.72, 0.54, 0.51) else it },
            frames.map { if (it.t >= 7.5) body(it.t, 0.72, 0.54, 0.51) else it },
            frames.map { if (it.t > 7) body(it.t, 0.55, 0.54, 0.51) else it },
            frames.map { if (it.t > 7) it.copy(left = doubleArrayOf(0.4, 0.67, 0.1)) else it },
            frames.map { if (it.t == 1.0) PoseFrame(it.t, 2) else it },
            frames.filterNot { it.t in 7.0..7.25 }, frames.drop(2), frames.dropLast(1),
        )) {
            assertTrue(replay(invalid).isEmpty())
            assertEquals(manual, replay(invalid, manual))
        }
        for (duration in listOf(Double.NaN, Double.POSITIVE_INFINITY, -1.0, 4.0)) {
            assertTrue(AttemptTrim.checkReplay(emptyMap(), frames, duration).isEmpty())
            assertEquals(manual, AttemptTrim.checkReplay(manual, frames, duration))
        }
    }

    @Test
    fun seatedClimberNeedsAnUnbrokenHistoryAndAConfirmedLowering() {
        fun idle(time: Double) = body(time, 0.65, 0.66, 0.67)
        val prefix = List(14) { idle(it / 2.0) }
        val tail = movie(19) { offset ->
            val time = offset + 7.0
            when {
                time < 8 -> idle(time)
                time <= 9 -> body(time, 0.65, 0.53, 0.66)
                time <= 12 -> body(time, 0.79, 0.65, 0.66)
                time <= 19 -> body(time, 0.69, 0.48, 0.52)
                else -> idle(time)
            }
        }
        val setup = mapOf("anchorMs" to 9000.0)
        val replay = mapOf("anchorMs" to 19000.0)
        fun checked(ending: List<PoseFrame>, lead: List<PoseFrame>? = prefix) =
            AttemptTrim.checkReplay(setup, ending, 26.0, lead)
        assertEquals(replay, checked(tail))
        assertEquals(replay, checked(tail.map {
            if (it.t in 12.5..15.0) PoseFrame(it.t, 1, leftWrist = it.left) else it
        }))
        assertEquals(setup, checked(tail, null))
        assertEquals(setup, checked(tail, prefix.drop(3)))
        assertEquals(setup, checked(tail.map { if (it.t == 14.0) PoseFrame(it.t, 2) else it }))
        assertEquals(setup, checked(tail.map { if (it.t in 13.0..14.0) idle(it.t) else it }))
        assertEquals(setup, checked(tail.map { if (it.t > 19) it.copy(right = null) else it }))
        assertEquals(setup, checked(tail.map { if (it.t == 20.0) body(it.t, 0.7, 0.5, 0.71) else it }))
    }
}
