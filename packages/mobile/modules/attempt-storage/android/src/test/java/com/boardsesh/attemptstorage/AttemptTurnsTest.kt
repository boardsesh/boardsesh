package com.boardsesh.attemptstorage

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/** Same motion sequences and source-clock cues as the iOS turn scanner. */
class AttemptTurnsTest {
    private fun point(x: Double, y: Double) = doubleArrayOf(x, y, 0.95)

    @Test
    fun aMissingQuarterSecondNeverCountsAsRest() {
        val turns = AttemptTurns()
        assertThrows(IllegalArgumentException::class.java) { turns.finish(1.0) }
        turns.add(PoseFrame(0.0, 0), false)
        assertEquals(1, turns.nextSlot)
        for (time in listOf(0.2, 0.5, -1.0, Double.NaN, Double.POSITIVE_INFINITY)) {
            assertThrows(IllegalArgumentException::class.java) { turns.add(PoseFrame(time, 0), false) }
        }
        assertThrows(IllegalArgumentException::class.java) { turns.finish(0.5) }
        turns.add(PoseFrame(0.25, 0), false)
        assertEquals(mapOf("count" to 0.0, "durationMs" to 500.0), turns.finish(0.5))
    }

    @Test
    fun quietMidpointNeedsBothClocksAndNoBystander() {
        fun scan(moving: Int? = null, crowded: Int? = null, omitPhase: Boolean = false): Map<String, Double> {
            val turns = AttemptTurns()
            for (slot in 0 until 84) {
                val hand = point(0.5, 0.4)
                val people = when {
                    slot == crowded -> 2
                    slot % 36 < 12 -> 1
                    else -> 0
                }
                val pose = PoseFrame(
                    slot / 4.0, people, leftWrist = hand, torso = point(0.5, 0.6),
                    right = if (omitPhase && slot % 2 == 0) null else hand,
                )
                turns.add(pose, moving == slot)
            }
            return turns.finish(21.0)
        }
        assertEquals(
            mapOf(
                "count" to 2.0, "durationMs" to 21000.0,
                "before0" to 2750.0, "split0" to 5875.0, "after0" to 9000.0,
                "before1" to 11750.0, "split1" to 14875.0, "after1" to 18000.0,
            ),
            scan(),
        )
        val disturbed = scan(moving = 23)
        assertEquals(1.0, disturbed["count"])
        assertEquals(14875.0, disturbed["split0"])
        assertEquals(disturbed, scan(crowded = 24))
        // A second person interrupts both an initial reach and a return after an empty wall.
        assertEquals(disturbed, scan(crowded = 6))
        assertEquals(0.0, scan(crowded = 41)["count"])
        assertEquals(0.0, scan(omitPhase = true)["count"])
    }

    @Test
    fun handsDownForEightConsecutiveSamplesWithHipTravelOnBothSides() {
        fun scan(
            gap: Int = 24, low: IntRange = 8..15, crowded: Int? = null, missing: Int? = null,
            still: IntRange = IntRange.EMPTY, previous: Double = 2.75,
        ): Map<String, Double> {
            val turns = AttemptTurns()
            val period = 12 + gap
            for (slot in 0 until period + 12) {
                val tick = slot % period
                val reach = tick < 12
                val hip = if (slot in still) 0.65 else 0.72 - (tick % 6) * 0.025
                val hand = point(0.5, if (reach) hip - 0.2 else hip)
                val paired = reach || tick - 12 in low
                turns.add(
                    PoseFrame(
                        if (slot == 11) previous else slot / 4.0, if (slot == crowded) 2 else 1,
                        leftWrist = hand, right = if (paired && slot != missing) hand else null, torso = point(0.5, hip),
                    ),
                    moving = true,
                )
            }
            return turns.finish((period + 12) / 4.0)
        }
        assertEquals(
            mapOf(
                "count" to 1.0, "durationMs" to 12000.0,
                "before0" to 2750.0, "split0" to 5875.0, "after0" to 9000.0,
            ),
            scan(),
        )
        val rounded = scan(low = 4..11, previous = 2.7525)
        assertEquals(2753.0, rounded["before0"])
        assertEquals(5253.0, rounded["split0"])
        for (rejected in listOf(
            scan(gap = 18), scan(low = 8..14), scan(low = 0..7), scan(missing = 22),
            scan(crowded = 16), scan(crowded = 30), scan(still = 0..11), scan(still = 36..47),
        )) assertEquals(0.0, rejected["count"])
    }

    private enum class Gap { QUIET, VISIBLE, WALKING, OVERLAPPING }

