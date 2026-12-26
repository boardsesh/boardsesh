package com.boardsesh.videocut

import android.media.MediaCodec
import android.system.ErrnoException
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.transformer.ExportException

/** The kinds and the numbers of what went wrong, the outermost first. null without any. */
@OptIn(UnstableApi::class)
internal fun codesOf(causes: List<Throwable>): String? = causes.joinToString(", ") { cause ->
    val code = when (cause) {
        is ExportException -> cause.errorCodeName
        is MediaCodec.CodecException -> cause.errorCode
        is ErrnoException -> cause.errno
        else -> null
    }
    listOfNotNull(cause.javaClass.simpleName, code).joinToString(" ")
}.ifEmpty { null }
