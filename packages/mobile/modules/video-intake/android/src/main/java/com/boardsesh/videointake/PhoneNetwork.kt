package com.boardsesh.videointake

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities

internal object PhoneNetwork {
    /** Only when the phone says so. The permission comes with expo-image and expo-updates. */
    fun isOffline(context: Context?): Boolean {
        val manager = context?.getSystemService(ConnectivityManager::class.java) ?: return false
        return try {
            val network = manager.activeNetwork ?: return true
            val abilities = manager.getNetworkCapabilities(network) ?: return true
            // Not "validated": a network that only blocks Android's own check still brings videos.
            !abilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) ||
                abilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_CAPTIVE_PORTAL)
        } catch (_: SecurityException) {
            false
        }
    }
}
