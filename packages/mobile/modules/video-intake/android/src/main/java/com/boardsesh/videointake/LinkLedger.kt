package com.boardsesh.videointake

import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/**
 * Which videos are linked for good, and for whom. A holder is a hash. A video that was saved from the app is in
 * here too, although it needs no permission.
 */
internal data class LinkRecord(
    val holders: Map<String, Set<String>> = emptyMap(),
    /** Lines that say nothing to this version. Each can be a link, so they are kept as they are. */
    val unread: List<String> = emptyList(),
) {
    val uris: Set<String> get() = holders.keys

    fun heldBy(holder: String): List<String> = holders.filterValues { holder in it }.keys.toList()

    fun adding(holder: String, uris: Collection<String>): LinkRecord =
        copy(holders = holders + uris.associateWith { holders[it].orEmpty() + holder })

    fun removing(holder: String, uris: Collection<String>): LinkRecord {
        val dropped = uris.toSet()
        return copy(
            holders = holders.mapValues { (uri, of) -> if (uri in dropped) of - holder else of }.filterValues { it.isNotEmpty() },
        )
    }

    fun encode(): String = buildString {
        appendLine(FORMAT)
        for ((uri, of) in holders) of.forEach { appendLine("link $it $uri") }
        unread.forEach(::appendLine)
    }

    companion object {
        private const val FORMAT = "video-links 1"

        /** An address with a space or a line break in it would read back as something else. */
        fun canHold(uri: String) = uri.isNotEmpty() && uri.none { it.isWhitespace() || it.isISOControl() }

        /** null when this version didn't write it. */
        fun decode(text: String): LinkRecord? {
            val lines = text.lines().filter { it.isNotEmpty() }
            if (lines.firstOrNull() != FORMAT) return null
            val holders = LinkedHashMap<String, Set<String>>()
            val unread = mutableListOf<String>()
            for (line in lines.drop(1)) {
                val parts = line.split(' ', limit = 3)
                if (parts.size != 3 || parts[0] != "link" || parts[1].isEmpty() || !canHold(parts[2])) {
                    unread += line
                    continue
                }
                holders[parts[2]] = holders[parts[2]].orEmpty() + parts[1]
            }
            return LinkRecord(holders, unread)
        }
    }
}

/**
 * Keeps the record across a restart, outside every backup: on another phone the links are worth nothing. Unlike
 * [PickLedger] it says when it can't read or write, because whoever thinks that nothing is linked gives the
 * permissions back. Not safe from more than one thread at a time.
 */
internal class LinkLedger(private val file: File) {
    @Throws(IOException::class)
    fun read(): LinkRecord {
        if (!file.exists()) return LinkRecord()
        return LinkRecord.decode(file.readText()) ?: throw IOException()
    }

    @Throws(IOException::class)
    fun write(record: LinkRecord) = file.replaceWith(record.encode())
}

/** The old text or the new one, also when the phone goes off in between. */
@Throws(IOException::class)
internal fun File.replaceWith(text: String) {
    val next = File("$path.new")
    try {
        FileOutputStream(next).use {
            it.write(text.toByteArray())
            it.fd.sync()
        }
        if (!next.renameTo(this)) throw IOException()
    } catch (failure: IOException) {
        next.delete()
        throw failure
    }
}
