package com.boardsesh.videocut

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException
import java.nio.file.Files

class VideoCutPlanTest {
    @get:Rule
    val folder = TemporaryFolder()

    private fun codeOf(block: () -> Unit): String = assertThrows(VideoCutException::class.java) { block() }.code

    private fun clip(
        seconds: Double, pictureStart: Double = 0.0, pictureEnd: Double = seconds, soundRunInUs: Long = 0
    ) = VideoClip(
        lengthUs = (seconds * 1_000_000).toLong(),
        pictureStartUs = (pictureStart * 1_000_000).toLong(),
        pictureEndUs = (pictureEnd * 1_000_000).toLong(),
        width = 1080, height = 1920, hasSound = true, soundRunInUs = soundRunInUs,
    )

    @Test
    fun `refuses a range that is empty, not a number or outside the clip`() {
        val bad = listOf(
            2.0 to 2.0, 3.0 to 2.0, Double.NaN to 2.0, 1.0 to Double.NaN,
            1.0 to Double.POSITIVE_INFINITY, -0.1 to 2.0, 4.0 to 4.05, 1.0 to 4.2,
        )
        for ((start, end) in bad) {
            assertEquals("$start to $end", "ERR_RANGE", codeOf { cutRange(start, end, clip(4.0)) })
        }
    }

    @Test
    fun `keeps the exact points and reads a rounded clip length as the end of the clip`() {
        assertEquals(CutRange(1_250_000, 2_500_000), cutRange(1.25, 2.5, clip(4.0)))
        assertEquals(CutRange(1_000_000, 4_000_000), cutRange(1.0, 4.0, clip(4.0)))
        assertEquals(CutRange(1_000_000, 4_000_000), cutRange(1.0, 4.05, clip(4.0)))
        // 4.1 times a million is 4099999.9999999995, when the frame before the one at 4.1 s is still up.
        assertEquals(CutRange(4_100_000, 5_000_000), cutRange(4.1, 5.0, clip(8.0)))
    }

    @Test
    fun `stays inside the picture when the sound is longer`() {
        val shortPicture = clip(4.0, pictureEnd = 2.0)
        assertEquals("ERR_RANGE", codeOf { cutRange(3.0, 3.5, shortPicture) })
        assertEquals("ERR_RANGE", codeOf { cutRange(2.0, 3.0, shortPicture) })
        assertEquals("ERR_RANGE", codeOf { cutRange(1.0, 4.2, shortPicture) })
        assertEquals(CutRange(1_000_000, 2_000_000), cutRange(1.0, 4.0, shortPicture))

        val latePicture = clip(4.0, pictureStart = 0.5)
        assertEquals("ERR_RANGE", codeOf { cutRange(0.0, 0.4, latePicture) })
        assertEquals(CutRange(500_000, 2_000_000), cutRange(0.0, 2.0, latePicture))
    }

    @Test
    fun `reads from the frame on screen at the start`() {
        val range = CutRange(1_250_000, 4_000_000)
        fun start(vararg times: Long) = readingRange(range, 0, times.toList(), emptyList()).startUs
        assertEquals(1_250_000, start(1_000_000, 1_250_000, 1_300_000))
        assertEquals("a still that came up earlier", 400_000, start(300_000, 400_000, 3_000_000))
        assertEquals("stored out of order", 1_200_000, start(1_000_000, 1_400_000, 1_200_000, 1_100_000, 1_300_000))
    }

    @Test
    fun `reads on until every frame before the end has passed`() {
        val range = CutRange(0, 2_000_000)
        fun end(vararg times: Long, runIn: Long = 0) = readingRange(range, runIn, emptyList(), times.toList()).endUs
        assertEquals(2_000_000, end(1_900_000, 2_000_000, 2_100_000))
        // The frame at 2.2 s is stored before the ones at 1.8 s and 1.9 s that need it.
        assertEquals(2_200_001, end(1_700_000, 2_200_000, 1_900_000, 1_800_000, 2_100_000, 2_000_000, 2_500_000))
        assertEquals("the end of the sound", 2_044_000, end(1_900_000, 2_000_000, runIn = 44_000))
    }

