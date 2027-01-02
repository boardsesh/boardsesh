package com.boardsesh.companionpairing

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.bluetooth.BluetoothDevice
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.companion.AssociationInfo
import android.companion.AssociationRequest
import android.companion.BluetoothLeDeviceFilter
import android.companion.CompanionDeviceManager
import android.content.Context
import android.content.Intent
import android.content.IntentSender
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.os.Parcelable
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.util.regex.Pattern

private const val FIRST_REQUEST_CODE = 28_400
private const val REQUEST_CODES = 100

class PickDeviceOptions : Record {
    /** Java regex, searched for in the device's name. Empty: no name filter. */
    @Field val namePattern: String = ""

    /** Full 128-bit service UUIDs. A device matches by its name OR by any of these. */
    @Field val serviceUuids: List<String> = emptyList()

    /** How long to wait for Android to open its list. Not counted once the list is up. */
    @Field val timeoutMs: Int = 25_000
}

class CompanionPairingModule : Module() {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val session = CompanionPickSession()

    override fun definition() = ModuleDefinition {
        Name("BoardseshCompanionPairing")

        // Read from the installed app's merged manifest, so no build number
        // stands in for it. Null below Android 12, which has no such flag.
        Function("isScanNeverForLocation") { isScanNeverForLocation() }

        Function("isAvailable") { deviceManagerOrNull() != null }

        // Resolves { status, … } and never rejects, so no platform message reaches JS.
        AsyncFunction("pickDevice") { options: PickDeviceOptions, promise: Promise ->
            mainHandler.post { pickDevice(options, promise) }
            Unit
        }

        // On the same queue as pickDevice, so a cancel never overtakes the pick it is for.
        AsyncFunction("cancelPick") {
            mainHandler.post { cancelPick() }
            Unit
        }

        AsyncFunction("forgetPicksExcept") { deviceIds: List<String> -> forgetPicksExcept(deviceIds) }

        // Android 12 opens the list whenever it first hears a match, which can be
        // after the climber went to another app. An open list is left alone.
        OnActivityEntersBackground {
            session.settleBeforeChooser(latestPick, PickOutcome.Cancelled)
        }

        OnActivityResult { _, (requestCode, resultCode, data) ->
            val pick = pickOfRequestCode(requestCode) ?: return@OnActivityResult
            val picked = if (resultCode == Activity.RESULT_OK) data?.let(::pickedDevice) else null
            val outcome = when {
                picked != null -> picked
                // Android said yes but named no device: there is nothing to connect to.
                resultCode == Activity.RESULT_OK -> PickOutcome.Failed
                else -> CompanionPickSession.outcomeForResult(resultCode)
            }
            session.settleChooser(pick, outcome)
        }

        OnDestroy {
            session.cancel()
        }
    }

    private var latestPick = 0

    private fun requestCodeOf(pick: Int) = FIRST_REQUEST_CODE + pick % REQUEST_CODES

    /** The latest pick, when this code is its own; a late answer to an older chooser is nobody's. */
    private fun pickOfRequestCode(requestCode: Int) = latestPick.takeIf { it > 0 && requestCodeOf(it) == requestCode }

