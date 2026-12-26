package com.boardsesh.videocut

import android.media.MediaCodec
import android.system.ErrnoException
import androidx.annotation.OptIn
import androidx.media3.common.VideoFrameProcessingException
import androidx.media3.common.util.UnstableApi
import androidx.media3.transformer.ExportException
import java.io.FileNotFoundException
import java.io.IOException

/**
 * The kinds and the numbers of what went wrong, the outermost first. null without any. The words are our own: in a
 * build for the stores the names of classes are scrambled, differently each time.
 */
@OptIn(UnstableApi::class)
internal fun codesOf(causes: List<Throwable>): String? = causes.joinToString(", ") { cause ->
    when (cause) {
        is ExportException -> "export ${cause.errorCodeName}"
        is VideoFrameProcessingException -> "frame"
        is MediaCodec.CodecException -> "codec ${cause.errorCode}"
        is ErrnoException -> "errno ${cause.errno}"
        is SecurityException -> "permission"
        is FileNotFoundException -> "missing file"
        is IOException -> "io"
        is OutOfMemoryError -> "memory"
        is IllegalStateException -> "state"
        is IllegalArgumentException -> "argument"
        else -> "other"
    }
}.ifEmpty { null }
