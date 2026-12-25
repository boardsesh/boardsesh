package com.boardsesh.videocut

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToLong

// The rules for a picture before the clip, without any Android media API, so plain JVM tests cover them.

/** A picture that fills the frame before the clip starts. It adds its time to the video. */
internal data class VideoOpening(val imageUri: String, val seconds: Double) {
    fun check() {
        if (!(seconds > 0 && seconds <= LONGEST_SECONDS)) {
            throw VideoCutException("ERR_LAYER", "The opening cannot be $seconds seconds long")
        }
    }

    fun toLayer() = VideoLayer(
        imageUri, centerX = 0.5, centerY = 0.5, width = 1.0, rotationDegrees = 0.0, start = 0.0, end = seconds,
        coversFrame = true,
    )

    private companion object {
        const val LONGEST_SECONDS = 10.0
    }
}

/**
 * What an opening does to a cut. Transformer still reads only the clip. Its first frame is sent on over
 * and over while the opening is up and hides it, and everything after that comes later. The sound gets
 * silence in front. So picture, sound and layers have the times of the finished file before the encoder.
 */
internal data class OpeningTiming(
    val lengthUs: Long,
    /** Picture that was read from before the cut. */
    val pictureLeadUs: Long,
    /** Sound that was read from before the cut, and the run-in of the sound track. */
    val soundSkipUs: Long,
) {
    /** When the frames of the opening come up. */
    fun frames(): List<Long> = generateSequence(0L) { it + FRAME_US }.takeWhile { it <= lengthUs - FRAME_US / 2 }.toList()

    private companion object {
        const val FRAME_US = 33_333L
    }
}

internal fun openingTiming(opening: VideoOpening, clip: VideoClip, range: CutRange, reading: CutRange): OpeningTiming {
    val lead = range.startUs - reading.startUs
    return OpeningTiming(
        lengthUs = (opening.seconds * 1_000_000).roundToLong(),
        pictureLeadUs = lead,
        // The decoder is told to leave the run-in on, see `StoppableDecoders`.
        soundSkipUs = lead + clip.soundRunInUs,
    )
}

/** Times are those of the file already, so there is nothing left to move back. */
internal fun cutTiming(opening: OpeningTiming, range: CutRange) =
    CutTiming(pictureLeadUs = 0, soundLeadUs = 0, lengthUs = opening.lengthUs + range.endUs - range.startUs)

/** When a frame of the clip shows, for one that shows more than once. `frameUs` counts from where Transformer reads. */
internal fun frameTimes(
    frameUs: Long, isFirst: Boolean, repeats: List<RepeatedFrame>, opening: OpeningTiming?
): List<Long> {
    val again = repeats.filter { abs(it.frameUs - frameUs) < SAME_FRAME_US }.map { it.atUs }
    if (opening == null) return listOf(frameUs) + again
    val inFront = if (isFirst) opening.frames() else emptyList()
    return inFront + (listOf(frameUs) + again).map { opening.lengthUs + max(0, it - opening.pictureLeadUs) }
}
