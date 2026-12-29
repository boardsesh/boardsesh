package com.boardsesh.attemptstorage

import com.boardsesh.attemptstorage.AttemptLanding.firstReach
import com.boardsesh.attemptstorage.AttemptLanding.landingTime
import java.util.concurrent.CancellationException
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

/** Propose a single climb or remove idle setup. Times inside the scanner are in seconds. */
internal object AttemptTrim {
    class Detail(val frames: List<PoseFrame>, val release: Double, val score: Double? = null)

    fun suggest(
        result: Map<String, Double>,
        ending: List<PoseFrame>,
        duration: Double,
        detail: ((Double, Double) -> Detail?)? = null,
        firstMotion: () -> Double? = { null },
        checkCancellation: () -> Unit = {},
        earlier: () -> List<PoseFrame>?,
    ): Map<String, Double> {
        val split = max(0.0, duration - 19)
        if (!duration.isFinite() || duration < 4 || "unavailable" in result || ending.isEmpty() ||
            ending.first().t < split || ending.first().t - split >= 0.25 || duration - ending.last().t >= 0.25
        ) return result
        checkCancellation()

        val release = result["anchorMs"]?.div(1000)
        val landing = release != null && landingTime(ending, release, 0.0) != null
        val rankedLanding = "rank" in result && landing
        // A low-ranked drop near the end may just be someone picking up the camera.
        val score = result["rank"] ?: 0.0
        val search = split > 0 && detail != null && score < 0.5
        if (!rankedLanding && !search) return result

        try {
            val lead = if (split > 0) earlier() ?: return result else emptyList()
            checkCancellation()
            val samples = observations(lead, ending, duration) ?: return result
            val effort = singleEffort(samples, split + 2.5, checkCancellation) ?: return result
            if (landing && !effort.agrees(release)) return result
            val opening = openingStart(lead, firstMotion())
            if (rankedLanding) {
                val cut = bounds(
                    lead, ending, samples, release, duration, duration, opening,
                    allowUpright = score >= 0.8,
                    allowSeated = effort.earlierDrop == null && opening == null,
                )
                if (cut != null) return proposal(result, cut)
            }
            if (!search) return result
            val candidate = effort.earlierDrop
            if (candidate == null) {
                if (opening != null) return result + mapOf(
                    "setupStartMs" to floor(opening * 1000),
                    "setupDurationMs" to millis(duration),
                )
                if (result.isNotEmpty()) return result
                return AttemptLanding.reviewLastReach(lead, ending, detail, checkCancellation)
            }

            // At most one earlier window. Its half-second boundary lets us reuse the sparse prefix.
            val stop = floor(candidate * 2) / 2 + 4.5
            val start = max(0.0, stop - 19)
            checkCancellation()
            val dense = detail(start, stop) ?: return result
            checkCancellation()
            val earlierRelease = dense.release
            if (!earlierRelease.isFinite() || abs(earlierRelease - candidate) > 1 || !effort.agrees(earlierRelease) ||
                earlierRelease >= split + 2.5 || firstReach(samples.mapNotNull(::reach).filter { it.time > earlierRelease + 2 }) != null
            ) return result
            val prefix = lead.takeWhile { it.t < start }
            val refined = observations(prefix, dense.frames, stop) ?: return result
            // Don't carry the ending's rank or anchor over to a different release.
            val hint = mutableMapOf("trimReleaseMs" to millis(earlierRelease))
            val strong = (dense.score ?: 0.0) in 0.8..1.0
            val cut = bounds(prefix, dense.frames, refined, earlierRelease, stop, duration, opening)
            if (cut != null) {
                if (strong) hint["earlierSupport"] = 1.0
                return proposal(hint, cut)
            }
            if (!strong || result.isNotEmpty() || separateVisit(prefix + dense.frames, earlierRelease)) return result
            val end = AttemptLanding.emptyAfterLanding(dense.frames, earlierRelease, lead, ending) ?: return result
            return proposal(hint, 0.0..end)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // An optional seek can't invalidate an already completed ending review.
            checkCancellation()
            return result
        }
    }

    internal fun millis(seconds: Double) = (seconds * 1000).roundToLong().toDouble()

    private fun openingStart(lead: List<PoseFrame>, motion: Double?): Double? {
        if (motion == null || motion < 3) return null
        val arrival = lead.firstOrNull { it.people != 0 } ?: return null
        if (arrival.t - motion !in 0.0..2.0) return null
        val visible = lead.filter { it.t - arrival.t in 0.0..1.6 && it.people == 1 && height(it.torso) != null }
        if (visible.isEmpty() || visible.last().t - visible.first().t < 0.25) return null
        return motion - 2
    }

