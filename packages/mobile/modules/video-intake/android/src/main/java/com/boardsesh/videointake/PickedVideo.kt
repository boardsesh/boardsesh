package com.boardsesh.videointake

import android.content.ContentResolver
import android.content.res.AssetFileDescriptor
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.provider.MediaStore
import java.io.FileNotFoundException
import java.io.IOException

private const val OPEN_AGAIN_AFTER_MS = 150L

/**
 * Android's media provider makes a folder for picked files when the first one is opened. Two that are opened at
 * that same moment race for it, and one is told that its file doesn't exist. A little later it does.
 */
internal fun <Opened> openPatiently(pause: (Long) -> Unit = Thread::sleep, open: () -> Opened): Opened =
    try {
        open()
    } catch (_: FileNotFoundException) {
        pause(OPEN_AGAIN_AFTER_MS)
        open()
    }

/** Without the option the phone may first make a more compatible copy of an HEVC video. */
internal fun ContentResolver.openAsFilmed(uri: Uri, signal: CancellationSignal? = null): AssetFileDescriptor {
    val options = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        Bundle().apply { putBoolean(MediaStore.EXTRA_ACCEPT_ORIGINAL_MEDIA_FORMAT, true) }
    } else {
        null
    }
    return openTypedAssetFileDescriptor(uri, "*/*", options, signal) ?: throw FileNotFoundException()
}

internal class PickedVideo(private val resolver: ContentResolver, private val uri: Uri) : VideoSource {
    val details: VideoDetails by lazy { readDetails() }

    override val bytes: Long? get() = details.bytes

    override fun open(onStop: (() -> Unit) -> Unit): OpenVideo {
        val signal = CancellationSignal()
        onStop(signal::cancel)
        val descriptor = openPatiently { resolver.openAsFilmed(uri, signal) }
        // The signal only ends the opening. Closing ends a read from a pipe. A file that another app serves itself
        // can keep its thread until that app answers, which holds up nothing else.
        onStop {
            signal.cancel()
            descriptor.closeQuietly()
        }
        try {
            val length = descriptor.length.takeIf { it != AssetFileDescriptor.UNKNOWN_LENGTH && it > 0 }
            return OpenVideo(descriptor.createInputStream(), length, IntakeFiles.extensionFor(resolver.getType(uri)))
        } catch (failure: Exception) {
            descriptor.closeQuietly()
            throw failure
        }
    }

    private fun readDetails(): VideoDetails {
        // A provider may refuse a column it doesn't know, or give all of its own when it is asked for none.
        for (columns in arrayOf(VideoDetails.COLUMNS, null)) {
            try {
                resolver.query(uri, columns, null, null, null)?.use { row ->
                    return if (row.moveToFirst()) VideoDetails.read(row::longOrNull) else VideoDetails()
                }
            } catch (_: RuntimeException) {
                continue
            }
        }
        return VideoDetails()
    }
}

private fun AssetFileDescriptor.closeQuietly() {
    try {
        close()
    } catch (_: IOException) {
        // Closed already.
    }
}

internal fun Cursor.longOrNull(column: String): Long? = readOrNull(column, Cursor::getLong)

internal fun Cursor.textOrNull(column: String): String? = readOrNull(column, Cursor::getString)

private fun <Value> Cursor.readOrNull(column: String, read: Cursor.(Int) -> Value): Value? {
    val position = getColumnIndex(column)
    if (position < 0 || isNull(position)) return null
    return try {
        read(position)
    } catch (_: RuntimeException) {
        null
    }
}
