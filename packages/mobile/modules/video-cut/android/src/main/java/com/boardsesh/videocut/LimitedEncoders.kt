@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import android.media.metrics.LogSessionId
import androidx.annotation.OptIn
import androidx.media3.common.Format
import androidx.media3.common.util.UnstableApi
import androidx.media3.transformer.Codec
import androidx.media3.transformer.EncoderSelector
import androidx.media3.transformer.EncoderUtil
import kotlin.math.abs

/**
 * Encoders that write the picture with at most `maxBitsPerSecond`. A picture that media3 would write with
 * less gets exactly what it would have got without a limit.
 *
 * The limit goes along with each format and not into the factory's own settings: with any of those
 * Transformer re-encodes a track that it would have copied.
 */
internal class LimitedEncoders(
    private val encoders: Codec.EncoderFactory, private val maxBitsPerSecond: Int
) : Codec.EncoderFactory by encoders {
    override fun createForVideoEncoding(format: Format, logSessionId: LogSessionId?): Codec {
        val fits = usualBitsPerSecond(format) <= maxBitsPerSecond
        val limited = if (fits) format else format.buildUpon().setAverageBitrate(maxBitsPerSecond).build()
        return encoders.createForVideoEncoding(limited, logSessionId)
    }

    // Kotlin's delegation skips default methods of a Java interface.
    override fun audioNeedsEncoding() = encoders.audioNeedsEncoding()

    override fun videoNeedsEncoding() = encoders.videoNeedsEncoding()

    /** A phone whose encoders are too weak for this size gets a smaller picture, and fewer bits for it. */
    private fun usualBitsPerSecond(format: Format): Int {
        val mime = format.sampleMimeType.orEmpty()
        val possible = EncoderSelector.DEFAULT.selectEncoderInfos(mime)
            .mapNotNull { EncoderUtil.getSupportedResolution(it, mime, format.width, format.height) }
            .minByOrNull { abs(it.width * it.height - format.width * format.height) }
        return usualBitsPerSecond(possible?.width ?: format.width, possible?.height ?: format.height, format.frameRate)
    }
}
