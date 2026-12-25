@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import android.media.MediaCodecInfo.CodecCapabilities
import android.media.MediaCodecInfo.CodecProfileLevel
import android.media.MediaFormat
import androidx.annotation.OptIn
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.transformer.Codec
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EncoderUtil
import androidx.test.core.app.ApplicationProvider
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.shadows.MediaCodecInfoBuilder
import org.robolectric.shadows.ShadowMediaCodecList

/** Against media3's own encoder factory: what it asks for by itself is half of the rule. */
@RunWith(RobolectricTestRunner::class)
class LimitedEncodersTest {
    private val encoders = DefaultEncoderFactory.Builder(ApplicationProvider.getApplicationContext()).build()

    /** `level` is what decides how large a picture this phone's only encoder can write. */
    private fun phoneWith(level: Int) {
        val supported = CodecProfileLevel().apply {
            profile = CodecProfileLevel.AVCProfileHigh
            this.level = level
        }
        val format = MediaFormat().apply { setString(MediaFormat.KEY_MIME, MimeTypes.VIDEO_H264) }
        ShadowMediaCodecList.addCodec(
            MediaCodecInfoBuilder.newBuilder().setName("phone.avc.encoder").setIsEncoder(true).setCapabilities(
                MediaCodecInfoBuilder.CodecCapabilitiesBuilder.newBuilder()
                    .setMediaFormat(format)
                    .setIsEncoder(true)
                    .setColorFormats(intArrayOf(CodecCapabilities.COLOR_FormatSurface))
                    .setProfileLevels(arrayOf(supported))
                    .build()
            ).build()
        )
        EncoderUtil.clearCachedEncoders()
    }

    @After
    fun forgetThePhone() {
        ShadowMediaCodecList.reset()
        EncoderUtil.clearCachedEncoders()
    }

    /** Turned on its side, as Transformer hands over a portrait picture. */
    private fun Codec.EncoderFactory.write(frameRate: Float): Format {
        val picture = Format.Builder().setSampleMimeType(MimeTypes.VIDEO_H264)
            .setWidth(1920).setHeight(1080).setFrameRate(frameRate).build()
        val encoder = createForVideoEncoding(picture, null)
        return encoder.configurationFormat.also { encoder.release() }
    }

    @Test
    fun `writes with the limit when media3 would go over it`() {
        phoneWith(CodecProfileLevel.AVCLevel42)
        assertEquals(17_418_240, encoders.write(60f).averageBitrate)
        for (limit in listOf(5_380_000, 17_418_239)) {
            assertEquals(limit, LimitedEncoders(encoders, limit).write(60f).averageBitrate)
        }
    }

    @Test
    fun `leaves everything as it is when it fits anyway`() {
        phoneWith(CodecProfileLevel.AVCLevel42)
        for (frameRate in listOf(60f, 29.97f, Format.NO_VALUE.toFloat())) {
            val usual = encoders.write(frameRate)
            assertEquals("$frameRate", usual, LimitedEncoders(encoders, usual.averageBitrate + 1).write(frameRate))
        }
    }

    @Test
    fun `never asks a weak encoder for more than media3 does`() {
        phoneWith(CodecProfileLevel.AVCLevel31)
        val usual = encoders.write(30f)
        // Without the smaller picture it would have been 8.7 million, and a limit of 6 would have counted.
        assertEquals(1280 to 720, usual.width to usual.height)
        assertEquals(usual, LimitedEncoders(encoders, 6_000_000).write(30f))
    }

    @Test
    fun `does not make Transformer re-encode what it can copy`() {
        val limited = LimitedEncoders(encoders, 5_380_000)
        assertFalse(limited.audioNeedsEncoding())
        assertFalse(limited.videoNeedsEncoding())
    }
}
