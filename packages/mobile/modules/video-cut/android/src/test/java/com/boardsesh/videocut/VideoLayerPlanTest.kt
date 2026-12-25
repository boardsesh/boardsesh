package com.boardsesh.videocut

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.util.zip.CRC32

class VideoLayerPlanTest {
    @get:Rule
    val folder = TemporaryFolder()

    private fun frame(width: Int, height: Int, fills: Boolean = true, focusX: Double = 0.5, focusY: Double = 0.5) =
        VideoFrame(width, height, fills, focusX, focusY)

    @Test
    fun `takes even frames inside 1080 by 1920`() {
        for ((width, height) in listOf(1080 to 1920, 1920 to 1080, 2 to 2)) frame(width, height).check()
        for ((width, height) in listOf(1081 to 1920, 0 to 100, -2 to 100, 1920 to 1920, 1080 to 1922)) {
            val refused = assertThrows("$width x $height", VideoCutException::class.java) { frame(width, height).check() }
            assertEquals("ERR_FRAME", refused.code)
        }
    }

    @Test
    fun `fits the whole clip in the frame or fills it around the focus`() {
        val whole = Place(0.0, 656.25, 1080.0, 607.5)
        assertEquals(whole, frame(1080, 1920, fills = false).placementOf(1920, 1080))
        assertEquals("nothing is cropped", whole, frame(1080, 1920, fills = false, focusY = 0.0).placementOf(1920, 1080))
        assertEquals(Place(-1380.0, 0.0, 3840.0, 1920.0), frame(1080, 1920).placementOf(1920, 960))
        assertEquals(Place(-0.0, 0.0, 3840.0, 1920.0), frame(1080, 1920, focusX = 0.0).placementOf(1920, 960))
        assertEquals(Place(0.0, -1920.0, 1080.0, 3840.0), frame(1080, 1920, focusY = 1.0).placementOf(540, 1920))
        assertEquals("a small clip grows", Place(0.0, 0.0, 1080.0, 1920.0), frame(1080, 1920).placementOf(270, 480))
    }

    @Test
    fun `shows a layer from its start up to its end`() {
        fun layer(start: Double, end: Double?) = VideoLayer("", 0.5, 0.5, 1.0, 0.0, start, end)
        val timed = layer(0.5, 1.0)
        assertEquals(listOf(false, true, true, false), listOf(466_667L, 500_000L, 966_667L, 1_000_000L).map(timed::isShown))
        assertTrue("times are rounded to the file's clock", timed.isShown(499_989) && !timed.isShown(999_989))
        assertTrue(layer(0.0, null).isShown(0) && layer(0.0, null).isShown(60_000_000))
        assertFalse("past the end of the cut", layer(9.0, null).isShown(1_966_667))
    }

    @Test
    fun `repeats a frame only when a layer changes during a still`() {
        val cut = CutRange(500_000, 3_500_000)
        val reading = CutRange(466_667, 3_500_000)
        // Frames 14 to 29 follow each other, then nothing new until 3 s.
        val times = (14..29).map { it * 100_000L / 3 } + listOf(3_000_000L, 3_033_333L)
        fun repeated(change: Double) = repeatedFrame(change, cut, reading, times)
        assertEquals(RepeatedFrame(499_999, 1_033_333), repeated(1.0))
        assertNull("one frame of a moving picture", repeated(0.21))
        assertNull("the start of the cut", repeated(0.0))
        assertNull("when the still comes up", repeated(29 / 30.0 - 0.5))
        assertNull("when it goes", repeated(2.5))
        assertNull("after the cut", repeated(3.0))
        assertNull(repeatedFrame(1.0, CutRange(500_000, 1_000_000), reading, times))
        // The cut itself starts on the still, 200 ms in.
        val inside = CutRange(1_166_666, 2_500_000)
        val fromStill = CutRange(966_666, 2_500_000)
        assertEquals(RepeatedFrame(0, 1_200_000), repeatedFrame(1.0, inside, fromStill, times))
        assertNull(repeatedFrame(0.0, inside, fromStill, times))
    }

    private fun png(vararg names: String): ByteArray = ByteArrayOutputStream().also { bytes ->
        val png = DataOutputStream(bytes)
        png.write(byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A))
        for (name in names) {
            val content = ByteArray(if (name == "IEND") 0 else 20_000) { it.toByte() }
            val sum = CRC32().apply { update(name.toByteArray()); update(content) }
            png.writeInt(content.size)
            png.write(name.toByteArray())
            png.write(content)
            png.writeInt(sum.value.toInt())
        }
    }.toByteArray()

    @Test
    fun `knows a PNG that was cut short or damaged`() {
        fun isWhole(bytes: ByteArray) = isWholePng(folder.newFile().apply { writeBytes(bytes) })
        val whole = png("IHDR", "IDAT", "IEND")
        assertTrue(isWhole(whole))
        assertFalse(isWhole(whole.copyOf(whole.size - 1)))
        assertFalse("ends between two parts", isWhole(png("IHDR", "IDAT")))
        assertFalse(isWhole(whole.copyOf().also { it[25_000] = (it[25_000] + 1).toByte() }))
        assertFalse(isWhole(whole.copyOf().also { it[8] = 0xFF.toByte() }))
        assertFalse(isWhole(ByteArray(0)))
        assertFalse(isWhole("not a picture at all".toByteArray()))
    }
}