    @Test
    fun preferTheQuietCutKeepCuesInOrderAndDoNotBorrowGestures() {
        fun scan(vararg gaps: Gap, moving: Boolean = false, middle: Int = 12): Map<String, Double> {
            val turns = AttemptTurns()
            fun add(count: Int, reaching: Boolean = false, empty: Boolean = false, motion: Boolean = true) {
                repeat(count) { tick ->
                    val hip = if (tick % 4 < 2) 0.7 else 0.6
                    val hand = point(0.5, if (reaching) hip - 0.2 else hip)
                    val pose = PoseFrame(turns.nextSlot / 4.0, if (empty) 0 else 1, hand, hand, point(0.5, hip))
                    turns.add(pose, motion)
                }
            }
            add(12, reaching = true)
            for ((index, gap) in gaps.withIndex()) {
                when (gap) {
                    Gap.QUIET -> add(24, empty = true, motion = false)
                    Gap.VISIBLE -> add(24)
                    Gap.WALKING -> {
                        add(6)
                        add(24, empty = true)
                    }
                    Gap.OVERLAPPING -> {
                        add(16)
                        add(24, empty = true, motion = moving)
                    }
                }
                add(if (index == 0) middle else 12, reaching = true)
            }
            return turns.finish(turns.nextSlot / 4.0)
        }
        assertEquals(
            mapOf(
                "count" to 3.0, "durationMs" to 31500.0,
                "before0" to 2750.0, "split0" to 5875.0, "after0" to 9000.0,
                "before1" to 11750.0, "split1" to 16375.0, "after1" to 19500.0,
                "before2" to 22250.0, "split2" to 25375.0, "after2" to 28500.0,
            ),
            scan(Gap.QUIET, Gap.WALKING, Gap.VISIBLE),
        )
        assertEquals(9875.0, scan(Gap.OVERLAPPING)["split0"])
        assertEquals(5250.0, scan(Gap.OVERLAPPING, moving = true)["split0"])
        assertEquals(1.0, scan(Gap.QUIET, Gap.WALKING, middle = 9)["count"])
        assertEquals(2.0, scan(Gap.QUIET, Gap.WALKING, middle = 10)["count"])
    }

    @Test
    fun aCameraShiftStillLeavesFourteenUndisturbedFramesOffCentre() {
        fun scan(
            still: IntRange, flat: IntRange = IntRange.EMPTY, person: Int? = null, crowded: Int? = null,
            interrupted: Boolean = false, gesture: Int? = null, oneHand: Boolean = false,
        ): Map<String, Double> {
            val turns = AttemptTurns()
            val slots = if (interrupted) 84 else 64
            for (slot in 0 until slots) {
                val empty = slot in 12..51 && slot != person
                val reach = (slot < 12 || slot >= 52) && !(interrupted && slot in 58..77)
                val hip = if (slot in flat || slot % 4 < 2) 0.7 else 0.6
                val hand = point(0.5, if (reach || slot == gesture) hip - 0.2 else hip)
                val people = if (slot == crowded) 2 else if (empty) 0 else 1
                val pose = PoseFrame(slot / 4.0, people, hand, if (!reach || oneHand) null else hand, point(0.5, hip))
                turns.add(pose, moving = slot !in still)
            }
            return turns.finish(slots / 4.0)
        }
        assertEquals(5625.0, scan(16..29)["split0"])
        assertEquals(10125.0, scan(34..47)["split0"])
        assertEquals(7875.0, scan(14..36)["split0"])
        for (rejected in listOf(
            scan(16..28), scan(14..27), scan(36..49), scan(16..29, flat = 0..11), scan(16..29, flat = 52..63),
            scan(16..29, person = 25), scan(16..29, crowded = 25), scan(16..29, crowded = 52),
            scan(16..29, interrupted = true), scan(16..29, interrupted = true, gesture = 68),
            scan(16..29, interrupted = true, gesture = 69), scan(16..29, oneHand = true),
        )) assertEquals(0.0, rejected["count"])
    }

