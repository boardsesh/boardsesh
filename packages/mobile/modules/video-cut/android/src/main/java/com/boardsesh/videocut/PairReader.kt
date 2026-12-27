@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import android.content.Context
import android.graphics.SurfaceTexture
import android.media.MediaFormat
import android.net.Uri
import android.os.Handler
import android.view.Surface
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.ColorInfo
import androidx.media3.common.Format
import androidx.media3.common.util.MediaFormatUtil
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.decoder.DecoderInputBuffer
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.inspector.MediaExtractorCompat
import androidx.media3.transformer.Codec
import java.io.IOException
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit

/** Opens a video as `cut` does, at the first frame that shows. Everything after that stays on the caller's thread. */
internal class PairSource(context: Context, uri: Uri, firstUs: Long) {
    private val file = WatchedSource.Factory(DefaultDataSource.Factory(context))
    private val extractor = MediaExtractorCompat(DefaultExtractorsFactory(), file)
    val format: Format
    val isHdr: Boolean get() = ColorInfo.isTransferHdr(format.colorInfo)

    init {
        try {
            extractor.setDataSource(uri, 0)
            val picture = (0 until extractor.trackCount).firstOrNull { track ->
                extractor.getTrackFormat(track).getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true
            } ?: throw sourceError("The file has no video")
            format = MediaFormatUtil.createFormatFromMediaFormat(extractor.getTrackFormat(picture))
            extractor.selectTrack(picture)
            extractor.seekTo(firstUs, MediaExtractorCompat.SEEK_TO_PREVIOUS_SYNC)
            if (extractor.sampleTrackIndex < 0) throw sourceError("The file has no picture that can be read")
        } catch (failure: Exception) {
            extractor.release()
            throw failure as? VideoCutException ?: sourceError("The file could not be read as a video", failure)
        }
        file.reachedEnd = false
    }

    /** Fills all buffers that the decoder has free. False when it has none. */
    fun feed(decoder: Codec, buffer: DecoderInputBuffer): Boolean {
        var hasFed = false
        while (decoder.maybeDequeueInputBuffer(buffer)) {
            hasFed = true
            if (extractor.sampleTrackIndex < 0) {
                buffer.data = null
                buffer.setFlags(C.BUFFER_FLAG_END_OF_STREAM)
                decoder.queueInputBuffer(buffer)
                return true
            }
            extractor.readSampleData(checkNotNull(buffer.data), 0)
            buffer.timeUs = extractor.sampleTime
            decoder.queueInputBuffer(buffer)
            extractor.advance()
        }
        return hasFed
    }

    /** The parser takes a file that was cut short for one that is over. Nothing asks a whole MP4 for more than it has. */
    val breaksOff get() = file.reachedEnd

    fun release() = extractor.release()
}

/**
 * The frames of one side, forward only. The newest one that is due lies in a texture, and the next one waits in the
 * decoder without being drawn. That is why a hold costs nothing: it asks for the same moment again.
 */
internal class PairReader(
    private val source: PairSource, texture: Int, callbacks: Handler, private val beat: () -> Unit,
    createDecoder: (Format, Surface) -> Codec
) {
    private val arrived = Semaphore(0)
    private val images = SurfaceTexture(texture).apply {
        setOnFrameAvailableListener({ arrived.release() }, callbacks)
    }
    private val surface = Surface(images)
    private val buffer = DecoderInputBuffer(DecoderInputBuffer.BUFFER_REPLACEMENT_MODE_DISABLED)
    private val decoder = try {
        // The picture is turned while it is drawn, and never by the decoder.
        createDecoder(source.format.buildUpon().setRotationDegrees(0).build(), surface)
    } catch (failure: Exception) {
        surface.release()
        images.release()
        throw failure
    }
    private var shownUs: Long? = null

    /**
     * Moves on to the newest frame that is not after `latestUs`, or to the very first one. True when that is another
     * frame than before. Then the texture holds it, and `matrix` says how to read it.
     */
    fun advanceTo(latestUs: Long, matrix: FloatArray): Boolean {
        var hasMoved = false
        while (true) {
            val nextUs = nextUs()
            if (nextUs == null) {
                val last = shownUs ?: throw sourceError("The file has no picture that can be read")
                if (source.breaksOff && latestUs - last > BROKEN_OFF_US) throw sourceError("The video breaks off")
                break
            }
            if (nextUs > latestUs && shownUs != null) break
            decoder.releaseOutputBuffer(true)
            // Each is taken in before the next one: a surface that is full drops frames on some phones.
            check(arrived.tryAcquire(STALLED_MS, TimeUnit.MILLISECONDS)) { "A frame never came out of the decoder" }
            images.updateTexImage()
            shownUs = nextUs
            hasMoved = true
            beat()
        }
        if (hasMoved) images.getTransformMatrix(matrix)
        return hasMoved
    }

    /** When the frame shows that waits in the decoder. null at the end. */
    private fun nextUs(): Long? {
        val giveUpAt = System.nanoTime() + STALLED_MS * 1_000_000
        while (true) {
            decoder.outputBufferInfo?.let { return it.presentationTimeUs }
            if (decoder.isEnded) return null
            if (!source.feed(decoder, buffer)) Thread.sleep(1)
            check(System.nanoTime() < giveUpAt) { "The decoder has stopped" }
        }
    }

    fun release() {
        runCatching { decoder.release() }
        surface.release()
        images.release()
    }

    private companion object {
        /** For one frame. A decoder that takes this long will not come back. */
        const val STALLED_MS = 10_000L

        /** A container's length can be a few frames more than there is. */
        const val BROKEN_OFF_US = 1_000_000L
    }
}

/** Notices when the parser asks for more than there is. */
private class WatchedSource(private val source: DataSource, private val factory: Factory) : DataSource by source {
    override fun open(dataSpec: DataSpec): Long = watch { source.open(dataSpec) }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int =
        watch { source.read(buffer, offset, length) }.also { if (it == C.RESULT_END_OF_INPUT) factory.reachedEnd = true }

    // Kotlin's delegation skips default methods of a Java interface.
    override fun getResponseHeaders() = source.responseHeaders

    private fun <Value> watch(read: () -> Value): Value = try {
        read()
    } catch (failure: IOException) {
        factory.reachedEnd = true
        throw failure
    }

    class Factory(private val sources: DataSource.Factory) : DataSource.Factory {
        var reachedEnd = false

        override fun createDataSource(): DataSource = WatchedSource(sources.createDataSource(), this)
    }
}
