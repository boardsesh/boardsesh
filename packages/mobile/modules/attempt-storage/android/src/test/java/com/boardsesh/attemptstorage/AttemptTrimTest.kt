package com.boardsesh.attemptstorage

import java.io.IOException
import java.util.concurrent.CancellationException
import kotlin.math.min
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Same clocks and expected cuts as AttemptTrimTests and LongRecordingTests on iOS. */
class AttemptTrimTest {
    private fun pose(time: Double, start: Double, release: Double, riseSeconds: Double = 10.0): PoseFrame {
        val climbing = time in start..release
        val hip = if (climbing) 0.8 - 0.4 * min(1.0, (time - start) / riseSeconds) else 0.8
        val hand = if (climbing) hip - 0.16 else hip + 0.05
        return PoseFrame(
            time, 1, doubleArrayOf(0.4, hand, 1.0), doubleArrayOf(0.6, hand, 1.0), doubleArrayOf(0.5, hip, 1.0),
        )
    }

    private fun samples(start: Double, stop: Double, fps: Int, sample: (Double) -> PoseFrame): List<PoseFrame> =
        generateSequence(start) { it + 1.0 / fps }.takeWhile { it < stop }.map(sample).toList()

    private fun replay(
        duration: Double,
        ranked: Map<String, Double> = emptyMap(),
        firstMotion: Double? = null,
        detailScore: Double? = null,
        timeline: (Double) -> PoseFrame,
    ): Map<String, Double> {
        val split = duration - 19
        val tail = samples(split, duration, 8, timeline)
        return AttemptTrim.suggest(ranked, tail, duration, detail = { start, stop ->
            val frames = samples(start, stop, 8, timeline)
            val check = sendPreview(frames, 720, 1280, start, stop - start)
            if (check.anchor == null || check.features == null) null
            else AttemptTrim.Detail(frames, check.anchor, detailScore)
        }, firstMotion = { firstMotion }) { samples(0.0, split, 2, timeline) }
    }

    @Test
    fun trimsAcrossTheSampleRateChangeAndProtectsAmbiguousFootage() {
        val hint = mapOf("anchorMs" to 34_000.0, "rank" to 0.6, "mirrorSupport" to 1.0)
        val proposed = hint + mapOf("trimStartMs" to 4000.0, "trimEndMs" to 36_000.0)
        val lead = samples(0.0, 21.0, 2) { pose(it, 6.0, 34.0, 28.0) }
        val ending = samples(21.0, 40.0, 8) { pose(it, 6.0, 34.0, 28.0) }
        fun trim(prefix: List<PoseFrame>, tail: List<PoseFrame> = ending) =
            AttemptTrim.suggest(hint, tail, 40.0) { prefix }

        assertEquals(proposed, trim(lead))
        assertEquals(proposed, trim(lead.map { it.copy(left = null, right = null, leftWrist = it.left, rightWrist = it.right) }))
        assertEquals(0.0, trim(lead.map { if (it.t < 6) PoseFrame(it.t, 0) else it })["trimStartMs"])
        assertEquals(hint, trim(lead.map { if (it.t == 7.0) PoseFrame(it.t, 2) else it }))
        assertEquals(hint, trim(lead.map { if (it.t >= 12.5 && it.t < 14) PoseFrame(it.t, 0) else it }))
        assertEquals(hint, trim(lead.map { if (it.t < 11) pose(it.t, 1.0, 8.0, 7.0) else it }))
        assertEquals(hint, trim(lead.filterNot { it.t in 10.0..13.0 }))
        assertEquals(hint, trim(lead, ending.map { if (it.t < 36) it else pose(it.t, 36.0, 42.0) }))
        assertEquals(hint, AttemptTrim.suggest(hint, ending, 40.0) { throw IOException() })
        assertThrows(CancellationException::class.java) {
            AttemptTrim.suggest(hint, ending, 40.0) { throw CancellationException() }
        }
        for (duration in listOf(40.0, 181.0)) {
            val interrupted = hint + ("unavailable" to 1.0)
            assertEquals(interrupted, AttemptTrim.suggest(interrupted, ending, duration) { throw AssertionError() })
        }
    }

    @Test
    fun shortMovieReusesTheWholeEnding() {
        val hint = mapOf("anchorMs" to 10_000.0, "rank" to 0.91)
        val movie = samples(0.0, 16.0, 8) { time ->
            if (time <= 10) pose(time, 5.0, 10.0, 5.0)
            else PoseFrame(
                time, 1, doubleArrayOf(0.4, 0.57, 1.0), doubleArrayOf(0.6, 0.57, 1.0), doubleArrayOf(0.5, 0.56, 1.0),
            )
        }
        fun trim(frames: List<PoseFrame>) = AttemptTrim.suggest(hint, frames, 16.0) { throw AssertionError() }

        assertEquals(hint + mapOf("trimStartMs" to 3000.0, "trimEndMs" to 12000.0), trim(movie))
        for (retry in listOf(10.625, 10.875)) {
            assertEquals(hint, trim(movie.map { if (it.t == retry) pose(it.t, 10.5, 11.0) else it }))
        }
        assertEquals(hint, trim(movie.map { if (it.t >= 10) it.copy(right = null) else it }))
    }

