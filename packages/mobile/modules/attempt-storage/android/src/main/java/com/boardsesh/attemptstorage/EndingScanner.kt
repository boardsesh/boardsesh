package com.boardsesh.attemptstorage

import android.content.Context
import android.content.res.AssetFileDescriptor
import android.os.Build
import android.os.ParcelFileDescriptor
import android.os.PowerManager
import com.boardsesh.videointake.OpenVideos
import java.util.UUID
import java.util.concurrent.CancellationException
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException

internal class ScanInterrupted(val cooling: Boolean = false) : Exception()

internal class Scan(private val temperature: () -> Int, private val cancelled: () -> Boolean) {
    var sawPair = false

    fun check() {
        if (cancelled()) throw CancellationException()
    }

    fun checkHeat(optional: Boolean) {
        check()
        val limit = if (optional) PowerManager.THERMAL_STATUS_SEVERE else PowerManager.THERMAL_STATUS_CRITICAL
        if (temperature() >= limit) throw ScanInterrupted(cooling = true)
    }

    fun read(context: Context, owner: String?, id: String?, opening: String?, turns: Boolean): Reading {
        checkHeat(turns)
        fun review(file: AssetFileDescriptor, openedMs: Long?): Reading {
            check()
            return VideoSamples(file, openedMs).use { movie ->
                PoseReader(context, movie.width, movie.height).use { poses ->
                    val reader = AttemptEnding(movie, poses, this)
                    if (turns) reader.turns() else reader.review()
                }
            }
        }
        if (opening != null) return OpenVideos.read(context.contentResolver, opening, ::review)
        val file = AttemptFiles(context.filesDir, requireNotNull(owner)).movie(requireNotNull(id))
        val descriptor = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
        return AssetFileDescriptor(descriptor, 0, AssetFileDescriptor.UNKNOWN_LENGTH).use { review(it, null) }
    }
}

internal fun heat(context: Context?): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        context?.getSystemService(PowerManager::class.java)?.currentThermalStatus ?: 0
    } else 0

/** Claim once, including if the JS caller cancels before the async call reaches us. Never overlap decoders. */
internal class EndingScanner {
    private val worker = Executors.newSingleThreadExecutor()
    private var current: String? = null
    private var claimed = false
    private val unavailable = mapOf("unavailable" to 1.0)

    @Synchronized
    fun reserve(): String = UUID.randomUUID().toString().also {
        current = it
        claimed = false
    }

    @Synchronized
    fun cancel(token: String) {
        if (token == current) current = null
    }

    @Synchronized
    fun close() {
        current = null
        worker.shutdown()
    }

    @Synchronized
    fun start(token: String, temperature: () -> Int, respond: (Reading) -> Unit, operation: (Scan) -> Reading) {
        if (current != token || claimed) {
            respond(unavailable)
            return
        }
        claimed = true
        val scan = Scan(temperature) { synchronized(this) { current != token } }
        try {
            worker.execute {
                fun interrupted() = if (scan.sawPair) unavailable + ("reviewOnlyInterrupted" to 1.0) else unavailable
                val result = try {
                    scan.check()
                    operation(scan)
                } catch (_: CancellationException) {
                    unavailable
                } catch (pause: ScanInterrupted) {
                    if (pause.cooling) interrupted() + ("cooling" to 1.0) else interrupted()
                } catch (_: OutOfMemoryError) {
                    interrupted()
                } catch (_: LinkageError) {
                    // Unsupported ABI or native runtime, never an answer about the climb.
                    interrupted()
                } catch (_: Exception) {
                    if (scan.sawPair) AttemptEnding.crowded else mapOf("unreadable" to 1.0)
                }
                val accepted = synchronized(this) {
                    if (current == token) {
                        current = null
                        result + ("device" to 3.0)
                    } else unavailable
                }
                respond(accepted)
            }
        } catch (_: RejectedExecutionException) {
            cancel(token)
            respond(unavailable)
        }
    }
}