    private fun proposal(hint: Map<String, Double>, cut: ClosedFloatingPointRange<Double>) = hint + mapOf(
        "trimStartMs" to floor(cut.start * 1000),
        "trimEndMs" to floor(cut.endInclusive * 1000),
    )

    private class Effort(val earlierDrop: Double?, val observations: List<Double>) {
        fun agrees(release: Double) = observations.all { abs(it - release) <= 2.5 }
    }

    // Look for two recent reaches followed by two lower hips at distinct times.
    // Even one visible hand may expose another attempt and veto the whole-recording edit.
    private fun singleEffort(samples: List<PoseFrame>, limit: Double, checkCancellation: () -> Unit): Effort? {
        var candidate: Double? = null
        var largest = 0.0
        val drops = mutableListOf<Double>()
        for ((index, frame) in samples.withIndex()) {
            if (index % 64 == 0) checkCancellation()
            if (frame.people != 1) continue
            val hip = height(frame.torso) ?: continue
            val recent = samples.subList(0, index + 1).asReversed().asSequence()
                .takeWhile { frame.t - it.t <= 1.6 }.mapNotNull(::reach).toList()
            val last = recent.firstOrNull() ?: continue
            if (frame.t - last.time > 0.8 || recent.none { last.time - it.time >= 0.25 }) continue
            val lower = mutableListOf<Pair<Double, Double>>()
            for (nextIndex in index + 1 until samples.size) {
                val next = samples[nextIndex]
                val elapsed = next.t - frame.t
                if (elapsed > 1.6) break
                if (elapsed < 0.3 || next.people != 1) continue
                val root = height(next.torso) ?: continue
                val previous = lower.lastOrNull()
                if (previous != null && next.t - previous.first < 0.25) {
                    // Near-duplicates at the sparse/dense join count once.
                    lower[lower.lastIndex] = previous.first to min(previous.second, root)
                } else {
                    lower += next.t to root
                }
            }
            val low = lower.zipWithNext { first, second -> min(first.second, second.second) }.maxOrNull() ?: continue
            val drop = low - hip
            if (drop < 0.09) continue
            if (drops.isNotEmpty() && frame.t - drops.first() > 2.5) return null
            drops += frame.t
            if (frame.t < limit && drop >= largest) {
                largest = drop
                candidate = frame.t
            }
        }
        return Effort(candidate, drops)
    }

    class Reach(val time: Double, val hip: Double, val paired: Boolean)

    fun reach(frame: PoseFrame): Reach? {
        if (frame.people != 1) return null
        val root = height(frame.torso) ?: return null
        val hands = handHeights(frame)
        if (hands.none { it <= root - 0.10 }) return null
        return Reach(frame.t, root, hands.count { it <= root - 0.055 } == 2)
    }

    // Upright coordinates increase towards the floor. Ignore unobserved or uncertain joints.
    fun height(point: DoubleArray?): Double? {
        if (point == null || point.size != 3 || point.any { it !in 0.0..1.0 } || point[2] < 0.2) return null
        return point[1]
    }

    fun leftHand(frame: PoseFrame) = height(frame.left) ?: height(frame.leftWrist)
    fun rightHand(frame: PoseFrame) = height(frame.right) ?: height(frame.rightWrist)
    fun handHeights(frame: PoseFrame) = listOfNotNull(leftHand(frame), rightHand(frame))

    fun checkReplay(
        proposal: Map<String, Double>,
        ending: List<PoseFrame>,
        duration: Double,
        lead: List<PoseFrame>? = null,
    ): Map<String, Double> {
        val replay = landingReplay(proposal, ending, duration, lead)
        return if (replay == proposal) AttemptFall.afterSetup(replay, ending, duration) else replay
    }

