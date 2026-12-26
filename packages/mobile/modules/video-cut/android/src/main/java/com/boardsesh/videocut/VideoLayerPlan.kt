package com.boardsesh.videocut

import java.io.DataInputStream
import java.io.File
import java.io.IOException
import java.util.zip.CRC32
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToLong

// The rules for the frame and the layers, without any Android graphics, so plain JVM tests cover them.

internal fun layerError(index: Int) =
    VideoCutException("ERR_LAYER", "The picture of layer ${index + 1} is missing or cannot be read")

internal data class Place(val left: Double, val top: Double, val width: Double, val height: Double)

/** The finished size, and how the clip sits in it. */
internal data class VideoFrame(
    val width: Int,
    val height: Int,
    /** true crops the clip to fill the frame, false shows all of it on black. */
    val fills: Boolean,
    /** The part of the clip that stays in view when it is cropped, 0 to 1 from the top left. */
    val focusX: Double,
    val focusY: Double,
    /** How much larger than it takes to fill the frame, around the focus. `zoomOf` says how much of it a clip gets. */
    val zoom: Double = 1.0,
) {
    /** H.264 needs even edges, and the iOS half can write nothing larger. */
    fun check() {
        val isEven = listOf(width, height).all { it > 0 && it % 2 == 0 }
        if (!isEven || min(width, height) > MAX_SHORT_EDGE || max(width, height) > MAX_LONG_EDGE) {
            throw VideoCutException("ERR_FRAME", "The frame must be even and at most 1080 x 1920 either way up")
        }
    }

    /** At least 1, and never so far in that too few pixels of an upright clip are left. */
    fun zoomOf(clipWidth: Int, clipHeight: Int): Double {
        val pixelsAcross = width / max(width.toDouble() / clipWidth, height.toDouble() / clipHeight)
        return max(1.0, minOf(zoom, MOST_ZOOM, pixelsAcross / LEAST_PIXELS_ACROSS))
    }

    /**
     * Where an upright clip lands, in pixels from the top left of the frame. The same sum as `placeVideo()` in
     * packages/shared/video-edit, and tested with the same numbers.
     */
    fun placementOf(clipWidth: Int, clipHeight: Int): Place {
        val across = width.toDouble() / clipWidth
        val down = height.toDouble() / clipHeight
        val scale = if (fills) max(across, down) * zoomOf(clipWidth, clipHeight) else min(across, down)
        val (clipAcross, clipDown) = clipWidth * scale to clipHeight * scale
        // Negative where the clip is cropped, positive where it leaves a bar.
        return Place(
            left = (width - clipAcross) * (if (fills) focusX else 0.5),
            top = (height - clipDown) * (if (fills) focusY else 0.5),
            width = clipAcross, height = clipDown,
        )
    }

    private companion object {
        const val MOST_ZOOM = 2.0

        /** This many of the clip's own pixels stay across the frame. */
        const val LEAST_PIXELS_ACROSS = 540.0
    }
}

/** A picture on top of the video. Places and sizes are shares of the finished frame, from its top left. */
internal data class VideoLayer(
    val imageUri: String,
    val centerX: Double,
    val centerY: Double,
    /** Share of the frame's width. The height follows the picture. */
    val width: Double,
    /** Clockwise. */
    val rotationDegrees: Double,
    /** Seconds from where the clip starts. The layer is gone in the frame at `end`, null keeps it to the last frame. */
    val start: Double,
    val end: Double?,
    /**
     * Shows all of the picture, as large as fits, with black around it and nothing of the video. It has no
     * use for a place, a size or a turn.
     */
    val coversFrame: Boolean = false,
) {
    fun isShown(timeUs: Long): Boolean {
        val seconds = timeUs / 1_000_000.0
        return seconds >= start - CLOCK_SLACK && seconds < (end ?: Double.POSITIVE_INFINITY) - CLOCK_SLACK
    }

    /** The same layer on a clip that starts `lead` seconds into the finished video. Never before the clip. */
    fun later(lead: Double) = copy(start = max(0.0, start) + lead, end = end?.plus(lead))

    private companion object {
        /** Frame times are rounded to the file's own clock, so allow for less than half a frame. */
        const val CLOCK_SLACK = 0.0005
    }
}

/**
 * A frame to show a second time, `atUs`, because it stays up so long that a layer comes or goes
 * before the next one, as in a still part of a screen recording. Times count from where
 * Transformer starts to read.
 */
internal data class RepeatedFrame(val frameUs: Long, val atUs: Long)

/** null when the frames as they are show `change`, in seconds from the start of the cut, well enough. */
internal fun repeatedFrame(change: Double, cut: CutRange, reading: CutRange, around: List<Long>): RepeatedFrame? {
    val changeUs = cut.startUs + (change * 1_000_000).roundToLong()
    if (changeUs >= cut.endUs) return null
    val onScreenUs = around.filter { it <= changeUs }.maxOrNull() ?: return null
    val nextUs = min(cut.endUs, around.filter { it > changeUs }.minOrNull() ?: cut.endUs)
    val isOnTime = min(changeUs - max(onScreenUs, cut.startUs), nextUs - changeUs) < SAME_FRAME_US
    if (isOnTime || nextUs - onScreenUs <= HELD_FRAME_US) return null
    return RepeatedFrame(onScreenUs - reading.startUs, changeUs - reading.startUs)
}

/**
 * Whether every part of the file is there and undamaged. BitmapFactory doesn't say: a PNG that was
 * cut short still decodes, with its lower part missing.
 */
internal fun isWholePng(file: File): Boolean = try {
    DataInputStream(file.inputStream().buffered()).use { png ->
        val signature = ByteArray(PNG_SIGNATURE.size).also(png::readFully)
        signature.contentEquals(PNG_SIGNATURE) && generateSequence { png.nextWholeChunk() }.any { it == "IEND" }
    }
} catch (cutShort: IOException) {
    false
}

/** The name of the next chunk, or null when its checksum is wrong. */
private fun DataInputStream.nextWholeChunk(): String? {
    var left = readInt()
    if (left < 0) return null
    val sum = CRC32()
    val name = ByteArray(4).also(::readFully)
    sum.update(name)
    val part = ByteArray(8 * 1024)
    while (left > 0) {
        val size = min(left, part.size)
        readFully(part, 0, size)
        sum.update(part, 0, size)
        left -= size
    }
    return if (readInt() == sum.value.toInt()) String(name, Charsets.US_ASCII) else null
}

/** Closer than this, two times mean the same frame. */
internal const val SAME_FRAME_US = 1_000L

/** A frame up for longer than this is a still, not one frame of a moving picture. */
private const val HELD_FRAME_US = 50_000L
private val PNG_SIGNATURE = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
