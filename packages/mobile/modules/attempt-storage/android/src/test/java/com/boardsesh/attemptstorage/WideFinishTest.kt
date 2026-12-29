package com.boardsesh.attemptstorage

import com.boardsesh.attemptstorage.WideFinish.Review
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WideFinishTest {
    private fun frame(time: Double, offset: Double = 0.0, handY: Double = 0.2, hipY: Double = 0.39) = PoseFrame(
        time, 1,
        left = doubleArrayOf(0.45 + offset, handY, 1.0), right = doubleArrayOf(0.55 + offset, handY, 1.0),
        torso = doubleArrayOf(0.5, hipY, 1.0),
        leftWrist = doubleArrayOf(0.45 + offset, 0.22, 1.0), rightWrist = doubleArrayOf(0.55 + offset, 0.22, 1.0),
    )

    private fun preview(score: Double = 0.65, anchor: Double = 8.0, rise: Double = 0.26, fall: Double = 0.28) =
        SendPreview(anchor, "ranked", doubleArrayOf(0.8, 0.0, fall, rise) + DoubleArray(11), score)

    private val frames = List(80) { frame(it / 8.0) }
    private val early = frames.map { if (it.t > 7.75) it.copy(people = 0) else it }
    private val late = frames.map { if (it.t in 6.0..<7.5) it.copy(people = 0) else it }

    @Test
    fun aSparsePauseCanOnlyAskForReview() {
        val sparse = SendPreview(8.0, "sparse")
        fun action(vararg poses: PoseFrame) = WideFinish.review(poses.toList(), 0.75, sparse)
        val pause = arrayOf(frame(5.5), frame(5.625), frame(5.75))
        assertEquals(Review.ASK, action(*pause))
        assertEquals(Review.NONE, action(frame(7.0), frame(7.1), frame(7.19)))
        assertEquals(Review.NONE, action(frame(7.0), frame(7.125), frame(7.38)))
        assertEquals(Review.NONE, action(frame(7.0), PoseFrame(7.1, 0), frame(7.15), frame(7.25)))
        assertEquals(Review.NONE, action(frame(5.49), frame(5.6), frame(5.73)))
        assertEquals(Review.NONE, action(*pause, frame(7.0, handY = 0.10), frame(7.125, handY = 0.10)))
        assertEquals(Review.ASK, action(*pause, frame(7.0, handY = 0.10)))
        assertEquals(Review.NONE, action(*pause, PoseFrame(6.0, 2)))
        assertEquals(Review.NONE, action(frame(7.0, hipY = 0.4), frame(7.125, hipY = 0.413), frame(7.25, hipY = 0.426)))
        assertEquals(Review.NONE, action(frame(7.0), frame(7.125, 0.03), frame(7.25, 0.06)))
    }

    @Test
    fun aLowScoreNeedsMatchingWristsInTwoViews() {
        val original = preview(0.28, rise = 0.0)
        assertEquals(Review.RECHECK, WideFinish.review(frames, 0.75, original))
        fun confirmed(mirror: List<PoseFrame>, second: SendPreview = preview(0.35, rise = 0.0)) =
            WideFinish.confirmsMatch(frames, mirror, 0.75, original, second)
        assertTrue(confirmed(frames))
        assertFalse(confirmed(frames, preview(anchor = 8.251)))
        assertFalse(confirmed(frames, preview(fall = 0.12)))
        assertFalse(confirmed(frames.map { frame(it.t + 0.001) }))
        val merged = frames.map { it.copy(rightWrist = it.leftWrist) }.toMutableList()
        assertFalse(confirmed(merged))
        merged[64] = frames[64]
        assertFalse(confirmed(merged))
        merged[63] = frames[63]
        assertTrue(confirmed(merged))
        merged[63] = frames[63].copy(rightWrist = null)
        assertFalse(confirmed(merged))
        assertTrue(confirmed(early) && confirmed(late))
        assertFalse(WideFinish.confirmsMatch(early, late, 0.75, original, original))
    }

    @Test
    fun aWideShotNeedsASustainedHoldAndEnoughMovement() {
        fun supports(
            mirror: List<PoseFrame> = frames,
            original: List<PoseFrame> = frames,
            second: SendPreview = preview(),
        ) = WideFinish.supports(original, mirror, 0.75, preview(), second)
        assertTrue(supports())
        assertTrue(supports(frames.map { it.copy(left = null, right = null) }))
        assertTrue(supports(second = preview(0.5, anchor = 8.25)))
        for (other in listOf(preview(0.49), preview(0.8), preview(anchor = 7.749), preview(rise = 0.14), preview(fall = 0.14))) {
            assertFalse(supports(second = other))
        }
        assertFalse(supports(frames.map { frame(it.t, handY = 0.28) }))
        assertFalse(supports(frames.map { frame(it.t + 0.001) }))
        assertFalse(supports(frames.map { if (it.t == 0.0) it.copy(people = 2) else it }))
        // Seven paired frames are still fewer than eight independent sightings.
        assertFalse(supports(frames.map { if (it.t in 7.25..8.0) it else it.copy(people = 0) }))
        assertTrue(supports(early) && supports(late))
        assertFalse(supports(early, original = late))
        assertFalse(supports(frames.map { if (it.t == 7.125 || it.t == 7.625) it.copy(people = 0) else it }))
        assertFalse(supports(frames.map { frame(it.t, offset = maxOf(0.0, it.t - 6.5) * 0.12) }))
    }

    @Test
    fun oneFixedViewMustSeeTheWholeHold() {
        fun glimpse(times: Set<Double>) = frames.map { sample ->
            if (sample.t >= 6.5 && sample.t !in times) sample.copy(right = null, rightWrist = null) else sample
        }
        val partial = glimpse(setOf(7.25, 7.625))
        fun agrees(first: List<PoseFrame>, second: List<PoseFrame>) =
            WideFinish.supports(first, second, 0.75, preview(), preview())
        assertTrue(agrees(frames, partial) && agrees(partial, frames))
        assertFalse(agrees(partial, partial))
        assertFalse(agrees(frames, glimpse(setOf(7.875))))
        assertFalse(agrees(frames, glimpse(setOf(7.125, 7.375))))
        val alternating = frames.mapIndexed { index, sample -> if (index % 2 == 0) partial[index] else sample }
        val complement = frames.mapIndexed { index, sample -> if (index % 2 == 0) sample else partial[index] }
        assertFalse(agrees(alternating, complement))
        assertFalse(agrees(frames, partial.map { it.copy(rightWrist = it.leftWrist) }))
        assertFalse(agrees(frames, partial.map {
            if (it.t == 7.5 || it.t == 7.75) it.copy(right = doubleArrayOf(0.55, 0.34, 1.0)) else it
        }))
    }

    @Test
    fun isolatedGapRequiresAPausedAlignedReflection() {
        val index = 58
        val masked = frames.toMutableList().apply { this[index] = PoseFrame(7.25, 0) }
        fun spans(mirror: List<PoseFrame>? = null) = WideFinish.spansGap(masked, index, 8.0, 0.75, mirror)
        assertTrue(spans())
        assertTrue(spans(frames))
        assertFalse(spans(frames.dropLast(1)))
        assertFalse(spans(frames.map { it.copy(torso = doubleArrayOf(0.15, 0.39, 1.0)) }))
        assertFalse(spans(frames.map { if (it.t == 7.25) it.copy(right = null, rightWrist = null) else it }))
        assertFalse(spans(frames.map { if (it.t == 7.25) it.copy(people = 2) else it }))
        assertFalse(WideFinish.spansGap(masked, index, 7.375, 0.75))
    }

    @Test
    fun pauseBeforeAMissDoesNotPromoteAnUncertainScore() {
        fun climb(reflected: Boolean) = frames.map { sample ->
            val time = sample.t
            val ascent = ((time - 3) / 3.5).coerceIn(0.0, 1.0)
            val hip = if (time >= 8.375) 0.66 else 0.66 - 0.27 * ascent
            val miss = time in 7.625..<8.375
            val left = if (!miss) hip - 0.16 else if (reflected) 0.32 else 0.19
            val right = if (!miss) hip - 0.16 else if (reflected) 0.19 else 0.32
            PoseFrame(
                time, 1,
                left = doubleArrayOf(0.45, left, 1.0), right = doubleArrayOf(0.55, right, 1.0),
                torso = doubleArrayOf(0.5, hip, 1.0),
                leftWrist = doubleArrayOf(0.45, left + 0.02, 1.0),
                rightWrist = doubleArrayOf(0.55, right + 0.02, 1.0),
            )
        }
        val original = climb(false)
        val mirror = climb(true)
        fun score(poses: List<PoseFrame>) = sendPreview(poses, 720, 960, 0.0, 10.0, SendRanker.model)
        val first = score(original)
        val second = score(mirror)
        for (reading in listOf(first, second)) {
            assertEquals(8.25, requireNotNull(reading.anchor), 0.0)
            assertTrue(requireNotNull(reading.score) in 0.5..<0.8)
        }
        assertFalse(WideFinish.supports(original, mirror, 0.75, first, second))
        assertFalse(WideFinish.confirmsMatch(original, mirror, 0.75, first, second))
    }
}
