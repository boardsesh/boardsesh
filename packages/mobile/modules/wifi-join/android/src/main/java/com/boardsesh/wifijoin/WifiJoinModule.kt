package com.boardsesh.wifijoin

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class WifiJoinModule : Module() {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var controller: WifiJoinController<Network>? = null
    private val guestScreens = GuestNetworkScreens()

    override fun definition() = ModuleDefinition {
        Name("WifiJoin")

        // Resolves { joined } and never rejects, so no platform message reaches JS.
        AsyncFunction("join") { ssid: String, passphrase: String?, timeoutMs: Int, _hostIp: String, promise: Promise ->
            val joiner = controllerOrNull()
            if (joiner == null) {
                promise.resolve(mapOf("joined" to false, "error" to "unsupported"))
                return@AsyncFunction
            }
            val generation = joiner.join(ssid, passphrase) { outcome ->
                promise.resolve(
                    if (outcome == JoinOutcome.JOINED) mapOf("joined" to true)
                    else mapOf("joined" to false, "error" to outcome.code),
                )
            }
            mainHandler.postDelayed({ joiner.timeout(generation) }, timeoutMs.toLong())
        }

        AsyncFunction("release") {
            controller?.release()
        }

        Function("isJoined") {
            controller?.isJoined ?: false
        }

        Function("canJoinGuest") {
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
        }

        // A gym's guest Wi-Fi, which stays on the phone. Resolves { outcome, confirmed } and never rejects. The last
        // argument is iOS's: Android can't say whether the phone got on the network.
        AsyncFunction("joinGuest") { ssid: String, passphrase: String?, _confirmWithinMs: Int, promise: Promise ->
            mainHandler.post {
                val answer = { outcome: GuestJoinOutcome ->
                    promise.resolve(mapOf("outcome" to outcome.code, "confirmed" to false))
                }
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
                    answer(GuestJoinOutcome.UNSUPPORTED)
                } else if (controller?.isInUse == true) {
                    // Another network would take the phone off a hotspot in use, in the middle of an install.
                    answer(GuestJoinOutcome.FAILED)
                } else {
                    guestScreens.ask(answer) { requestCode ->
                        val activity = appContext.throwingActivity
                        val intent = addGuestNetworkIntent(ssid, passphrase, activity.packageManager)
                        activity.startActivityForResult(intent, requestCode)
                    }
                }
            }
            Unit
        }

        OnActivityResult { _, (requestCode, resultCode, intent) ->
            guestScreens.onResult(requestCode, resultCode) {
                intent?.getIntegerArrayListExtra(Settings.EXTRA_WIFI_NETWORK_RESULT_LIST)
            }
        }

        // A JS reload or app teardown must never leave the process bound.
        OnDestroy {
            mainHandler.post { guestScreens.cancel() }
            controller?.release()
        }
    }

    private fun controllerOrNull(): WifiJoinController<Network>? {
        // WifiNetworkSpecifier is Android 10+. Older phones join WLED-AP by hand.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null
        controller?.let { return it }
        val context = appContext.reactContext ?: return null
        val connectivity = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return null
        return WifiJoinController(AndroidWifiGateway(connectivity)).also { controller = it }
    }
}
