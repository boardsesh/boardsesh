package com.boardsesh.backgroundwork

import android.content.Context
import com.facebook.react.bridge.ReactContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

private const val EXPIRING_EVENT = "onExpiring"
private const val EXPIRED_EVENT = "onExpired"
private const val ACTION_EVENT = "onAction"

/** The card as JavaScript sends it, always whole (`NativeCard` in `src/index.ts`). */
internal class CardRecord : Record {
    @Field val title: String = ""
    @Field val subtitle: String = ""
    @Field val tapUrl: String? = null
    /** "pause" or "stop". */
    @Field val action: String? = null
    @Field val actionLabel: String? = null
    /** What the settings call this kind of notification. Read by `begin` only. */
    @Field val channel: String? = null
    /** The bytes the work sends, below 0 while nobody knows. */
    @Field val totalBytes: Double = -1.0
    /** The bytes sent so far. Below 0 says nothing new about the bytes. */
    @Field val sentBytes: Double = -1.0

    fun card(): WorkCard {
        val kind = ActionKind.of(action)
        val label = actionLabel
        return WorkCard(title, subtitle, tapUrl, if (kind != null && label != null) WorkAction(kind, label) else null)
    }
}

/**
 * Keeps the app running in the background for work the climber started, with Android 14's user-initiated data
 * transfer job (`WorkJobService`). The system shows our notification with the title, the line and a progress bar,
 * and lists the job in the task manager. Nothing below Android 14: every function then says no.
 *
 * The same API as on iOS. `begin` answers the job's number once `onStartJob` ran, and 0 when the system refused it
 * or did not start it within five seconds. The events carry the number, so JS can tell an old job from the current
 * one. The GPU is never asked for: Android has no such resource for a job.
 */
class BackgroundWorkModule : Module() {
    private val context: Context
        get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

    override fun definition() = ModuleDefinition {
        Name("BoardseshBackgroundWork")

        Events(EXPIRING_EVENT, EXPIRED_EVENT, ACTION_EVENT)

        OnCreate {
            WorkHub.attach(this@BackgroundWorkModule)
            appContext.reactContext?.applicationContext?.let(WorkHub::cancelLeftovers)
        }

        Function("isAvailable") { WorkHub.isAvailable(context) }

        Function("canUseGpu") { false }

        Function("isRunning") { WorkHub.isRunning }

        // From the climber's tap, with the app on screen: the system takes a user-initiated job only then.
        AsyncFunction("begin") { request: CardRecord, promise: Promise ->
            WorkHub.begin(context, request.card(), request.channel, request.totalBytes.toLong(), promise)
        }

        Function("update") { fraction: Double, change: CardRecord ->
            WorkHub.update(context, fraction, change.card(), change.totalBytes.toLong(), change.sentBytes.toLong())
        }

        // Android has no word for how it went. The argument is there for the API iOS has.
        Function("end") { _: Boolean -> WorkHub.end(context) }

        // JavaScript has saved what it needed after `onExpiring`.
        Function("flushed") { id: Int -> WorkHub.flushed(context, id) }

        // For notices about work that ended, on every Android that has channels: they need no job.
        Function("ensureDoneChannel") { name: String -> WorkChannels.ensureDone(context, name) }

        // A reload of the JS bundle: its work is over, and the next bundle begins again from a tap.
        OnDestroy {
            appContext.reactContext?.applicationContext?.let(WorkHub::end)
            WorkHub.detach(this@BackgroundWorkModule)
        }
    }

    internal fun reactContext(): ReactContext? = appContext.reactContext as? ReactContext

    internal fun tellExpiring(id: Int, reason: StopReason) {
        sendEvent(EXPIRING_EVENT, mapOf("id" to id, "reason" to reason.word))
    }

    internal fun tellExpired(id: Int, reason: StopReason) {
        sendEvent(EXPIRED_EVENT, mapOf("id" to id, "reason" to reason.word))
    }

    internal fun tellAction(id: Int, kind: ActionKind) {
        sendEvent(ACTION_EVENT, mapOf("id" to id, "action" to kind.word))
    }
}
