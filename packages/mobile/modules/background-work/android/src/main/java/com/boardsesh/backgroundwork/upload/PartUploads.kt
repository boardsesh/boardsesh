package com.boardsesh.backgroundwork.upload

import java.io.IOException

internal class PartRequest(
    val postId: String,
    val number: Int,
    val file: String,
    val offset: Long,
    val length: Long,
    val url: String,
    val network: UploadNetwork,
)

/** Sends one part. It answers through `PartUploads.sent` and `PartUploads.ended`, on a thread of its own. */
internal interface PartTransport {
    fun start(task: Int, request: PartRequest)
    fun cancel(task: Int)
}

/** The phone's side: when the app may send, and the job that lets it. */
internal interface UploadHost {
    fun now(): Long

    /** The app is on screen, or a job of ours for this network runs. */
    fun maySend(network: UploadNetwork): Boolean

    /**
     * What is left for this network: nothing (null), or the time until the next go. Keeps a job for it, or ends the
     * one there is.
     */
    fun plan(network: UploadNetwork, nextGoIn: Long?)

    /** The system has a job for this network, so the rest goes on without the app. */
    fun isCovered(network: UploadNetwork): Boolean

    /** Calls `lookAgain` once the time is up. A second call replaces the first. */
    fun wakeIn(milliseconds: Long)
    fun onChange(postId: String)
}

/**
 * Sends files in parts, whether JavaScript is there or not. The ledgers decide (`PartLedger`); this starts the
 * requests, and writes down what came of each before anything else happens.
 *
 * Parts are read straight out of the video: unlike iOS, nothing has to be cut into files first.
 */
