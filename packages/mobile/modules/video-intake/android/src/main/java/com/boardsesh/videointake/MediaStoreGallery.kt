package com.boardsesh.videointake

import android.content.ContentResolver
import android.content.ContentValues
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.provider.MediaStore.MediaColumns
import androidx.annotation.RequiresApi
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Movies/Boardsesh. From Android 10 on an app needs no permission for videos it made itself. */
@RequiresApi(Build.VERSION_CODES.Q)
internal class MediaStoreGallery(private val resolver: ContentResolver, private val packageName: String) : Gallery {
    companion object {
        private const val FOLDER = "Movies/Boardsesh/"

        /** What the climber sees in their gallery app, in the time of where they are. */
        fun nameFor(takenMs: Long): String =
            "Boardsesh " + SimpleDateFormat("yyyy-MM-dd HH.mm.ss", Locale.ROOT).format(Date(takenMs))
    }

    private val videos = MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)

    override fun stateOf(uri: String): Gallery.State {
        val hasTrash = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
        val columns = listOfNotNull(MediaColumns.IS_PENDING, if (hasTrash) MediaColumns.IS_TRASHED else null)
        resolver.query(Uri.parse(uri), columns.toTypedArray(), null, null, null)?.use { row ->
            return when {
                !row.moveToFirst() || (hasTrash && row.getInt(1) == 1) -> Gallery.State.MISSING
                row.getInt(0) == 1 -> Gallery.State.UNPUBLISHED
                else -> Gallery.State.PUBLISHED
            }
        }
        // No answer is not the same as no video, and guessing could save it twice.
        throw IOException()
    }

    override fun reserve(name: String, mimeType: String, takenMs: Long): String {
        val values = ContentValues().apply {
            put(MediaColumns.DISPLAY_NAME, name)
            put(MediaColumns.MIME_TYPE, mimeType)
            put(MediaColumns.RELATIVE_PATH, FOLDER)
            put(MediaColumns.DATE_TAKEN, takenMs)
            put(MediaColumns.IS_PENDING, 1)
        }
        return resolver.insert(videos, values)?.toString() ?: throw IOException()
    }

    override fun unpublished(): List<String> {
        val selection = "${MediaColumns.IS_PENDING}=1 AND ${MediaColumns.OWNER_PACKAGE_NAME}=? " +
            "AND ${MediaColumns.RELATIVE_PATH}=?"
        val arguments = arrayOf(packageName, FOLDER)
        val columns = arrayOf(MediaColumns._ID)
        val rows = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val asked = Bundle().apply {
                putString(ContentResolver.QUERY_ARG_SQL_SELECTION, selection)
                putStringArray(ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS, arguments)
                putInt(MediaStore.QUERY_ARG_MATCH_PENDING, MediaStore.MATCH_ONLY)
            }
            resolver.query(videos, columns, asked, null)
        } else {
            @Suppress("DEPRECATION")
            resolver.query(MediaStore.setIncludePending(videos), columns, selection, arguments, null)
        }
        return rows?.use { row ->
            buildList { while (row.moveToNext()) add(Uri.withAppendedPath(videos, row.getLong(0).toString()).toString()) }
        }.orEmpty()
    }

    override fun write(uri: String, source: File) {
        val target = resolver.openFileDescriptor(Uri.parse(uri), "w") ?: throw IOException()
        target.use {
            FileInputStream(source).use { input ->
                FileOutputStream(target.fileDescriptor).use { output ->
                    val copied = input.copyTo(output, 256 * 1024)
                    // It must be on the disk before the app's own file can go.
                    output.fd.sync()
                    if (copied != source.length()) throw IOException()
                }
            }
        }
    }

    override fun publish(uri: String): Boolean {
        // Android reads the file now. The date in it replaces the one from [reserve], and no app may change that.
        val values = ContentValues().apply { put(MediaColumns.IS_PENDING, 0) }
        return resolver.update(Uri.parse(uri), values, null, null) == 1
    }

    override fun dropUnpublished(uri: String) {
        try {
            if (stateOf(uri) == Gallery.State.UNPUBLISHED) resolver.delete(Uri.parse(uri), null, null)
        } catch (_: Exception) {
            // Android clears it itself after a week.
        }
    }
}
