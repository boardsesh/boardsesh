package com.boardsesh.videocut

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30])
class UnfinishedVideosTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()

    @Test
    fun `sweeps what an earlier app left and nothing that is written or finished`() {
        val writing = UnfinishedVideos.start(context).apply { writeText("half") }
        val finished = UnfinishedVideos.start(context).apply { writeText("whole") }
            .let { UnfinishedVideos.finish(context, it) }
        val left = File(writing.parentFile, "left.mp4").apply { writeText("old") }

        UnfinishedVideos.sweep(context.cacheDir)

        assertFalse(left.exists())
        assertTrue(writing.exists())
        assertEquals("whole", finished.readText())
        assertEquals(File(context.cacheDir, "video-cut"), finished.parentFile)
    }

    @Test
    fun `what a hung codec writes after it was given up goes with the next sweep`() {
        val given = UnfinishedVideos.start(context)
        UnfinishedVideos.drop(given)
        given.writeText("late")
        UnfinishedVideos.sweep(context.cacheDir)
        assertFalse(given.exists())
    }
}
