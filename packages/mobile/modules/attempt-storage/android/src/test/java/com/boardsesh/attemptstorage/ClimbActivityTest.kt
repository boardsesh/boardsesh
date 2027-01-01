package com.boardsesh.attemptstorage

import com.boardsesh.attemptstorage.AttemptTurns.Proposal
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ClimbActivityTest {
    private enum class Kind { CLIMBING, STILL, RESTING, HIDDEN, CROWDED, MISSING_WRIST, WEAK_HIP, UNKNOWN_LEGS }

    private fun joint(x: Double, y: Double) = doubleArrayOf(x, y, 0.9)

    private fun pose(kind: Kind, slot: Int): PoseFrame {
        val time = slot / 4.0
        if (kind == Kind.HIDDEN || kind == Kind.CROWDED) return PoseFrame(time, if (kind == Kind.HIDDEN) 0 else 2)
        val high = kind == Kind.CLIMBING || kind == Kind.STILL
        val offset = if (kind == Kind.CLIMBING && slot % 2 == 1) 0.07 else 0.0
        return PoseFrame(
            time, 1,
            torso = doubleArrayOf(0.5 + offset, if (high) 0.44 else 0.7, if (kind == Kind.WEAK_HIP) 0.1 else 0.9),
            leftWrist = if (kind == Kind.MISSING_WRIST) null else joint(0.36, if (high) 0.2 else 0.69),
            rightWrist = if (kind == Kind.MISSING_WRIST) null else joint(0.64, if (high) 0.25 else 0.7),
            knees = if (kind == Kind.UNKNOWN_LEGS) null else
                joint(0.45, if (high) 0.48 else 0.8) to joint(0.55, if (high) 0.52 else 0.8),
            ankles = if (kind == Kind.UNKNOWN_LEGS) null else
                joint(0.4, if (high) 0.62 else 0.93) to joint(0.6, if (high) 0.65 else 0.93),
        )
    }

    private fun scan(vararg steps: Pair<Kind, Int>): List<Proposal> {
        val activity = ClimbActivity()
        var slot = 0
        for ((kind, count) in steps) repeat(count) { activity.observe(pose(kind, slot++)) }
        return activity.proposals(slot / 4.0)
    }

    @Test
    fun scoresAgreeWithTheOriginalFit() {
        val resting = pose(Kind.RESTING, 0)
        assertEquals(-0.2272911564360529, requireNotNull(ClimbActivity.score(resting)), 1e-10)
        assertEquals(0.9090155171380069, requireNotNull(ClimbActivity.score(pose(Kind.CLIMBING, 0))), 1e-10)
        for (kind in listOf(Kind.HIDDEN, Kind.CROWDED, Kind.WEAK_HIP, Kind.MISSING_WRIST, Kind.UNKNOWN_LEGS)) {
            assertNull(ClimbActivity.score(pose(kind, 0)))
        }
        // Observed but out of view is different from the model never having read the legs.
        val unseen = resting.copy(knees = null to null, ankles = null to doubleArrayOf(1.0, 1.0, 0.1))
        assertEquals(0.47366543260387717, requireNotNull(ClimbActivity.score(unseen)), 1e-10)
    }

    @Test
    fun legOcclusionDoesNotTurnStandingStillIntoTwoTries() {
        val turns = AttemptTurns()
        repeat(30) { slot ->
            val shift = slot % 6 * 0.012
            val seen = slot in 12..17
            val frame = PoseFrame(
                slot / 4.0, 1, torso = joint(0.50 + shift, 0.48),
                leftWrist = joint(0.36 + shift, 0.52), rightWrist = joint(0.64 + shift, 0.52),
                knees = if (seen) joint(0.44 + shift, 0.67) to joint(0.56 + shift, 0.67) else null to null,
                ankles = if (seen) joint(0.4 + shift, 0.88) to joint(0.6 + shift, 0.88) else null to null,
            )
            turns.add(frame, moving = true)
        }
        assertEquals(0.0, turns.finish(7.5)["count"])
    }

    @Test
    fun shortPausesRequireTwoSustainedMovingEfforts() {
        val effort = Kind.CLIMBING to 12
        val pause = Kind.RESTING to 6
        val turns = AttemptTurns()
        repeat(30) { slot ->
            turns.add(pose(if (slot in 12..17) Kind.RESTING else Kind.CLIMBING, slot), moving = true)
        }
        assertEquals(
            mapOf(
                "count" to 1.0, "durationMs" to 7500.0,
                "before0" to 1000.0, "split0" to 3625.0, "after0" to 6250.0,
            ),
            turns.finish(7.5),
        )
        assertTrue(scan(effort, Kind.RESTING to 5, effort).isEmpty())
        for (short in listOf(Kind.CLIMBING to 7, Kind.STILL to 20)) {
            assertTrue(scan(short, pause, effort).isEmpty())
            assertTrue(scan(effort, pause, short).isEmpty())
        }
        for (kind in Kind.entries - Kind.RESTING) {
            val hole = scan(effort, Kind.RESTING to 4, kind to 1, Kind.RESTING to 4, effort)
            assertTrue(kind.name, hole.isEmpty())
        }
        assertTrue(scan(effort, pause, Kind.CROWDED to 1, effort).isEmpty())
        assertTrue(scan(effort, Kind.CROWDED to 1, pause, effort).isEmpty())
        assertEquals(1, scan(effort, pause, effort, Kind.CROWDED to 1).size)
    }

    @Test
    fun firstBriefReturnCanSupplyThePreviewOnceTheNextEffortConfirmsIt() {
        val effort = Kind.CLIMBING to 12
        val pause = Kind.RESTING to 6
        val partial = scan(effort, Kind.RESTING to 12, Kind.CLIMBING to 6, Kind.RESTING to 8, effort).single()
        assertEquals(4375L, partial.split)
        assertEquals(7250L, partial.after)
        val stationary = scan(effort, Kind.RESTING to 12, Kind.STILL to 40, Kind.RESTING to 8, effort).single()
        assertEquals(18000L, stationary.after)
        val multiple = scan(effort, Kind.RESTING to 20, effort, Kind.RESTING to 20, effort)
        assertEquals(2, multiple.size)
        assertTrue(multiple.first().after <= multiple.last().before)
        assertEquals(1, scan(effort, pause, effort, pause, effort).size)

        val existing = Proposal(500, 3300, 6000, 6750)
        assertEquals(listOf(existing), Proposal.adding(scan(effort, pause, effort), listOf(existing)))
        val late = Proposal(0, 3000, 6000, 20000)
        val independent = scan(Kind.HIDDEN to 24, effort, pause, effort)
        val overlaps = scan(Kind.HIDDEN to 23, effort, pause, effort)
        assertEquals(2, Proposal.adding(independent, listOf(late)).size)
        assertEquals(1, Proposal.adding(overlaps, listOf(late)).size)
    }

    private enum class Stage {
        SETUP, HIGH, DOWN, STATIC_HIPS, HANGING, ONE_WRIST, HIDDEN_LEGS, REVERSED,
        OTHER_HOLDS, SHIFTED_GRIP, HIDDEN_HIP, MISSING, CROWD,
    }

    private fun frames(stages: List<Pair<Stage, Int>>): List<PoseFrame> = buildList {
        for ((stage, length) in stages) repeat(length) {
            val time = size / 4.0
            if (stage == Stage.MISSING || stage == Stage.CROWD) {
                add(PoseFrame(time, if (stage == Stage.CROWD) 2 else 0))
                return@repeat
            }
            val low = stage in listOf(Stage.DOWN, Stage.STATIC_HIPS, Stage.HANGING, Stage.ONE_WRIST, Stage.HIDDEN_LEGS)
            val grip = if (stage == Stage.SHIFTED_GRIP) 0.368 else 0.42
            val wrist = if (stage == Stage.HIGH || stage == Stage.HANGING) 0.18 else if (low) 0.74 else grip
            val hip = if (stage == Stage.HIGH || stage == Stage.STATIC_HIPS) 0.43 else if (low) 0.75 else 0.61
            val left = joint(if (stage == Stage.OTHER_HOLDS) 0.21 else 0.39, wrist)
            val right = joint(0.59, wrist)
            val knee = if (low) 0.84 else hip + 0.05
            val ankle = if (low) 0.94 else hip + 0.11
            add(
                PoseFrame(
                    time, 1, torso = if (stage == Stage.HIDDEN_HIP) null else joint(0.5, hip),
                    leftWrist = if (stage == Stage.REVERSED) right else left,
                    rightWrist = if (stage == Stage.ONE_WRIST) null else if (stage == Stage.REVERSED) left else right,
                    knees = if (stage == Stage.HIDDEN_LEGS) null to null else joint(0.4, knee) to joint(0.6, knee),
                    ankles = if (stage == Stage.HIDDEN_LEGS) null to null else joint(0.39, ankle) to joint(0.61, ankle),
                ),
            )
        }
    }

    private fun dropSequence(stages: List<Pair<Stage, Int>>): List<Proposal> {
        val samples = frames(stages)
        val detector = ClimbActivity()
        samples.forEach(detector::observe)
        return detector.returnsAfterDrop(samples.size / 4.0)
    }

    private val climb = listOf(Stage.SETUP to 12, Stage.HIGH to 8)
    private val fall = climb + (Stage.DOWN to 12)

    @Test
    fun aFallFollowedByTheSameSetupAndAnotherMove() {
        val split = dropSequence(fall + climb).single()
        assertEquals(6750L, split.split)
        assertEquals(4250L, split.before)
        assertTrue(split.after in 9250L until 11000L)
        assertEquals(11250L, split.confirmedAt)
        assertEquals(1, dropSequence(fall + (Stage.REVERSED to 12) + (Stage.HIGH to 2)).size)
        assertEquals(1, dropSequence(fall + (Stage.SETUP to 12) + (Stage.HIDDEN_HIP to 10) + (Stage.HIGH to 2)).size)
        val quick = dropSequence(climb + (Stage.DOWN to 3) + (Stage.SETUP to 20) + (Stage.HIGH to 8))
        assertEquals(5500L, quick.single().split)
        val multiple = dropSequence(fall + fall + climb)
        assertEquals(2, multiple.size)
        assertTrue(multiple.first().after <= multiple.last().before)
    }

    @Test
    fun aMissingLandingOrAChangedSetupCannotStartARetry() {
        for (sequence in listOf(
            fall + (Stage.SETUP to 12) + (Stage.MISSING to 10) + (Stage.HIGH to 2),
            fall + (Stage.SETUP to 12) + (Stage.HIGH to 1), fall + (Stage.SETUP to 26),
            fall + (Stage.OTHER_HOLDS to 12) + (Stage.HIGH to 8),
            fall + (Stage.CROWD to 1) + climb, fall + (Stage.MISSING to 120) + climb,
            climb + (Stage.DOWN to 2) + (Stage.MISSING to 10) + climb,
            climb + (Stage.SETUP to 20) + (Stage.HIGH to 8), fall + (Stage.SHIFTED_GRIP to 12),
            fall + (Stage.SETUP to 12) + (Stage.HIGH to 1) + (Stage.DOWN to 1) + (Stage.HIGH to 1),
            listOf(Stage.SETUP to 12, Stage.MISSING to 16, Stage.HIGH to 4, Stage.DOWN to 12) + climb,
            listOf(Stage.SETUP to 12, Stage.HIGH to 1, Stage.DOWN to 12) + climb,
            listOf(Stage.SETUP to 12, Stage.STATIC_HIPS to 1, Stage.HIGH to 1, Stage.DOWN to 12) + climb,
            listOf(Stage.OTHER_HOLDS to 12, Stage.MISSING to 8, Stage.SETUP to 4, Stage.HIGH to 2, Stage.DOWN to 3) + climb,
        )) assertTrue(sequence.toString(), dropSequence(sequence).isEmpty())
        for (rejected in listOf(Stage.STATIC_HIPS, Stage.HANGING, Stage.ONE_WRIST, Stage.HIDDEN_LEGS)) {
            assertTrue(rejected.name, dropSequence(climb + (rejected to 12) + climb).isEmpty())
        }
    }

    @Test
    fun previewCuesAlsoSurviveTheCombinedDetectors() {
        fun scan(pause: Int): Map<String, Double> {
            val turns = AttemptTurns()
            val samples = frames(climb + (Stage.DOWN to pause) + climb)
            samples.forEach { turns.add(it, moving = true) }
            return turns.finish(samples.size / 4.0)
        }
        assertEquals(
            mapOf(
                "count" to 1.0, "durationMs" to 10750.0,
                "before0" to 3000.0, "split0" to 5500.0, "after0" to 8500.0,
            ),
            scan(3),
        )
        assertEquals(
            mapOf(
                "count" to 1.0, "durationMs" to 13000.0,
                "before0" to 4250.0, "split0" to 6750.0, "after0" to 10250.0,
            ),
            scan(12),
        )
    }
}
