package com.boardsesh.videointake

import android.net.Uri
import android.provider.MediaStore

/** Where a picked video is, as far as its address tells. */
internal enum class VideoPlace {
    PHONE,

    /** Only in the climber's cloud. The address stops working when they change the app or the account behind it. */
    CLOUD,
    UNKNOWN,
    ;

    companion object {
        /**
         * The phone's picker names the app that has the video in its address:
         * content://media/picker/<user>/<app>/media/<id>. A video that is on the phone and in the cloud has the
         * phone's own name in it (PickerUriResolver and PickerDbFacade in Android's MediaProvider).
         */
        private const val PICKER_ON_PHONE = "com.android.providers.media.photopicker"
        private val PICKER = setOf("picker", "picker_get_content")

        /** The parts of the system's file browser that only show files of the phone. */
        private val FILES_ON_PHONE = setOf(
            "com.android.providers.media.documents",
            "com.android.externalstorage.documents",
            "com.android.providers.downloads.documents",
        )

        fun of(uri: Uri): VideoPlace {
            if (uri.scheme != "content") return UNKNOWN
            if (uri.authority in FILES_ON_PHONE) return PHONE
            if (uri.authority != MediaStore.AUTHORITY) return UNKNOWN
            if (isInMediaStore(uri)) return PHONE
            val parts = uri.pathSegments
            return when {
                // Anything else under this name is new to us, such as a converted video that is cleared later.
                parts.size != 5 || parts[0] !in PICKER || parts[3] != "media" -> UNKNOWN
                parts[2] == PICKER_ON_PHONE -> PHONE
                else -> CLOUD
            }
        }

        /** Whether the phone's picker gave this address, and so answers for it. */
        fun isInPicker(uri: Uri): Boolean = uri.scheme == "content" && uri.authority == MediaStore.AUTHORITY &&
            uri.pathSegments.firstOrNull() in PICKER

        /** The picker's own path of a video holds the name of whoever has it, as its address does. */
        fun isPathOnPhone(path: String): Boolean = "/$PICKER_ON_PHONE/" in path

        /** content://media/<volume>/video/media/<id>, which is what a video saved from the app has. */
        fun isInMediaStore(uri: Uri): Boolean {
            val parts = uri.pathSegments
            return uri.scheme == "content" && uri.authority == MediaStore.AUTHORITY && parts.size == 4 &&
                parts[1] == "video" && parts[2] == "media" && parts[3].toLongOrNull() != null
        }
    }
}
