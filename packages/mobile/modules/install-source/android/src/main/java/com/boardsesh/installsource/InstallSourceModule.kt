package com.boardsesh.installsource

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class InstallSourceModule : Module() {
    override fun definition() = ModuleDefinition {
        Name("InstallSource")

        AsyncFunction("getInstallSource") { ->
            appContext.reactContext?.let { context ->
                readInstallSource(context.packageManager, context.packageName)
            }
        }
    }
}