    @Test
    fun `moves the sound back by its run-in unless Transformer does`() {
        val iphone = clip(4.0, soundRunInUs = 44_000)
        val range = CutRange(1_250_000, 2_500_000)
        assertEquals(CutTiming(50_000, 94_000, 1_250_000), cutTiming(iphone, range, CutRange(1_200_000, 2_544_000)))
        assertEquals(CutTiming(1_250_000, 1_250_000, 1_250_000), cutTiming(iphone, range, CutRange(0, 2_544_000)))
    }

    @Test
    fun `fits 1080 by 1920 without enlarging`() {
        assertEquals(1920 to 1080, cutSize(3840, 2160))
        assertEquals(1080 to 1920, cutSize(2160, 3840))
        assertEquals(1080 to 1440, cutSize(3024, 4032))
        assertEquals(1080 to 1440, cutSize(1080, 1440))
        assertEquals(720 to 960, cutSize(720, 960))
        assertEquals(864 to 1920, cutSize(1080, 2400))
        assertEquals(640 to 478, cutSize(641, 479))
    }

    @Test
    fun `fits the picture under the limit together with its sound`() {
        val minute = 60_000_000L
        assertEquals(5_380_000, pictureBitsPerSecond(45_000_000, minute, keepSound = true))
        assertEquals(5_700_000, pictureBitsPerSecond(45_000_000, minute, keepSound = false))
        for (seconds in listOf(3L, 20, 45, 60, 120)) {
            val bits = pictureBitsPerSecond(45_000_000, seconds * 1_000_000, keepSound = true) + 320_000L
            val bytes = bits * seconds / 8
            assertTrue("$seconds seconds gave $bytes", bytes in 42_000_000..43_000_000)
        }
    }

    @Test
    fun `keeps a picture that can be watched and a number an encoder can take`() {
        val hour = 3_600_000_000L
        assertEquals(2_000_000, pictureBitsPerSecond(45_000_000, hour, keepSound = true))
        assertEquals(2_000_000, pictureBitsPerSecond(1, 1_000_000, keepSound = true))
        assertEquals(Int.MAX_VALUE, pictureBitsPerSecond(45_000_000, 1, keepSound = false))
    }

    @Test
    fun `only opens files that really live in the app's folders`() {
        val inside = folder.newFolder("inside")
        val outside = folder.newFolder("inside-not")
        val mine = File(inside, "my clip #1.mp4").apply { writeText("x") }
        val other = File(outside, "other.mp4").apply { writeText("x") }
        Files.createSymbolicLink(File(inside, "linked").toPath(), outside.toPath())

        assertEquals(mine.canonicalFile, localFile(mine.toURI().toString(), listOf(inside)))
        val refused = listOf(
            other.toURI().toString(),
            File(inside, "linked/other.mp4").toURI().toString(),
            File(inside, "../inside-not/other.mp4").toURI().toString(),
            File(inside, "missing.mp4").toURI().toString(),
            inside.toURI().toString(),
            "https://example.com/a.mp4", mine.path, "",
        )
        for (uri in refused) {
            assertEquals(uri, "ERR_SOURCE", codeOf { localFile(uri, listOf(inside)) })
        }
    }

    @Test
    fun `finds a full disk behind the muxer's own error`() {
        val full = IOException("write failed: ENOSPC (No space left on device)")
        assertEquals("ERR_NO_SPACE", cutError(RuntimeException("Muxer error", IllegalStateException(full))).code)
        assertEquals("ERR_CUT", cutError(RuntimeException("Codec error")).code)
        assertEquals("ERR_RANGE", cutError(rangeError("no")).code)
        // A sticker that takes too much memory is not the video's fault.
        assertEquals("ERR_SNAPSHOT", cutError(OutOfMemoryError(), plain = "ERR_SNAPSHOT").code)
        assertEquals("ERR_NO_SPACE", cutError(IOException(full), plain = "ERR_SNAPSHOT").code)
    }
}
