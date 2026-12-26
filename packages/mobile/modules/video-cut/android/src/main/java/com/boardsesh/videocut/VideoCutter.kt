package com.boardsesh.videocut

import android.content.Context
import android.graphics.Matrix
import android.net.Uri
import android.os.Handler
import android.os.HandlerThread
import androidx.annotation.OptIn
import androidx.media3.common.Effect
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.Clock
import androidx.media3.common.util.Size
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.MatrixTransformation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultAssetLoaderFactory
import androidx.media3.transformer.DefaultDecoderFactory
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.InAppMp4Muxer
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.android.asCoroutineDispatcher
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File

/** The only folders a layer may come from, or a video that isn't a link, see `VideoCutSource.kt`. */
internal fun ownFolders(context: Context): List<File> = listOf(context.cacheDir, context.filesDir)

internal data class VideoCutResult(val file: File, val clip: VideoClip)

/** Sized from the frame itself, which media3 has turned upright and given square pixels by then. */
@OptIn(UnstableApi::class)
internal object FitCutSize : MatrixTransformation {
    override fun configure(inputWidth: Int, inputHeight: Int): Size {
        val (width, height) = cutSize(inputWidth, inputHeight)
        return Size(width, height)
    }

    override fun getMatrix(presentationTimeUs: Long) = Matrix()
}

/**
 * Without a frame the clip keeps its own shape. Layers are drawn in order, the last one on top. Their
 * times start with the clip, so after the opening.
 */
internal data class VideoEdit(
    val frame: VideoFrame? = null, val layers: List<VideoLayer> = emptyList(), val opening: VideoOpening? = null
) {
    /** The opening and the layers, in the times of the finished video. */
    fun drawn(): List<VideoLayer> =
        if (opening == null) layers else layers.map { it.later(opening.seconds) } + opening.toLayer()
}

internal class VideoCutter(private val context: Context) {
    /**
     * Writes `output`. The caller removes that file when this throws, a cancel included.
     *
     * `maxBytes` is about what the file may weigh. null leaves the size to media3.
     */
    suspend fun cut(
        source: Uri, output: File, start: Double, end: Double, muted: Boolean, edit: VideoEdit, maxBytes: Long?,
        onProgress: (Double) -> Unit
    ): VideoCutResult {
        edit.frame?.check()
        edit.opening?.check()
        val clip = withContext(Dispatchers.IO) { readClip(context, source) }
        val range = cutRange(start, end, clip)
        val reading = withContext(Dispatchers.IO) { readingRange(context, source, clip, range) }
        val opening = edit.opening?.let { openingTiming(it, clip, range, reading) }
        val timing = opening?.let { cutTiming(it, range) } ?: cutTiming(clip, range, reading)
        val keepSound = clip.hasSound && !muted
        val maxBitsPerSecond = maxBytes?.let { pictureBitsPerSecond(it, timing.lengthUs, keepSound) }
        suspend fun export(effects: List<Effect>) = export(
            composition(source, reading, effects, keepSound, opening),
            StoppableDecoders(DefaultDecoderFactory.Builder(context).build(), keepRunIn = opening != null),
            output, timing, maxBitsPerSecond, onProgress
        )
        val drawn = edit.drawn()
        if (drawn.isEmpty()) {
            export(videoEffects(edit, clip))
        } else {
            val (width, height) = edit.frame?.let { it.width to it.height } ?: cutSize(clip.width, clip.height)
            val painter = withContext(Dispatchers.IO) { LayerPainter(drawn, width, height, ownFolders(context)) }
            try {
                val repeats = withContext(Dispatchers.IO) {
                    // Decodes every picture once, so a broken one stops the cut before it starts.
                    for (index in drawn.indices) {
                        ensureActive()
                        painter.picture(index)
                    }
                    repeatedFrames(context, source, range, reading, edit.layers)
                }
                export(videoEffects(edit, clip, LayerOverlay(painter, timing.pictureLeadUs), repeats, opening))
            } finally {
                painter.close()
            }
        }
        return VideoCutResult(output, withContext(Dispatchers.IO) { readClip(context, Uri.fromFile(output)) })
    }

