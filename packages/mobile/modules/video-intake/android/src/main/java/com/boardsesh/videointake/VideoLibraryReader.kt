package com.boardsesh.videointake

import android.content.ContentResolver
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import java.io.FileNotFoundException
import java.util.concurrent.ConcurrentHashMap

/** Looks up linked videos. Their addresses come from us or from the phone's picker, never from a list. */
internal class VideoLibraryReader(
    private val resolver: ContentResolver,
    private val measure: (Uri) -> MeasuredVideo? = VideoFrames(resolver)::measure,
) {
    private companion object {
        const val WIDTH = "width"
        const val HEIGHT = "height"
        const val ROTATION = "orientation"
        val COLUMNS = VideoDetails.COLUMNS + arrayOf(WIDTH, HEIGHT, ROTATION)

        /** What was measured once, as long as the size stays the same. On Android 10 that is every video. */
        val measuredBefore = ConcurrentHashMap<Pair<Uri, Long>, MeasuredVideo>()
    }

    private class Row(
        val details: VideoDetails = VideoDetails(),
        val measures: VideoMeasures? = null,
        val isTrashed: Boolean = false,
    )

    private sealed interface Found {
        class One(val row: Row) : Found
        data object None : Found

        /** The provider said nothing, which can mean anything. */
        data object Unknown : Found
    }

    /** Throws when the video is there and nobody can say how long or how large it is. */
    fun look(uri: Uri): LibraryLook = try {
        when (val found = find(uri)) {
            Found.None -> LibraryLook.Gone
            Found.Unknown -> LibraryLook.Here(video(uri, Row()))
            is Found.One -> if (found.row.isTrashed) LibraryLook.Gone else LibraryLook.Here(video(uri, found.row))
        }
    } catch (_: SecurityException) {
        LibraryLook.NoAccess
    } catch (_: FileNotFoundException) {
        LibraryLook.Gone
    }

    fun here(uri: Uri): LibraryVideo = when (val look = look(uri)) {
        is LibraryLook.Here -> look.video
        LibraryLook.Gone -> throw LibraryException(LibraryFailure.GONE)
        LibraryLook.NoAccess -> throw LibraryException(LibraryFailure.ACCESS)
    }

    private fun video(uri: Uri, row: Row): LibraryVideo {
        if (row.measures != null) return LibraryVideo(uri, row.details.takenMs, row.measures, row.details.bytes)
        // Android 10 doesn't list the rotation, and the system's file browser none of the measures.
        val size = row.details.bytes
        val measured = size?.let { measuredBefore[uri to it] } ?: measure(uri)
            ?: throw LibraryException(LibraryFailure.UNREADABLE)
        if (size != null) measuredBefore[uri to size] = measured
        return LibraryVideo(uri, row.details.takenMs ?: measured.takenMs, measured.measures, row.details.bytes)
    }

    private fun find(uri: Uri): Found {
        val hasTrash = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && VideoPlace.isInMediaStore(uri)
        val columns = if (hasTrash) COLUMNS + MediaStore.MediaColumns.IS_TRASHED else COLUMNS
        // A provider may refuse a column it doesn't know, or give all of its own when it is asked for none.
        for (asked in arrayOf(columns, null)) {
            try {
                resolver.query(uri, asked, null, null, null)?.use { row ->
                    if (!row.moveToFirst()) return Found.None
                    val details = VideoDetails.read(row::longOrNull)
                    val measures = VideoMeasures.of(
                        details.durationMs, row.longOrNull(WIDTH), row.longOrNull(HEIGHT), row.longOrNull(ROTATION),
                    )
                    val isTrashed = hasTrash && row.longOrNull(MediaStore.MediaColumns.IS_TRASHED) == 1L
                    return Found.One(Row(details, measures, isTrashed))
                }
            } catch (denied: SecurityException) {
                throw denied
            } catch (_: RuntimeException) {
                continue
            }
        }
        return Found.Unknown
    }
}
