@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import android.content.Context
import android.net.Uri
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
import java.io.FileOutputStream
import java.nio.ByteBuffer

/** Runs media3's real muxer and parser. The samples are filler: only their times matter here. */
@RunWith(RobolectricTestRunner::class)
class VideoClipReaderTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val context: Context = ApplicationProvider.getApplicationContext()

    /** One file with a frame every 100 ms at `pictureTenths` and sound every 100 ms at `soundTenths`. */
    private fun clip(
        pictureTenths: Iterable<Int>, soundTenths: Iterable<Int>, rotation: Int = 0, onlyFirstIsKey: Boolean = false
    ): Uri {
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
            for ((index, tenth) in tenths.withIndex()) {
                val flags = if (onlyFirstIsKey && format === picture && index > 0) 0 else C.BUFFER_FLAG_KEY_FRAME
                muxer.writeSampleData(track, ByteBuffer.wrap(SAMPLE), BufferInfo(tenth * 100_000L, SAMPLE.size, flags))
            }
        }
        muxer.close()
        return Uri.fromFile(file)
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
    fun `reads from the still on screen and past frames stored out of order`() {
        fun reading(pictureTenths: List<Int>, start: Long, end: Long): CutRange {
            val file = clip(pictureTenths, soundTenths = 0 until 60, onlyFirstIsKey = true)
            return readingRange(context, file, readClip(context, file), CutRange(start, end))
        }
        // The frame at 0.9 s stays up until 3 s.
        val still = (0 until 10) + (30 until 40)
        assertMicros(900_000, reading(still, 1_200_000, 2_800_000).startUs)
        assertMicros(2_800_000, reading(still, 1_200_000, 2_800_000).endUs)
        assertMicros(3_900_000, reading(still, 3_950_000, 4_000_000).startUs)

        val withBFrames = listOf(0) + (0 until 10).flatMap { group -> listOf(4, 2, 1, 3).map { group * 4 + it } }
        assertMicros(1_000_000, reading(withBFrames, 1_050_000, 2_950_000).startUs)
        // The frame at 3.2 s is stored before the one at 2.9 s.
        assertMicros(3_200_000, reading(withBFrames, 1_050_000, 2_950_000).endUs)
    }

    @Test
    fun `finds the layers that come and go during a still`() {
        fun layer(start: Double, end: Double?) = VideoLayer("", 0.5, 0.5, 0.2, 0.0, start, end)
        // The frame at 0.9 s stays up until 3 s. The cut starts at 0.5 s.
        val file = clip((0 until 10) + (30 until 40), soundTenths = emptyList())
        val range = CutRange(500_000, 3_500_000)
        fun repeats(vararg layers: VideoLayer) = repeatedFrames(context, file, range, range, layers.toList())
        val found = repeats(layer(1.0, 2.0), layer(1.0, null), layer(0.1, 2.8))
        assertEquals(listOf(1_000_000L, 2_000_000L), found.map { it.atUs })
        found.forEach { assertMicros(400_000, it.frameUs) }
        // Up before the cut starts, gone after it ends, and never in it at all.
        assertEquals(emptyList<RepeatedFrame>(), repeats(layer(-9.0, 40.0), layer(1e12, 1e13), layer(-1e13, -1e12)))
    }

    @Test
    fun `refuses a file without a picture`() {
        val soundOnly = clip(pictureTenths = emptyList(), soundTenths = 0 until 10)
        val noVideo = Uri.fromFile(folder.newFile().apply { writeText("not a video") })
        for (file in listOf(soundOnly, noVideo, Uri.fromFile(folder.newFile()))) {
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
