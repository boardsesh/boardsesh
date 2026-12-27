@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.os.Handler
import android.os.HandlerThread
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.transformer.Codec
import androidx.media3.transformer.DefaultDecoderFactory
import androidx.media3.transformer.ExportException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import kotlin.concurrent.thread

/** Those in software are slower, but no phone runs out of them. */
internal fun phoneDecoders(context: Context, software: Boolean): Codec.DecoderFactory =
    DefaultDecoderFactory.Builder(context)
        .setEnableDecoderFallback(true)
        .setMediaCodecSelector { mimeType, secure, tunneling ->
            MediaCodecSelector.DEFAULT.getDecoderInfos(mimeType, secure, tunneling)
                .filter { !software || !it.hardwareAccelerated }
        }
        .build()

/** A decoder is why an export failed, the one of this side. */
private class SideFailed(val side: Int, override val cause: Exception) : Exception(cause)

/**
 * Draws two videos into one. Not with media3's own compositor: that takes the frame of the second video that is
 * nearest to one of the first, where a player shows the last one before it, and it has no way to hold a frame.
 *
 * So the loop is ours, one finished frame after the other on one thread, and media3 opens the codecs, parses and
 * writes the files and has the shader for HDR.
 */
internal class PairComposer(
    private val context: Context,
    private val decoderStallsAfterMs: Long = 10_000,
    /** The decoders of a side, given which side and whether it may only be software. */
    private val decodersOf: (side: Int, software: Boolean) -> Codec.DecoderFactory =
        { _, software -> phoneDecoders(context, software) },
) {
    /** Writes `output`. The caller removes that file when this throws, a cancel included. */
    suspend fun compose(request: PairRequest, output: File, onProgress: (Double) -> Unit): VideoCutResult {
        request.check()
        val sources = request.sides.map { cutSource(context, it.sourceUri) }
        val painter = withContext(Dispatchers.IO) {
            LayerPainter(request.layers, request.width, request.height, ownFolders(context))
        }
        var reached = 0.0
        // A second try starts over, and progress never goes back.
        val report = { fraction: Double ->
            if (fraction > reached) {
                reached = fraction
                onProgress(fraction)
            }
        }
        try {
            // Decodes every picture, so a broken one stops this before it starts.
            withContext(Dispatchers.IO) { request.layers.indices.forEach(painter::picture) }
            val software = mutableSetOf<Int>()
            while (true) {
                try {
                    run(Export(request, sources, painter, output, software.toSet(), report))
                    break
                } catch (failure: SideFailed) {
                    // Two at once were promised and then refused. The phone's processor can still do this one, and
                    // each side gets that chance once.
                    if (!software.add(failure.side)) throw failure.cause
                }
            }
        } finally {
            painter.close()
        }
        return VideoCutResult(output, withContext(Dispatchers.IO) { readClip(context, Uri.fromFile(output)) })
    }

    /**
     * A thread of its own, which can be left behind: a codec that hangs doesn't come back from some calls, and then
     * neither an answer nor a cancel may wait for it.
     */
    private suspend fun run(export: Export) {
        val finished = CompletableDeferred<Unit>()
        thread(name = "video-pair") {
            try {
                export.write()
                export.dropWhenStopped()
                finished.complete(Unit)
            } catch (failure: Throwable) {
                export.dropWhenStopped()
                finished.completeExceptionally(failure)
            }
        }
        try {
            while (withTimeoutOrNull(WATCH_MS) { finished.await() } == null) {
                if (System.nanoTime() - export.lastBeat > HANGS_NS) {
                    export.isStopped = true
                    throw VideoCutException("ERR_CUT", "The phone's video codecs have stopped")
                }
            }
        } catch (cancellation: CancellationException) {
            export.isStopped = true
            // So the codecs are free again and nobody writes to the file any more.
            withContext(NonCancellable) { withTimeoutOrNull(STOP_MS) { finished.join() } }
            throw cancellation
        }
    }

    private inner class Export(
        private val request: PairRequest, private val sources: List<Uri>, private val painter: LayerPainter,
        private val output: File, private val software: Set<Int>, private val onProgress: (Double) -> Unit
    ) {
        @Volatile var isStopped = false
        @Volatile var lastBeat = System.nanoTime()

        private val releases = ArrayDeque<() -> Unit>()
        private fun <Value> Value.releasedBy(release: (Value) -> Unit) = also { releases.addFirst { release(it) } }

        private fun beat() {
            lastBeat = System.nanoTime()
            if (isStopped) throw cancelledError()
        }

        /** Nobody waits for it any more, and its file may have come after the caller deleted it. */
        fun dropWhenStopped() {
            if (isStopped) output.delete()
        }

        /** Says which side it was when a decoder is why this fails. */
        private inline fun <Value> decoding(side: Int, decode: () -> Value): Value = try {
            decode()
        } catch (failure: ExportException) {
            throw if (failure.errorCode in DECODER_FAILED) SideFailed(side, failure) else failure
        } catch (failure: DecoderStalled) {
            throw SideFailed(side, failure)
        }

        fun write() {
            try {
                draw()
            } finally {
                // The last one first: a decoder goes before the texture that it draws on.
                releases.forEach { runCatching(it) }
            }
        }

        private fun draw() {
            val callbacks = HandlerThread("video-pair-frames").apply { start() }.releasedBy { it.quitSafely() }
            val opened = request.sides.mapIndexed { index, side ->
                PairSource(context, sources[index], side.latestFrameUs(0.0)).releasedBy(PairSource::release)
            }
            // The encoder before the decoders: it has no second choice, and they have.
            val writer = PairWriter(context, output, request).releasedBy(PairWriter::release)
            val canvas = PairCanvas(context, writer.surface, request.width, request.height, writer.isTurned)
                .releasedBy(PairCanvas::release)
            val keepers = request.sides.mapIndexed { index, side -> canvas.createKeeper(side, opened[index]) }
            val readers = keepers.mapIndexed { index, keeper ->
                decoding(index) {
                    val handler = Handler(callbacks.looper)
                    PairReader(opened[index], keeper.arriving, handler, ::beat, decoderStallsAfterMs) { format, surface ->
                        decodersOf(index, index in software).createForVideoDecoding(format, surface, false, null)
                    }
                }.releasedBy(PairReader::release)
            }
            val layers = if (request.layers.isEmpty()) null else Layers(canvas)
            for (frame in 0 until request.frames) {
                beat()
                val time = frame / PAIR_FRAMES_PER_SECOND.toDouble()
                readers.forEachIndexed { index, reader ->
                    val keeper = keepers[index]
                    val latestUs = request.sides[index].latestFrameUs(time)
                    if (decoding(index) { reader.advanceTo(latestUs, keeper.matrix) }) keeper.keep()
                }
                canvas.clear()
                request.sides.forEachIndexed { index, side ->
                    val place = side.placeAt(time)
                    val quad = quadOf(side.frame, place, canvas.width, canvas.height)
                    val keeper = keepers[index]
                    canvas.draw(keeper.picture, quad, side.clip, place.opacity, side.flipped, keeper.isShrunk)
                }
                layers?.drawAt(pairFrameUs(frame))
                writer.drain()
                canvas.send(pairFrameUs(frame))
                onProgress((frame + 1.0) / request.frames)
            }
            beat()
            writer.finish()
        }

        /** All layers of a moment as one picture, painted again only when others are due. */
        private inner class Layers(private val canvas: PairCanvas) {
            private val picture = Bitmap.createBitmap(canvas.width, canvas.height, Bitmap.Config.ARGB_8888)
                .releasedBy(Bitmap::recycle)
            private val texture = canvas.createLayerPicture(picture)
            private val whole = PairRect(0.0, 0.0, 1.0, 1.0)
            private val quad = quadOf(whole, IN_PLACE, canvas.width, canvas.height)
            private var painted: List<Int> = emptyList()

            fun drawAt(timeUs: Long) {
                val shown = painter.shownAt(timeUs)
                if (shown.isEmpty()) return
                if (shown != painted) {
                    painter.paint(shown, picture)
                    canvas.updateLayerPicture(texture, picture)
                    painted = shown
                }
                canvas.draw(texture, quad, whole, opacity = 1.0, flipped = false, isShrunk = false)
            }
        }
    }

    private companion object {
        const val WATCH_MS = 1_000L
        const val STOP_MS = 5_000L
        const val HANGS_NS = 20_000_000_000L
        val DECODER_FAILED = setOf(
            ExportException.ERROR_CODE_DECODER_INIT_FAILED, ExportException.ERROR_CODE_DECODING_FAILED,
            // What media3 calls it when a phone refuses the settings.
            ExportException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED,
        )
    }
}
