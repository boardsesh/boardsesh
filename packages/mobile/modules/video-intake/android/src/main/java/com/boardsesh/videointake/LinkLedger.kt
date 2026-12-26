package com.boardsesh.videointake

import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/**
 * Which videos are linked for good, and for whom. A holder is a hash. A video that was saved from the app is in
 * here too, although it needs no permission.
 */
internal data class LinkRecord(val holders: Map<String, Set<String>> = emptyMap()) {
    val uris: Set<String> get() = holders.keys

    fun heldBy(holder: String): List<String> = holders.filterValues { holder in it }.keys.toList()

    fun adding(holder: String, uris: Collection<String>): LinkRecord =
        LinkRecord(holders + uris.associateWith { holders[it].orEmpty() + holder })

    fun removing(holder: String, uris: Collection<String>): LinkRecord {
        val dropped = uris.toSet()
        return LinkRecord(
            holders.mapValues { (uri, of) -> if (uri in dropped) of - holder else of }.filterValues { it.isNotEmpty() },
        )
    }

    fun encode(): String = buildString {
        appendLine(FORMAT)
        for ((uri, of) in holders) of.forEach { appendLine("link $it $uri") }
    }

    companion object {
        private const val FORMAT = "video-links 1"

        /** An address with a space or a line break in it would read back as something else. */
        fun canHold(uri: String) = uri.isNotEmpty() && uri.none { it.isWhitespace() || it.isISOControl() }

        /** null for anything that this version didn't write. */
        fun decode(text: String): LinkRecord? {
            val lines = text.lines().filter { it.isNotEmpty() }
            if (lines.firstOrNull() != FORMAT) return null
            val holders = LinkedHashMap<String, Set<String>>()
            for (line in lines.drop(1)) {
                val (kind, holder, uri) = line.split(' ', limit = 3).takeIf { it.size == 3 } ?: return null
                if (kind != "link") return null
                holders[uri] = holders[uri].orEmpty() + holder
            }
            return LinkRecord(holders)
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
