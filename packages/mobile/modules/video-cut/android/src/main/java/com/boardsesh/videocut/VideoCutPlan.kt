package com.boardsesh.videocut

import expo.modules.kotlin.exception.CodedException
import java.io.File
import java.net.URI
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

// The rules of a cut, without any Android media API, so plain JVM tests cover them.

internal class VideoCutException(code: String, message: String, cause: Throwable? = null) :
    CodedException(code, message, cause)

internal fun sourceError(message: String, cause: Throwable? = null) = VideoCutException("ERR_SOURCE", message, cause)

internal fun rangeError(message: String) = VideoCutException("ERR_RANGE", message)

internal fun noPictureError() = rangeError("There is no video between the start and end")

internal fun cancelledError() = VideoCutException("ERR_CANCELLED", "The cut was cancelled")

/** A full disk surfaces as the message of an IOException deep inside the muxer's error. */
internal fun cutError(failure: Throwable): VideoCutException {
    if (failure is VideoCutException) return failure
    val chain = generateSequence(failure) { it.cause }.take(MAX_CAUSES).toList()
    val diskFull = chain.any { cause ->
        cause.message?.let { "ENOSPC" in it || "No space left" in it } == true
    }
    if (diskFull) return VideoCutException("ERR_NO_SPACE", "Not enough free space to write the video", failure)
    return VideoCutException("ERR_CUT", failure.message ?: "The video could not be exported", failure)
}

/** A video file. `lengthUs` is that of its longest track, and width and height are upright. */
internal data class VideoClip(
    val lengthUs: Long,
    val pictureStartUs: Long,
    val pictureEndUs: Long,
    val width: Int,
    val height: Int,
    val hasSound: Boolean,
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
        startUs = max((start * MICROS).toLong(), clip.pictureStartUs),
        endUs = min((end * MICROS).toLong(), clip.pictureEndUs),
    )
    if (range.startUs >= range.endUs) throw noPictureError()
    return range
}

/** Inside 1080 x 1920 either way up, never larger than the source, even on both edges as H.264 needs. */
internal fun cutSize(width: Int, height: Int): Pair<Int, Int> {
    val scale = min(1.0, min(MAX_SHORT_EDGE / min(width, height), MAX_LONG_EDGE / max(width, height)))
    fun even(edge: Int) = max(2, floor(edge * scale / 2 + ROUNDING).toInt() * 2)
    return even(width) to even(height)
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
private const val MAX_SHORT_EDGE = 1080.0

/** The box of the iOS 1080p export preset, so both platforms return the same size. */
private const val MAX_LONG_EDGE = 1920.0
private const val ROUNDING = 1e-6
private const val MAX_CAUSES = 10
