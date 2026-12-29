package com.boardsesh.backgroundwork

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Hears a tap on the notification's button and hands it to JavaScript. It never ends the job itself: only JavaScript
 * knows whether the work can be paused and what is kept. Not exported, and only ever sent to by its class name
 * (`WorkNotification`). Declared in the manifest by `plugins/with-background-work.js`.
 */
class WorkActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val kind = ActionKind.of(intent.getStringExtra(EXTRA_ACTION)) ?: return
        WorkHub.onAction(intent.getIntExtra(EXTRA_ID, 0), kind)
    }

    companion object {
        const val EXTRA_ID = "id"
        const val EXTRA_ACTION = "action"
    }
}
