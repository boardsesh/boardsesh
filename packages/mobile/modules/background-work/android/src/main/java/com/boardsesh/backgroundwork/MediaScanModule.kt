package com.boardsesh.backgroundwork

import android.app.Notification
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import androidx.annotation.RequiresApi
import com.facebook.react.bridge.ReactContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val EXPIRED = "onScanExpired"
private const val RUN = "scan"
private const val START_MS = 5000L
private const val LIMIT_MS = 6 * 60 * 60 * 1000L

/** Local analysis has no network requirement. It must not borrow or start an upload job. */
class MediaScanModule : Module() {
    private val main = Handler(Looper.getMainLooper())

    private fun canRun(context: Context): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && WorkHub.isLocalAvailable(context)

    override fun definition() = ModuleDefinition {
        Name("BoardseshMediaScan")
        Events(EXPIRED)
        Function("isAvailable") { appContext.reactContext?.let(::canRun) == true }

        AsyncFunction("begin") { id: Int, title: String, line: String, channel: String?, tapUrl: String?, promise: Promise ->
            main.post {
                val context = appContext.reactContext as? ReactContext
                if (context == null || !canRun(context) || active != null) {
                    promise.resolve(false)
                    return@post
                }
                val request = Request(this@MediaScanModule, context, id, promise)
                active = request
                try {
                    WorkChannels.ensureProgress(context, channel)
                    request.notification = notification(context, title, line, 0, tapUrl)
                    // The tap comes from a visible activity. If it has already left, the system may refuse.
                    val service = context.startService(Intent(context, MediaScanService::class.java).putExtra(RUN, id))
                    if (service == null) request.finish()
                    else main.postDelayed({ if (request.pending != null) request.finish() }, START_MS)
                } catch (_: RuntimeException) {
                    request.finish()
                }
            }
            Unit
        }

        Function("update") { id: Int, title: String, line: String, fraction: Double, tapUrl: String? ->
            main.post {
                val request = current(id) ?: return@post
                val service = request.service ?: return@post
                request.progress.advance(fraction)
                try {
                    val manager = service.getSystemService(NotificationManager::class.java)
                    manager?.notify(SCAN_NOTIFICATION_ID, notification(service, title, line, request.progress.completed, tapUrl))
                } catch (_: RuntimeException) {
                    request.finish(expired = true)
                }
            }
            Unit
        }

        Function("end") { id: Int ->
            main.post { current(id)?.finish() }
            Unit
        }
        OnDestroy {
            main.post { active?.takeIf { it.module === this@MediaScanModule }?.finish() }
            Unit
        }
    }

    private fun current(id: Int) = active?.takeIf { it.module === this && id == it.id }

    private fun notification(context: Context, title: String, line: String, units: Int, tapUrl: String?): Notification {
        val builder = Notification.Builder(context, WorkChannels.PROGRESS_ID)
            .setSmallIcon(R.drawable.ic_background_work_notification)
            .setContentTitle(title)
            .setContentText(line)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(Notification.CATEGORY_PROGRESS)
            .setProgress(WorkProgress.TOTAL, units, false)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        }
        openWork(context, SCAN_NOTIFICATION_ID, tapUrl)?.let(builder::setContentIntent)
        return builder.build()
    }

    internal fun expired(id: Int) = sendEvent(EXPIRED, mapOf("id" to id))
}

// Main thread only. A stale service delivery after cancellation cannot start any work by itself.
private var active: Request? = null

private class Request(val module: MediaScanModule, val context: ReactContext, val id: Int, var pending: Promise?) {
    lateinit var notification: Notification
    val progress = WorkProgress()
    var service: MediaScanService? = null
    var wake: PowerManager.WakeLock? = null
    var timers: JsTimers.Held? = null

    fun finish(expired: Boolean = false) {
        if (active !== this) return
        active = null
        val started = pending == null
        pending?.resolve(false)
        pending = null
        service?.stopForeground(Service.STOP_FOREGROUND_REMOVE)
        service?.stopSelf()
        wake?.let { if (it.isHeld) it.release() }
        timers?.let(JsTimers::release)
        if (expired && started) module.expired(id)
    }
}

@RequiresApi(Build.VERSION_CODES.Q)
class MediaScanService : Service() {
    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val request = active
        if (request == null || request.id != intent?.getIntExtra(RUN, -1) || request.pending == null) {
            if (request?.service !== this) stopSelf(startId)
            return START_NOT_STICKY
        }
        request.service = this
        try {
            val type = if (Build.VERSION.SDK_INT >= 35) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING
                else ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            startForeground(SCAN_NOTIFICATION_ID, request.notification, type)
            val power = requireNotNull(getSystemService(PowerManager::class.java))
            request.wake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Boardsesh:VideoScan")
            request.wake?.acquire(LIMIT_MS)
            request.timers = requireNotNull(JsTimers.hold(request.context, "BoardseshScanTimers"))
            request.pending?.resolve(true)
            request.pending = null
            timeout.postDelayed({ request.finish(expired = true) }, LIMIT_MS)
        } catch (_: RuntimeException) {
            request.finish()
        }
        return START_NOT_STICKY
    }

    private val timeout = Handler(Looper.getMainLooper())

    override fun onTimeout(startId: Int, fgsType: Int) {
        active?.takeIf { it.service === this }?.finish(expired = true)
        stopSelf(startId)
    }

    override fun onDestroy() {
        timeout.removeCallbacksAndMessages(null)
        active?.takeIf { it.service === this }?.finish(expired = true)
        super.onDestroy()
    }
}
