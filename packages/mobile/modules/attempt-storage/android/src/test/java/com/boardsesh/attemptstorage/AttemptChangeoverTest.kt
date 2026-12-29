package com.boardsesh.attemptstorage

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AttemptChangeoverTest {
    private enum class Fault {
        NONE, MISSING_HAND, STATIONARY, STUTTER, JUMP, NO_EXIT, TURN_BACK, WRONG_WAY, NO_RETURN,
        ONE_EDGE, SPLIT_EDGES, CROWD, LOST_HIP, STATIC_HIPS, UNPAIRED_CLOCK, SLOW_RETURN, BROKEN_REACH,
        REACH_AT_EDGE, LAST_HAND_UP, EARLY_CENTER, ARM_SWING, ONE_DROP, RESUMED, OCCLUDED, LATE_SAMPLE,
    }

    private fun scan(
        fault: Fault = Fault.NONE, absent: Int = 4, mirrored: Boolean = false,
        opposite: Boolean = false, repeats: Int = 1, slow: Boolean = false, finalFrame: Double? = null,
    ): Map<String, Double> {
        val turns = AttemptTurns()
        fun add(
            position: Double, hip: Double = 0.6, hands: Double? = null, people: Int = 1,
            missing: Boolean = false, lost: Boolean = false,
        ) {
            val x = if (mirrored) 1 - position else position
            val hand = hands?.let { doubleArrayOf(x, it, 1.0) }
            val slot = turns.nextSlot
            val time = if (fault == Fault.LATE_SAMPLE && slot == 21) 5.41 else slot / 4.0
            val pose = PoseFrame(
                time, people, hand, if (missing) null else hand,
                if (lost) null else doubleArrayOf(x, hip, 1.0),
            )
            turns.add(pose, moving = true)
        }
        fun effort(returning: Boolean, count: Int = 16) {
            repeat(count) { tick ->
                val high = tick % 4 < 2
                val hip = if (high && fault != Fault.STATIC_HIPS) 0.55 else 0.6
                val missing = returning && fault == Fault.UNPAIRED_CLOCK && tick % 2 == 0
                val broken = returning && fault == Fault.BROKEN_REACH && tick in 5..11
                add(if (high) 0.56 else 0.40, hip, if (broken) null else hip - 0.2, missing = missing)
            }
        }

        effort(returning = false)
        repeat(repeats) { repetition ->
            val steps = when (fault) {
                Fault.STATIONARY -> listOf(0.3, 0.3, 0.3, 0.3)
                Fault.STUTTER -> listOf(0.4, 0.3, 0.31, 0.18)
                Fault.JUMP -> listOf(0.55, 0.50, 0.27, 0.18)
                Fault.WRONG_WAY -> listOf(0.18, 0.26, 0.34, 0.42)
                Fault.NO_EXIT -> listOf(0.55, 0.48, 0.4, 0.32)
                else -> if (slow) listOf(0.31, 0.28, 0.25, 0.22, 0.19) else listOf(0.42, 0.34, 0.26, 0.18)
            }
            for ((index, x) in steps.withIndex()) {
                add(
                    x, hands = 0.64, missing = fault == Fault.MISSING_HAND && index == 2,
                    lost = fault == Fault.LOST_HIP && index == 2,
                )
            }
            repeat(4) { tick ->
                val center = fault == Fault.NO_EXIT || (fault == Fault.TURN_BACK && tick < 2)
                val hands = when (fault) {
                    Fault.REACH_AT_EDGE, Fault.OCCLUDED -> 0.33
                    Fault.LAST_HAND_UP -> if (tick == 3) 0.33 else null
                    Fault.ARM_SWING -> if (tick == 1) 0.33 else 0.64
                    Fault.ONE_DROP -> if (tick == 2) 0.33 else 0.64
                    Fault.RESUMED, Fault.LATE_SAMPLE -> if (tick < 2) 0.33 else 0.64
                    else -> null
                }
                add(
                    if (center) 0.5 else 0.12, hands = hands, people = if (fault == Fault.CROWD && tick == 1) 2 else 1,
                    missing = fault == Fault.OCCLUDED,
                )
            }
            repeat(absent) { add(0.5, people = 0) }
            if (fault == Fault.EARLY_CENTER) {
                add(0.46, hands = 0.34)
                add(0.52, hands = 0.34)
            }
            add(if (fault == Fault.NO_RETURN) 0.45 else if (opposite) 0.94 else 0.06)
            val noEdge = fault == Fault.NO_RETURN || fault == Fault.ONE_EDGE
            add(if (noEdge) 0.4 else if (opposite || fault == Fault.SPLIT_EDGES) 0.86 else 0.14)
            if (fault == Fault.SLOW_RETURN) repeat(20) { add(0.5) }
            effort(returning = true, count = if (repetition == repeats - 1 && finalFrame != null) 12 else 16)
        }
        val duration = finalFrame?.let { (turns.nextSlot - 1) / 4.0 + it } ?: (turns.nextSlot / 4.0)
        return turns.finish(duration)
    }

    @Test
    fun twoReachesSeparatedByAnExitAndEntry() {
        val normal = scan()
        assertEquals(
            mapOf(
                "durationMs" to 11500.0, "count" to 1.0,
                "before0" to 3750.0, "split0" to 6375.0, "after0" to 10250.0,
            ),
            normal,
        )
        assertEquals(normal, scan(Fault.ARM_SWING))
        assertEquals(normal, scan(mirrored = true, opposite = true))
        assertEquals(1.0, scan(slow = true)["count"])
        val repeated = scan(repeats = 2)
        assertEquals(2.0, repeated["count"])
        assertTrue(repeated.getValue("after0") <= repeated.getValue("before1"))
    }

    @Test
    fun rejectAmbiguousDepartureOrReturn() {
        for (fault in Fault.entries - Fault.NONE - Fault.ARM_SWING) {
            assertEquals(fault.name, 0.0, scan(fault)["count"])
        }
        for (gap in listOf(0, 3, 19)) assertEquals(0.0, scan(absent = gap)["count"])
    }

    @Test
    fun theLastCueMustSurviveOneMillisecondOfDurationMismatch() {
        for (duration in listOf(0.0004, 0.001)) {
            val result = scan(repeats = 2, finalFrame = duration)
            assertEquals(1.0, result["count"])
            assertEquals(6375.0, result["split0"])
        }
        assertEquals(1.0, scan(finalFrame = 0.002)["count"])
    }
}
