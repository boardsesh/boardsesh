package com.boardsesh.videocut

import expo.modules.kotlin.exception.CodedException
import java.io.File
import java.net.URI
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

// The rules of a cut, without any Android media API, so plain JVM tests cover them.

internal class VideoCutException(code: String, message: String, cause: Throwable? = null) :
    CodedException(code, message, cause)

internal fun sourceError(message: String, cause: Throwable? = null) = VideoCutException("ERR_SOURCE", message, cause)

internal fun rangeError(message: String) = VideoCutException("ERR_RANGE", message)

internal fun noPictureError() = rangeError("There is no video between the start and end")

internal fun cancelledError() = VideoCutException("ERR_CANCELLED", "The cut was cancelled")

/**
 * What JS hears. It ends up in crash reports, so it holds our own words and codes, and never the words of Android
 * or media3, which like to quote the name or the address of a video.
 *
 * A full disk surfaces as the message of an IOException deep inside the muxer's error. `plain` is the
 * code for a failure without one of its own: a picture that cannot be drawn must not blame the clip.
 */
internal fun cutError(failure: Throwable, plain: String = "ERR_CUT"): VideoCutException {
    val chain = generateSequence(failure) { it.cause }.take(MAX_CAUSES).toList()
    // A layer that breaks while the video is being drawn comes back inside media3's own error.
    chain.firstNotNullOfOrNull { it as? VideoCutException }?.let { known ->
        val reason = codesOf(chain.drop(chain.indexOf(known) + 1))
        return VideoCutException(known.code, listOfNotNull(known.message, reason).joinToString(": "))
    }
    val diskFull = chain.any { cause ->
        cause.message?.let { "ENOSPC" in it || "No space left" in it } == true
    }
    if (diskFull) return VideoCutException("ERR_NO_SPACE", "Not enough free space to write the video")
    return VideoCutException(plain, codesOf(chain) ?: "No reason was given")
}

/** A video file. `lengthUs` is that of its longest track, and width and height are upright. */
internal data class VideoClip(
    val lengthUs: Long,
    val pictureStartUs: Long,
    val pictureEndUs: Long,
    val width: Int,
    val height: Int,
    val hasSound: Boolean,
    /** How much run-in the sound track holds before its real start. An iPhone recording has 44 ms. */
    val soundRunInUs: Long = 0,
) {
    val seconds get() = lengthUs / MICROS
}

internal data class CutRange(val startUs: Long, val endUs: Long)

internal fun cutRange(start: Double, end: Double, clip: VideoClip): CutRange {
    if (!start.isFinite() || !end.isFinite() || start < 0 || end <= start) {
        throw rangeError("The start must be at or after 0 and before the end")
    }
    if (start >= clip.seconds || end > clip.seconds + END_TOLERANCE_SECONDS) {
        throw rangeError("The range is outside the ${clip.seconds} second clip")
    }
    // Sound can start before the picture or outlast it. Stay inside the picture, as on iOS.
    val range = CutRange(
        startUs = max((start * MICROS).roundToLong(), clip.pictureStartUs),
        endUs = min((end * MICROS).roundToLong(), clip.pictureEndUs),
    )
    if (range.startUs >= range.endUs) throw noPictureError()
    return range
}

/**
 * What Transformer has to read to get every frame and all the sound of `range`, given the frame
 * times around both ends in the order they are stored. It skips a frame that came up before its
 * start, even one still on screen. It also stops at the first stored frame past its end, while a
 * clip with B-frames can have earlier frames stored after that one.
 */
internal fun readingRange(
    range: CutRange, soundRunInUs: Long, aroundStart: List<Long>, aroundEnd: List<Long>
): CutRange {
    val upToLastShown = aroundEnd.take(aroundEnd.indexOfLast { it < range.endUs } + 1)
    return CutRange(
        startUs = aroundStart.filter { it <= range.startUs }.maxOrNull() ?: range.startUs,
        endUs = max(range.endUs + soundRunInUs, (upToLastShown.maxOrNull() ?: 0) + 1),
    )
}

