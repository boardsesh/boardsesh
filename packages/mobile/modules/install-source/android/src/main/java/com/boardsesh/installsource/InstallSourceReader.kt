package com.boardsesh.installsource

import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Build

// The metadata describes the latest install/update recorded by Android. It is
// informational only: installer identities and packageSource are not attested.
internal fun readInstallSource(packageManager: PackageManager, packageName: String): Map<String, Any?>? {
    return try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val installSource = packageManager.getInstallSourceInfo(packageName)
            val packageSource = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                when (installSource.packageSource) {
                    PackageInstaller.PACKAGE_SOURCE_STORE -> "store"
                    PackageInstaller.PACKAGE_SOURCE_LOCAL_FILE -> "local-file"
                    PackageInstaller.PACKAGE_SOURCE_DOWNLOADED_FILE -> "downloaded-file"
                    PackageInstaller.PACKAGE_SOURCE_UNSPECIFIED -> "unspecified"
                    else -> "other"
                }
            } else {
                null
            }

            mapOf(
                "installingPackageName" to installSource.installingPackageName,
                "initiatingPackageName" to installSource.initiatingPackageName,
                "packageSource" to packageSource,
            )
        } else {
            // On Android 10 and earlier only the installer of record exists.
            // A missing installer also occurs with adb/system installs, so it
            // must never be interpreted as proof of a sideloaded APK.
            @Suppress("DEPRECATION")
            val installingPackageName = packageManager.getInstallerPackageName(packageName)
            mapOf(
                "installingPackageName" to installingPackageName,
                "initiatingPackageName" to null,
                "packageSource" to null,
            )
        }
    } catch (_: Exception) {
        // No source label is preferable to failing the What's new screen.
        null
    }
}
