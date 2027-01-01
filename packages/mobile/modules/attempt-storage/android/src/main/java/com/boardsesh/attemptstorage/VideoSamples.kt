package com.boardsesh.attemptstorage

import android.content.res.AssetFileDescriptor
import android.graphics.Bitmap
import android.graphics.ImageFormat
import android.media.Image
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.os.Build
import java.io.Closeable
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/** The file stays open across all passes. Read forward once per pass, taking the first frame in each time slot. */
internal class VideoSamples(
    private val file: AssetFileDescriptor,
    openedMs: Long?,
    private val imageAt: (MediaCodec, Int) -> Image? = MediaCodec::getOutputImage,
) : Closeable {
    private val metadata = MediaMetadataRetriever()
    val duration: Double
    val width: Int
    val height: Int
    private val rotation: Int

    init {
        try {
            if (file.declaredLength < 0) metadata.setDataSource(file.fileDescriptor)
            else metadata.setDataSource(file.fileDescriptor, file.startOffset, file.declaredLength)
            fun number(key: Int) = requireNotNull(metadata.extractMetadata(key)).toLong()
            val length = number(MediaMetadataRetriever.METADATA_KEY_DURATION)
            require(length > 0 && (openedMs == null || abs(length - openedMs) <= 50))
            duration = length / 1000.0
            rotation = metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toInt() ?: 0
            require(rotation in setOf(0, 90, 180, 270))
            val w = number(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH).toInt()
            val h = number(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT).toInt()
            require(w > 0 && h > 0)
            width = if (rotation % 180 == 0) w else h
            height = if (rotation % 180 == 0) h else w
        } catch (failure: Throwable) {
            close()
            throw failure
        }
    }

    override fun close() {
        runCatching { metadata.release() }
    }

    /** Callers must consume the picture before returning. No bitmap crosses a frame boundary in their hands. */
    fun sample(
        start: Double,
        stop: Double,
        check: () -> Unit,
        wanted: (Double) -> Boolean,
        visit: (Double, Bitmap) -> Unit,
    ) {
        val extractor = MediaExtractor()
        try {
            if (file.declaredLength < 0) extractor.setDataSource(file.fileDescriptor)
            else extractor.setDataSource(file.fileDescriptor, file.startOffset, file.declaredLength)
            val track = (0 until extractor.trackCount).first {
                extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true
            }
            val format = extractor.getTrackFormat(track)
            extractor.selectTrack(track)
            extractor.seekTo((start * 1e6).roundToLong(), MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
            val decoder = decoder(format)
            if (decoder == null) {
                // Some decoders accept only a surface. Ask for a scaled still at actual sample times.
                stills(extractor, start, stop, check, wanted, visit)
                return
            }
            var fallbackUs: Long? = null
            try {
                UprightPicture(width, height, rotation).use { picture ->
                    decode(decoder, extractor, check) { index, timeUs ->
                        val time = timeUs / 1e6
                        if (time in start..<stop && wanted(time)) {
                            // Some codecs accept flexible YUV but expose an unsupported plane layout or bit depth.
                            val frame = try {
                                imageAt(decoder, index)?.use(picture::read)
                            } catch (_: UnsupportedOperationException) {
                                null
                            } catch (_: IndexOutOfBoundsException) {
                                // A missing or truncated YUV plane cannot supply this frame.
                                null
                            }
                            if (frame == null) {
                                fallbackUs = timeUs
                                return@decode false
                            }
                            visit(time, frame)
                        }
                        time < stop
                    }
                }
            } finally {
                decoder.release()
            }
            // Release the codec before the retriever needs it. The extractor already queued later samples, so
            // rewind and skip through this timestamp. The stateful selector has already accepted this frame.
            fallbackUs?.let { timeUs ->
                check()
                still(timeUs, visit)
                extractor.seekTo(timeUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
                stills(extractor, (timeUs + 1) / 1e6, stop, check, wanted, visit)
            }
        } finally {
            extractor.release()
        }
    }

    private fun decoder(format: MediaFormat): MediaCodec? {
        // Let the platform map HDR to display colours instead of interpreting 10-bit samples as SDR.
        if (format.containsKey(MediaFormat.KEY_COLOR_TRANSFER) &&
            format.getInteger(MediaFormat.KEY_COLOR_TRANSFER) in setOf(
                MediaFormat.COLOR_TRANSFER_HLG, MediaFormat.COLOR_TRANSFER_ST2084,
            )
        ) return null
        val mime = requireNotNull(format.getString(MediaFormat.KEY_MIME))
        format.setInteger(MediaFormat.KEY_ROTATION, 0)
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible)
        val codec = try {
            MediaCodec.createDecoderByType(mime)
        } catch (_: Exception) {
            return null
        }
        return try {
            codec.configure(format, null, null, 0)
            codec.start()
            codec
        } catch (_: RuntimeException) {
            codec.release()
            null
        }
    }

    private fun decode(
        codec: MediaCodec, input: MediaExtractor, check: () -> Unit, consume: (Int, Long) -> Boolean,
    ) {
        val info = MediaCodec.BufferInfo()
        var ended = false
        var lastProgress = System.nanoTime()
        while (true) {
            check()
            val next = if (ended) -1 else codec.dequeueInputBuffer(1000)
            if (next >= 0) {
                val size = input.readSampleData(checkNotNull(codec.getInputBuffer(next)), 0)
                if (size < 0) {
                    codec.queueInputBuffer(next, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                    ended = true
                } else {
                    codec.queueInputBuffer(next, 0, size, input.sampleTime, 0)
                    input.advance()
                }
                lastProgress = System.nanoTime()
            }
            val index = codec.dequeueOutputBuffer(info, if (next < 0) 10_000 else 0)
            if (index >= 0) {
                try {
                    if (info.size > 0 && !consume(index, info.presentationTimeUs)) return
                    if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return
                } finally {
                    codec.releaseOutputBuffer(index, false)
                }
                lastProgress = System.nanoTime()
            }
            if (System.nanoTime() - lastProgress > 10_000_000_000L) throw ScanInterrupted()
        }
    }

    private fun stills(
        input: MediaExtractor, start: Double, stop: Double, check: () -> Unit,
        wanted: (Double) -> Boolean, visit: (Double, Bitmap) -> Unit,
    ) {
        // Encoded B frames arrive out of display order. Hold only timestamps, never a queue of pictures.
        val times = java.util.PriorityQueue<Long>()
        while (input.sampleTrackIndex >= 0 || times.isNotEmpty()) {
            check()
            while (input.sampleTrackIndex >= 0 && times.size <= 32) {
                times.add(input.sampleTime)
                input.advance()
            }
            val timeUs = times.remove()
            val time = timeUs / 1e6
            if (time >= stop) return
            if (time >= start && wanted(time)) still(timeUs, visit)
        }
    }

    private fun still(timeUs: Long, visit: (Double, Bitmap) -> Unit) {
        val frame = requireNotNull(if (Build.VERSION.SDK_INT >= 27) {
            metadata.getScaledFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST, EDGE, EDGE)
        } else {
            metadata.getFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST)
        })
        try {
            visit(timeUs / 1e6, frame)
        } finally {
            frame.recycle()
        }
    }
}