internal class PartUploads(
    private val files: LedgerFiles,
    private val transport: PartTransport,
    private val host: UploadHost,
) {
    private val lock = Any()

    /** All guarded by `lock`. */
    private val ledgers = mutableMapOf<String, PartLedger>()
    private var isLoaded = false
    private var lastTask = 0
    /** Bytes on their way, by request. */
    private val inTheAir = mutableMapOf<Int, Long>()
    private val lastTold = mutableMapOf<String, Long>()
    /** Where there was no network just now, and until when it isn't tried again. */
    private val noNetworkUntil = mutableMapOf<UploadNetwork, Long>()

    @Throws(IOException::class)
    fun handOver(handover: UploadHandover) = synchronized(lock) {
        load()
        val old = ledgers[handover.postId]
        val new = if (old?.isSameFile(handover) == true) old.take(handover) else PartLedger.of(handover)
        files.save(new)
        ledgers[new.postId] = new
        stop(old?.tasks.orEmpty() - new.tasks.toSet())
        noNetworkUntil.clear()
        pump()
    }

    class State(val ledger: PartLedger, val inTheAir: Long, val goesOnAlone: Boolean)

    fun read(postId: String, owner: String): State? = synchronized(lock) {
        load()
        val ledger = ledgers[postId]?.takeIf { it.owner == owner } ?: return null
        State(ledger, bytesInTheAir(ledger), ledger.trouble == null && (ledger.isDone || host.isCovered(ledger.network)))
    }

    val postIds: List<String>
        get() = synchronized(lock) {
            load()
            ledgers.keys.toList()
        }

    fun cancel(postId: String) = synchronized(lock) {
        load()
        remove(postId)
        pump()
    }

    fun clear(keepOwner: String?) = synchronized(lock) {
        load()
        ledgers.values.filter { it.owner != keepOwner }.forEach { remove(it.postId) }
        pump()
    }

    fun climberIsBack() = synchronized(lock) {
        load()
        noNetworkUntil.clear()
        ledgers.values.filter { it.failedTries > 0 }.forEach { keep(it.tryNow()) }
        pump()
    }

    /** A job began, or a pause is over. */
    fun lookAgain() = synchronized(lock) {
        load()
        pump()
    }

    /** The system ended the job. True when it has to run again. */
    fun jobStopped(network: UploadNetwork): Boolean = synchronized(lock) {
        load()
        val left = ledgers.values.filter { it.network == network && it.hasWork }
        if (!host.maySend(network)) {
            left.forEach { ledger ->
                keep(ledger.forgetTasks())
                stop(ledger.tasks)
            }
        }
        left.isNotEmpty()
    }

    /** What the notification of the job for this network says, and how far it is, from 0 to 1. */
    fun card(network: UploadNetwork): Pair<UploadWords, Double>? = synchronized(lock) {
        load()
        val left = ledgers.values.filter { it.network == network && it.hasWork }
        val words = left.firstOrNull()?.words ?: return null
        words to left.sumOf { it.landedBytes + bytesInTheAir(it) }.toDouble() / left.sumOf { it.bytes }
    }

    fun bytesLeft(network: UploadNetwork): Long = synchronized(lock) {
        ledgers.values.filter { it.network == network && it.hasWork }.sumOf { it.bytes - it.landedBytes }
    }

    // From the transport

    fun sent(postId: String, task: Int, bytes: Long) = synchronized(lock) {
        if (ledgers[postId]?.tasks?.contains(task) != true) return
        inTheAir[task] = bytes
        val now = host.now()
        if (now - (lastTold[postId] ?: 0) >= TELL_EVERY_MS) {
            lastTold[postId] = now
            host.onChange(postId)
        }
    }

    fun ended(postId: String, number: Int, task: Int, answer: PartAnswer) = synchronized(lock) {
        inTheAir.remove(task)
        val old = ledgers[postId] ?: return
        val new = old.ended(number, task, answer, host.now()) ?: return
        keep(new)
        stop(old.tasks - new.tasks.toSet() - task)
        if (answer is PartAnswer.NoNetwork) noNetworkUntil[new.network] = host.now() + LOOK_FOR_NETWORK_EVERY_MS
        host.onChange(postId)
        pump()
    }

    // Under the lock

    private fun load() {
        if (isLoaded) return
        isLoaded = true
        files.load().associateByTo(ledgers) { it.postId }
    }

    /** Not saved only costs a part sent twice, after the process ended. */
    private fun keep(ledger: PartLedger) {
        ledgers[ledger.postId] = ledger
        try {
            files.save(ledger)
        } catch (_: IOException) {
            // The next change saves it again.
        }
    }

    private fun remove(postId: String) {
        val tasks = ledgers.remove(postId)?.tasks.orEmpty()
        lastTold.remove(postId)
        files.remove(postId)
        stop(tasks)
    }

    private fun stop(tasks: Collection<Int>) = tasks.forEach { task ->
        inTheAir.remove(task)
        transport.cancel(task)
    }

    private fun bytesInTheAir(ledger: PartLedger) = ledger.tasks.sumOf { inTheAir[it] ?: 0L }

    /** Starts what can start, and says what is left. */
    private fun pump() {
        val now = host.now()
        ledgers.values.filter { it.isExpired(now) }.forEach { ledger ->
            keep(ledger.stop(UploadTrouble.EXPIRED))
            stop(ledger.tasks)
            host.onChange(ledger.postId)
        }
        ledgers.keys.toList().forEach { postId -> startParts(postId, now) }
        val goes = UploadNetwork.entries.mapNotNull { network ->
            nextGoIn(network, now).also { host.plan(network, it) }.takeIf { host.maySend(network) }
        }
        goes.filter { it > 0 }.minOrNull()?.let(host::wakeIn)
    }

    private fun startParts(postId: String, now: Long) {
        while (ledgers.values.sumOf { it.tasks.size } < AT_ONCE) {
            val ledger = ledgers.getValue(postId)
            val part = ledger.next ?: return
            if (!host.maySend(ledger.network) || startsAt(ledger) > now) return
            val task = ++lastTask
            keep(ledger.started(part.number, task))
            val request = PartRequest(
                postId, part.number, ledger.file, ledger.offset(part.number), ledger.length(part.number),
                requireNotNull(part.url), ledger.network,
            )
            transport.start(task, request)
        }
    }

    private fun startsAt(ledger: PartLedger) = maxOf(ledger.notBefore, noNetworkUntil[ledger.network] ?: 0)

    /** Null when nothing is left for this network. */
    private fun nextGoIn(network: UploadNetwork, now: Long): Long? = ledgers.values
        .filter { it.network == network && it.hasWork }
        .minOfOrNull { if (it.isSending) 0 else maxOf(0, startsAt(it) - now) }

    companion object {
        /** A phone's upload is seldom fast enough for more, and each one more is lost when it breaks off. */
        const val AT_ONCE = 2
        /** JavaScript hears about bytes at most this often. */
        const val TELL_EVERY_MS = 250L
        const val LOOK_FOR_NETWORK_EVERY_MS = 15_000L
    }
}
