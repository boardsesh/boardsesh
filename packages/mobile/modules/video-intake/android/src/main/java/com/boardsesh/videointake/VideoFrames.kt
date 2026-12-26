package com.boardsesh.videointake

import android.content.ContentResolver
import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.CancellationSignal
import java.text.ParseException
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import kotlin.math.max
import kotlin.math.roundToInt

/** What the file says about itself. */
internal data class MeasuredVideo(val measures: VideoMeasures, val takenMs: Long?)

/** Reads the video itself, which takes a phone some 50 ms and more. Throws what the opening throws. */
internal class VideoFrames(private val resolver: ContentResolver, private val signal: CancellationSignal? = null) {
    fun measure(uri: Uri): MeasuredVideo? = read(uri) { file ->
        fun number(key: Int) = file.extractMetadata(key)?.toLongOrNull()
        VideoMeasures.of(
            number(MediaMetadataRetriever.METADATA_KEY_DURATION),
            number(WIDTH),
            number(HEIGHT),
            number(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION) ?: 0,
        )?.let { MeasuredVideo(it, takenMs(file.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DATE))) }
    }

    /** Upright. Without a time it is the frame that the phone thinks stands for the video. */
    fun frame(uri: Uri, atMs: Double?, edge: Int): Bitmap? = read(uri) { file ->
        // Asked for more than the video has, some versions of Android blow the frame up.
        val sides = listOf(WIDTH, HEIGHT).mapNotNull { file.extractMetadata(it)?.toIntOrNull() }
        val most = edge.coerceAtMost(sides.maxOrNull()?.coerceAtLeast(1) ?: edge)
        val atUs = atMs?.let { (it * 1_000).toLong().coerceAtLeast(0) }
        file.frameAt(atUs ?: -1, if (atUs == null) CLOSEST_SYNC else MediaMetadataRetriever.OPTION_CLOSEST, most)
            // Some phones have no frame for a time close to the end.
            ?: file.frameAt(atUs ?: 0, CLOSEST_SYNC, most)
    }

    private fun MediaMetadataRetriever.frameAt(atUs: Long, option: Int, edge: Int): Bitmap? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            getScaledFrameAtTime(atUs, option, edge, edge)
        } else {
            getFrameAtTime(atUs, option)
        }

    private fun <Value> read(uri: Uri, work: (MediaMetadataRetriever) -> Value?): Value? {
        val file = MediaMetadataRetriever()
        try {
            openPatiently { resolver.openAsFilmed(uri, signal) }.use { opened ->
                if (opened.declaredLength < 0) {
                    file.setDataSource(opened.fileDescriptor)
                } else {
                    file.setDataSource(opened.fileDescriptor, opened.startOffset, opened.declaredLength)
                }
                return work(file)
            }
        } catch (denied: SecurityException) {
            throw denied
        } catch (_: RuntimeException) {
            // Not a video that this phone can read.
            return null
        } catch (_: OutOfMemoryError) {
            // Before Android 8.1 a frame comes at its full size, which is 33 MB for one of 4K.
            return null
        } finally {
            // It throws a checked exception on some versions of Android.
            runCatching { file.release() }
        }
    }

    companion object {
        private const val WIDTH = MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH
        private const val HEIGHT = MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT
        private const val CLOSEST_SYNC = MediaMetadataRetriever.OPTION_CLOSEST_SYNC

        /** "20261226T140322.000Z". A camera without a clock writes the start of 1904, which is no date. */
        fun takenMs(date: String?): Long? {
            if (date == null) return null
            val format = SimpleDateFormat("yyyyMMdd'T'HHmmss", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }
            return try {
                format.parse(date)?.time?.takeIf { it > 0 }
            } catch (_: ParseException) {
                null
            }
        }

        /** Never larger than it was. */
        fun fit(picture: Bitmap, edge: Int): Bitmap {
            val longest = max(picture.width, picture.height)
            if (longest <= edge) return picture
            fun scaled(side: Int) = (side.toDouble() * edge / longest).roundToInt().coerceAtLeast(1)
            return Bitmap.createScaledBitmap(picture, scaled(picture.width), scaled(picture.height), true)
        }
    }
}