    @Test
    fun sevenMinutesUsesOneMoreDenseWindowAndOnlyItsScore() {
        val weak = mapOf("anchorMs" to 414_000.0, "rank" to 0.2)
        val expected = mapOf("trimReleaseMs" to 226_000.0, "trimStartMs" to 207_000.0, "trimEndMs" to 228_000.0)
        val lead = samples(0.0, 401.0, 2) { pose(it, 209.0, 226.0) }
        val ending = samples(401.0, 420.0, 8) { pose(it, 209.0, 226.0) }
        for (score in listOf(null, 0.0, 0.799, 0.8, 1.0, 1.1, Double.NaN)) {
            var reads = 0
            val cut = AttemptTrim.suggest(weak, ending, 420.0, detail = { start, stop ->
                reads++
                assertEquals(19.0, stop - start, 0.0)
                assertTrue(226.0 in start..stop)
                AttemptTrim.Detail(samples(start, stop, 8) { pose(it, 209.0, 226.0) }, 226.0, score)
            }) { lead }
            assertEquals(1, reads)
            assertEquals(if (score == 0.8 || score == 1.0) expected + ("earlierSupport" to 1.0) else expected, cut)
        }
        assertThrows(CancellationException::class.java) {
            AttemptTrim.suggest(weak, ending, 420.0, detail = { _, _ -> throw CancellationException() }) { lead }
        }
        var checks = 0
        assertThrows(CancellationException::class.java) {
            AttemptTrim.suggest(weak, ending, 420.0, detail = { _, _ -> throw AssertionError() },
                checkCancellation = {
                    if (++checks == 4) throw CancellationException()
                },
            ) { lead }
        }
        assertEquals(weak, AttemptTrim.suggest(weak, ending, 420.0, detail = { _, _ -> throw IOException() }) { lead })
        assertEquals(weak, replay(420.0, weak) { if (it < 300) pose(it, 209.0, 226.0) else pose(it, 400.0, 415.0) })
    }

    @Test
    fun onlyTrimsIdleOpeningWithConfirmedArrival() {
        val tail = samples(401.0, 420.0, 8) { PoseFrame(it, 0) }
        val lead = samples(0.0, 401.0, 2) {
            if (it >= 125) PoseFrame(it, 1, torso = doubleArrayOf(0.5, 0.6, 1.0)) else PoseFrame(it, 0)
        }
        fun scan(motion: Double?, prefix: List<PoseFrame> = lead) = AttemptTrim.suggest(
            emptyMap(), tail, 420.0, detail = { _, _ -> throw AssertionError() }, firstMotion = { motion },
        ) { prefix }
        assertEquals(mapOf("setupStartMs" to 121001.0, "setupDurationMs" to 420000.0), scan(123.0019))
        for (motion in listOf(null, 0.0, 2.999, 122.99, 125.5, Double.NaN)) assertTrue(scan(motion).isEmpty())
        assertTrue(scan(125.0, lead.map { if (it.t > 125) PoseFrame(it.t, 0) else it }).isEmpty())
        assertTrue(scan(125.0, lead.filterNot { it.t == 75.0 }).isEmpty())
    }

    @Test
    fun fastLandingBetweenSparseSamplesOnlyOffersReplay() {
        fun image(time: Double): PoseFrame =
            if (time in 8.0..25.625) pose(time, 10.0, 25.0) else PoseFrame(time, 0)

        val manual = mapOf("anchorMs" to 25000.0, "matchReview" to 0.0)
        for (score in listOf(0.3, 0.99)) assertEquals(manual, replay(75.0, detailScore = score, timeline = ::image))
        for (score in listOf(null, 0.299, Double.NaN, 1.1)) {
            assertTrue(replay(75.0, detailScore = score, timeline = ::image).isEmpty())
        }
        assertTrue(replay(75.0, detailScore = 0.95) {
            if (it == 26.125) pose(it, 12.0, 27.0) else image(it)
        }.isEmpty())
        assertTrue(replay(75.0, detailScore = 0.95) {
            if (it == 61.125) pose(it, 12.0, 25.0) else image(it)
        }.isEmpty())
        assertEquals(
            mapOf("setupStartMs" to 6000.0, "setupDurationMs" to 75000.0),
            replay(75.0, firstMotion = 8.0, detailScore = 0.95, timeline = ::image),
        )
    }

