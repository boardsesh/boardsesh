package com.boardsesh.videointake

import android.content.ContentResolver
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract

/**
 * The permissions that Android keeps for the app across a restart, one for each address. An app that takes more
 * than [limit] loses its oldest ones without a word. All of them count together, also the folder of the climber's
 * personal storage. Not safe from more than one thread at a time: [PickDesk] keeps the order.
 */
internal class PhoneGrants(private val resolver: ContentResolver) {
    companion object {
        /**
         * Never used by links: the videos of an open pick take one each until its release, and [PickDesk.ask] lets
         * nobody pick more than fits.
         */
        const val RESERVE = 32

        /** UriGrantsManagerService.MAX_PERSISTED_URI_GRANTS, which no API tells. */
        val limit: Int get() = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) 512 else 128

        /** How many can last. */
        val most: Int get() = limit - RESERVE
    }

    val count: Int get() = resolver.persistedUriPermissions.size

    fun all(): Set<String> = resolver.persistedUriPermissions.mapTo(HashSet()) { it.uri.toString() }

    /**
     * Which of these the app can read for good now. Not the ones whose sender doesn't offer that, and none that
     * would push out an older one.
     */
    fun keep(uris: Collection<String>): Set<String> {
        val known = readable()
        var free = limit - count
        for (uri in uris.toSet() - known) {
            if (free <= 0) break
            try {
                resolver.takePersistableUriPermission(Uri.parse(uri), Intent.FLAG_GRANT_READ_URI_PERMISSION)
                free -= 1
            } catch (_: SecurityException) {
                // Not offered.
            }
        }
        return uris.toSet() intersect readable()
    }

    /**
     * Those that only a pick or a link can have taken: to read one video. Not a folder, such as the one of the
     * climber's personal storage, and nothing that the app may write to.
     */
    fun ofVideos(): Set<String> = resolver.persistedUriPermissions
        .filter { it.isReadPermission && !it.isWritePermission && !DocumentsContract.isTreeUri(it.uri) }
        .filter { VideoPlace.of(it.uri) != VideoPlace.UNKNOWN }
        .mapTo(HashSet()) { it.uri.toString() }

    private fun readable(): Set<String> =
        resolver.persistedUriPermissions.filter { it.isReadPermission }.mapTo(HashSet()) { it.uri.toString() }

    fun giveBack(uri: String) {
        try {
            resolver.releasePersistableUriPermission(Uri.parse(uri), Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } catch (_: SecurityException) {
            // It was never given, or the phone took it back.
        }
    }
}
