package com.boardsesh.videointake

import java.io.File
import java.io.IOException
import java.security.MessageDigest

/** A pick whose answer found nobody waiting. [owner] is a hash. */
internal data class PendingPick(val owner: String, val savedAtMs: Long, val uris: List<String>) {
    fun isOld(nowMs: Long) = nowMs - savedAtMs !in 0 until DAY_MS
}

private const val DAY_MS = 24 * 60 * 60 * 1000L

/** [grants] are the addresses whose permission has to be given back, once for every pick that holds it. */
internal data class PickRecord(val grants: List<String> = emptyList(), val pending: PendingPick? = null) {
    /** Without the picks that ended with the last run of the app, and which of their permissions to give back. */
    fun afterRestart(nowMs: Long): Pair<PickRecord, Set<String>> {
        val kept = pending?.takeUnless { it.isOld(nowMs) }
        val held = kept?.uris.orEmpty()
        return PickRecord(held, kept) to (grants.toSet() - held.toSet())
    }

    fun adding(uris: List<String>) = copy(grants = grants + uris)

    fun releasing(uris: List<String>): Pair<PickRecord, Set<String>> {
        val left = grants.toMutableList()
        uris.forEach { left.remove(it) }
        return copy(grants = left) to (uris.toSet() - left.toSet())
    }

    fun encode(): String = buildString {
        appendLine(FORMAT)
        grants.forEach { appendLine("grant $it") }
        pending?.let { pick ->
            appendLine("pending ${pick.owner} ${pick.savedAtMs}")
            pick.uris.forEach { appendLine("item $it") }
        }
    }

    companion object {
        private const val FORMAT = "video-intake 1"

        fun ownerKey(owner: String): String =
            MessageDigest.getInstance("SHA-256").digest(owner.toByteArray()).joinToString("") { "%02x".format(it) }

        /** Anything unexpected reads as nothing. */
        fun decode(text: String): PickRecord {
            val lines = text.lines().filter { it.isNotEmpty() }
            if (lines.firstOrNull() != FORMAT) return PickRecord()
            val valuesOf = { kind: String -> lines.filter { it.startsWith("$kind ") }.map { it.substringAfter(' ') } }
            val items = valuesOf("item")
            val pending = valuesOf("pending").singleOrNull()?.split(' ')?.let { parts ->
                val savedAt = parts.getOrNull(1)?.toLongOrNull()
                if (parts.size != 2 || savedAt == null || items.isEmpty()) null
                else PendingPick(parts[0], savedAt, items)
            }
            return PickRecord(valuesOf("grant"), pending)
        }
    }
}

/** Keeps the record across a restart, outside every backup. Not safe from more than one thread at a time. */
internal class PickLedger(private val file: File) {
    /** Whether [read] tells all there is. A file that isn't there tells that nothing was held. */
    fun isWhole(): Boolean = try {
        !file.exists() || file.readText().let { PickRecord.decode(it).encode() == it }
    } catch (_: IOException) {
        false
    }

    fun read(): PickRecord = try {
        PickRecord.decode(file.readText())
    } catch (_: IOException) {
        PickRecord()
    }

    fun write(record: PickRecord) {
        try {
            if (record == PickRecord()) {
                file.delete()
                return
            }
            val next = File(file.path + ".new")
            next.writeText(record.encode())
            if (!next.renameTo(file)) next.delete()
        } catch (_: IOException) {
            // A full phone. The pick itself still works, only a restart would lose it.
        }
    }
}
