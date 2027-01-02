package com.boardsesh.wifijoin

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.wifi.WifiNetworkSuggestion
import android.os.Build
import android.provider.Settings
import androidx.annotation.RequiresApi

/**
 * What a guest join settles to. `code` is the JS outcome (src/guest.ts). Android never says more than that it saved
 * the network: whether the phone got on it takes the location permission to read, so nothing here is confirmed.
 */
enum class GuestJoinOutcome(val code: String) {
    SAVED("joined"),
    ALREADY_SAVED("already-joined"),
    /** Android answers the same for a No as for some failed saves. */
    DECLINED("declined"),
    /** A name or password no network could have. */
    INVALID("invalid"),
    FAILED("failed"),
    UNSUPPORTED("unsupported"),
}

/** This phone came without the screen. */
class NoSystemScreenException : Exception()

/** What Android's add-network screen answered. `saveResults` has one code for each network it was given. */
fun guestJoinOutcomeOf(resultCode: Int, saveResults: List<Int>?): GuestJoinOutcome {
    if (resultCode != Activity.RESULT_OK) return GuestJoinOutcome.DECLINED
    return when (saveResults?.firstOrNull()) {
        // Some phones may save without saying how it went.
        null, Settings.ADD_WIFI_RESULT_SUCCESS -> GuestJoinOutcome.SAVED
        Settings.ADD_WIFI_RESULT_ALREADY_EXISTS -> GuestJoinOutcome.ALREADY_SAVED
        else -> GuestJoinOutcome.FAILED
    }
}

/**
 * The system's own "Save this network?" screen, over the app. Each time it opens it gets a request code of its own, so
 * an answer to an earlier one is never taken for the latest. Main thread only.
 */
class GuestNetworkScreens {
    private var opened = 0
    private var pending: Pair<Int, (GuestJoinOutcome) -> Unit>? = null

    /** `open` shows the screen for the request code it is given. Ends a request still waiting. */
    fun ask(onOutcome: (GuestJoinOutcome) -> Unit, open: (requestCode: Int) -> Unit) {
        cancel()
        val requestCode = FIRST_REQUEST_CODE + opened++ % REQUEST_CODES
        pending = requestCode to onOutcome
        try {
            open(requestCode)
        } catch (_: IllegalArgumentException) {
            settle(GuestJoinOutcome.INVALID)
        } catch (_: NoSystemScreenException) {
            settle(GuestJoinOutcome.UNSUPPORTED)
        } catch (_: ActivityNotFoundException) {
            settle(GuestJoinOutcome.UNSUPPORTED)
        } catch (_: Exception) {
            // Nothing of the app on screen to open it from, among others.
            settle(GuestJoinOutcome.FAILED)
        }
    }

    fun onResult(requestCode: Int, resultCode: Int, saveResults: () -> List<Int>?) {
        if (pending?.first != requestCode) return
        settle(guestJoinOutcomeOf(resultCode, runCatching(saveResults).getOrNull()))
    }

    fun cancel() = settle(GuestJoinOutcome.FAILED)

    private fun settle(outcome: GuestJoinOutcome) {
        val answer = pending?.second ?: return
        pending = null
        answer(outcome)
    }

    private companion object {
        const val FIRST_REQUEST_CODE = 47_310
        const val REQUEST_CODES = 64
    }
}

/**
 * Android 11+ (API 30). Needs no permission, and the network ends up with the climber's saved ones as if they had typed
 * it in. Throws IllegalArgumentException for a name or password that Android won't take, and
 * NoSystemScreenException on a phone without the screen.
 */
@RequiresApi(Build.VERSION_CODES.R)
fun addGuestNetworkIntent(ssid: String, passphrase: String?, packageManager: PackageManager): Intent {
    val network = WifiNetworkSuggestion.Builder()
        .setSsid(ssid)
        .apply { if (!passphrase.isNullOrEmpty()) setWpa2Passphrase(passphrase) }
        .build()
    // The password is in there. Any installed app may offer to handle this action, so it goes to one that came with the
    // phone, by package: which screen in it is the maker's business. With none, no screen at all.
    val screen = Intent(Settings.ACTION_WIFI_ADD_NETWORKS)
    val flags = PackageManager.MATCH_SYSTEM_ONLY or PackageManager.MATCH_DEFAULT_ONLY
    val handler = packageManager.queryIntentActivities(screen, flags).firstOrNull() ?: throw NoSystemScreenException()
    return screen
        .setPackage(handler.activityInfo.packageName)
        .putParcelableArrayListExtra(Settings.EXTRA_WIFI_NETWORK_LIST, arrayListOf(network))
}
