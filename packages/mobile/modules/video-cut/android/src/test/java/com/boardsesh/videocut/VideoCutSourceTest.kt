package com.boardsesh.videocut

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File
import java.io.IOException

@RunWith(RobolectricTestRunner::class)
class VideoCutSourceTest {
    private val context: Context = ApplicationProvider.getApplicationContext()
    private val picked = "content://media/picker/0/com.android.providers.media.photopicker/media/18"

    private fun assertRefused(uri: String) {
        val refused = assertThrows(uri, VideoCutException::class.java) { cutSource(context, uri) }
        assertEquals("ERR_SOURCE", refused.code)
        assertFalse(refused.message.orEmpty().contains(uri))
    }

    @Test
    fun `takes a file of the app and refuses any other`() {
        val own = File(context.cacheDir, "take.mp4").apply { writeText("a") }
        assertEquals(Uri.fromFile(own.canonicalFile), cutSource(context, Uri.fromFile(own).toString()))
        val outside = File.createTempFile("outside", ".mp4")
        assertRefused(Uri.fromFile(outside).toString())
        assertRefused("file://${context.cacheDir}/../../outside.mp4")
        assertRefused("https://example.com/a.mp4")
        outside.delete()
    }

    @Test
    fun `takes a link only while the app holds it`() {
        assertRefused(picked)
        context.contentResolver.takePersistableUriPermission(Uri.parse(picked), Intent.FLAG_GRANT_READ_URI_PERMISSION)
        assertEquals(Uri.parse(picked), cutSource(context, picked))
        assertRefused(picked + "9")
        context.contentResolver.releasePersistableUriPermission(Uri.parse(picked), Intent.FLAG_GRANT_READ_URI_PERMISSION)
        assertRefused(picked)
    }

    @Test
    fun `takes a video of the phone's own list, where Android decides who may read it`() {
        val saved = "content://media/external_primary/video/media/7"
        assertEquals(Uri.parse(saved), cutSource(context, saved))
        for (other in listOf(
            "content://media/external/images/media/7", "content://media/external/file/7",
            "content://media/external/video/media", "content://some.app/external/video/media/7",
        )) assertRefused(other)
    }

    @Test
    fun `an error about a link doesn't quote it`() {
        val failure = cutError(IOException("No item at $picked")).withoutDetails()
        assertEquals("ERR_CUT", failure.code)
        assertFalse(failure.message.orEmpty().contains("content:"))
        assertNull(failure.cause)
        val unreadable = sourceError("The file could not be read as a video", IOException(picked)).withoutDetails()
        assertEquals("ERR_SOURCE", unreadable.code)
        assertNull(unreadable.cause)
        assertTrue(rangeError("The start is wrong").withoutDetails().message.orEmpty().contains("The start is wrong"))
    }
}
