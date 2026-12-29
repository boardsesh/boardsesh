package com.boardsesh.attemptstorage

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.system.ErrnoException
import android.system.OsConstants
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.FileNotFoundException
import java.util.concurrent.Executors

private const val OPEN_ATTEMPT_TREE = 27917

class AttemptStorageModule : Module() {
    private val tree = AttemptTree()
    private val scanner = EndingScanner()
    private val transfers = Executors.newSingleThreadExecutor()
    private val local = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())
    private var selection: Pair<String, Promise>? = null

    override fun definition() = ModuleDefinition {
        Name("BoardseshAttemptStorage")

        // Opt-in tester diagnostics only. Sample this process's resident bytes and lifetime high-water mark.
        Function("readFinishMemory") {
            runCatching {
                val totals = mutableMapOf<String, Double>()
                File("/proc/self/status").forEachLine { line ->
                    val key = when {
                        line.startsWith("VmRSS:") -> "currentBytes"
                        line.startsWith("VmHWM:") -> "lifetimePeakBytes"
                        else -> return@forEachLine
                    }
                    totals[key] = line.substringAfter(':').trim().substringBefore(' ').toDouble() * 1024
                }
                totals.takeIf { "currentBytes" in it }
            }.getOrNull()
        }
        Function("endingNeedsCooling") { heat(appContext.reactContext) >= PowerManager.THERMAL_STATUS_CRITICAL }
        Function("reserveEnding") { scanner.reserve() }
        Function("cancelEnding") { token: String -> scanner.cancel(token) }
        AsyncFunction("reviewTurns") { token: String, owner: String, id: String, opening: String?, promise: Promise ->
            review(token, promise, owner, id, opening, turns = true)
        }
        AsyncFunction("reviewEnding") { token: String, owner: String, id: String, promise: Promise ->
            review(token, promise, owner, id)
        }
        AsyncFunction("reviewOpenEnding") { token: String, opening: String, promise: Promise ->
            review(token, promise, opening = opening)
        }

        AsyncFunction("directory") { owner: String, promise: Promise ->
            perform(owner, promise, deviceOnly = true) { files, _ ->
                Uri.fromFile(files.directory).toString().trimEnd('/') + "/"
            }
        }

        AsyncFunction("checksum") { owner: String, uri: String, promise: Promise ->
            perform(owner, promise, deviceOnly = true) { files, _ -> AttemptFiles.checksum(files.local(uri)) }
        }

        AsyncFunction("connect") { owner: String, promise: Promise ->
            main.post {
                if (selection != null) {
                    reject(promise, AttemptFailure.PENDING)
                    return@post
                }
                selection = owner to promise
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                        Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or Intent.FLAG_GRANT_PREFIX_URI_PERMISSION)
                }
                try {
                    appContext.throwingActivity.startActivityForResult(intent, OPEN_ATTEMPT_TREE)
                } catch (_: Exception) {
                    selection = null
                    reject(promise, AttemptFailure.UNAVAILABLE)
                }
            }
            Unit
        }

        OnActivityResult { _, (code, result, intent) ->
            if (code != OPEN_ATTEMPT_TREE) return@OnActivityResult
            val (owner, promise) = selection ?: return@OnActivityResult
            selection = null
            val uri = intent?.data
            if (result != Activity.RESULT_OK || uri == null) {
                promise.resolve(false)
                return@OnActivityResult
            }
            perform(owner, promise) { files, context ->
                tree.connect(files, context.contentResolver, uri)
                true
            }
        }

        AsyncFunction("disconnect") { owner: String, promise: Promise ->
            perform(owner, promise) { files, context ->
                tree.disconnect(files, context.contentResolver)
                null
            }
        }

        AsyncFunction("list") { owner: String, promise: Promise ->
            perform(owner, promise) { files, context ->
                tree.access(files, context.contentResolver, refresh = true).list()
            }
        }

        AsyncFunction("put") { owner: String, name: String, uri: String, promise: Promise ->
            perform(owner, promise) { files, context ->
                tree.access(files, context.contentResolver).put(name, files.local(uri))
                null
            }
        }

        AsyncFunction("get") { owner: String, name: String, uri: String, promise: Promise ->
            perform(owner, promise) { files, context ->
                tree.access(files, context.contentResolver).get(name, files.local(uri))
                null
            }
        }

        AsyncFunction("remove") { owner: String, name: String, promise: Promise ->
            perform(owner, promise) { files, context ->
                tree.access(files, context.contentResolver, refresh = true).remove(name)
                null
            }
        }

        OnDestroy {
            scanner.close()
            transfers.shutdownNow()
            local.shutdownNow()
            main.post {
                selection?.second?.resolve(false)
                selection = null
            }
            Unit
        }
    }

    private fun review(
        token: String, promise: Promise, owner: String? = null, id: String? = null,
        opening: String? = null, turns: Boolean = false,
    ) {
        val context = appContext.reactContext?.applicationContext
        scanner.start(token, { heat(context) }, { promise.resolve(it) }) { scan ->
            scan.read(context ?: throw ScanInterrupted(), owner, id, opening, turns)
        }
    }

    private fun perform(
        owner: String,
        promise: Promise,
        deviceOnly: Boolean = false,
        operation: (AttemptFiles, Context) -> Any?,
    ) {
        val executor = if (deviceOnly) local else transfers
        executor.execute {
            try {
                val context = appContext.reactContext ?: failed(AttemptFailure.UNAVAILABLE)
                promise.resolve(operation(AttemptFiles(context.filesDir, owner), context))
            } catch (failure: Exception) {
                val reason = when {
                    failure is AttemptException -> failure.failure
                    failure is SecurityException -> AttemptFailure.PERMISSION
                    generateSequence<Throwable>(failure) { it.cause }.take(8).any {
                        it is ErrnoException && (it.errno == OsConstants.ENOSPC || it.errno == OsConstants.EDQUOT)
                    } -> AttemptFailure.NO_SPACE
                    failure is FileNotFoundException -> AttemptFailure.UNAVAILABLE
                    else -> AttemptFailure.TRANSFER
                }
                reject(promise, reason)
            }
        }
    }

    private fun reject(promise: Promise, reason: AttemptFailure) {
        // Provider failures can contain the user's folder URI or a file path.
        promise.reject("ERR_${reason.name}", "Attempt storage unavailable", null)
    }
}