    private fun isScanNeverForLocation(): Boolean? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return null
        val context = appContext.reactContext ?: return null
        return runCatching {
            val info = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS)
            val index = info.requestedPermissions?.indexOf(Manifest.permission.BLUETOOTH_SCAN) ?: -1
            val flags = info.requestedPermissionsFlags?.getOrNull(index) ?: return null
            flags and PackageInfo.REQUESTED_PERMISSION_NEVER_FOR_LOCATION != 0
        }.getOrNull()
    }

    private fun deviceManagerOrNull(): CompanionDeviceManager? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
        val context = appContext.reactContext ?: return null
        if (!context.packageManager.hasSystemFeature(PackageManager.FEATURE_COMPANION_DEVICE_SETUP)) return null
        return context.getSystemService(Context.COMPANION_DEVICE_SERVICE) as? CompanionDeviceManager
    }

    private fun pickDevice(options: PickDeviceOptions, promise: Promise) {
        val manager = deviceManagerOrNull()
        if (manager == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            promise.resolve(mapOf("status" to PickOutcome.Failed.code))
            return
        }
        val pick = session.begin { outcome -> promise.resolve(toResult(outcome)) }
        latestPick = pick

        val callback = object : CompanionDeviceManager.Callback() {
            // Called on Android 12 when the first match is heard, and through
            // onAssociationPending's default on 13+, where the list opens empty.
            @Deprecated("Android 13 renamed it; its default still calls this one")
            override fun onDeviceFound(chooser: IntentSender) = launchChooser(pick, chooser)

            override fun onAssociationCreated(association: AssociationInfo) {
                session.settleBeforeChooser(pick, pickedDevice(association) ?: PickOutcome.Failed)
            }

            override fun onFailure(error: CharSequence?) {
                session.settleBeforeChooser(pick, PickOutcome.Failed)
            }
        }
        try {
            manager.associate(buildRequest(options), callback, mainHandler)
        } catch (_: RuntimeException) {
            session.settleBeforeChooser(pick, PickOutcome.Failed)
            return
        }
        // Android 12 says nothing at all when it hears no match.
        mainHandler.postDelayed(
            { session.settleBeforeChooser(pick, PickOutcome.NoneFound) },
            options.timeoutMs.toLong(),
        )
    }

    @SuppressLint("NewApi") // Callers checked for Android 8, where the picker starts.
    private fun buildRequest(options: PickDeviceOptions): AssociationRequest {
        val builder = AssociationRequest.Builder().setSingleDevice(false)
        if (options.namePattern.isNotEmpty()) {
            builder.addDeviceFilter(
                BluetoothLeDeviceFilter.Builder().setNamePattern(Pattern.compile(options.namePattern)).build(),
            )
        }
        for (serviceUuid in options.serviceUuids) {
            val scanFilter = ScanFilter.Builder().setServiceUuid(ParcelUuid.fromString(serviceUuid)).build()
            builder.addDeviceFilter(BluetoothLeDeviceFilter.Builder().setScanFilter(scanFilter).build())
        }
        return builder.build()
    }

    /** Android keeps looking on its own, but a chooser it hands over after this is never opened. */
    private fun cancelPick() {
        if (session.cancel()) {
            runCatching { appContext.currentActivity?.finishActivity(requestCodeOf(latestPick)) }
        }
    }

    /**
     * Every pick leaves the box listed as a companion device. Nothing here needs
     * that once the address is known, and dropping it touches neither a bond nor
     * an open connection.
     */
    @Suppress("DEPRECATION") // The address-based pair works on every version the picker does.
    private fun forgetPicksExcept(deviceIds: List<String>) {
        val manager = deviceManagerOrNull() ?: return
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val associated = runCatching { manager.associations }.getOrNull() ?: return
        for (address in CompanionPickSession.staleAssociations(associated, deviceIds)) {
            runCatching { manager.disassociate(address) }
        }
    }

    private fun launchChooser(pick: Int, chooser: IntentSender) {
        if (!session.openChooser(pick)) return
        try {
            appContext.throwingActivity.startIntentSenderForResult(chooser, requestCodeOf(pick), null, 0, 0, 0)
        } catch (_: Exception) {
            session.settleChooser(pick, PickOutcome.Failed)
        }
    }

    private fun toResult(outcome: PickOutcome): Map<String, Any?> = when (outcome) {
        is PickOutcome.Picked -> mapOf(
            "status" to outcome.code,
            "deviceId" to outcome.deviceId,
            "name" to outcome.name,
            "rssi" to outcome.rssi,
        )
        else -> mapOf("status" to outcome.code)
    }

    private fun pickedDevice(data: Intent): PickOutcome.Picked? {
        // Every version fills this one for a Bluetooth LE pick.
        @Suppress("DEPRECATION")
        val device = data.getParcelableExtra<Parcelable>(CompanionDeviceManager.EXTRA_DEVICE)
        pickedDevice(device)?.let { return it }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return null
        val association =
            data.getParcelableExtra(CompanionDeviceManager.EXTRA_ASSOCIATION, AssociationInfo::class.java)
        return association?.let(::pickedDevice)
    }

    private fun pickedDevice(association: AssociationInfo): PickOutcome.Picked? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return null
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            pickedDevice(association.associatedDevice?.bleDevice)?.let { return it }
        }
        val address = association.deviceMacAddress?.toString() ?: return null
        return PickOutcome.Picked(address.uppercase(), association.displayName?.toString(), null)
    }

    private fun pickedDevice(device: Parcelable?): PickOutcome.Picked? = when (device) {
        // The name the box is advertising now, before the one Android cached for its address.
        is ScanResult -> PickOutcome.Picked(
            device.device.address.uppercase(),
            device.scanRecord?.deviceName ?: nameOf(device.device),
            device.rssi,
        )
        is BluetoothDevice -> PickOutcome.Picked(device.address.uppercase(), nameOf(device), null)
        else -> null
    }

    @SuppressLint("MissingPermission") // Without BLUETOOTH_CONNECT it throws, and the pick goes on nameless.
    private fun nameOf(device: BluetoothDevice): String? = runCatching { device.name }.getOrNull()
}
