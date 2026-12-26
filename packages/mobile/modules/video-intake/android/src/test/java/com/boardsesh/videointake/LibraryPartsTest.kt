package com.boardsesh.videointake

import android.net.Uri
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.net.UnknownHostException
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30])
class LibraryPartsTest {
    @get:Rule val sandbox = TemporaryFolder()

    private fun placeOf(uri: String) = VideoPlace.of(Uri.parse(uri))

    @Test
    fun theAddressTellsWhereAVideoIs() {
        for (onPhone in listOf(
            "content://media/picker/0/com.android.providers.media.photopicker/media/1000000018",
            "content://media/picker_get_content/10/com.android.providers.media.photopicker/media/18",
            "content://media/external_primary/video/media/7",
            "content://com.android.providers.media.documents/document/video%3A18",
            "content://com.android.externalstorage.documents/document/primary%3AMovies%2Fa.mp4",
        )) assertEquals(onPhone, VideoPlace.PHONE, placeOf(onPhone))
        assertEquals(
            VideoPlace.CLOUD,
            placeOf("content://media/picker/0/com.google.android.apps.photos.cloudpicker/media/AF1Qip"),
        )
        for (unknown in listOf(
            "content://media/picker_transcoded/0/com.android.providers.media.photopicker/media/18",
            "content://media/external/images/media/7",
            "content://media/external/video/media/7/thumbnail",
            "content://com.google.android.apps.docs.storage/document/acc%3D1",
            "file:///sdcard/a.mp4",
            "",
        )) assertEquals(unknown, VideoPlace.UNKNOWN, placeOf(unknown))
    }

    @Test
    fun aReleaseCanComeBeforeItsOpening() {
        val openings = LibraryOpenings()
        openings.release("early")
        assertNull(openings.begin("early"))
        assertNotNull("only once", openings.begin("early"))

        val other = openings.begin("another")!!
        val signal = openings.begin("while opening")!!
        assertTrue(openings.isWanted("while opening"))
        assertFalse(signal.isCanceled)
        openings.release("while opening")
        assertFalse(openings.isWanted("while opening"))
        assertTrue(signal.isCanceled)
        assertFalse(other.isCanceled)

        repeat(1_000) { openings.release("never opened $it") }
        assertNotNull("old ones are dropped", openings.begin("never opened 0"))
        assertNull(openings.begin("never opened 999"))
    }

    @Test
    fun manyVideosKeepTheirOrder() {
        val pool = Executors.newCachedThreadPool()
        val threads = java.util.concurrent.ConcurrentHashMap.newKeySet<Thread>()
        val doubled = pool.mapSideBySide((1..300).toList()) {
            threads += Thread.currentThread()
            Thread.sleep(1)
            it * 2
        }
        assertEquals((1..300).map { it * 2 }, doubled)
        assertTrue("${threads.size}", threads.size in 2..4)
        val asked = AtomicInteger()
        assertThrows(LibraryException::class.java) {
            pool.mapSideBySide((1..10_000).toList()) {
                if (asked.incrementAndGet() == 5) throw LibraryException(LibraryFailure.UNREADABLE)
                Thread.sleep(1)
            }
        }
        assertTrue("${asked.get()}", asked.get() < 1_000)
        pool.shutdown()
        assertEquals("without help", listOf(1, 2), pool.mapSideBySide(listOf(1, 2)) { it })
        assertEquals(emptyList<Int>(), pool.mapSideBySide(emptyList<Int>()) { it })
    }

    @Test
    fun onlyFilesOfTheAppAreTaken() {
        val own = sandbox.newFolder("cache")
        val take = File(own, "a take.mp4").apply { writeText("a") }
        val outside = sandbox.newFile("outside.mp4")
        fun find(uri: String) = OwnFiles.find(uri, listOf(own))
        assertEquals(take.canonicalFile, find(take.toURI().toString()))
        for (refused in listOf(
            outside.toURI().toString(), "file://$own/../outside.mp4", "file://$own", "file://$own/missing.mp4",
            "content://media/external/video/media/1", take.path, "",
        )) assertNull(refused, find(refused))
    }

    @Test
    fun theMeasuresAreThoseOfTheVideoAsShown() {
        assertEquals(VideoMeasures(1, 1080, 1920), VideoMeasures.of(1, 1920, 1080, 270))
        assertEquals(VideoMeasures(1, 1920, 1080), VideoMeasures.of(1, 1920, 1080, 180))
        assertEquals(VideoMeasures(1, 500, 500), VideoMeasures.of(1, 500, 500, null))
        for (missing in listOf(
            VideoMeasures.of(1, 1920, 1080, null), VideoMeasures.of(0, 1920, 1080, 0),
            VideoMeasures.of(1, 0, 1080, 0), VideoMeasures.of(1, 1920, null, 0),
        )) assertNull(missing)
    }

    @Test
    fun aCameraWithoutAClockKnowsNoDate() {
        assertEquals(1_798_293_802_000, VideoFrames.takenMs("20261226T140322.000Z"))
        for (unknown in listOf("19040101T000000.000Z", "2026", "", null)) assertNull(VideoFrames.takenMs(unknown))
    }

    @Test
    fun aFailureIsOneOfTheCodes() {
        val codeOf = { failure: Throwable -> LibraryFailure.of(failure) { null }.code }
        assertEquals("gone", codeOf(FileNotFoundException("content://a")))
        assertEquals("access", codeOf(SecurityException("content://a")))
        assertEquals("full", codeOf(IntakeException(IntakeFailure.FULL)))
        assertEquals("full", LibraryFailure.of(FileNotFoundException()) { 28 }.code)
        assertEquals("unreadable", codeOf(IOException()))
        assertEquals("cancelled", codeOf(LibraryException(LibraryFailure.CANCELLED)))
        assertEquals("a dead network", "unreadable", codeOf(UnknownHostException("a.example")))

        val codeOfSave = { failure: Throwable, isThere: Boolean ->
            LibraryFailure.ofSave(failure, isThere) { null }.code
        }
        assertEquals("unreadable", codeOfSave(FileNotFoundException("/cache/take.mp4"), false))
        for (refusal in listOf(IOException(), SecurityException(), FileNotFoundException(), IllegalStateException())) {
            assertEquals("unavailable", codeOfSave(refusal, true))
        }
        assertEquals("full", LibraryFailure.ofSave(FileNotFoundException(), true) { 28 }.code)
    }
}
