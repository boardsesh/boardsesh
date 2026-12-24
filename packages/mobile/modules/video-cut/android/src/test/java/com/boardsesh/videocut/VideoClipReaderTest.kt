@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import android.content.Context
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.container.Mp4OrientationData
import androidx.media3.muxer.BufferInfo
import androidx.media3.muxer.Mp4Muxer
import androidx.media3.muxer.SeekableMuxerOutput
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer

/** Runs media3's real muxer and parser. The samples are filler: only their times matter here. */
@RunWith(RobolectricTestRunner::class)
class VideoClipReaderTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val context: Context = ApplicationProvider.getApplicationContext()

    /** One file with a frame every 100 ms at `pictureTenths` and sound every 100 ms at `soundTenths`. */
    private fun clip(pictureTenths: Iterable<Int>, soundTenths: Iterable<Int>, rotation: Int = 0): File {
        val file = folder.newFile()
        val muxer = Mp4Muxer.Builder(SeekableMuxerOutput.of(FileOutputStream(file))).build()
        muxer.addMetadataEntry(Mp4OrientationData(rotation))
        val picture = Format.Builder().setSampleMimeType(MimeTypes.VIDEO_H264).setWidth(320).setHeight(240)
            .setInitializationData(listOf(H264_SPS, H264_PPS)).build()
        val sound = Format.Builder().setSampleMimeType(MimeTypes.AUDIO_AAC).setSampleRate(48_000).setChannelCount(1)
            .setInitializationData(listOf(AAC_CONFIG)).build()
        for ((format, tenths) in listOf(picture to pictureTenths, sound to soundTenths)) {
            if (tenths.none()) continue
            val track = muxer.addTrack(format)
            for (tenth in tenths) {
                val time = tenth * 100_000L
                muxer.writeSampleData(track, ByteBuffer.wrap(SAMPLE), BufferInfo(time, SAMPLE.size, C.BUFFER_FLAG_KEY_FRAME))
            }
        }
        muxer.close()
        return file
    }

    private fun assertMicros(expected: Long, actual: Long) = assertEquals(expected.toDouble(), actual.toDouble(), 1_000.0)

    @Test
    fun `tells the picture from the longer sound`() {
        val read = readClip(context, clip(pictureTenths = 0 until 20, soundTenths = 0 until 40))
        assertMicros(4_000_000, read.lengthUs)
        assertMicros(0, read.pictureStartUs)
        assertMicros(2_000_000, read.pictureEndUs)
        assertEquals(320 to 240, read.width to read.height)
        assertTrue(read.hasSound)
    }

    @Test
    fun `sees a picture that starts after the sound`() {
        val read = readClip(context, clip(pictureTenths = 5 until 25, soundTenths = 0 until 40))
        assertMicros(500_000, read.pictureStartUs)
        assertMicros(4_000_000, read.lengthUs)
    }

    @Test
    fun `turns the size upright and notices that there is no sound`() {
        val read = readClip(context, clip(pictureTenths = 0 until 5, soundTenths = emptyList(), rotation = 90))
        assertEquals(240 to 320, read.width to read.height)
        assertFalse(read.hasSound)
    }

    @Test
    fun `finds a frame only where a new one starts`() {
        // The frame at 0.9 s stays up until 3 s.
        val still = clip(pictureTenths = (0 until 10) + (30 until 40), soundTenths = 0 until 60)
        fun found(start: Long, end: Long) = hasFrame(context, still, CutRange(start, end))
        assertTrue(found(450_000, 550_000))
        assertTrue(found(1_200_000, 3_050_000))
        assertFalse(found(1_200_000, 2_800_000))
        assertFalse(found(3_950_000, 6_000_000))
    }

    @Test
    fun `refuses a file without a picture`() {
        val soundOnly = clip(pictureTenths = emptyList(), soundTenths = 0 until 10)
        val noVideo = folder.newFile().apply { writeText("not a video") }
        for (file in listOf(soundOnly, noVideo, folder.newFile())) {
            val failure = assertThrows(VideoCutException::class.java) { readClip(context, file) }
            assertEquals("ERR_SOURCE", failure.code)
        }
    }

    private companion object {
        fun bytes(hex: String) = hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray()

        val H264_SPS = bytes("000000016742c00dd90141fb0110000003001000000303c0f142a480")
        val H264_PPS = bytes("0000000168cb83cb20")
        val AAC_CONFIG = bytes("1188")
        val SAMPLE = bytes("0000000165888400")
    }
}
