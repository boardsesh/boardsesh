package com.boardsesh.attemptstorage

import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.roundToLong

internal typealias Reading = Map<String, Double>

/** The ending, reflected check, sparse opening and optional earlier detail all use the same movie timeline. */
internal class AttemptEnding(private val movie: VideoSamples, private val poses: PoseReader, private val scan: Scan) {
    private val width = movie.width
    private val height = movie.height
    private val duration = movie.duration
    private val start = maxOf(0.0, duration - 19)
    private val framing = FramedFinish(start, duration - start)

    fun review(): Reading {
        val ending = sample(start, duration, firstPass = true) ?: return crowded
        val result = reviewPasses(ending, width, height, start, duration, framing) {
            sample(start, duration, reflected = true)
        }
        if ("reviewOnlyCrowded" in result || ending.any { it.people > 1 }) return result
        var lead: List<PoseFrame>? = null
        val opening = OpeningMotion()
        val proposal = AttemptTrim.suggest(result, ending, duration, detail = { lower, upper ->
            val detail = sample(lower, upper, optional = true) ?: return@suggest null
            val preview = sendPreview(detail, width, height, lower, upper - lower, SendRanker.model)
            if (preview.anchor == null || preview.features == null) null
            else AttemptTrim.Detail(detail, preview.anchor, preview.score)
        }, firstMotion = { opening.firstChange }, checkCancellation = scan::check) {
            lead = sample(
                0.0, start, optional = true, opening = opening,
                confirmGaps = (result["rank"] ?: 0.0) >= 0.8,
            )
            lead
        }
        return AttemptTrim.checkReplay(proposal, ending, duration, lead)
    }

    fun turns(): Reading {
        val turns = AttemptTurns()
        val previous = arrayOfNulls<IntArray>(2)
        movie.sample(0.0, duration, scan::check, { slot(it, 0.0, 4) >= turns.nextSlot }) { time, image ->
            scan.checkHeat(optional = true)
            val pose = poses.read(image, time, reflected = false, legs = true)
            val grid = OpeningMotion.grid(image)
            val phase = turns.nextSlot % 2
            val moving = previous[phase]?.let { OpeningMotion.moved(it, grid) } ?: false
            previous[phase] = grid
            turns.add(pose, moving)
        }
        return turns.finish(duration)
    }

    private fun sample(
        lower: Double, upper: Double, firstPass: Boolean = false, reflected: Boolean = false,
        optional: Boolean = false, opening: OpeningMotion? = null, confirmGaps: Boolean = false,
    ): List<PoseFrame>? {
        val frames = mutableListOf<PoseFrame>()
        val fps = if (opening == null) 8 else 2
        val gap = ReachGap()
        var lastSlot = -1
        try {
            scan.checkHeat(optional)
            movie.sample(lower, upper, scan::check, { time ->
                val slot = slot(time, lower, fps)
                slot > lastSlot || (slot == lastSlot && gap.due(time))
            }) { time, image ->
                if (frames.size % 16 == 0) scan.checkHeat(optional)
                val pose = poses.read(image, time, reflected, legs = false)
                val slot = slot(time, lower, fps)
                if (pose.people > 1) {
                    if (!firstPass || scan.sawPair || pose.people != 2 || frames.lastOrNull()?.people != 1) {
                        throw Crowded()
                    }
                    scan.sawPair = true
                } else if (frames.lastOrNull()?.people == 2 && pose.people != 1) {
                    throw Crowded()
                }
                if (slot == lastSlot) {
                    if (gap.confirm(pose)) frames.last().confirmedReachTime = time
                } else {
                    if (firstPass) framing.observe(image, time)
                    opening?.observe(image, pose)
                    if (confirmGaps) gap.observe(pose, frames.lastOrNull())
                    frames.add(pose)
                    lastSlot = slot
                }
            }
            require(frames.isNotEmpty() && upper - frames.last().t <= 2.0 / fps)
        } catch (_: Crowded) {
            return null
        }
        return frames
    }

    private class Crowded : Exception()
    private fun slot(t: Double, start: Double, fps: Int) = floor((t - start) * fps + 1e-8).toInt()

