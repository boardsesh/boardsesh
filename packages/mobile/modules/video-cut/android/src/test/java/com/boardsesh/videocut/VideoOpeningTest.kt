@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessingPipeline
import androidx.media3.common.audio.AudioProcessor.AudioFormat
import androidx.media3.common.audio.AudioProcessor.StreamMetadata
import androidx.media3.common.util.UnstableApi
import com.google.common.collect.ImmutableList
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** A picture before the clip: when it, the frames, the layers and the sound of the clip show up in the file. */
@RunWith(RobolectricTestRunner::class)
class VideoOpeningTest {
    private val card = VideoOpening("file:///card.png", 2.0)
    private val iphone = VideoClip(4_000_000, 0, 4_000_000, 1080, 1920, hasSound = true, soundRunInUs = 44_000)
    private val range = CutRange(1_250_000, 2_500_000)
    private val timing = openingTiming(card, iphone, range, CutRange(1_200_000, 2_544_000))

    @Test
    fun `takes a length up to ten seconds`() {
        for (seconds in listOf(1.0, 5.0, 10.0)) card.copy(seconds = seconds).check()
        for (seconds in listOf(0.0, -1.0, 10.1, Double.NaN, Double.POSITIVE_INFINITY)) {
            val refused = assertThrows("$seconds", VideoCutException::class.java) { card.copy(seconds = seconds).check() }
            assertEquals("ERR_LAYER", refused.code)
        }
    }

    @Test
    fun `makes the file that much longer and leaves the muxer nothing to move`() {
        assertEquals(OpeningTiming(2_000_000, pictureLeadUs = 50_000, soundSkipUs = 94_000), timing)
        assertEquals(CutTiming(pictureLeadUs = 0, soundLeadUs = 0, lengthUs = 3_250_000), cutTiming(timing, range))
        // Also from the very start of the clip, where Transformer would otherwise take the run-in off itself.
        val start = openingTiming(card, iphone, CutRange(0, 1_000_000), CutRange(0, 1_044_000))
        assertEquals(OpeningTiming(2_000_000, pictureLeadUs = 0, soundSkipUs = 44_000), start)
        // The limit on the size counts the opening too.
        assertTrue(pictureBitsPerSecond(45_000_000, 65_000_000, true) < pictureBitsPerSecond(45_000_000, 60_000_000, true))
    }

    @Test
    fun `is up at a steady pace until the first frame of the clip, and only then`() {
        val times = frameTimes(0, isFirst = true, emptyList(), timing)
        assertEquals("the clip starts right after it", 2_000_000, times.last())
        assertEquals(0L, times.first())
        val gaps = times.zipWithNext { earlier, later -> later - earlier }
        assertTrue("$gaps", gaps.all { it in 16_000..50_000 })
        // The frame after the first one came up 33 ms later in the clip as well, less what was read before the cut.
        assertEquals(listOf(2_033_333L), frameTimes(83_333, isFirst = false, emptyList(), timing))
    }

    @Test
    fun `keeps a still that has to show twice behind it`() {
        val repeats = listOf(RepeatedFrame(0, 550_000), RepeatedFrame(900_000, 1_100_000))
        val first = frameTimes(0, isFirst = true, repeats, timing)
        assertEquals(listOf(2_000_000L, 2_500_000L), first.takeLast(2))
        assertEquals(listOf(2_850_000L, 3_050_000L), frameTimes(900_000, isFirst = false, repeats, timing))
        assertEquals("without an opening", listOf(900_000L, 1_100_000L), frameTimes(900_000, false, repeats, null))
    }

    @Test
    fun `is on top of everything, and the layers come after it`() {
        fun layer(start: Double, end: Double?) = VideoLayer("", 0.5, 0.5, 1.0, 0.0, start, end)
        val layers = listOf(layer(0.0, null), layer(-1.0, 0.5), layer(0.5, 1.0), layer(-3.0, -1.0))
        val drawn = VideoEdit(null, layers, card).drawn()
        fun shownAt(timeUs: Long) = drawn.indices.filter { drawn[it].isShown(timeUs) }
        assertEquals("nothing but the opening", listOf(4), shownAt(0))
        assertEquals(listOf(4), shownAt(1_966_667))
        assertEquals(listOf(0, 1), shownAt(2_000_000))
        assertEquals(listOf(0, 2), shownAt(2_500_000))
        assertEquals(listOf(0), shownAt(3_200_000))
        assertTrue(drawn.last().coversFrame)
        assertEquals("no opening", layers, VideoEdit(null, layers).drawn())
    }

    /** What the sound becomes, sample by sample, in pieces of `piece` frames and with what media3 does itself. */
    private fun heard(timing: OpeningTiming, format: AudioFormat, sound: ShortArray, piece: Int): List<Short> {
        val pipeline = AudioProcessingPipeline(ImmutableList.of(OpeningSilence(timing)))
        assertEquals(format, pipeline.configure(format))
        // Transformer flushes it more than once. The silence is in there only once.
        repeat(2) { pipeline.flush(StreamMetadata.DEFAULT) }
        val heard = mutableListOf<Short>()
        fun collect() {
            while (true) {
                val output = pipeline.output
                if (!output.hasRemaining()) return
                while (output.hasRemaining()) heard += output.short
            }
        }
        for (samples in sound.toList().chunked(piece * format.channelCount)) {
            val input = ByteBuffer.allocateDirect(samples.size * 2).order(ByteOrder.nativeOrder())
            samples.forEach(input::putShort)
            input.flip()
            while (input.hasRemaining()) {
                pipeline.queueInput(input)
                collect()
            }
        }
        pipeline.queueEndOfStream()
        collect()
        assertTrue(pipeline.isEnded)
        return heard
    }

    @Test
    fun `is silent, and the sound starts with the clip`() {
        val stereo = AudioFormat(48_000, 2, C.ENCODING_PCM_16BIT)
        // Never 0, and different left and right.
        val sound = ShortArray(48_000 * 2) { (1 + it % 30_000).toShort() }
        val skipped = 48 * 94 * 2
        for (piece in listOf(1_024, 48_000)) {
            val heard = heard(timing, stereo, sound, piece)
            assertEquals(96_000 * 2 + sound.size - skipped, heard.size)
            assertTrue(heard.take(96_000 * 2).all { it == 0.toShort() })
            assertEquals(sound.drop(skipped), heard.drop(96_000 * 2))
        }
        val nothingToSkip = heard(OpeningTiming(1_000_000, 0, 0), AudioFormat(44_100, 1, C.ENCODING_PCM_16BIT), sound, 1_024)
        assertEquals(44_100, nothingToSkip.indexOfFirst { it != 0.toShort() })
        assertEquals(sound.toList(), nothingToSkip.drop(44_100))
    }
}
