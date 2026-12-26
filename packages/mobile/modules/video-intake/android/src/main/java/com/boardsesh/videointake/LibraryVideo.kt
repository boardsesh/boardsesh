package com.boardsesh.videointake

import android.net.Uri

/** `LinkedVideo` in library-contract.ts. */
internal data class LibraryVideo(val uri: Uri, val takenMs: Long?, val measures: VideoMeasures, val bytes: Long?) {
    fun toMap(): Map<String, Any?> = mapOf(
        "link" to uri.toString(),
        "takenMs" to takenMs,
        "version" to mapOf(
            "durationMs" to measures.durationMs,
            "width" to measures.width,
            "height" to measures.height,
            // Android doesn't say so. An edit there is another video, or another length and size.
            "edited" to false,
            "editedAtMs" to null,
            "bytes" to bytes,
        ),
    )
}

/** As the video is shown, so a phone held upright gives a width that is smaller than the height. */
internal data class VideoMeasures(val durationMs: Long, val width: Int, val height: Int) {
    companion object {
        /** Null when one is missing. An unknown rotation only matters for a video that isn't square. */
        fun of(durationMs: Long?, width: Long?, height: Long?, rotation: Long?): VideoMeasures? {
            if (durationMs == null || durationMs <= 0) return null
            if (width == null || width <= 0 || height == null || height <= 0) return null
            if (rotation == null && width != height) return null
            val isSideways = (rotation ?: 0) % 180 != 0L
            return VideoMeasures(
                durationMs,
                (if (isSideways) height else width).toInt(),
                (if (isSideways) width else height).toInt(),
            )
        }
    }
}

internal sealed interface LibraryLook {
    data class Here(val video: LibraryVideo) : LibraryLook
    data object Gone : LibraryLook
    data object NoAccess : LibraryLook

    /** It is there, or may be, and nobody can say how long or how large it is. */
    data object Unreadable : LibraryLook

    fun toMap(): Map<String, Any?> = when (this) {
        is Here -> mapOf("state" to "here", "video" to video.toMap())
        Gone -> mapOf("state" to "gone")
        NoAccess -> mapOf("state" to "access")
        Unreadable -> mapOf("state" to "unreadable")
    }
}