    // Walking back to the phone can produce a larger hip drop than the climb.
    // Revisit unscored replays after trim checks, preserving requests for review.
    private fun landingReplay(
        proposal: Map<String, Double>, ending: List<PoseFrame>, duration: Double, lead: List<PoseFrame>?,
    ): Map<String, Double> {
        if (!duration.isFinite() || duration <= 0) return proposal
        if (proposal.isEmpty()) {
            val time = HandRelease.find(ending, lead, duration) ?: return proposal
            return mapOf("anchorMs" to millis(time))
        }
        val anchor = proposal["anchorMs"] ?: return proposal
        if (!anchor.isFinite() || !(proposal.size == 1 || (proposal.size == 2 && proposal["matchReview"] == 0.0)) ||
            ending.any { it.people > 1 }
        ) return proposal
        val release = anchor / 1000
        val reaches = ending.mapNotNull(::reach)
        val firstReachTime = reaches.firstOrNull()?.time ?: return proposal
        val setup = firstReachTime > release + 0.2
        val prefix = lead.orEmpty()
        if (setup && (observations(prefix, ending, duration) == null || prefix.any { reach(it) != null })) return proposal
        if (!setup && release < duration) {
            val fall = AttemptFall.fallBeforeExit(ending, release)
            if (fall != null && observations(prefix, ending, duration) != null) {
                val frames = prefix + ending
                val start = continuousPull(frames.takeWhile { it.t <= fall }.mapNotNull(::reach), fall)
                if (start != null && start.rose && !separateVisit(frames, start.pull.time) &&
                    visibleThroughout(frames, start.pull.time, fall)
                ) return proposal + ("anchorMs" to millis(fall))
            }
        }
        if (!setup && proposal.size == 1 && lead != null) {
            val later = AttemptFall.seatedReplay(ending, lead, release, duration)
            if (later != null) return mapOf("anchorMs" to millis(later))
        }
        // Protect reaches near the apparent fall, allowing only a brief one-handed gesture afterwards.
        val recent = reaches.filter { it.time >= release - 1.6 }
        if (!setup && recent.isNotEmpty() && (recent.first().time <= release + 0.8 ||
            recent.last().time - recent.first().time >= 0.25 || recent.any { it.paired })
        ) return proposal
        val highest = reaches.filter { setup || it.time < release - 1.6 }.minOfOrNull { it.hip } ?: return proposal

        var firstDrop: Double? = null
        var drop: Double? = null
        for (index in 1 until ending.size) {
            val frame = ending[index]
            val previous = ending[index - 1]
            val current = reach(frame) ?: continue
            val prior = reach(previous) ?: continue
            if (frame.t - previous.t > 0.2 || abs(prior.hip - current.hip) > 0.04 ||
                !AttemptFall.dropsFromWall(ending.subList(index, ending.size), current.hip)
            ) continue
            // One hand can veto a unique fall. Only consecutive paired reaches can replace it.
            if (firstDrop != null && frame.t - firstDrop > 1) return proposal
            if (firstDrop == null) firstDrop = frame.t
            if (drop == null && prior.paired && current.paired && current.hip <= highest + 0.04) drop = frame.t
        }
        if (setup && firstDrop == null) {
            val time = HandRelease.find(ending, lead, duration)
            if (time != null && visibleThroughout(ending, release, time)) return proposal + ("anchorMs" to millis(time))
        }
        val fall = drop ?: return proposal
        val start = continuousPull(reaches.filter { it.time <= fall }, fall, replay = true) ?: return proposal
        if (!start.rose || !visibleThroughout(ending, if (setup) release else start.pull.time, fall)) return proposal
        if (setup && firstReach(reaches.filter { it.time > fall + 1.6 }) != null) return proposal
        return proposal + ("anchorMs" to millis(fall))
    }

    // A walk-up can precede a sit start. Require lower hips at pull-on AND on a later paired reach.
    private fun leadIn(frames: List<PoseFrame>, pull: Reach, climb: List<Reach>): Double {
        val pairedHip = climb.filter { it.paired && it.time - pull.time in 0.25..1.6 }.maxOfOrNull { it.hip }
        val approach = mutableListOf<Double>()
        var uncertainReach: Double? = null
        var allowApproach = true
        var lastSetup = 0.0
        for (frame in frames) {
            if (frame.t >= pull.time || frame.people != 1) continue
            val hands = handHeights(frame)
            val hip = height(frame.torso)
            if (hip == null) {
                // A lost torso can hide an earlier move. Use pull-on height only to veto the fallback.
                if (hands.any { it < pull.hip - 0.08 }) {
                    if (uncertainReach == null) uncertainReach = frame.t
                    else if (frame.t - uncertainReach >= 0.25) allowApproach = false
                }
                continue
            }
            if (hands.any { it < hip - 0.08 }) break
            if (hands.size == 2 && hands.all { it >= hip - 0.02 }) lastSetup = frame.t
            if (!allowApproach || pairedHip == null || pull.time - frame.t > 2.5 ||
                min(pull.hip, pairedHip) - hip < 0.055 || hands.isEmpty() || hands.any { it <= hip - 0.055 }
            ) continue
            if (hands.size == 2 && approach.any { frame.t - it in 0.25..0.75 }) lastSetup = frame.t
            approach += frame.t
        }
        return max(0.0, min(lastSetup, pull.time - 2))
    }

