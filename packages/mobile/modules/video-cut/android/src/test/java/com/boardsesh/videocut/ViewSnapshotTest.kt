package com.boardsesh.videocut

import android.content.Context
import android.view.SurfaceView
import android.view.TextureView
import android.view.View
import android.widget.FrameLayout
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Only what is refused. The drawing itself needs a GPU, which Robolectric doesn't have. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30])
class ViewSnapshotTest {
    private val context: Context = ApplicationProvider.getApplicationContext()

    private fun laidOut(view: View, width: Int = 300, height: Int = 200) = view.apply { layout(0, 0, width, height) }

    private fun assertRefused(why: String, view: View, width: Int = 600) {
        val failure = assertThrows(VideoCutException::class.java) { runBlocking { drawView(view, width) } }
        assertEquals("ERR_SNAPSHOT", failure.code)
        assertEquals(why, failure.message)
    }

    @Test
    fun `refuses a view without a size`() {
        val why = "The view has no size yet"
        assertRefused(why, View(context))
        assertRefused(why, laidOut(View(context), width = 0))
        assertRefused(why, laidOut(View(context), height = 0))
    }

    @Test
    fun `refuses a picture nobody could hold in memory`() {
        val why = "The picture must be between 1 and 4096 pixels on each edge"
        val view = laidOut(View(context))
        assertRefused(why, view, width = 0)
        assertRefused(why, view, width = 4097)
        assertRefused(why, laidOut(View(context), width = 100, height = 1000), width = 600)
    }

    @Test
    fun `refuses a view that would leave a hole`() {
        val why = "The view holds a video or a GPU view, which cannot be drawn"
        for (own in listOf(SurfaceView(context), TextureView(context))) {
            val inner = FrameLayout(context).apply { addView(own) }
            assertRefused(why, laidOut(FrameLayout(context).apply { addView(inner) }))
        }
    }
}