    companion object {
        val crowded = mapOf("reviewOnlyCrowded" to 1.0)

        internal fun reviewPasses(
            original: List<PoseFrame>, width: Int, height: Int, start: Double, stop: Double,
            framing: FramedFinish, reflected: () -> List<PoseFrame>?,
        ): Reading {
            val span = stop - start
            val aspect = width.toDouble() / height
            if (original.any { it.people > 1 }) {
                return isolatedReplay(original, width, height, start, stop, reflected)
            }
            val first = sendPreview(original, width, height, start, span, SendRanker.model)
            val anchor = first.anchor ?: return emptyMap()
            val result = mutableMapOf("anchorMs" to (anchor * 1000).roundToLong().toDouble())
            first.score?.let { result["rank"] = it }
            val score = first.score ?: 0.0
            if (score < 0.5) {
                val review = WideFinish.review(original, aspect, first)
                if (review == WideFinish.Review.NONE) return result
                result["matchReview"] = 0.0
                if (review != WideFinish.Review.RECHECK || first.score == null) return result
            } else if (score >= 0.8) return result

            // Infer again on the reflected pixels. Mirroring the first set of points would add no evidence.
            try {
                val other = reflected() ?: return crowded
                val second = sendPreview(other, width, height, start, span, SendRanker.model)
                if (second.anchor == null || abs(second.anchor - anchor) > 0.25 || second.score == null) return result
                val match = WideFinish.confirmsMatch(original, other, aspect, first, second)
                if (score < 0.5) {
                    if (match) result["matchReview"] = 1.0
                } else if (second.score >= 0.8 || match || WideFinish.supports(original, other, aspect, first, second) ||
                    LateReach.supports(original, other, width, height, start, span, first, second)
                ) {
                    result["mirrorSupport"] = 1.0
                } else if (framing.supports(original, other, aspect, first, second)) {
                    result["framedSupport"] = 1.0
                }
            } catch (pause: ScanInterrupted) {
                result["unavailable"] = 1.0
                if (pause.cooling) result["cooling"] = 1.0
            } catch (cancelled: java.util.concurrent.CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // Preserve the need to review a low score if only the second pass failed.
            }
            return result
        }

        /** A lone ambiguous frame can yield a verified five-second replay, never a score or trim. */
        private fun isolatedReplay(
            original: List<PoseFrame>, width: Int, height: Int, start: Double, stop: Double,
            reflected: () -> List<PoseFrame>?,
        ): Reading {
            val index = original.indexOfFirst { it.people > 1 }
            if (stop - start < 5 || index <= 0 || index >= original.lastIndex || original[index].people != 2 ||
                original[index - 1].people != 1 || original[index + 1].people != 1 ||
                original.zipWithNext().any { (a, b) -> b.t - a.t > 0.25 }
            ) return crowded
            fun release(frames: List<PoseFrame>) =
                sendPreview(frames, width, height, start, stop - start).takeIf { it.features != null }?.anchor

            val suspect = original[index].t
            val masked = original.toMutableList()
            masked[index] = PoseFrame(suspect, 0)
            val anchor = release(masked) ?: return crowded
            val loop = minOf((anchor * 1000).roundToLong() - 3500.0, floor(stop * 1000) - 5000).coerceAtLeast(0.0)
            val clear = suspect * 1000 !in (loop - 250)..(loop + 5250)
            val aspect = width.toDouble() / height
            if (loop < start * 1000 || !clear && !WideFinish.spansGap(masked, index, anchor, aspect)) return crowded
            val other = reflected() ?: return crowded
            if (other.size != original.size || other[index].people != 1 ||
                other.indices.any { other[it].t != original[it].t }
            ) return crowded
            val second = release(other) ?: return crowded
            if (abs(second - anchor) > 0.25 || second * 1000 !in loop..<(loop + 5000) ||
                !clear && !WideFinish.spansGap(masked, index, second, aspect, other)
            ) return crowded
            return mapOf("reviewOnlyStartMs" to loop)
        }
    }
}
