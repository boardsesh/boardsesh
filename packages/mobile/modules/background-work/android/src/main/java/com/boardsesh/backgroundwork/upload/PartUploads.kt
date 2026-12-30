package com.boardsesh.backgroundwork.upload

import java.io.IOException
import java.util.concurrent.ConcurrentHashMap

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
    /** There is a network this may use right now. */
    fun hasNetwork(network: UploadNetwork): Boolean
    fun start(task: Int, request: PartRequest)
    fun cancel(task: Int)
}

/** The phone's side: when the app may send, and the job that lets it. */
internal interface UploadHost {
    /** The clock on the wall, in milliseconds since 1970. Only for when links run out. */
    fun now(): Long

    /** Milliseconds since the phone started. For everything that waits. */
    fun elapsed(): Long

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

    /**
     * Changed only under `lock`, and then the whole map. So whoever just looks, such as JavaScript's own thread, never
     * waits for a ledger that is being written.
     */
    @Volatile private var ledgers = emptyMap<String, PartLedger>()
    @Volatile private var isLoaded = false
    /** Bytes on their way, by request. */
    private val inTheAir = ConcurrentHashMap<Int, Long>()

    // The rest only under `lock`.
    /** Uploads whose last change isn't on the phone. Tried again at everything that happens. */
    private val unsaved = mutableSetOf<String>()
    /** The accounts to clear once their ledgers can be read: everyone's but this one. */
    private var owedKeepOwner: String? = null
    private var lastTask = 0
    private val lastTold = mutableMapOf<String, Long>()
    /** Where there was no network just now, and until when it isn't tried again. */
    private val noNetworkUntil = mutableMapOf<UploadNetwork, Long>()

    @Throws(IOException::class)
    fun handOver(handover: UploadHandover) = synchronized(lock) {
        load()
        val old = ledgers[handover.postId]
        val new = if (old?.isSameFile(handover) == true) old.take(handover) else PartLedger.of(handover)
        files.save(new)
        ledgers = ledgers + (new.postId to new)
        unsaved -= new.postId
        stop(old?.tasks.orEmpty() - new.tasks.toSet())
        noNetworkUntil.clear()
        pump()
    }

    class State(val ledger: PartLedger, val inTheAir: Long, val goesOnAlone: Boolean)

    fun read(postId: String, owner: String): State? {
        val ledger = look()[postId]?.takeIf { it.owner == owner } ?: return null
        return State(ledger, bytesInTheAir(ledger), ledger.trouble == null && (ledger.isDone || host.isCovered(ledger.network)))
    }

    val postIds: List<String> get() = look().keys.toList()

    fun cancel(postId: String) = synchronized(lock) {
        load()
        remove(postId)
        pump()
    }

    fun clear(keepOwner: String?) = synchronized(lock) {
        load()
        removeOthers(keepOwner)
        if (!isLoaded) {
            // With nobody signed in it doesn't matter whose they are.
            if (keepOwner == null) files.removeAll()
            owedKeepOwner = keepOwner
        }
        pump()
    }

    fun climberIsBack() = synchronized(lock) {
        load()
        noNetworkUntil.clear()
        ledgers.values.filter { it.failedTries > 0 }.forEach { keep(it.tryNow()) }
        pump()
        tellAll()
    }

    /** A job began, or a pause is over. */
    fun lookAgain() = synchronized(lock) {
        load()
        pump()
    }

    /** The system ended a job. What it was sending starts again under the next one, unless something else lets it go on. */
    fun jobStopped() = synchronized(lock) {
        load()
        ledgers.values.filter { it.isSending && !host.maySend(it.network) }.forEach { ledger ->
            keep(ledger.forgetTasks())
            stop(ledger.tasks)
        }
        pump()
        // Whether they go on without the app can be another answer now.
        tellAll()
    }

    /** What the notification of the job for this network says, and how far it is, from 0 to 1. */
    fun card(network: UploadNetwork): Pair<UploadWords, Double>? {
        val left = look().values.filter { it.network == network && it.hasWork }
        val words = left.firstOrNull()?.words ?: return null
        return words to left.sumOf { it.landedBytes + bytesInTheAir(it) }.toDouble() / left.sumOf { it.bytes }
    }

    fun bytesLeft(network: UploadNetwork): Long =
        look().values.filter { it.network == network && it.hasWork }.sumOf { it.bytes - it.landedBytes }

    // From the transport

    fun sent(postId: String, task: Int, bytes: Long) = synchronized(lock) {
        if (ledgers[postId]?.tasks?.contains(task) != true) return
        inTheAir[task] = bytes
        val now = host.elapsed()
        if (now - (lastTold[postId] ?: -TELL_EVERY_MS) >= TELL_EVERY_MS) {
            lastTold[postId] = now
            host.onChange(postId)
        }
    }

    fun ended(postId: String, number: Int, task: Int, answer: PartAnswer) = synchronized(lock) {
        inTheAir.remove(task)
        val old = ledgers[postId] ?: return
        val new = old.ended(number, task, answer, host.elapsed()) ?: return
        keep(new)
        stop(old.tasks - new.tasks.toSet() - task)
        if (answer is PartAnswer.NoNetwork) noNetworkUntil[new.network] = host.elapsed() + LOOK_FOR_NETWORK_EVERY_MS
        host.onChange(postId)
        pump()
    }

