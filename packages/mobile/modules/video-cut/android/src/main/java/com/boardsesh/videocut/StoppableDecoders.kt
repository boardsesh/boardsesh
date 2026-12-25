@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import android.media.metrics.LogSessionId
import android.os.Handler
import android.os.Looper
import android.view.Surface
import androidx.annotation.OptIn
import androidx.media3.common.Format
import androidx.media3.common.util.UnstableApi
import androidx.media3.decoder.DecoderInputBuffer
import androidx.media3.transformer.Codec
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Decoders that can be told to take no more frames, which a cancel needs.
 *
 * Transformer first closes the surface the decoder draws on and then the player that feeds the
 * decoder. Without a surface the decoder fails and Android frees its input buffers. When the
 * player is copying a frame into one at that moment, the whole app crashes. On an emulator that
 * was about 1 in 300 cancels, and 1 in 25 with a heavy 4K clip.
 *
 * `keepRunIn` leaves the run-in on a sound track. Android's decoders take it off by themselves, some only
 * at the start of the file and some wherever they begin. `OpeningSilence` has to know what it gets.
 */
internal class StoppableDecoders(
    private val decoders: Codec.DecoderFactory, private val keepRunIn: Boolean = false
) : Codec.DecoderFactory by decoders {
    @Volatile private var stopped = false
    @Volatile private var player: Looper? = null

    override fun createForVideoDecoding(
        format: Format, outputSurface: Surface, requestSdrToneMapping: Boolean, logSessionId: LogSessionId?
    ): Codec {
        player = Looper.myLooper()
        return StoppableDecoder(
            decoders.createForVideoDecoding(format, outputSurface, requestSdrToneMapping, logSessionId)
        )
    }

    override fun createForAudioDecoding(format: Format, logSessionId: LogSessionId?): Codec {
        val asked = if (keepRunIn) format.buildUpon().setEncoderDelay(0).setEncoderPadding(0).build() else format
        return decoders.createForAudioDecoding(asked, logSessionId)
    }

    /** Returns when the player can no longer be writing into a decoder. */
    fun stop() {
        stopped = true
        val player = player ?: return
        // The player fills a buffer within one message, so it is done once it gets to this one.
        val done = CountDownLatch(1)
        if (Handler(player).post { done.countDown() }) done.await(STOP_TIMEOUT_MS, TimeUnit.MILLISECONDS)
    }

    private inner class StoppableDecoder(private val decoder: Codec) : Codec by decoder {
        override fun maybeDequeueInputBuffer(inputBuffer: DecoderInputBuffer) =
            !stopped && decoder.maybeDequeueInputBuffer(inputBuffer)

        // Kotlin's delegation skips default methods of a Java interface.
        override fun getMaxPendingFrameCount() = decoder.maxPendingFrameCount
    }

    private companion object {
        const val STOP_TIMEOUT_MS = 1_000L
    }
}
