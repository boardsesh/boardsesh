@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import android.content.Context
import android.media.MediaFormat
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.inspector.MediaExtractorCompat
import java.io.File
import java.io.IOException

// Reads files with media3's own parser and not with the phone's MediaExtractor, so these
// are the times Transformer cuts by on every Android version. On Android 10, for one, the
// phone's parser ignores that a picture starts late.

/** What the file says about itself. Times are on the file's timeline, whose zero is where playback starts. */
internal fun readClip(context: Context, file: File): VideoClip = inspect(context, file) { extractor, picture ->
    val tracks = (0 until extractor.trackCount).map(extractor::getTrackFormat)
    val format = tracks[picture]
    val width = format.getInteger(MediaFormat.KEY_WIDTH)
    val height = format.getInteger(MediaFormat.KEY_HEIGHT)
    val sideways = format.getInteger(MediaFormat.KEY_ROTATION) % 180 != 0
    val sound = tracks.firstOrNull { it.getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true }
    VideoClip(
        lengthUs = tracks.filter { it.containsKey(MediaFormat.KEY_DURATION) }.maxOf { it.getLong(MediaFormat.KEY_DURATION) },
        pictureStartUs = extractor.sampleTime,
        pictureEndUs = format.getLong(MediaFormat.KEY_DURATION),
        width = if (sideways) height else width,
        height = if (sideways) width else height,
        hasSound = sound != null,
        soundRunInUs = sound?.let {
            it.getInteger(MediaFormat.KEY_ENCODER_DELAY) * 1_000_000L / it.getInteger(MediaFormat.KEY_SAMPLE_RATE)
        } ?: 0,
    )
}

/** The rule and the reasons are in VideoCutPlan.kt. */
internal fun readingRange(context: Context, file: File, clip: VideoClip, range: CutRange): CutRange =
    inspect(context, file) { extractor, _ ->
        readingRange(range, clip.soundRunInUs, extractor.timesAround(range.startUs), extractor.timesAround(range.endUs))
    }

/** The rule and the reasons are in VideoLayerPlan.kt. */
internal fun repeatedFrames(
    context: Context, file: File, cut: CutRange, reading: CutRange, layers: List<VideoLayer>
): List<RepeatedFrame> = inspect(context, file) { extractor, _ ->
    layers.flatMap { listOfNotNull(it.start, it.end) }.distinct().sorted().mapNotNull { change ->
        repeatedFrame(change, cut, reading, extractor.timesAround(cut.startUs + (change * 1_000_000).toLong()))
    }
}

/** Frame times as stored, from the keyframe before `timeUs` until every frame up to `timeUs` has passed. */
private fun MediaExtractorCompat.timesAround(timeUs: Long): List<Long> {
    seekTo(timeUs, MediaExtractorCompat.SEEK_TO_PREVIOUS_SYNC)
    val times = mutableListOf<Long>()
    var later = 0
    while (sampleTrackIndex >= 0 && later <= MAX_REORDERED_FRAMES) {
        times += sampleTime
        if (sampleTime > timeUs) later++
        advance()
    }
    return times
}

/** Runs `read` with the first video track selected. */
private fun <Value> inspect(context: Context, file: File, read: (MediaExtractorCompat, Int) -> Value): Value {
    val extractor = MediaExtractorCompat(context)
    try {
        extractor.setDataSource(Uri.fromFile(file), 0)
        val picture = (0 until extractor.trackCount).firstOrNull { track ->
            extractor.getTrackFormat(track).getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true
        } ?: throw sourceError("The file has no video")
        extractor.selectTrack(picture)
        return read(extractor, picture)
    } catch (known: VideoCutException) {
        throw known
    } catch (unreadable: IOException) {
        throw sourceError("The file could not be read as a video", unreadable)
    } catch (unreadable: RuntimeException) {
        throw sourceError("The file could not be read as a video", unreadable)
    } finally {
        extractor.release()
    }
}

/** H.264 and HEVC never store a frame behind more than 16 later ones. */
private const val MAX_REORDERED_FRAMES = 16