    /** What is known, without waiting for anything but the first look at the phone. */
    private fun look(): Map<String, PartLedger> {
        if (!isLoaded) synchronized(lock) { load() }
        return ledgers
    }

    // Under the lock

    private fun load() {
        if (isLoaded) return
        val found = files.load()
        ledgers = found.ledgers.associateBy { it.postId } + ledgers
        isLoaded = found.isWhole
        if (isLoaded) owedKeepOwner?.let { keepOwner ->
            owedKeepOwner = null
            removeOthers(keepOwner)
        }
    }

    /**
     * Nothing goes on without its ledger: a part that landed would leave its link on the phone. When it can't be saved
     * the upload stops as on a full phone, which it nearly always is. `pump` saves it again at everything that happens.
     */
    private fun keep(ledger: PartLedger) {
        ledgers = ledgers + (ledger.postId to ledger)
        if (save(ledger) || !ledger.hasWork) return
        ledgers = ledgers + (ledger.postId to ledger.stop(UploadTrouble.PHONE_FULL))
        stop(ledger.tasks)
        host.onChange(ledger.postId)
    }

    private fun save(ledger: PartLedger): Boolean = try {
        files.save(ledger)
        unsaved -= ledger.postId
        true
    } catch (_: IOException) {
        unsaved += ledger.postId
        false
    }

    private fun removeOthers(keepOwner: String?) =
        ledgers.values.filter { it.owner != keepOwner }.forEach { remove(it.postId) }

    private fun remove(postId: String) {
        val tasks = ledgers[postId]?.tasks.orEmpty()
        ledgers = ledgers - postId
        lastTold.remove(postId)
        unsaved -= postId
        files.remove(postId)
        stop(tasks)
    }

    private fun stop(tasks: Collection<Int>) = tasks.forEach { task ->
        inTheAir.remove(task)
        transport.cancel(task)
    }

    private fun tellAll() = ledgers.values.filter { it.hasWork }.forEach { host.onChange(it.postId) }

    private fun bytesInTheAir(ledger: PartLedger) = ledger.tasks.sumOf { inTheAir[it] ?: 0L }

    /** Starts what can start, and says what is left. */
    private fun pump() {
        val now = host.elapsed()
        unsaved.mapNotNull { ledgers[it] }.forEach(::save)
        ledgers.values.filter { it.isExpired(host.now(), now) }.forEach { ledger ->
            keep(ledger.stop(UploadTrouble.EXPIRED))
            stop(ledger.tasks)
            host.onChange(ledger.postId)
        }
        // The one handed over first goes first, so one video is done before the next begins. The id settles a tie: the
        // phone lists its files in any order.
        ledgers.values.sortedWith(compareBy({ it.expiresAt }, { it.postId })).map { it.postId }.forEach { postId -> startParts(postId, now) }
        val goes = UploadNetwork.entries.mapNotNull { network ->
            // One that can't be read now may still have work, so a job stays for later.
            (nextGoIn(network, now) ?: UNREAD_AGAIN_MS.takeIf { !isLoaded }).also { host.plan(network, it) }.takeIf { host.maySend(network) }
        }
        goes.filter { it > 0 }.minOrNull()?.let(host::wakeIn)
    }

    private fun startParts(postId: String, now: Long) {
        while (ledgers.values.sumOf { it.tasks.size } < AT_ONCE) {
            val ledger = ledgers.getValue(postId)
            val part = ledger.next ?: return
            if (!host.maySend(ledger.network) || pauseLeft(ledger, now) > 0) return
            // Asked first: nothing is written down for a look that finds no Wi-Fi, four times a minute.
            if (!transport.hasNetwork(ledger.network)) {
                noNetworkUntil[ledger.network] = now + LOOK_FOR_NETWORK_EVERY_MS
                return
            }
            val task = ++lastTask
            keep(ledger.started(part.number, task))
            if (ledgers.getValue(postId).trouble != null) return
            val request = PartRequest(
                postId, part.number, ledger.file, ledger.offset(part.number), ledger.length(part.number),
                requireNotNull(part.url), ledger.network,
            )
            transport.start(task, request)
        }
    }

    private fun pauseLeft(ledger: PartLedger, now: Long) =
        maxOf(ledger.pauseLeft(now), (noNetworkUntil[ledger.network] ?: 0) - now, 0)

    /** Null when nothing is left for this network. */
    private fun nextGoIn(network: UploadNetwork, now: Long): Long? = ledgers.values
        .filter { it.network == network && it.hasWork }
        .minOfOrNull { if (it.isSending) 0 else pauseLeft(it, now) }

    companion object {
        /** A phone's upload is seldom fast enough for more, and each one more is lost when it breaks off. */
        const val AT_ONCE = 2
        /** JavaScript hears about bytes at most this often. */
        const val TELL_EVERY_MS = 250L
        const val LOOK_FOR_NETWORK_EVERY_MS = 15_000L
        const val UNREAD_AGAIN_MS = 15 * 60_000L
    }
}
