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
    VideoClip(
        lengthUs = tracks.filter { it.containsKey(MediaFormat.KEY_DURATION) }.maxOf { it.getLong(MediaFormat.KEY_DURATION) },
        pictureStartUs = extractor.sampleTime,
        pictureEndUs = format.getLong(MediaFormat.KEY_DURATION),
        width = if (sideways) height else width,
        height = if (sideways) width else height,
        hasSound = tracks.any { it.getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true },
    )
}

/**
 * Whether Transformer will find a frame in the range. It only takes frames that start
 * inside, and without one it waits 10 seconds before it gives up.
 */
internal fun hasFrame(context: Context, file: File, range: CutRange): Boolean = inspect(context, file) { extractor, _ ->
    extractor.seekTo(range.startUs, MediaExtractorCompat.SEEK_TO_PREVIOUS_SYNC)
    while (extractor.sampleTrackIndex >= 0 && extractor.sampleTime < range.startUs) extractor.advance()
    extractor.sampleTrackIndex >= 0 && extractor.sampleTime < range.endUs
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
