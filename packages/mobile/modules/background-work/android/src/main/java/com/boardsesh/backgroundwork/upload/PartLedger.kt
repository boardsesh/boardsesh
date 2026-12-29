package com.boardsesh.backgroundwork.upload

/** The networks an upload may use. Unmetered is Wi-Fi, as long as Android doesn't call that metered too. */
internal enum class UploadNetwork(val word: String) {
    ANY("any"),
    UNMETERED("unmetered"),
    ;

    companion object {
        /** An unknown word never costs mobile data. */
        fun of(word: String): UploadNetwork = entries.firstOrNull { it.word == word } ?: UNMETERED
    }
}

/** Why an upload stopped, in the words JavaScript has for it (`UploadTrouble`). */
internal enum class UploadTrouble(val word: String) {
    /** The server turned a part down for good. Only new links can help, and only JavaScript can ask for them. */
    REFUSED("refused"),
    EXPIRED("expired"),
    FILE_GONE("file-gone"),

    /** The ledger can't be written. */
    PHONE_FULL("phone-full"),
}

internal enum class PartState(val word: String) { WAITING("waiting"), SENDING("sending"), DONE("done") }

/** What the notification says while the app is closed. */
internal data class UploadWords(val title: String, val subtitle: String, val channel: String, val tapUrl: String)

/** `isLost`: the ledger said it had landed, and the server doesn't have it. */
internal class HandedPart(val number: Int, val url: String, val isLost: Boolean)

/** What JavaScript hands over: one file, and the parts of it that the server still misses. */
internal class UploadHandover(
    val postId: String,
    val owner: String,
    /** Relative to the app's files folder. */
    val file: String,
    val bytes: Long,
    val partSize: Long,
    val parts: List<HandedPart>,
    val network: UploadNetwork,
    /** Milliseconds since 1970. */
    val expiresAt: Long,
    val retryAfter: List<Long>,
    val words: UploadWords,
)

/** How a request for one part ended. */
internal sealed interface PartAnswer {
    data class Status(val code: Int, val tag: String? = null) : PartAnswer

    /** No answer. The word is the kind of error, never its text: that can hold a link. */
    data class Broken(val kind: String) : PartAnswer

    /** Nothing went out: no network that the climber agreed to. */
    data object NoNetwork : PartAnswer

    /** We stopped it, or the system did. That says nothing about the connection. */
    data object Stopped : PartAnswer

    /** The video is gone, or shorter than it was. */
    data object FileGone : PartAnswer
}

internal data class LedgerPart(
    val number: Int,
    val state: PartState,
    val url: String? = null,
    val tag: String? = null,
    val tries: Int = 0,
    /** The kind of the last thing that went wrong: `status-503`, or the word of an error. */
    val lastTrouble: String? = null,
    /** The request that sends it now. Not saved: it ends with the process. */
    val task: Int? = null,
)

/**
 * One file on its way, as it is saved on the phone. Plain data and what can happen to it: nothing here touches the
 * network, the disk or the clock, and every change gives a new one. `UploadLedger.swift` is the same for iOS.
 *
 * A part waits, is being sent, or is done. A link is only kept for as long as its part may still need it.
 */