private const val EDGE = 448

/** Sample directly out of the decoder's strided YUV planes. A 4K frame costs the same heap as a 720p one. */
private class UprightPicture(width: Int, height: Int, private val rotation: Int) : Closeable {
    private val scale = minOf(1.0, EDGE.toDouble() / maxOf(width, height))
    private val w = maxOf(1, (width * scale).roundToInt())
    private val h = maxOf(1, (height * scale).roundToInt())
    private val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    private val pixels = IntArray(w * h)

    override fun close() = bitmap.recycle()

    fun read(frame: Image): Bitmap? {
        if (frame.format != ImageFormat.YUV_420_888) return null
        val (luma, blue, red) = frame.planes.map(::Plane)
        val crop = frame.cropRect
        val sideways = rotation % 180 != 0
        val columns = if (sideways) h else w
        val rows = if (sideways) w else h
        for (row in 0 until rows) {
            val y = crop.top + (2 * row + 1) * crop.height() / (2 * rows)
            var dest = when (rotation) {
                90 -> w - 1 - row
                180 -> (h - row) * w - 1
                270 -> (h - 1) * w + row
                else -> row * w
            }
            val step = when (rotation) {
                90 -> w
                180 -> -1
                270 -> -w
                else -> 1
            }
            for (column in 0 until columns) {
                val x = crop.left + (2 * column + 1) * crop.width() / (2 * columns)
                val light = 298 * (luma.at(x, y) - 16) + 128
                val u = blue.at(x / 2, y / 2) - 128
                val v = red.at(x / 2, y / 2) - 128
                val r = ((light + 409 * v) shr 8).coerceIn(0, 255)
                val g = ((light - 100 * u - 208 * v) shr 8).coerceIn(0, 255)
                val b = ((light + 516 * u) shr 8).coerceIn(0, 255)
                pixels[dest] = (255 shl 24) or (r shl 16) or (g shl 8) or b
                dest += step
            }
        }
        bitmap.setPixels(pixels, 0, w, 0, 0, w, h)
        return bitmap
    }

    private class Plane(plane: Image.Plane) {
        private val buffer = plane.buffer
        private val rowStride = plane.rowStride
        private val pixelStride = plane.pixelStride
        fun at(x: Int, y: Int) = buffer.get(y * rowStride + x * pixelStride).toInt() and 255
    }
}
