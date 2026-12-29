package com.boardsesh.attemptstorage

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class SendRankerTest {
    // Same motion and numeric reference as LateReachTests.swift.
    private fun climb(mirrored: Boolean = false) = List(80) { index ->
        val time = index / 8.0
        val progress = ((time - 4) / 3.75).coerceIn(0.0, 1.0)
        val hip = if (time < 8.375) 0.36 + 0.30 * (1 - progress) else 0.66
        val x = if (mirrored) 0.54 else 0.46
        PoseFrame(
            time, 1,
            left = doubleArrayOf(x, hip - 0.23, 1.0),
            right = doubleArrayOf(1 - x, hip - 0.23, 1.0),
            torso = doubleArrayOf(0.5, hip, 1.0),
            leftWrist = doubleArrayOf(x, hip - 0.21, 1.0),
            rightWrist = doubleArrayOf(1 - x, hip - 0.21, 1.0),
        )
    }

    private fun read(frames: List<PoseFrame>, window: ReachWindow = ReachWindow.STANDARD) =
        sendPreview(
            frames, 720, 960, 0.0, 10.0,
            if (window == ReachWindow.STANDARD) SendRanker.model else LateReach.model, window,
        )

    @Test
    fun bothFittedModelsReproduceAppleReleaseAndScores() {
        val front = climb()
        val flipped = climb(mirrored = true)
        val first = read(front)
        val second = read(flipped)
        val late = read(front, ReachWindow.LATE)
        assertEquals(8.25, requireNotNull(first.anchor), 0.0)
        assertEquals(first.anchor, late.anchor)
        assertEquals(0.7262406477, requireNotNull(first.score), 1e-8)
        assertEquals(0.8126672959, requireNotNull(late.score), 1e-8)
        assertFalse(WideFinish.supports(front, flipped, 0.75, first, second))
        assertTrue(LateReach.supports(front, flipped, 720, 960, 0.0, 10.0, first, second))
        // An unscored pass retains the features and anchor for trimming.
        val unscored = sendPreview(front, 720, 960, 0.0, 10.0)
        assertEquals(first.anchor, unscored.anchor)
        assertArrayEquals(first.features, unscored.features, 0.0)
        assertNull(unscored.score)
    }

    @Test
    fun anUnreliablePalmFallsBackToItsOwnVisibleWrist() {
        val frames = climb()
        val wrists = read(frames.map { it.copy(left = null, right = null) })
        val weak = read(frames.map {
            it.copy(left = doubleArrayOf(0.3, 0.8, 0.19), right = doubleArrayOf(0.4, -0.1, 1.0))
        })
        assertEquals("ranked", wrists.reason)
        assertEquals(wrists.score, weak.score)
        val missing = read(frames.map {
            it.copy(left = doubleArrayOf(0.3, Double.NaN, 1.0), leftWrist = doubleArrayOf(0.4, 0.7, 0.19))
        })
        assertEquals("sparse", missing.reason)
        assertEquals(wrists.anchor, missing.anchor)
        assertNull(missing.score)
        val alternating = frames.mapIndexed { index, frame ->
            if (index % 2 == 0) frame.copy(left = null, leftWrist = null)
            else frame.copy(right = null, rightWrist = null)
        }
        assertEquals("sparse", read(alternating).reason)
    }

    @Test
    fun incompleteCrowdedAndFlatClipsStayUnranked() {
        val frames = climb()
        assertEquals("incomplete", read(frames.drop(2)).reason)
        assertEquals("incomplete", read(frames.dropLast(1)).reason)
        assertEquals("multiple_people", read(frames.map { if (it.t == 1.0) it.copy(people = 2) else it }).reason)
        assertEquals("no_release", read(frames.map { it.copy(torso = null) }).reason)
        assertEquals("no_release", read(frames.map { it.copy(people = 0) }).reason)
        assertThrows(IllegalArgumentException::class.java) { read(frames.take(1) + frames) }
        assertThrows(IllegalArgumentException::class.java) { SendRanker.model.rank(DoubleArray(14)) }
        assertThrows(IllegalArgumentException::class.java) { SendRanker.model.rank(DoubleArray(15) { Double.NaN }) }
        assertThrows(IllegalArgumentException::class.java) { LateReach.model.rank(DoubleArray(15)) }
    }

    @Test
    fun lateSupportRequiresTwoAlignedViewsAndAnUnchangedRelease() {
        val front = climb()
        val flipped = climb(true)
        val first = read(front)
        val second = read(flipped)
        fun supports(
            mirror: List<PoseFrame> = flipped,
            preview: SendPreview = second,
            weights: SendRanker = LateReach.model,
        ) = LateReach.supports(front, mirror, 720, 960, 0.0, 10.0, first, preview, weights)

        assertFalse(supports(weights = SendRanker.model))
        assertFalse(supports(preview = second.copy(score = 0.499)))
        assertFalse(supports(preview = second.copy(score = 0.8)))
        assertFalse(supports(preview = second.copy(anchor = 8.125)))
        assertFalse(supports(preview = second.copy(anchor = 8.51)))
        assertFalse(supports(flipped.dropLast(1)))
        assertFalse(supports(flipped.map { if (it.t == 1.125) it.copy(t = 1.126) else it }))
        assertFalse(supports(flipped.map { if (it.t == 1.125) it.copy(people = 2) else it }))
        val strong = SendRanker(DoubleArray(15), 9.0, ReachWindow.LATE)
        assertTrue(supports(weights = strong))
        assertFalse(supports(weights = strong.copy(bias = 0.0)))
        for (retain in listOf(emptySet(), setOf(62, 64, 66), setOf(62, 63))) {
            val missed = flipped.mapIndexed { index, frame ->
                if (index in 62..67 && index !in retain) frame.copy(right = doubleArrayOf(0.46, 0.34, 1.0))
                else frame
            }
            assertFalse(supports(missed, weights = strong))
        }
    }

    @Test
    fun finalOneHandedMoveRulesOutLateSupportEvenWithTwoHighScores() {
        fun higher(point: DoubleArray?) = point?.let { doubleArrayOf(it[0], it[1] - 0.08, it[2]) }
        fun miss(mirrored: Boolean) = climb(mirrored).map { frame ->
            when {
                frame.t !in 8.125..8.25 -> frame
                mirrored -> frame.copy(right = higher(frame.right), rightWrist = higher(frame.rightWrist))
                else -> frame.copy(left = higher(frame.left), leftWrist = higher(frame.leftWrist))
            }
        }
        val front = miss(false)
        val flipped = miss(true)
        for (frames in listOf(front, flipped)) {
            assertTrue(requireNotNull(read(frames, ReachWindow.LATE).score) >= 0.8)
            assertTrue(requireNotNull(read(frames).score) in 0.5..<0.8)
        }
        assertFalse(LateReach.supports(front, flipped, 720, 960, 0.0, 10.0, read(front), read(flipped)))
    }
}