    @OptIn(UnstableApi::class)
    private fun composition(
        source: Uri, reading: CutRange, effects: List<Effect>, keepSound: Boolean, opening: OpeningTiming?
    ): Composition {
        val clipping = MediaItem.ClippingConfiguration.Builder()
            .setStartPositionUs(reading.startUs)
            .setEndPositionUs(reading.endUs)
            .build()
        val item = EditedMediaItem.Builder(
            MediaItem.Builder().setUri(source).setClippingConfiguration(clipping).build()
        )
            .setRemoveAudio(!keepSound)
            .setEffects(Effects(emptyList(), effects))
            .build()
        // Asking for sound on a clip without any would add a silent track.
        val sequence = if (keepSound) {
            EditedMediaItemSequence.withAudioAndVideoFrom(listOf(item))
        } else {
            EditedMediaItemSequence.withVideoFrom(listOf(item))
        }
        // Any mode but KEEP_HDR also makes Transformer re-encode every clip, where it
        // would otherwise copy an H.264 clip that already fits. Tone mapping needs
        // Android 10: below that an HDR clip fails, and an SDR clip is unaffected.
        return Composition.Builder(sequence)
            .setHdrMode(Composition.HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL)
            .apply {
                // Sound with something done to it is encoded again. Otherwise the clip's own is copied.
                if (keepSound && opening != null) setEffects(Effects(listOf(OpeningSilence(opening)), emptyList()))
            }
            .build()
    }

    /** Transformer is bound to the thread it is built on, so every call to it stays in this block. */
    @OptIn(UnstableApi::class)
    private suspend fun export(
        composition: Composition, decoders: StoppableDecoders, output: File, timing: CutTiming, maxBitsPerSecond: Int?,
        onProgress: (Double) -> Unit
    ) =
        withContext(transformerThread) {
            val finished = CompletableDeferred<Unit>()
            // The muxer copies the source's metadata, which can hold where it was filmed.
            // Without a length, a still at the end stays up only as long as the frame before it.
            val muxers = InAppMp4Muxer.Factory { entries -> entries.clear() }.setVideoDurationUs(timing.lengthUs)
            val transformer = Transformer.Builder(context)
                .setVideoMimeType(MimeTypes.VIDEO_H264)
                .setAudioMimeType(MimeTypes.AUDIO_AAC)
                .setAssetLoaderFactory(DefaultAssetLoaderFactory(context, decoders, Clock.DEFAULT, null))
                .setMuxerFactory(CutMuxer.Factory(muxers, timing))
                .apply {
                    maxBitsPerSecond?.let { most ->
                        setEncoderFactory(LimitedEncoders(DefaultEncoderFactory.Builder(context).build(), most))
                    }
                }
                .addListener(object : Transformer.Listener {
                    override fun onCompleted(composition: Composition, exportResult: ExportResult) {
                        finished.complete(Unit)
                    }

                    override fun onError(
                        composition: Composition, exportResult: ExportResult, exportException: ExportException
                    ) {
                        finished.completeExceptionally(exportException)
                    }
                })
                .build()
            try {
                transformer.start(composition, output.absolutePath)
                val holder = ProgressHolder()
                while (withTimeoutOrNull(PROGRESS_INTERVAL_MS) { finished.await() } == null) {
                    if (transformer.getProgress(holder) == Transformer.PROGRESS_STATE_AVAILABLE) {
                        onProgress(holder.progress / 100.0)
                    }
                }
            } catch (cancellation: CancellationException) {
                decoders.stop()
                // Blocks until the codecs and the output file are closed. It throws when closing
                // one of them fails, which must not turn a cancel into a failed cut.
                runCatching { transformer.cancel() }
                throw cancellation
            }
        }

    private companion object {
        const val PROGRESS_INTERVAL_MS = 250L

        /** One idle thread per process after the first cut. Never quit, so a cancel can always finish. */
        val transformerThread by lazy {
            Handler(HandlerThread("video-cut").apply { start() }.looper).asCoroutineDispatcher()
        }
    }
}
