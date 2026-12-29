package com.boardsesh.attemptstorage

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FramedFinishTest {
    // The same high contrast strip as FramedFinishTests.swift, in display orientation.
    private fun strip(height: Int = 257, width: Int = 257, pixel: (Int, Int) -> Int) =
        WallTexture.profile(width, height) { y, line ->
            for (x in line.indices) line[x] = pixel(x, y) * 0x010101 or 0xff000000.toInt()
        }

    private fun texture() = requireNotNull(strip { x, y -> if (y < 257 / 3) (x * 79 + y * 93) % 255 else 0 })

    @Test
    fun medianContrastRejectsMatEdgesAndOneOffTexture() {
        val bands = texture()
        assertEquals(24, bands.size)
        assertTrue(bands.take(7).all { it > 0.5 })
        assertTrue(bands.takeLast(15).all { it == 0.0 })
        val horizontal = requireNotNull(strip { _, y -> if (y < 128) 240 else 0 })
        assertTrue(horizontal.all { it == 0.0 })
        assertNull(strip(width = 48) { _, _ -> error("Too narrow") })
        assertNull(strip(height = 128) { _, _ -> error("Too short") })
        assertNull(WallTexture.combine(listOf(horizontal, bands, horizontal)))
        assertNull(WallTexture.combine(listOf(bands, bands)))
        val profile = requireNotNull(WallTexture.combine(listOf(bands, horizontal, bands)))
        assertArrayEquals(profile, WallTexture.combine(listOf(bands, bands, bands)), 0.0)
        assertEquals(listOf(0, 74, 148), WallTexture.slots(19.0))
        assertTrue(WallTexture.slots(1.9).isEmpty())
    }

    @Test
    fun projectionReproducesAppleOffsetsAndRequiresAnUprightWall() {
        val profile = DoubleArray(24) { 1.0 }
        val model = FramedFinish.projection
        val adjusted = requireNotNull(model.ranker(profile))
        assertEquals(15.815543906609932, adjusted.weights[0], 1e-10)
        assertEquals(-13.195987648072494, adjusted.bias, 1e-10)
        assertEquals(model.base.weights.drop(1), adjusted.weights.drop(1))
        assertNull(model.ranker(null))
        assertNull(model.ranker(doubleArrayOf(1.0, 2.0)))
        assertNull(model.ranker(profile.copyOf().apply { this[1] = Double.NaN }))
        assertNull(model.copy(top = model.bottom, bottom = model.top).ranker(profile))
        assertNull(model.copy(base = LateReach.model).ranker(profile))
    }

    private fun frame(time: Double) = PoseFrame(
        time, 1,
        torso = doubleArrayOf(0.5, 0.55, 0.9),
        leftWrist = doubleArrayOf(0.45, 0.2, 0.9),
        rightWrist = doubleArrayOf(0.55, 0.2, 0.9),
    )

    private fun preview(score: Double = 0.65, evidence: Double = 1.0) =
        SendPreview(1.0, "ranked", doubleArrayOf(0.8, evidence) + DoubleArray(13), score)

    private val pair = listOf(frame(0.75), frame(0.875))

    @Test
    fun fittedProjectionWaitsForAllThreeScheduledFrames() {
        val framing = FramedFinish(start = 1.0, duration = 2.0)
        fun supported() = framing.supports(pair, pair, 1.0, preview(), preview())
        framing.observe(1.0) { texture() }
        framing.observe(1.05) { error("Repeated slot") }
        framing.observe(1.75) { texture() }
        assertFalse(supported())
        framing.observe(2.5) { texture() }
        assertTrue(supported())
    }

    @Test
    fun twoHandEvidenceMustBeVisibleAtTheSameTimeInBothViews() {
        val adjusted = SendRanker(doubleArrayOf(0.0, 2.0) + DoubleArray(13), 0.0)
        fun accepts(
            frames: List<PoseFrame> = pair,
            mirror: List<PoseFrame> = frames,
            first: SendPreview = preview(),
            second: SendPreview = preview(),
        ) = FramedFinish.supports(frames, mirror, 1.0, first, second, adjusted)
        assertTrue(accepts())
        assertFalse(accepts(first = preview(0.8)))
        assertFalse(accepts(first = preview(0.499)))
        assertFalse(accepts(second = preview(0.8)))
        assertFalse(accepts(second = preview().copy(anchor = 1.3)))
        assertFalse(accepts(mirror = listOf(pair[0], frame(0.9))))
        assertFalse(accepts(mirror = listOf(pair[0], pair[1].copy(people = 2))))
        assertFalse(accepts(mirror = listOf(pair[0], pair[1].copy(rightWrist = null))))
        assertFalse(accepts(mirror = listOf(pair[0], pair[1].copy(torso = doubleArrayOf(0.5, 0.22, 0.9)))))
        assertFalse(accepts(listOf(frame(0.625), frame(0.875))))
        assertFalse(accepts(listOf(pair[0], pair[0])))
        assertFalse(accepts(listOf(frame(0.5), frame(0.625))))
        assertTrue(accepts(second = preview(0.4, evidence = 0.0)))
        assertTrue(accepts(first = preview(0.5, evidence = 0.0)))
        assertFalse(accepts(second = preview(evidence = -0.1)))
        assertFalse(accepts(first = preview(evidence = 0.0), second = preview(evidence = 0.0)))
        assertFalse(accepts(first = preview().copy(anchor = Double.NaN)))
        assertFalse(accepts(second = preview(evidence = Double.POSITIVE_INFINITY)))
        assertFalse(accepts(second = preview().copy(features = DoubleArray(0))))
    }
}
