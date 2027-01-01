package com.boardsesh.attemptstorage

import android.content.Context
import android.content.res.AssetFileDescriptor
import android.graphics.Bitmap
import android.os.ParcelFileDescriptor
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File
import java.util.UUID

/** Run on a phone or emulator. Optional fixtures live only in this instrumented test app's files directory. */
class VideoScanTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()

    @Test
    fun packagedModelRunsOfflineInBothOrientationsWithoutInventingAClimber() {
        for ((width, height) in listOf(288 to 512, 512 to 288)) {
            val picture = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            try {
                PoseReader(context, width, height).use { model ->
                    assertEquals(0, model.read(picture, 1.0, reflected = false, legs = true).people)
                    assertEquals(0, model.read(picture, 2.0, reflected = true, legs = false).people)
                }
            } finally {
                picture.recycle()
            }
        }
    }

    /** 'climb.mp4': one climber, visible for at least two seconds, then a drop before the camera stops. */
    @Test
    fun readsARealClimberAndFindsTheReleaseOnTheOriginalTimeline() {
        withMovie("climb.mp4") { scan, owner, id, file ->
            val descriptor = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
            val duration = AssetFileDescriptor(descriptor, 0, AssetFileDescriptor.UNKNOWN_LENGTH).use { source ->
                VideoSamples(source, null).use { movie ->
                    var bodies = 0
                    var wrists = 0
                    var next = 0.0
                    PoseReader(context, movie.width, movie.height).use { reader ->
                        movie.sample(0.0, movie.duration, scan::check, { it >= next }) { time, picture ->
                            next += 0.25
                            val pose = reader.read(picture, time, reflected = false, legs = true)
                            if (pose.torso != null) bodies++
                            if (pose.leftWrist != null && pose.rightWrist != null) wrists++
                        }
                    }
                    assertTrue("No sustained torso track", bodies >= 8)
                    assertTrue("No paired wrists", wrists >= 3)
                    movie.duration
                }
            }
            val ending = scan.read(context, owner, id, null, turns = false)
            assertTrue("No replay: ${ending.keys}", "anchorMs" in ending || "trimReleaseMs" in ending ||
                "reviewOnlyStartMs" in ending)
            val turns = scan.read(context, owner, id, null, turns = true)
            assertEquals(duration * 1000, requireNotNull(turns["durationMs"]), 1.0)
            assertNotNull(turns["count"])
        }
    }

    @Test
    fun resumesWithStillsAfterUnsupportedDecoderOutputWithoutRepeatingTheLastSample() {
        checkFallback(UnsupportedOperationException("Unknown plane layout"))
    }

    @Test
    fun resumesWithStillsAfterATruncatedPlane() {
        checkFallback(IndexOutOfBoundsException("Truncated YUV plane"))
    }

    private fun checkFallback(failure: RuntimeException) {
        // Any local SDR AVC video longer than a second.
        withMovie("decoder.mp4") { _, _, _, file ->
            val descriptor = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
            AssetFileDescriptor(descriptor, 0, AssetFileDescriptor.UNKNOWN_LENGTH).use { source ->
                var images = 0
                VideoSamples(source, null) { codec, index ->
                    if (++images == 2) throw failure
                    codec.getOutputImage(index)
                }.use { movie ->
                    val selected = mutableListOf<Double>()
                    val visited = mutableListOf<Double>()
                    movie.sample(0.0, 1.0, {}, { time ->
                        val take = time >= selected.size * 0.2
                        if (take) selected.add(time)
                        take
                    }) { time, frame ->
                        assertTrue(frame.width > 0 && frame.height > 0)
                        visited.add(time)
                    }
                    assertEquals(2, images)
                    assertEquals(5, visited.size)
                    assertEquals(selected, visited)
                    assertTrue(visited.zipWithNext().all { (first, second) -> first < second })
                }
            }
        }
    }

    @Test
    fun twoClimbersNeverSupplyAScoreOrCut() {
        withMovie("crowded.mp4") { scan, owner, id, _ ->
            assertEquals(AttemptEnding.crowded, scan.read(context, owner, id, null, turns = false))
        }
    }

    @Test
    fun suggestsABreakInARecordingWithTwoTries() {
        withMovie("tries.mp4") { scan, owner, id, _ ->
            val reading = scan.read(context, owner, id, null, turns = true)
            assertTrue(requireNotNull(reading["count"]) >= 1.0)
            assertTrue(reading.getValue("before0") < reading.getValue("split0"))
            assertTrue(reading.getValue("split0") < reading.getValue("after0"))
        }
    }

    private fun withMovie(name: String, test: (Scan, String, String, File) -> Unit) {
        val fixture = File(context.filesDir, name)
        assumeTrue(fixture.isFile)
        val owner = "d".repeat(64)
        val id = UUID.randomUUID().toString()
        val file = fixture.copyTo(File(AttemptFiles(context.filesDir, owner).directory, "$id.mp4"))
        try {
            test(Scan({ 0 }, { false }), owner, id, file)
        } finally {
            file.delete()
        }
    }
}
