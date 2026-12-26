package com.boardsesh.videointake

import java.io.File
import java.net.URI

internal object OwnFiles {
    /** The real file behind a `file://` address. null when it isn't there, or not inside [folders]. */
    fun find(rawUri: String, folders: List<File>): File? = runCatching {
        val path = URI(rawUri).takeIf { it.scheme == "file" }?.path ?: return null
        // canonicalFile follows links and takes ".." out.
        val file = File(path).canonicalFile
        file.takeIf { it.isFile && folders.any { folder -> it.startsWith(folder.canonicalFile) } }
    }.getOrNull()
}
