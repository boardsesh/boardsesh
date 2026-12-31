package com.boardsesh.backgroundwork

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobParameters
import android.app.job.JobService
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import androidx.annotation.RequiresApi

// Separate from the job and native upload below. All three can be running at once.
internal const val SCAN_NOTIFICATION_ID = 9456

internal fun openWork(context: Context, request: Int, tapUrl: String?): PendingIntent? {
    // This package only: the dev build and the store build answer the same scheme.
    val intent = if (tapUrl != null) {
        Intent(Intent.ACTION_VIEW, Uri.parse(tapUrl)).setPackage(context.packageName)
    } else {
        context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
    }
    return PendingIntent.getActivity(context, request, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
}

/**
 * The one notification for work in progress: the title and line the app gives, with how far it is. The transfer job
 * and the foreground service both need one, and both use this id, so it stays one when both run. The system removes it
 * when they end. Never a prompt for notifications: with them off the work still goes on and the task manager lists the
 * app, only the notification isn't shown.
 */
internal object WorkNotification {
    /** Apart from the board session's 4711 and expo-notifications' own. */
    const val ID = 9453
    /** A video on its way while the app is closed has one of its own: both jobs can run at the same time. */
    private const val UPLOAD_NOTIFICATION_ID = 9455
    private const val OPEN_REQUEST = 9453
    private const val ACTION_REQUEST = 9454

    /** Android's own accent since 12, as the board session's notification has it, and its green before that. */
    private const val ACCENT_BEFORE_12 = 0xFF3DA35D.toInt()

    /** `isShared`: the service shows it too, so it stays when the job ends. */
    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    fun show(job: RunningJob, notification: Notification, isShared: Boolean) {
        val policy = if (isShared) JobService.JOB_END_NOTIFICATION_POLICY_DETACH else JobService.JOB_END_NOTIFICATION_POLICY_REMOVE
        job.service.setNotification(job.params, ID, notification, policy)
    }

    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    fun showUpload(service: JobService, params: JobParameters, card: WorkCard, units: Int) {
        val notification = build(service, params.jobId, card, units)
        service.setNotification(params, UPLOAD_NOTIFICATION_ID, notification, JobService.JOB_END_NOTIFICATION_POLICY_REMOVE)
    }

    /** Replaces the service's notification. Android keeps it tied to the service by its id. */
    fun post(context: Context, notification: Notification) {
        context.getSystemService(NotificationManager::class.java)?.notify(ID, notification)
    }

    /** For one that was posted just as the last keeper ended. */
    fun cancel(context: Context) {
        context.getSystemService(NotificationManager::class.java)?.cancel(ID)
    }

    fun build(context: Context, shown: WorkLedger.Shown): Notification {
        return build(context, shown.id, shown.card, shown.units)
    }

    private fun build(context: Context, id: Int, card: WorkCard, units: Int): Notification {
        val builder = builder(context)
            // The board session's mark and accent (modules/live-activity), so both read as Boardsesh.
            .setSmallIcon(R.drawable.ic_background_work_notification)
            .setColor(accent(context))
            .setContentTitle(card.title)
            .setContentText(card.subtitle)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(Notification.CATEGORY_PROGRESS)
            // The line names how far it is, never a climb.
            .setVisibility(Notification.VISIBILITY_PUBLIC)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // Android 12 and later otherwise hold a service's notification back for up to ten seconds.
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        }
        // Null when the app has nothing to open with, which an installed app always has.
        openWork(context, OPEN_REQUEST, card.tapUrl)?.let(builder::setContentIntent)
        card.action?.let { builder.addAction(button(context, id, it)) }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA) {
            SegmentedProgress.apply(builder, units)
        } else {
            builder.setProgress(WorkProgress.TOTAL, units, false)
        }
        return builder.build()
    }

    private fun builder(context: Context): Notification.Builder =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(context, WorkChannels.PROGRESS_ID)
        } else {
            // No channels yet: the priority is what keeps it quiet.
            @Suppress("DEPRECATION")
            Notification.Builder(context).setPriority(Notification.PRIORITY_LOW)
        }

    private fun accent(context: Context): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) context.getColor(android.R.color.system_accent1_400) else ACCENT_BEFORE_12

    private fun button(context: Context, id: Int, action: WorkAction): Notification.Action {
        // The intent's action keeps Pause and Stop apart: extras alone don't make two pending intents.
        val intent = Intent(context, WorkActionReceiver::class.java)
            .setAction("${context.packageName}.backgroundwork.${action.kind.name}")
            .putExtra(WorkActionReceiver.EXTRA_ID, id)
            .putExtra(WorkActionReceiver.EXTRA_ACTION, action.kind.word)
        val tapped = PendingIntent.getBroadcast(context, ACTION_REQUEST, intent, FLAGS)
        // Android shows no icon beside a button since 7, but the builder takes one.
        val icon = Icon.createWithResource(context, R.drawable.ic_background_work_notification)
        return Notification.Action.Builder(icon, action.label, tapped).build()
    }

    private const val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
}
