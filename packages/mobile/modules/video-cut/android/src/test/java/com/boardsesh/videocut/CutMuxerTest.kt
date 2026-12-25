@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import androidx.annotation.OptIn
import androidx.media3.common.Format
import androidx.media3.common.Metadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.muxer.BufferInfo
import androidx.media3.muxer.Muxer
import com.google.common.collect.ImmutableList
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.nio.ByteBuffer

@RunWith(RobolectricTestRunner::class)
class CutMuxerTest {
    private class Recorder : Muxer {
        val times = mutableListOf<MutableList<Long>>()

        override fun addTrack(format: Format) = times.size.also { times += mutableListOf<Long>() }

        override fun writeSampleData(trackId: Int, byteBuffer: ByteBuffer, bufferInfo: BufferInfo) {
            times[trackId] += bufferInfo.presentationTimeUs
        }

        override fun addMetadataEntry(metadataEntry: Metadata.Entry) = Unit

        override fun close() = Unit
    }

    /** What ends up in the file, sound first, from samples Transformer would hand over at these times. */
    private fun written(timing: CutTiming, sound: List<Long>, picture: List<Long>): List<List<Long>> {
        val recorder = Recorder()
        val muxer = CutMuxer(recorder, timing)
        for ((mime, times) in listOf(MimeTypes.AUDIO_AAC to sound, MimeTypes.VIDEO_H264 to picture)) {
            val track = muxer.addTrack(Format.Builder().setSampleMimeType(mime).build())
            for (time in times) muxer.writeSampleData(track, ByteBuffer.allocate(1), BufferInfo(time, 1, 0))
        }
        return recorder.times
    }

    @Test
    fun `opens on the still that was already up and keeps the sound beside it`() {
        // The still came up 600 ms before the cut starts. The cut is one second long.
        val timing = CutTiming(pictureLeadUs = 600_000, soundLeadUs = 644_000, lengthUs = 1_000_000)
        val (sound, picture) = written(
            timing,
            sound = listOf(0, 640_000, 644_000, 1_000_000, 1_643_999, 1_644_000),
            picture = listOf(0, 900_000, 1_599_999, 1_600_000, 1_700_000),
        )
        assertEquals(listOf(0L, 356_000, 999_999), sound)
        assertEquals(listOf(0L, 300_000, 999_999), picture)
    }

    @Test
    fun `leaves the run-in alone when Transformer already moved it before the start`() {
        val (sound, picture) = written(
            CutTiming(pictureLeadUs = 0, soundLeadUs = 0, lengthUs = 1_000_000),
            sound = listOf(-21_333, 0, 21_333),
            picture = listOf(0, 33_333),
        )
        assertEquals(listOf(-21_333L, 0, 21_333), sound)
        assertEquals(listOf(0L, 33_333), picture)
    }

    @Test
    fun `the factory keeps what the wrapped one supports`() {
        val inner = object : Muxer.Factory {
            override fun create(path: String): Muxer = Recorder()
            override fun getSupportedSampleMimeTypes(trackType: Int) = ImmutableList.of(MimeTypes.AUDIO_AAC)
            override fun supportsWritingNegativeTimestampsInEditList() = true
        }
        val factory = CutMuxer.Factory(inner, CutTiming(0, 0, 1))
        assertEquals(listOf(MimeTypes.AUDIO_AAC), factory.getSupportedSampleMimeTypes(1).toList())
        assertTrue(factory.supportsWritingNegativeTimestampsInEditList())
        assertTrue(factory.create("unused") is CutMuxer)
    }
}