    @Test
    fun gapConfirmationNeedsAVisiblePairAndHasABudgetOfEight() {
        val gap = ReachGap()
        val previous = pose(7.5, 4.0, 24.0)
        val candidate = pose(8.125, 4.0, 24.0)
        gap.observe(PoseFrame(8.0, 0), previous)
        assertFalse(gap.due(8.1))
        assertTrue(gap.due(8.125))
        assertFalse(gap.due(8.25))
        assertTrue(gap.confirm(candidate))
        assertFalse(gap.due(8.15))
        for (bad in listOf(
            PoseFrame(8.125, 0), PoseFrame(8.125, 2), candidate.copy(right = null),
            candidate.copy(torso = doubleArrayOf(0.8, 0.64, 1.0)), candidate.copy(torso = doubleArrayOf(0.5, 0.64, 0.1)),
        )) {
            gap.observe(PoseFrame(8.0, 0), previous)
            assertFalse(gap.confirm(bad))
        }
        repeat(2) {
            gap.observe(PoseFrame(8.0, 0), previous)
            assertTrue(gap.confirm(candidate))
        }
        gap.observe(PoseFrame(8.0, 0), previous)
        assertFalse(gap.due(8.125))
    }

    @Test
    fun confirmationCanBridgeOneOcclusionButCannotFillAMissingSample() {
        val hint = mapOf("anchorMs" to 24000.0, "rank" to 0.93)
        val tail = samples(12.0, 31.0, 8) { pose(it, 4.0, 24.0) }
        fun scan(extra: Boolean, stop: Double, missedBin: Boolean = false) = AttemptTrim.suggest(hint, tail, 31.0) {
            samples(0.0, 12.0, 2) {
                when {
                    it == 8.0 && extra -> PoseFrame(it, 0, confirmedReachTime = 8.125)
                    it >= 8.0 && it < stop -> PoseFrame(it, 0)
                    else -> pose(it, 4.0, 24.0)
                }
            }.filterNot { missedBin && it.t == 8.5 }
        }
        assertEquals(hint, scan(false, 9.0))
        assertEquals(hint, scan(true, 9.5))
        assertEquals(hint, scan(true, 9.0, true))
        assertEquals(hint + mapOf("trimStartMs" to 2000.0, "trimEndMs" to 26000.0), scan(true, 9.0))
    }

    @Test
    fun keepsTheEntireApproachIfOnlyTheLandingIsClear() {
        fun scan(score: Double, retry: Double? = null): Map<String, Double> {
            fun image(time: Double): PoseFrame {
                if (time !in 10.0..26.25 && time != retry) return PoseFrame(time, 0)
                val hip = if (time <= 25) 0.4 else 0.61
                val hand = if (time <= 25 || time == retry) 0.2 else 0.63
                return PoseFrame(
                    time, 1, doubleArrayOf(0.4, hand, 1.0), doubleArrayOf(0.6, hand, 1.0), doubleArrayOf(0.5, hip, 1.0),
                )
            }
            val tail = samples(61.0, 80.0, 8, ::image)
            return AttemptTrim.suggest(emptyMap(), tail, 80.0, detail = { start, stop ->
                AttemptTrim.Detail(samples(start, stop, 8, ::image), 25.0, score)
            }) { samples(0.0, 61.0, 2, ::image) }
        }
        assertEquals(mapOf("trimReleaseMs" to 25000.0, "trimStartMs" to 0.0, "trimEndMs" to 27000.0), scan(0.8))
        for (time in listOf(25.375, 26.125, 27.125, 45.0, 79.875)) assertTrue(scan(0.95, time).isEmpty())
        assertTrue(scan(0.799).isEmpty())
    }

    @Test
    fun seatedLandingPreservesTheApproachAndChecksForARetry() {
        val ranked = mapOf("anchorMs" to 24000.0, "rank" to 0.15)
        fun scan(retry: Double? = null) = replay(31.0, ranked, detailScore = 0.95) {
            val hip = when {
                it in 9.5..10.0 -> 0.76
                it in 19.0..24.0 -> 0.58
                it in 9.0..24.0 -> 0.64
                else -> 0.8
            }
            val hand = if (it in 9.0..24.0 || it == retry) hip - 0.17 else hip + 0.02
            PoseFrame(it, 1, doubleArrayOf(0.4, hand, 1.0), doubleArrayOf(0.6, hand, 1.0), doubleArrayOf(0.5, hip, 1.0))
        }
        assertEquals(ranked + mapOf("trimStartMs" to 0.0, "trimEndMs" to 26000.0), scan())
        assertEquals(ranked, scan(26.125))
    }
}