    @Test
    fun aShortFirstTryNeedsAVisibleWalkOffAndPromptReturn() {
        fun scan(
            gap: Int = 23, lost: Int? = null, crowded: Int? = null, delayedExit: Int = 0, delayedStart: Int = 0,
            still: IntRange = IntRange.EMPTY, secondLength: Int = 12, oneHand: IntRange = IntRange.EMPTY,
            pause: Int = 0, gesture: Int? = null,
        ): Map<String, Double> {
            val turns = AttemptTurns()
            val leave = 14 + delayedExit
            val arrival = leave + gap
            val next = arrival + delayedStart
            val slots = next + secondLength + pause
            for (slot in 0 until slots) {
                val away = slot in leave until arrival
                val resting = slot in next + 6 until next + 6 + pause
                val reach = slot < 8 || (slot >= next && !resting) || slot == gesture
                val hip = if (slot in still || slot % 4 < 2) 0.7 else 0.6
                val hand = point(0.5, if (reach) hip - 0.2 else hip)
                val missing = slot == lost || slot in oneHand || (!reach && slot >= 14)
                val people = if (crowded == slot) 2 else if (away) 0 else 1
                val pose = PoseFrame(slot / 4.0, people, hand, if (missing) null else hand, point(0.5, hip))
                turns.add(pose, moving = true)
            }
            return turns.finish(slots / 4.0)
        }
        assertEquals(
            mapOf(
                "count" to 1.0, "durationMs" to 12250.0,
                "before0" to 1750.0, "split0" to 6250.0, "after0" to 9250.0,
            ),
            scan(),
        )
        assertEquals(7750.0, scan(gap = 19, delayedExit = 8, delayedStart = 19)["split0"])
        for (rejected in listOf(
            scan(gap = 18), scan(lost = 10), scan(crowded = 9), scan(crowded = 25),
            scan(crowded = 37), scan(crowded = 41), scan(delayedExit = 9), scan(delayedStart = 20),
            scan(still = 0..7), scan(still = 37..48), scan(secondLength = 8),
            scan(oneHand = 0..7), scan(oneHand = 37..48), scan(pause = 20),
            scan(oneHand = 53..53, pause = 20, gesture = 53), scan(oneHand = 47..47, pause = 8, gesture = 47),
        )) assertEquals(0.0, rejected["count"])
    }

    private enum class Change {
        NONE, POINT, STATIC, OTHER_HOLD, OTHER_TARGET, SWAPPED, ONE_HAND, HIGH_HAND, MISSED, BYSTANDER,
        MISSING_HIP, SHORT_SETUP, BRIEF_REACH, NO_DROP, HIDDEN, FLEETING,
    }

    @Test
    fun identicalMovesBeforeAndAfterAVisibleReleaseSuggestQuickRetries() {
        fun scan(
            change: Change = Change.NONE, holdLeft: Boolean = true, gap: Int = 4, count: Int = 2,
            setup: Int = 12, reach: Int = 2,
        ): Map<String, Double> {
            val turns = AttemptTurns()
            val period = setup + reach + gap
            val total = count * period - gap
            for (slot in 0 until total) {
                val tick = slot % period
                val later = slot >= period
                val paused = tick >= setup + reach
                val reached = tick >= setup && !paused
                val held = point(if (later && change == Change.OTHER_HOLD) 0.52 else 0.3, 0.40)
                val target = point(if (later && change == Change.OTHER_TARGET) 0.85 else 0.7, 0.35)
                val down = point(0.4, if (change == Change.NO_DROP) 0.48 else 0.7)
                val hip = point(
                    if (reached && change != Change.POINT) 0.58 else 0.45,
                    if (paused && change == Change.NO_DROP) 0.5 else 0.65,
                )
                val hand = if (paused && change != Change.HIGH_HAND) down else held
                val other = when {
                    tick < setup && (change == Change.HIDDEN || change == Change.FLEETING) -> null
                    tick == setup + 1 && change == Change.FLEETING -> point(0.35, 0.35)
                    reached || (!paused && change == Change.STATIC) -> target
                    else -> down
                }
                val missing = (change == Change.MISSED && slot == 16) || (change == Change.BRIEF_REACH && slot == 13)
                val left = holdLeft != (later && change == Change.SWAPPED)
                val pose = PoseFrame(
                    slot / 4.0, if (change == Change.BYSTANDER && slot == 19) 2 else 1,
                    right = if (change == Change.ONE_HAND && paused) null else if (left) other else hand,
                    torso = if (change == Change.MISSING_HIP && slot == 19) null else hip,
                    leftWrist = if (missing || (change == Change.SHORT_SETUP && slot < 10)) null else if (left) hand else other,
                )
                turns.add(pose, moving = true)
            }
            return turns.finish(total / 4.0)
        }
        val expected = mapOf(
            "count" to 1.0, "durationMs" to 8000.0,
            "before0" to 500.0, "split0" to 3875.0, "after0" to 7500.0,
        )
        assertEquals(expected, scan())
        assertEquals(expected, scan(holdLeft = false))
        for (change in Change.entries - Change.NONE) {
            assertEquals(change.name, 0.0, scan(change)["count"])
        }
        assertEquals(0.0, scan(gap = 3)["count"])
        assertEquals(0.0, scan(gap = 60)["count"])
        assertEquals(1.0, scan(Change.HIDDEN, reach = 4)["count"])
        val repeated = scan(count = 4)
        assertEquals(2.0, repeated["count"])
        assertEquals(12875.0, repeated["split1"])
        val shared = scan(count = 3, setup = 20)
        assertEquals(2.0, shared["count"])
        assertEquals(9000.0, shared["after0"])
        assertEquals(shared["after0"], shared["before1"])
    }
}
