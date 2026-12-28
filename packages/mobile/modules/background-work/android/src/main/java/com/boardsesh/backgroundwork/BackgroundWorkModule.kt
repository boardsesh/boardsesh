package com.boardsesh.backgroundwork

import android.content.Context
import com.facebook.react.bridge.ReactContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val EXPIRED_EVENT = "onExpired"

/**
 * Keeps the app running in the background for work the climber started, with Android 14's user-initiated data
 * transfer job (`PostingJobService`). The system shows our notification with the title, the line and a progress bar,
 * and lists the job in the task manager. Nothing below Android 14: every function then says no.
 *
 * The same API as on iOS. `begin` answers the job's number once `onStartJob` ran, and 0 when the system refused it
 * or did not start it within five seconds. `onExpired` carries the number, so JS can tell an old job from the current
 * one. The GPU is never asked for: Android has no such resource for a job.
 */
class BackgroundWorkModule : Module() {
    private val context: Context
        get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

    override fun definition() = ModuleDefinition {
        Name("BoardseshBackgroundWork")

        Events(EXPIRED_EVENT)

        OnCreate {
            WorkHub.attach(this@BackgroundWorkModule)
            appContext.reactContext?.applicationContext?.let(WorkHub::cancelLeftovers)
        }

        Function("isAvailable") { WorkHub.isAvailable(context) }

        Function("canUseGpu") { false }

        Function("isRunning") { WorkHub.isRunning }

        // From the climber's tap, with the app on screen: the system takes a user-initiated job only then. `channel`
        // names the kind of notification in the settings; `totalBytes` is below 0 while nobody knows it yet.
        AsyncFunction("begin") { title: String, subtitle: String, channel: String, totalBytes: Double, promise: Promise ->
            WorkHub.begin(context, title, subtitle, channel, totalBytes.toLong(), promise)
        }

        // `sentBytes` below 0 says nothing new about the bytes.
        Function("update") { fraction: Double, title: String?, subtitle: String?, totalBytes: Double, sentBytes: Double ->
            WorkHub.update(context, fraction, title, subtitle, totalBytes.toLong(), sentBytes.toLong())
        }

        // Android has no word for how it went. The argument is there for the API iOS has.
        Function("end") { _: Boolean -> WorkHub.end(context) }

        // A reload of the JS bundle: its work is over, and the next bundle begins again from a tap.
        OnDestroy {
            appContext.reactContext?.applicationContext?.let(WorkHub::end)
            WorkHub.detach(this@BackgroundWorkModule)
        }
    }

    internal fun reactContext(): ReactContext? = appContext.reactContext as? ReactContext

    internal fun tellExpired(id: Int) {
        sendEvent(EXPIRED_EVENT, mapOf("id" to id))
    }
}
