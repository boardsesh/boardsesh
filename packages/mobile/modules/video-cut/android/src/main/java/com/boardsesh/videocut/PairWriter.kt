@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import android.content.Context
import android.media.MediaCodec
import android.view.Surface
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.ColorInfo
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.muxer.BufferInfo
import androidx.media3.transformer.Codec
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.InAppMp4Muxer
import java.io.File

/** Encodes what is drawn on `surface` and writes it as a file with a picture and nothing else. */
internal class PairWriter(context: Context, private val output: File, private val request: PairRequest) {
    /**
     * The picture lies on its left side in the file, which then asks for a quarter turn. Some phones take a wide video
     * of a size and refuse the same one upright. media3 does this for every upright cut.
     */
    val isTurned: Boolean
    private val encoder: Codec
    private var muxer: InAppMp4Muxer? = null
    private var track = 0
    val surface: Surface get() = encoder.inputSurface

    init {
        val upright = createEncoder(context, request.width, request.height)
        isTurned = upright == null && request.height > request.width
        encoder = upright ?: (if (isTurned) createEncoder(context, request.height, request.width) else null)
            ?: throw VideoCutException("ERR_UNSUPPORTED", "The phone can't write a video of this size")
    }

    /** media3 takes the nearest size that the phone has. A comparison of another size is not what was asked. */
    private fun createEncoder(context: Context, width: Int, height: Int): Codec? {
        val encoder = DefaultEncoderFactory.Builder(context).build().createForVideoEncoding(
            Format.Builder()
                .setSampleMimeType(MimeTypes.VIDEO_H264)
                .setWidth(width)
                .setHeight(height)
                .setFrameRate(PAIR_FRAMES_PER_SECOND.toFloat())
                .setAverageBitrate(pairBitsPerSecond(request.maxBytes, request.seconds))
                .setColorInfo(ColorInfo.SDR_BT709_LIMITED)
                .build(),
            /* logSessionId= */ null
        )
        val made = encoder.configurationFormat
        if (made.width == width && made.height == height) return encoder
        encoder.release()
        return null
    }

    /** Writes what the encoder has finished. Before every new frame, or the encoder fills up and takes no more. */
    fun drain() {
        while (true) {
            val sample = encoder.outputBuffer ?: return
            val info = checkNotNull(encoder.outputBufferInfo)
            val file = muxer ?: open()
            val isKey = info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0
            file.writeSampleData(
                track, sample,
                BufferInfo(info.presentationTimeUs, sample.remaining(), if (isKey) C.BUFFER_FLAG_KEY_FRAME else 0)
            )
            encoder.releaseOutputBuffer(false)
        }
    }

    private fun open(): InAppMp4Muxer {
        val format = checkNotNull(encoder.outputFormat) { "The encoder never said what it writes" }
        // Without a length the last frame would stay up only as long as the one before it.
        val muxers = InAppMp4Muxer.Factory { entries -> entries.clear() }.setVideoDurationUs(pairFrameUs(request.frames))
        return muxers.create(output.path).also {
            muxer = it
            // Not every encoder says its colours back, and a file without them is shown as a guess.
            track = it.addTrack(
                format.buildUpon().setColorInfo(ColorInfo.SDR_BT709_LIMITED).setRotationDegrees(if (isTurned) 90 else 0)
                    .build()
            )
        }
    }

    /** After the last frame. Returns when the file is complete. */
    fun finish() {
        encoder.signalEndOfInputStream()
        val giveUpAt = System.nanoTime() + STALLED_NS
        while (true) {
            drain()
            if (encoder.isEnded) break
            check(System.nanoTime() < giveUpAt) { "The encoder has stopped" }
            Thread.sleep(1)
        }
        val file = checkNotNull(muxer) { "The encoder wrote nothing" }
        muxer = null
        file.close()
    }

    fun release() {
        runCatching { encoder.release() }
        runCatching { muxer?.close() }
    }

    private companion object {
        const val STALLED_NS = 10_000_000_000L
    }
}
