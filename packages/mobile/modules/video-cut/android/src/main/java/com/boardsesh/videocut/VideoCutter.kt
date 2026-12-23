package com.boardsesh.videocut

import android.content.Context
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Handler
import android.os.HandlerThread
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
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
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File

internal data class VideoCutResult(val file: File, val clip: VideoClip)

internal class VideoCutter(private val context: Context) {
    /** Writes `output`. The caller removes that file when this throws, a cancel included. */
    suspend fun cut(
        source: File, output: File, start: Double, end: Double, muted: Boolean, onProgress: (Double) -> Unit
    ): VideoCutResult {
        val clip = withContext(Dispatchers.IO) { read(source) }
        val range = cutRange(start, end, clip.seconds)
        export(composition(source, clip, range, keepSound = clip.hasSound && !muted), output, onProgress)
        return VideoCutResult(output, withContext(Dispatchers.IO) { read(output) })
    }

    @OptIn(UnstableApi::class)
    private fun composition(source: File, clip: VideoClip, range: CutRange, keepSound: Boolean): Composition {
        val clipping = MediaItem.ClippingConfiguration.Builder().setStartPositionUs(range.startUs)
        range.endUs?.let(clipping::setEndPositionUs)
        val (width, height) = cutSize(clip.width, clip.height)
        val size = Presentation.createForWidthAndHeight(width, height, Presentation.LAYOUT_STRETCH_TO_FIT)
        val item = EditedMediaItem.Builder(
            MediaItem.Builder().setUri(Uri.fromFile(source)).setClippingConfiguration(clipping.build()).build()
        )
            .setRemoveAudio(!keepSound)
            .setEffects(Effects(emptyList(), listOf(size)))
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
            .build()
    }

    /** Transformer is bound to the thread it is built on, so every call to it stays in this block. */
    @OptIn(UnstableApi::class)
    private suspend fun export(composition: Composition, output: File, onProgress: (Double) -> Unit) =
        withContext(transformerThread) {
            val finished = CompletableDeferred<Unit>()
            val transformer = Transformer.Builder(context)
                .setVideoMimeType(MimeTypes.VIDEO_H264)
                .setAudioMimeType(MimeTypes.AUDIO_AAC)
                // The muxer copies the source's metadata, which can hold where it was filmed.
                .setMuxerFactory(InAppMp4Muxer.Factory { entries -> entries.clear() })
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
                // Blocks until the codecs and the output file are closed.
                transformer.cancel()
                throw cancellation
            }
        }

    private fun read(file: File): VideoClip {
        val retriever = MediaMetadataRetriever()
        try {
            retriever.setDataSource(file.absolutePath)
            fun number(key: Int) = retriever.extractMetadata(key)?.toLongOrNull()
            val width = number(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toInt()
            val height = number(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toInt()
            val millis = number(MediaMetadataRetriever.METADATA_KEY_DURATION)
            if (width == null || height == null || millis == null || width <= 0 || height <= 0) {
                throw sourceError("The file has no video")
            }
            val sideways = (number(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION) ?: 0) % 180 != 0L
            return VideoClip(
                seconds = millis / 1000.0,
                width = if (sideways) height else width,
                height = if (sideways) width else height,
                hasSound = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO) != null
            )
        } catch (unreadable: RuntimeException) {
            throw sourceError("The file could not be read as a video", unreadable)
        } finally {
            retriever.release()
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