/** How far picture and sound move back from where Transformer puts them, and where the cut ends. */
internal data class CutTiming(val pictureLeadUs: Long, val soundLeadUs: Long, val lengthUs: Long)

internal fun cutTiming(clip: VideoClip, range: CutRange, reading: CutRange): CutTiming {
    val lead = range.startUs - reading.startUs
    // Transformer takes the run-in off itself, but only when it reads from the very start.
    val runIn = if (reading.startUs > 0) clip.soundRunInUs else 0
    return CutTiming(pictureLeadUs = lead, soundLeadUs = lead + runIn, lengthUs = range.endUs - range.startUs)
}

/** Inside 1080 x 1920 either way up, never larger than the source, even on both edges as H.264 needs. */
internal fun cutSize(width: Int, height: Int): Pair<Int, Int> {
    val scale = min(1.0, min(MAX_SHORT_EDGE / min(width, height), MAX_LONG_EDGE / max(width, height)))
    fun even(edge: Int) = max(2, floor(edge * scale / 2 + ROUNDING).toInt() * 2)
    return even(width) to even(height)
}

/**
 * The bit rate at which the picture of a cut fits in `maxBytes` together with its sound. A phone's encoder aims
 * at a bit rate and doesn't keep to it exactly, hence the room. The floor only counts for a cut of minutes, which
 * then ends up over its limit instead of unwatchable.
 */
internal fun pictureBitsPerSecond(maxBytes: Long, lengthUs: Long, keepSound: Boolean): Int {
    val total = maxBytes * 8 * SHARE_TO_FILL / (lengthUs / MICROS)
    val picture = if (keepSound) total - SOUND_BITS_PER_SECOND else total
    return picture.coerceIn(LEAST_BITS_PER_SECOND, Int.MAX_VALUE.toDouble()).toInt()
}

/**
 * What media3 asks of an encoder when nobody gives a bit rate, from `DefaultEncoderFactory.getSuggestedBitrate()`:
 * 17.4 Mbit/s for 1080 x 1920 at 60 frames a second.
 */
internal fun usualBitsPerSecond(width: Int, height: Int, frameRate: Float): Int {
    val known = if (frameRate > 0) frameRate else 30f
    return (width * height * known * 0.07 * 2).toInt()
}

/** The real file behind a `file://` URI, or an error when it is not inside `roots`. */
internal fun localFile(rawUri: String, roots: List<File>): File {
    val path = runCatching { URI(rawUri) }.getOrNull()?.takeIf { it.scheme == "file" }?.path
        ?: throw sourceError("The video is not a readable local file")
    // canonicalFile follows symlinks and removes "..".
    val file = runCatching { File(path).canonicalFile }.getOrNull()
        ?: throw sourceError("The video is not a readable local file")
    if (roots.none { root -> file.startsWith(root.canonicalFile) }) {
        throw sourceError("The video is outside the app's own folders")
    }
    if (!file.isFile) throw sourceError("The video is not a readable local file")
    return file
}

private const val MICROS = 1_000_000.0

/** Clip lengths reach JS rounded, so an end this far past the clip means "to the end". */
private const val END_TOLERANCE_SECONDS = 0.1
internal const val MAX_SHORT_EDGE = 1080.0

/** The box of the iOS 1080p export preset, so both platforms return the same size. */
internal const val MAX_LONG_EDGE = 1920.0
private const val ROUNDING = 1e-6
private const val SHARE_TO_FILL = 0.95

/** A clip's own AAC is copied, and this is about the most that a phone or a camera records it with. */
private const val SOUND_BITS_PER_SECOND = 320_000
private const val LEAST_BITS_PER_SECOND = 2_000_000.0
private const val MAX_CAUSES = 10
