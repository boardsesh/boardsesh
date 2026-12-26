package com.boardsesh.videointake

import java.io.File
import java.io.IOException

/** The part of the phone's library that the app writes to. Only videos of the app itself. */
internal interface Gallery {
    enum class State { MISSING, UNPUBLISHED, PUBLISHED }

    fun stateOf(uri: String): State

    /** Reserves a place that no other app sees. */
    fun reserve(name: String, mimeType: String, takenMs: Long): String

    /** Those that a run of the app that was cut off left behind, too. */
    fun unpublished(): List<String>

    fun write(uri: String, source: File)

    fun publish(uri: String): Boolean

    /** Does nothing to a published one. */
    fun dropUnpublished(uri: String)
}

/**
 * Which filmed video went where, from before others can see it until its link is stored elsewhere. A key is a
 * hash. Only [VideoSaver] uses it, which goes one at a time.
 */
internal class SaveJournal(private val file: File) {
    private companion object {
        const val FORMAT = "video-saves 1"
    }

    @Throws(IOException::class)
    fun read(): Map<String, String> {
        if (!file.exists()) return emptyMap()
        val lines = file.readText().lines().filter { it.isNotEmpty() }
        // Never read as empty: the next save would put the same video in the library again.
        if (lines.firstOrNull() != FORMAT) throw IOException()
        return lines.drop(1).associate { it.substringBefore(' ') to it.substringAfter(' ') }
    }

    @Throws(IOException::class)
    fun write(saves: Map<String, String>) =
        file.replaceWith((listOf(FORMAT) + saves.map { (key, uri) -> "$key $uri" }).joinToString("\n", postfix = "\n"))
}

/**
 * Puts a video in the library once, wherever the app ends in between. One at a time: an unpublished video that
 * isn't being written is what an earlier run left, and only half of it may be there. Safe from any thread.
 */
internal class VideoSaver(
    private val gallery: Gallery,
    private val journal: SaveJournal,
    private val checkRoom: (Long) -> Unit,
    private val nameFor: (takenMs: Long) -> String,
) {
    companion object {
        /** For the whole process. After a reload of JS the save of the last one can still be running. */
        private val saving = Any()

        fun mimeTypeFor(file: File): String = when (file.extension.lowercase()) {
            "mov" -> "video/quicktime"
            "m4v" -> "video/x-m4v"
            "3gp" -> "video/3gpp"
            "webm" -> "video/webm"
            "mkv" -> "video/x-matroska"
            else -> "video/mp4"
        }
    }

    /** The address in the library. The file stays. */
    fun save(key: String, source: File, takenMs: Long): String = synchronized(saving) {
        val name = PickRecord.ownerKey(key)
        val saves = journal.read()
        saves[name]?.let { if (gallery.stateOf(it) == Gallery.State.PUBLISHED) return it }
        gallery.unpublished().forEach(gallery::dropUnpublished)
        checkRoom(source.length())
        val uri = gallery.reserve(nameFor(takenMs), mimeTypeFor(source), takenMs)
        try {
            // Before it is published. From then on nothing else would tell that it is this one.
            journal.write(saves + (name to uri))
            gallery.write(uri, source)
            if (!gallery.publish(uri)) throw IOException()
            uri
        } catch (failure: Exception) {
            gallery.dropUnpublished(uri)
            throw failure
        }
    }

    fun forget(key: String) = synchronized(saving) {
        val saves = journal.read()
        val name = PickRecord.ownerKey(key)
        if (name in saves) journal.write(saves - name)
    }
}