    fun observations(lead: List<PoseFrame>, ending: List<PoseFrame>, duration: Double): List<PoseFrame>? {
        val split = max(0.0, duration - 19)
        val sparse = mutableListOf<PoseFrame>()
        // Check every frame before reducing the dense tail to the same 2 Hz cadence.
        fun append(samples: List<PoseFrame>, start: Double, stop: Double, gap: Double): Boolean {
            if (stop != start && samples.isEmpty()) return false
            var previous = start
            var lastBin = -1.0
            for ((index, frame) in samples.withIndex()) {
                if (!frame.t.isFinite() || frame.t < start || frame.t >= stop || frame.people !in 0..1 ||
                    frame.t - previous > gap || (index > 0 && frame.t <= previous)
                ) return false
                previous = frame.t
                val bin = floor((frame.t - start) * 2 + 1e-8)
                if (bin > lastBin) {
                    sparse += frame
                    lastBin = bin
                }
            }
            return stop - previous <= gap
        }
        return if (append(lead, 0.0, split, 0.75) && append(ending, split, duration, 0.25)) sparse else null
    }

    private fun bounds(
        lead: List<PoseFrame>, ending: List<PoseFrame>, samples: List<PoseFrame>,
        release: Double, observedUntil: Double, duration: Double, opening: Double?,
        allowUpright: Boolean = false, allowSeated: Boolean = false,
    ): ClosedFloatingPointRange<Double>? {
        val reaches = samples.mapNotNull(::reach)
        val climb = reaches.filter { it.time <= release + 0.001 }
        val (start, rose) = continuousPull(climb, release) ?: return null
        val landing = landingTime(ending, release, start.hip)
            ?: (if (rose && allowUpright) AttemptLanding.uprightLanding(ending, release, start.hip) else null)
            ?: return null
        if (firstReach(reaches.filter { it.time > landing + 0.5 }) != null) return null
        val frames = lead + ending
        if (separateVisit(frames, start.time) || !visibleThroughout(frames, start.time, landing)) return null

        val upper = min(observedUntil, max(release + 2, landing + 1.25))
        if (!rose) {
            // If a hand went up before sitting down, keep the approach and the whole earlier search window.
            if (!allowSeated || upper < 3 || duration - upper < 1 ||
                !AttemptLanding.seatedLanding(ending, climb, start, release, landing)
            ) return null
            return 0.0..upper
        }

        var lower = leadIn(frames, start, climb)
        if (lower == 0.0 && opening != null) {
            val first = frames.firstOrNull { it.people != 0 }
            if (first != null && opening <= first.t - 2) lower = opening
        }
        if (upper - lower < 3 || duration - (upper - lower) < 1) return null
        return lower..upper
    }

    private fun visibleThroughout(frames: List<PoseFrame>, start: Double, end: Double): Boolean {
        var visible = start
        for (frame in frames) {
            if (frame.t !in start..end) continue
            val time = if (frame.people == 1) frame.t else frame.confirmedReachTime ?: continue
            if (time > end) continue
            if (time - visible > 1.05) return false
            visible = time
        }
        return true
    }

    // A confirmed earlier visit followed by five seconds off camera can hide a separate try.
    fun separateVisit(frames: List<PoseFrame>, pull: Double): Boolean {
        var first = Double.NEGATIVE_INFINITY
        var last = Double.NEGATIVE_INFINITY
        var confirmed = false
        for (frame in frames) {
            if (frame.t > pull || frame.people != 1) continue
            if (confirmed && frame.t - last >= 5) return true
            if (frame.t - last > 1.05) first = frame.t
            if (frame.t - first >= 0.25) confirmed = true
            last = frame.t
        }
        return false
    }

    private data class Start(val pull: Reach, val rose: Boolean)

    private fun continuousPull(reaches: List<Reach>, release: Double, replay: Boolean = false): Start? {
        val last = reaches.lastOrNull() ?: return null
        if (release - last.time >= 1.25) return null
        val index = firstReach(reaches) ?: return null
        val start = reaches[index]
        if (release - start.time < 2.5) return null

        // Never skip the first sustained reach to rescue an edit after a gap or earlier fall.
        var previous = start
        var highest = start.hip
        var lowest: Double? = null
        var rise = 0.0
        for (reach in reaches.subList(index, reaches.size)) {
            if (reach.time - previous.time > 2.1 || reach.hip > highest + 0.16) return null
            // For replay only, count a low traverse's rise from a crouch after the first reach.
            if (replay && reach.time - previous.time in 0.05..0.2) {
                if (previous.paired && reach.paired) lowest = max(lowest ?: 0.0, min(previous.hip, reach.hip))
                if (lowest != null) rise = max(rise, lowest - max(previous.hip, reach.hip))
            }
            highest = min(highest, reach.hip)
            previous = reach
        }
        val lowClimb = replay && release - start.time >= 5 && rise >= 0.055
        return Start(start, lowClimb || start.hip - highest >= 0.10)
    }
}