internal data class PartLedger(
    val postId: String,
    val owner: String,
    val file: String,
    val bytes: Long,
    val partSize: Long,
    val network: UploadNetwork,
    val expiresAt: Long,
    val retryAfter: List<Long>,
    val words: UploadWords,
    /** Goes in a row that broke off without a part landing. */
    val failedTries: Int = 0,
    /** Nothing is tried again before this, in milliseconds since the phone started: a changed clock is no pause. */
    val notBefore: Long = 0,
    val trouble: UploadTrouble? = null,
    val parts: List<LedgerPart>,
) {
    fun offset(number: Int): Long = (number - 1) * partSize
    fun length(number: Int): Long = minOf(partSize, bytes - offset(number))

    val landed: List<Int> get() = parts.filter { it.state == PartState.DONE }.map { it.number }
    val landedBytes: Long get() = landed.sumOf(::length)
    val isDone: Boolean get() = parts.all { it.state == PartState.DONE }
    val isSending: Boolean get() = parts.any { it.state == PartState.SENDING }
    val tasks: List<Int> get() = parts.mapNotNull { it.task }

    /** Something is left that can go out without JavaScript. */
    val hasWork: Boolean get() = trouble == null && !isDone

    /** The part to send next, or null when none waits or nothing may go out any more. */
    val next: LedgerPart?
        get() = if (trouble != null) null else parts.firstOrNull { it.state == PartState.WAITING && it.url != null }

    /** How long the pause still is. No longer than the longest there is: after a restart the phone counts from zero. */
    fun pauseLeft(elapsed: Long): Long = (notBefore - elapsed).takeIf { it in 0..(retryAfter.maxOrNull() ?: 0) } ?: 0

    /** The links ran out for what still has to start. What is on its way got in with a link that worked. */
    fun isExpired(now: Long, elapsed: Long): Boolean = next != null && now + pauseLeft(elapsed) >= expiresAt

    /** Whether a handover is about the same file, so what landed still counts. */
    fun isSameFile(handover: UploadHandover): Boolean = postId == handover.postId && owner == handover.owner &&
        file == handover.file && bytes == handover.bytes && partSize == handover.partSize

    /**
     * The server's word on the same file, with new links. A part on its way goes on: its link still works. A part that
     * landed after the server was asked stays landed. When the climber chose another network, everything on its way
     * starts again. The requests to stop are the ones in `tasks` before and not after.
     */
    fun take(handover: UploadHandover): PartLedger {
        val missing = handover.parts.associateBy { it.number }
        val isOtherNetwork = handover.network != network
        // The server asks for one this never had. It goes too, or the video would never be whole.
        val new = missing.values.filter { part -> part.number > 0 && length(part.number) > 0 && parts.none { it.number == part.number } }
        return copy(
            network = handover.network,
            expiresAt = handover.expiresAt,
            retryAfter = handover.retryAfter,
            words = handover.words,
            failedTries = 0,
            notBefore = 0,
            trouble = null,
            parts = (parts.map { part ->
                val wanted = missing[part.number]
                when {
                    wanted == null -> part.finished(part.tag)
                    part.state == PartState.DONE && !wanted.isLost -> part
                    part.state == PartState.SENDING && !isOtherNetwork -> part.copy(url = wanted.url)
                    else -> part.waiting().copy(url = wanted.url, tag = null)
                }
            } + new.map { LedgerPart(it.number, PartState.WAITING, it.url) }).sortedBy { it.number },
        )
    }

    fun started(number: Int, task: Int): PartLedger =
        change(number) { it.copy(state = PartState.SENDING, task = task, tries = it.tries + 1) }

    /** Null when it changes nothing: an answer to a request that was given up on. */
    fun ended(number: Int, task: Int, answer: PartAnswer, elapsed: Long): PartLedger? {
        val part = parts.firstOrNull { it.number == number && it.state != PartState.DONE } ?: return null
        if (answer is PartAnswer.Status && answer.code in 200..299) {
            // Whichever request it was: the server has the part.
            return change(number) { it.finished(answer.tag) }.copy(failedTries = 0, notBefore = 0)
        }
        if (part.task != task) return null
        fun after(trouble: String) = change(number) { it.waiting().copy(lastTrouble = trouble) }
        return when (answer) {
            is PartAnswer.Stopped -> after("stopped")
            is PartAnswer.NoNetwork -> after("no-network")
            is PartAnswer.FileGone -> after("file-gone").stop(UploadTrouble.FILE_GONE)
            is PartAnswer.Broken -> after(answer.kind).backOff(elapsed)
            is PartAnswer.Status -> after("status-${answer.code}").let {
                if (isRefusal(answer.code)) it.stop(UploadTrouble.REFUSED) else it.backOff(elapsed)
            }
        }
    }

    /** Nothing more goes out until JavaScript hands it over again. */
    fun stop(reason: UploadTrouble): PartLedger = copy(
        trouble = reason,
        parts = parts.map { if (it.state == PartState.DONE) it else it.waiting().copy(url = null) },
    )

    /** The requests are gone, as after the process ended. */
    fun forgetTasks(): PartLedger =
        copy(parts = parts.map { if (it.state == PartState.SENDING) it.waiting() else it })

    /** The climber is looking: what waits for its next go gets one now. */
    fun tryNow(): PartLedger = copy(failedTries = 0, notBefore = 0)

    /** Several parts that break off together are one go: only the first of them counts. */
    private fun backOff(elapsed: Long): PartLedger {
        if (pauseLeft(elapsed) > 0 || retryAfter.isEmpty()) return this
        val pause = retryAfter[minOf(failedTries, retryAfter.size - 1)]
        return copy(failedTries = failedTries + 1, notBefore = elapsed + pause)
    }

    private fun change(number: Int, how: (LedgerPart) -> LedgerPart): PartLedger =
        copy(parts = parts.map { if (it.number == number) how(it) else it })

    private fun LedgerPart.waiting() = copy(state = PartState.WAITING, task = null)
    private fun LedgerPart.finished(tag: String?) = copy(state = PartState.DONE, task = null, url = null, tag = tag)

    companion object {
        fun of(handover: UploadHandover): PartLedger {
            val missing = handover.parts.associateBy { it.number }
            val count = ((handover.bytes + handover.partSize - 1) / handover.partSize).toInt()
            return PartLedger(
                postId = handover.postId,
                owner = handover.owner,
                file = handover.file,
                bytes = handover.bytes,
                partSize = handover.partSize,
                network = handover.network,
                expiresAt = handover.expiresAt,
                retryAfter = handover.retryAfter,
                words = handover.words,
                parts = (1..count).map { number ->
                    val url = missing[number]?.url
                    LedgerPart(number, if (url == null) PartState.DONE else PartState.WAITING, url)
                },
            )
        }

        /** Too busy, too slow or our own trouble passes. Any other 4xx says the same the next time. */
        fun isRefusal(status: Int): Boolean = status in 400..499 && status !in setOf(408, 425, 429)
    }
}
