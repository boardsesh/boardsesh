package com.boardsesh.videocut

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.provider.MediaStore

/** Whether the video stays in the phone's library. It is read there, without a copy of the whole first. */
private fun isLink(rawUri: String): Boolean = Uri.parse(rawUri).scheme == ContentResolver.SCHEME_CONTENT

/**
 * What may be cut: a file in the app's own folders, a video that the climber picked and the app was given for good,
 * or one in the phone's own list of videos, where Android lets the app read only what it made itself.
 */
internal fun cutSource(context: Context, rawUri: String): Uri {
    if (!isLink(rawUri)) return Uri.fromFile(localFile(rawUri, ownFolders(context)))
    val uri = Uri.parse(rawUri)
    val isGiven = context.contentResolver.persistedUriPermissions.any { it.isReadPermission && it.uri == uri }
    if (!isGiven && !isInMediaStore(uri)) throw sourceError("The video is not one that the app may read")
    return uri
}

/** content://media/<volume>/video/media/<id> */
private fun isInMediaStore(uri: Uri): Boolean {
    val parts = uri.pathSegments
    return uri.authority == MediaStore.AUTHORITY && parts.size == 4 && parts[1] == "video" && parts[2] == "media" &&
        parts[3].toLongOrNull() != null
}
