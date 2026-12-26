package com.boardsesh.videointake

import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.pm.ProviderInfo
import android.content.res.AssetFileDescriptor
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.Bundle
import java.io.FileNotFoundException
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

private const val PICKED = "content://media/picker/0/com.android.providers.media.photopicker/media"
private const val SAVED = "content://media/external_primary/video/media"

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30, 34])
class VideoLibraryReaderTest {
    /** One video for each id: a row, no row, no answer, or an error. */
    class Phone : ContentProvider() {
        val rows = HashMap<String, () -> Map<String, Any?>?>()
        val strict = mutableSetOf<String>()
        val opened = mutableListOf<Uri>()
        var open: () -> AssetFileDescriptor? = { null }

        override fun query(
            uri: Uri, projection: Array<String>?, selection: String?, arguments: Array<String>?, order: String?,
        ): Cursor? {
            val id = uri.lastPathSegment!!
            if (projection != null && id in strict) throw IllegalArgumentException("Invalid column")
            val row = rows.getValue(id)() ?: return null
            val columns = projection ?: row.keys.toTypedArray()
            return MatrixCursor(columns).apply { if (row.isNotEmpty()) addRow(columns.map { row[it] }) }
        }

        override fun openTypedAssetFile(uri: Uri, mimeType: String, options: Bundle?): AssetFileDescriptor? {
            opened += uri
            return open()
        }

        override fun onCreate() = true
        override fun getType(uri: Uri) = "video/mp4"
        override fun insert(uri: Uri, values: ContentValues?): Uri? = null
        override fun delete(uri: Uri, selection: String?, arguments: Array<String>?) = 0
        override fun update(uri: Uri, values: ContentValues?, selection: String?, arguments: Array<String>?) = 0
        override fun call(method: String, argument: String?, extras: Bundle?): Bundle? = null
    }

    private val context: Context = RuntimeEnvironment.getApplication()
    private lateinit var phone: Phone
    private val measured = mutableListOf<Uri>()
    private var measure: () -> MeasuredVideo? = { MeasuredVideo(VideoMeasures(9_000, 1080, 1920), 77) }
    private val reader get() = VideoLibraryReader(context.contentResolver, null) { measured += it; measure() }

    private val full = mapOf(
        "_size" to 100L, "datetaken" to 5L, "duration" to 4_000L, "width" to 3840L, "height" to 2160L,
        "orientation" to 90L, "is_trashed" to 0L,
    )

    @Before
    fun connect() {
        phone = Robolectric.buildContentProvider(Phone::class.java)
            .create(ProviderInfo().apply { authority = "media" }).get()
    }

    private fun look(id: String, from: String = PICKED) = reader.look(Uri.parse("$from/$id"))

    private fun versionOf(look: LibraryLook) = (look as LibraryLook.Here).video.toMap()["version"]

    @Test
    fun readsTheListAloneWhenItSaysAll() {
        phone.rows["1"] = { full }
        val look = look("1")
        assertEquals("here", look.toMap()["state"])
        assertEquals(
            mapOf(
                "link" to "$PICKED/1", "takenMs" to 5L,
                "version" to mapOf(
                    "durationMs" to 4_000L, "width" to 2160, "height" to 3840,
                    "edited" to false, "editedAtMs" to null, "bytes" to 100L,
                ),
            ),
            look.toMap()["video"],
        )
        assertEquals(emptyList<Uri>(), measured)
    }

    @Test
    fun asksTheVideoWhatTheListLacks() {
        phone.rows["1"] = { full - "orientation" }
        phone.rows["2"] = { mapOf("_size" to 100L) }
        phone.strict += "2"
        for (id in listOf("1", "2")) {
            val version = versionOf(look(id)) as Map<*, *>
            assertEquals("9000 1080 1920", "${version["durationMs"]} ${version["width"]} ${version["height"]}")
            assertEquals(100L, version["bytes"])
        }
        assertEquals(5L, (look("1") as LibraryLook.Here).video.takenMs)
        assertEquals(77L, (look("2") as LibraryLook.Here).video.takenMs)
    }

    @Test
    fun tellsAMissingVideoFromAMissingPermission() {
        phone.rows["deleted"] = { emptyMap() }
        phone.rows["silent"] = { null }
        phone.rows["taken back"] = { throw SecurityException("no access to $PICKED") }
        assertEquals(mapOf("state" to "gone"), look("deleted").toMap())
        assertEquals(mapOf("state" to "access"), look("taken back").toMap())
        assertEquals("here", look("silent").toMap()["state"])
        measure = { throw FileNotFoundException("$PICKED/silent") }
        assertEquals(LibraryLook.Gone, look("silent"))
        measure = { throw SecurityException() }
        assertEquals(LibraryLook.NoAccess, look("silent"))
    }

    @Test
    fun oneThatCannotBeMeasuredSpoilsNoOther() {
        phone.rows["broken"] = { mapOf("_size" to 100L) }
        for (measuring in listOf({ null }, { throw IOException("$PICKED/broken") })) {
            measure = measuring
            assertEquals(mapOf("state" to "unreadable"), look("broken").toMap())
            val failure = assertThrows(LibraryException::class.java) { reader.here(Uri.parse("$PICKED/broken")) }
            assertEquals(LibraryFailure.UNREADABLE, failure.failure)
        }
    }

    @Test
    fun aVideoThatIsLeftOnlyInTheCloudIsGone() {
        val folder = "/sdcard/.transforms/synthetic/picker/0"
        phone.rows["1"] = { full + ("_data" to "$folder/com.google.android.apps.photos.cloudpicker/media/1.mp4") }
        phone.rows["2"] = { full + ("_data" to "$folder/com.android.providers.media.photopicker/media/2.mp4") }
        phone.rows["3"] = { full + ("_data" to null) }
        assertEquals(LibraryLook.Gone, look("1"))
        assertEquals(LibraryFailure.GONE, stillOf("1"))
        for (onPhone in listOf("2", "3")) assertEquals("here", look(onPhone).toMap()["state"])
        // A video that the app saved has its real path there.
        phone.rows["4"] = { full + ("_data" to "/storage/emulated/0/Movies/Boardsesh/4.mp4") }
        assertEquals("here", look("4", SAVED).toMap()["state"])
        assertEquals("never read", emptyList<Uri>(), measured + phone.opened)
    }

    @Test
    fun aPictureThatTakesTooMuchMemoryIsAnAnswer() {
        phone.rows["1"] = { full }
        phone.open = { throw OutOfMemoryError() }
        assertNull(VideoFrames(context.contentResolver).frame(Uri.parse("$PICKED/1"), null, 100))
        assertEquals(LibraryFailure.UNREADABLE, stillOf("1"))
    }

    private fun stillOf(id: String) = assertThrows(LibraryException::class.java) {
        VideoStills(context.contentResolver, context.cacheDir).make(Uri.parse("$PICKED/$id"), 0.0, 100)
    }.failure

    @Test
    fun aVideoOfTheAppIsGoneOnceItIsInTheBin() {
        phone.rows["7"] = { full }
        assertEquals("here", look("7", SAVED).toMap()["state"])
        phone.rows["7"] = { full + ("is_trashed" to 1L) }
        assertEquals(LibraryLook.Gone, look("7", SAVED))
        val failure = assertThrows(LibraryException::class.java) { reader.here(Uri.parse("$SAVED/7")) }
        assertEquals(LibraryFailure.GONE, failure.failure)
    }
}
