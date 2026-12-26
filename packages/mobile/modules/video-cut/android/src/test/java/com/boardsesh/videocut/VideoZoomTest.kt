@file:OptIn(UnstableApi::class)

package com.boardsesh.videocut

import androidx.annotation.OptIn
import androidx.media3.common.util.Size
import androidx.media3.common.util.UnstableApi
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.math.max
import kotlin.math.min

/** Robolectric for reading JSON and for Android's own Matrix. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30])
class VideoZoomTest {
    private class Case(json: JSONObject, frame: JSONObject) {
        val name: String = json.getString("name")
        val width = json.getJSONObject("clip").getInt("width")
        val height = json.getJSONObject("clip").getInt("height")
        val frame = VideoFrame(
            frame.getInt("width"), frame.getInt("height"), fills = json.getString("fit") == "fill",
            focusX = json.getDouble("focusX"), focusY = json.getDouble("focusY"), zoom = json.getDouble("zoom"),
        )
        /** null for a clip that shows whole: it has no use for a zoom. */
        val given = if (json.has("given")) json.getDouble("given") else null
        val place = json.getJSONObject("place")
            .let { Place(it.getDouble("left"), it.getDouble("top"), it.getDouble("width"), it.getDouble("height")) }
    }

    /** packages/shared/video-edit/src/test-cases/placement.json, which JS and Swift are tested with too. */
    private val cases: List<Case> = run {
        val file = checkNotNull(javaClass.classLoader?.getResourceAsStream("placement.json")) { "No placement.json" }
        val table = JSONObject(file.reader().use { it.readText() })
        val each = table.getJSONArray("cases")
        List(each.length()) { Case(each.getJSONObject(it), table.getJSONObject("frame")) }
    }

    private fun assertPlace(name: String, want: Place, got: Place, within: Double) {
        assertEquals("$name: left", want.left, got.left, within)
        assertEquals("$name: top", want.top, got.top, within)
        assertEquals("$name: width", want.width, got.width, within)
        assertEquals("$name: height", want.height, got.height, within)
    }

    @Test
    fun `puts a zoomed clip where iOS and the preview put it`() {
        assertTrue("only ${cases.size} cases", cases.size > 20)
        for (case in cases) {
            case.given?.let { assertEquals("${case.name}: zoom", it, case.frame.zoomOf(case.width, case.height), 0.00001) }
            assertPlace(case.name, case.place, case.frame.placementOf(case.width, case.height), 0.01)
        }
    }

    @Test
    fun `without a zoom it is to the last bit where it was before there was one`() {
        for (case in cases) {
            val frame = case.frame.copy(zoom = 1.0)
            val (across, down) = frame.width.toDouble() / case.width to frame.height.toDouble() / case.height
            val scale = if (frame.fills) max(across, down) else min(across, down)
            val before = Place(
                left = (frame.width - case.width * scale) * (if (frame.fills) frame.focusX else 0.5),
                top = (frame.height - case.height * scale) * (if (frame.fills) frame.focusY else 0.5),
                width = case.width * scale, height = case.height * scale,
            )
            assertEquals(case.name, before, frame.placementOf(case.width, case.height))
        }
    }

    @Test
    fun `zooms the clip in OpenGL's coordinates and leaves the frame and the layers alone`() {
        // Of a clip that was filmed sideways, media3 hands over the upright size.
        for (case in cases) {
            val clip = VideoClip(1, 0, 1, case.width, case.height, hasSound = false)
            val fit = FrameFit(case.frame, clip)
            assertEquals(case.name, Size(1080, 1920), fit.configure(case.width, case.height))
            // The bottom left and the top right corner, from -1 to 1 where the place counts from the top left.
            val corners = floatArrayOf(-1f, -1f, 1f, 1f).also(fit.getMatrix(0)::mapPoints)
            val want = with(case.place) {
                doubleArrayOf(left / 540 - 1, 1 - (top + height) / 960, (left + width) / 540 - 1, 1 - top / 960)
            }
            assertArrayEquals(case.name, want.map(Double::toFloat).toFloatArray(), corners, 0.0001f)
        }

        val layers = listOf(VideoLayer("file:///a.png", 0.2, 0.3, 0.4, 10.0, 0.0, null))
        val zoomed = VideoEdit(cases.first { it.given == 2.0 }.frame, layers)
        assertEquals(layers, zoomed.drawn())
    }
}
