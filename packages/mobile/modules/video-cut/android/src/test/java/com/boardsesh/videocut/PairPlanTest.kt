package com.boardsesh.videocut

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class PairPlanTest {
    private val whole = PairRect(0.0, 0.0, 1.0, 1.0)

    private fun side(
        segments: List<PairSegment>, keyframes: List<PairKeyframe> = emptyList(), frame: PairRect = whole
    ) = PairSide("file:///a.mp4", whole, frame, whole, flipped = false, segments, keyframes)

    private fun request(seconds: Double, first: PairSide = side(listOf(PairSegment(0.0, seconds, 0.0, seconds)))) =
        PairRequest(1080, 1920, seconds, listOf(first, first), emptyList(), maxBytes = null)

    /** The frame of a video with a steady rate that shows in each frame of the export. */
    private fun shown(side: PairSide, frames: IntRange, rate: Int = 30) = frames.map { frame ->
        val latest = side.latestFrameUs(frame / 30.0)
        generateSequence(0) { it + 1 }.takeWhile { it * 1_000_000L / rate <= latest }.last()
    }

    private val holding = side(
        listOf(
            // Stops a frame before the one that is held.
            PairSegment(at = 0.0, seconds = 0.1, from = 0.5, to = 0.6),
            PairSegment(at = 0.1, seconds = 0.2, from = 0.6333333, to = 0.6333333),
            PairSegment(at = 0.3, seconds = 0.2, from = 0.6333333, to = 0.8333333),
        )
    )

    @Test
    fun `a hold shows the frame it is on, all the time, and playing goes on from there`() {
        assertEquals(
            listOf(15, 16, 17) + List(6) { 19 } + listOf(19, 20, 21, 22, 23, 24), shown(holding, 0..14)
        )
        // Every second frame of a video with 60 of them.
        assertEquals(listOf(30, 32, 34, 38, 38), shown(holding, 0..4, rate = 60))
    }

    @Test
    fun `a segment ends where the next one starts, and the last one never does`() {
        assertEquals(0.6333333, holding.sourceSecondsAt(0.1), 0.0)
        assertEquals(0.6333333, holding.sourceSecondsAt(0.0999999), 0.0)
        assertEquals(0.599, holding.sourceSecondsAt(0.099), 1e-9)
        assertEquals(0.8333333, holding.sourceSecondsAt(9.0), 0.0)
        assertEquals(0.5, holding.sourceSecondsAt(-1.0), 0.0)
    }

    @Test
    fun `a frame that shows a hair later still counts`() {
        val paused = side(listOf(PairSegment(0.0, 1.0, 0.3333, 0.3333)))
        assertEquals(334_300, paused.latestFrameUs(0.0))
        assertEquals(10, shown(paused, 0..0).single())
    }

    @Test
    fun `looks for another frame to start from only when a segment skips more than a second`() {
        val skipping = side(listOf(PairSegment(0.0, 1.0, 0.0, 1.0), PairSegment(1.0, 1.0, 8.0, 9.0)))
        // Decoders are fed a few frames ahead.
        val jumps = (0 until 60).filter { isJump(it * 1_000_000L / 30 + 100_000, skipping.latestFrameUs(it / 30.0)) }
        assertEquals((30 until 60).toList(), jumps)
        assertFalse(isJump(readUs = 500_000, latestUs = 1_500_000))
        assertTrue(isJump(readUs = 500_000, latestUs = 1_501_000))
    }

    @Test
    fun `a frame on the way to a later one isn't drawn, and the last ones before it are`() {
        val latest = 8_001_000L
        assertTrue(isPassedBy(7_000_000, 7_033_333, latest))
        // The next one is due too, but this near a decoder may still leave it out.
        assertFalse(isPassedBy(7_966_667, 8_000_000, latest))
        // This one stays up for a second and a half, or nobody knows yet what follows.
        assertFalse(isPassedBy(7_000_000, 8_500_000, latest))
        assertFalse(isPassedBy(7_000_000, null, latest))
    }

    @Test
    fun `there are 30 frames a second and never none`() {
        assertEquals(1, request(0.001).frames)
        assertEquals(60, request(2.0).frames)
        assertEquals(62, request(2.06).frames)
        assertEquals(5_400, request(180.0).frames)
        assertEquals(listOf(0L, 33_333L, 66_667L, 100_000L), (0..3).map(::pairFrameUs))
        assertEquals(179_966_667L, pairFrameUs(5_399))
    }

    @Test
    fun `the bitrate stays under the ceiling and never over 8 million`() {
        assertEquals(8_000_000, pairBitsPerSecond(null, 60.0))
        assertEquals(8_000_000, pairBitsPerSecond(45_000_000, 10.0))
        assertEquals(1_840_000, pairBitsPerSecond(45_000_000, 180.0))
    }

    @Test
    fun `a place goes in a straight line between keyframes and stands still outside them`() {
        val moving = side(
            listOf(PairSegment(0.0, 4.0, 0.0, 4.0)),
            listOf(
                PairKeyframe(1.0, opacity = 0.0, x = 0.0, y = 0.2, scale = 1.0, turn = 350.0),
                PairKeyframe(2.0, opacity = 1.0, x = 0.4, y = -0.2, scale = 2.0, turn = 10.0),
                PairKeyframe(2.0, opacity = 0.5, x = 0.0, y = 0.0, scale = 1.0, turn = 0.0),
            )
        )
        assertEquals(0.2, moving.placeAt(0.0).y, 0.0)
        assertEquals(PairKeyframe(1.25, 0.25, 0.1, 0.1, 1.25, 265.0), moving.placeAt(1.25))
        // The later one of two at the same time.
        assertEquals(0.5, moving.placeAt(2.0).opacity, 0.0)
        assertEquals(1.0, moving.placeAt(9.0).scale, 0.0)
        assertEquals(1.0, side(emptyList()).placeAt(1.0).opacity, 0.0)
    }

    @Test
    fun `turns clockwise around the middle of the frame, then moves`() {
        val left = PairRect(0.0, 0.25, 0.5, 0.5)
        val still = quadOf(left, IN_PLACE, 1000, 2000)
        // A pixel more on every side, for edges between pixels.
        assertArrayEquals(floatArrayOf(-1f, 499f, 501f, 499f, -1f, 1501f, 501f, 1501f), still.positions, 0.001f)
        assertArrayEquals(floatArrayOf(-251f, -501f, 251f, -501f, -251f, 501f, 251f, 501f), still.locals, 0.001f)

        val turned = quadOf(left, PairKeyframe(0.0, 1.0, x = 0.1, y = 0.1, scale = 0.5, turn = 90.0), 1000, 2000)
        // The middle goes from 250, 1000 to 350, 1200. What was top left is top right now.
        assertArrayEquals(
            floatArrayOf(601f, 1074f, 601f, 1326f, 99f, 1074f, 99f, 1326f), turned.positions, 0.001f
        )
        assertEquals(125.0, turned.halfWidth, 0.0)
        assertEquals(250.0, turned.halfHeight, 0.0)
    }

    private fun FloatArray.at(across: Float, down: Float) = listOf(
        this[0] * across + this[4] * down + this[12], this[1] * across + this[5] * down + this[13]
    )

    @Test
    fun `reads the crop out of the picture as the file stores it`() {
        val crop = PairRect(0.25, 0.0, 0.5, 0.125)
        // Top left of the crop, in a texture that counts from the bottom.
        assertEquals(listOf(0.25f, 1f), storedFromUpright(crop, 0).at(0f, 0f))
        assertEquals(listOf(0.75f, 0.875f), storedFromUpright(crop, 0).at(1f, 1f))
        // Turned a quarter clockwise to be upright: its top was the left edge, from bottom to top.
        assertEquals(listOf(0f, 0.25f), storedFromUpright(crop, 90).at(0f, 0f))
        assertEquals(listOf(0.125f, 0.75f), storedFromUpright(crop, 90).at(1f, 1f))
        assertEquals(listOf(0.75f, 0f), storedFromUpright(crop, 180).at(0f, 0f))
        assertEquals(listOf(1f, 0.75f), storedFromUpright(crop, 270).at(0f, 0f))
    }

    @Test
    fun `keeps no more of a frame than 1920 on its long edge`() {
        assertEquals(1080 to 1920, keptSize(whole, 1080, 1920))
        assertEquals(1080 to 1920, keptSize(whole, 2160, 3840))
        assertEquals(810 to 1920, keptSize(PairRect(0.125, 0.0, 0.75, 1.0), 1080, 1920))
        assertEquals(1 to 1, keptSize(PairRect(0.5, 0.5, 0.0, 0.0), 1080, 1920))
        val half = side(emptyList(), frame = PairRect(0.0, 0.0, 0.5, 0.5))
        assertFalse(shrinksALot(half, 1080, 1080))
        assertTrue(shrinksALot(half, 1082, 1080))
    }

    @Test
    fun `refuses what can't be made`() {
        request(180.0).check()
        val segment = PairSegment(0.0, 1.0, 1.0, 2.0)
        val bad = listOf(
            request(0.0), request(180.1), request(Double.NaN), request(1.0).copy(sides = listOf(holding)),
            request(1.0, side(emptyList())), request(1.0, side(listOf(segment.copy(from = 3.0)))),
            request(1.0, side(listOf(segment, segment.copy(at = 0.5, from = 0.5)))),
            request(1.0, side(listOf(segment.copy(at = 0.5), segment))),
            request(1.0).copy(width = 0),
        )
        for (each in bad) assertThrows("$each", VideoCutException::class.java) { each.check() }
    }
}
