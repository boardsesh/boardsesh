package com.boardsesh.videointake

import android.content.ContentResolver
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.util.Size
import java.io.File
import java.io.IOException

/** Small pictures in `cache/VideoStills`. Whoever asked for one owns it. */
internal class VideoStills(private val resolver: ContentResolver, private val cacheDir: File) {
    private companion object {
        const val QUALITY = 80
    }

    private val folder = File(cacheDir, "VideoStills")

    fun make(uri: Uri, atMs: Double?, edge: Int): File = try {
        still(uri, atMs, edge)
    } catch (_: OutOfMemoryError) {
        throw LibraryException(LibraryFailure.UNREADABLE)
    }

    private fun still(uri: Uri, atMs: Double?, edge: Int): File {
        // One that is left only in the cloud would be fetched from there.
        if (VideoLibraryReader(resolver).isGone(uri)) throw LibraryException(LibraryFailure.GONE)
        val most = edge.coerceAtLeast(1)
        val ready = if (atMs == null) thumbnail(uri, most) else null
        // The phone's own is often no larger than half its screen.
        val picture = ready?.takeIf { maxOf(it.width, it.height) >= most }
            ?: VideoFrames(resolver).frame(uri, atMs, most)
            ?: ready
            ?: throw LibraryException(LibraryFailure.UNREADABLE)
        val still = VideoFrames.fit(picture, most)
        val file = File(folder, "${IntakeFiles.newId()}.jpg")
        try {
            if (!folder.isDirectory && !folder.mkdirs() && !folder.isDirectory) throw IOException()
            val isWritten = file.outputStream().use { still.compress(Bitmap.CompressFormat.JPEG, QUALITY, it) }
            if (!isWritten) throw IOException()
            return file
        } catch (_: IOException) {
            file.delete()
            // Not the video's fault, and a missing folder must not read as a missing video.
            throw LibraryException(
                if (IntakeFiles(cacheDir).isFull()) LibraryFailure.FULL else LibraryFailure.UNREADABLE,
            )
        } finally {
            if (still !== picture) still.recycle()
            picture.recycle()
        }
    }

    /** The phone has one already, so this is a lot faster than a frame. null when it hasn't. */
    private fun thumbnail(uri: Uri, edge: Int): Bitmap? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null
        return try {
            resolver.loadThumbnail(uri, Size(edge, edge), null)
        } catch (_: IOException) {
            // The frame that is asked for next tells a missing video from a missing picture.
            null
        }
    }
}
