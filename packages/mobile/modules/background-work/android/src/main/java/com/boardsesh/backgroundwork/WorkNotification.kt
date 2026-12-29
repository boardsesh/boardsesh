package com.boardsesh.backgroundwork

import android.app.Notification
import android.app.PendingIntent
import android.app.job.JobService
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import androidx.annotation.RequiresApi

/**
 * The job's notification: the title and line the app gives, with how far the run is. The system requires one for a
 * user-initiated job and removes it when the job ends. Never a prompt for notifications: with them off the system
 * still runs the job and lists it in the task manager, only the notification isn't shown.
 */
@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
internal object WorkNotification {
    /** Apart from the board session's 4711 and expo-notifications' own. */
    private const val NOTIFICATION_ID = 9453
    private const val OPEN_REQUEST = 9453
    private const val ACTION_REQUEST = 9454

    fun show(job: RunningJob, card: WorkCard, units: Int) {
        val notification = build(job.service, job.params.jobId, card, units)
        val policy = JobService.JOB_END_NOTIFICATION_POLICY_REMOVE
        job.service.setNotification(job.params, NOTIFICATION_ID, notification, policy)
    }

    private fun build(context: Context, id: Int, card: WorkCard, units: Int): Notification {
        val builder = Notification.Builder(context, WorkChannels.PROGRESS_ID)
            // The board session's mark and accent (modules/live-activity), so both read as Boardsesh.
            .setSmallIcon(R.drawable.ic_background_work_notification)
            .setColor(context.getColor(android.R.color.system_accent1_400))
            .setContentTitle(card.title)
            .setContentText(card.subtitle)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setCategory(Notification.CATEGORY_PROGRESS)
            // The line names how far it is, never a climb.
            .setVisibility(Notification.VISIBILITY_PUBLIC)
        // Null when the app has nothing to open with, which an installed app always has.
        open(context, card.tapUrl)?.let(builder::setContentIntent)
        card.action?.let { builder.addAction(button(context, id, it)) }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA) {
            builder.setStyle(progressStyle(units))
        } else {
            builder.setProgress(WorkProgress.TOTAL, units, false)
        }
        return builder.build()
    }

    /**
     * Android 16's own look for progress. Never asked to be promoted to the status bar or the lock screen's top: the
     * board session has that place.
     */
    @RequiresApi(Build.VERSION_CODES.BAKLAVA)
    private fun progressStyle(units: Int): Notification.ProgressStyle =
        Notification.ProgressStyle()
            // One segment as long as the whole: without any the style counts to 100.
            .setProgressSegments(listOf(Notification.ProgressStyle.Segment(WorkProgress.TOTAL)))
            .setProgress(units)

    private fun open(context: Context, tapUrl: String?): PendingIntent? {
        // This package only: the dev build and the store build answer the same scheme.
        val intent = if (tapUrl != null) {
            Intent(Intent.ACTION_VIEW, Uri.parse(tapUrl)).setPackage(context.packageName)
        } else {
            context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return null
        }
        return PendingIntent.getActivity(context, OPEN_REQUEST, intent, FLAGS)
    }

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
