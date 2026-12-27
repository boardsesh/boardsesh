package com.boardsesh.videocut

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.io.File
import java.io.IOException
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** From Android 10 on an app needs no permission to add videos that it made itself. */
internal val savingNeedsPermission get() = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q

internal fun permissionError() = VideoCutException("ERR_PERMISSION", "The app may not add to the phone's videos")

/** Puts a copy in Movies/Boardsesh. Nothing of it is left there when this throws. */
@Suppress("DEPRECATION")
internal fun saveToMovies(context: Context, video: File) {
    val resolver = context.contentResolver
    val taken = System.currentTimeMillis()
    val name = "Boardsesh " + SimpleDateFormat("yyyy-MM-dd HH.mm.ss", Locale.ROOT).format(Date(taken))
    val described = ContentValues().apply {
        put(MediaStore.Video.Media.DISPLAY_NAME, "$name.mp4")
        put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
        put(MediaStore.Video.Media.DATE_TAKEN, taken)
        if (savingNeedsPermission) {
            val movies = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES)
            val folder = File(movies, "Boardsesh").apply { mkdirs() }
            // From Android 10 on the phone finds a free name and measures the file by itself.
            val free = generateSequence(1) { it + 1 }.map { if (it == 1) "$name.mp4" else "$name ($it).mp4" }
                .map { File(folder, it) }.first { !it.exists() }
            put(MediaStore.Video.Media.DATA, free.path)
            put(MediaStore.Video.Media.DISPLAY_NAME, free.name)
            put(MediaStore.Video.Media.SIZE, video.length())
        } else {
            put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/Boardsesh")
            put(MediaStore.Video.Media.IS_PENDING, 1)
        }
    }
    val saved = resolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, described)
        ?: throw IOException("The phone's list of videos took no new one")
    try {
        (resolver.openOutputStream(saved) ?: throw IOException("The new video can't be written")).use { output ->
            video.inputStream().use { it.copyTo(output, 256 * 1024) }
        }
        if (!savingNeedsPermission) {
            val published = ContentValues().apply { put(MediaStore.Video.Media.IS_PENDING, 0) }
            if (resolver.update(saved, published, null, null) != 1) throw IOException("The new video is gone")
        }
    } catch (failure: Throwable) {
        // Only the unfinished one that this made.
        runCatching { resolver.delete(saved, null, null) }
        throw failure
    }
}
