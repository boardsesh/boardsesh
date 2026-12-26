package com.boardsesh.videocut

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.system.ErrnoException
import androidx.annotation.OptIn
import androidx.media3.common.VideoFrameProcessingException
import androidx.media3.common.util.UnstableApi
import androidx.media3.transformer.ExportException
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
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

    @OptIn(UnstableApi::class)
    @Test
    fun `an error holds codes, and never the name or the address of a video`() {
        val path = "/data/user/0/app/cache/PXL_1234.mp4"
        val refused = SecurityException("Permission denied for $picked")
        for ((failure, code, reason) in listOf(
            Triple(RuntimeException("Asset loader error", IOException("No item at $picked")), "ERR_CUT",
                "other, io"),
            Triple(IOException("open failed: $path", ErrnoException("open", 13)), "ERR_CUT",
                "io, errno 13"),
            Triple(sourceError("The file could not be read as a video", refused), "ERR_SOURCE",
                "The file could not be read as a video: permission"),
            Triple(RuntimeException(path, layerError(1)), "ERR_LAYER",
                "The picture of layer 2 is missing or cannot be read"),
            Triple(VideoFrameProcessingException(OutOfMemoryError(path)), "ERR_CUT", "frame, memory"),
            Triple(ExportException.createForUnexpected(IllegalStateException(path)), "ERR_CUT",
                "export ERROR_CODE_FAILED_RUNTIME_CHECK, state"),
            Triple(rangeError("The start is wrong"), "ERR_RANGE", "The start is wrong"),
        )) {
            val told = cutError(failure)
            assertEquals(code, told.code)
            assertEquals(reason, told.message)
            // Expo would add its message.
            assertNull(told.cause)
        }
    }
}
