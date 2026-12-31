package dev.trywink

import android.app.Activity
import android.app.Application
import android.os.Bundle
import android.util.Log
import android.view.ViewGroup
import android.widget.FrameLayout

/** Starts automatically in the debug app's main process. Pausing drops the in-memory draft. */
object Wink {
    internal var pcm: WinkPcmSource? = null
        private set

    /** Opt in to voice notes on the main thread. Pass null to disconnect the host source. */
    @JvmStatic
    fun voiceSource(source: WinkPcmSource?) {
        check(android.os.Looper.myLooper() == android.os.Looper.getMainLooper())
        pcm = source
        changed()
    }

    internal var delivery: Delivery? = null
    internal fun channelChanged() = overlays.values.forEach { it.channelChanged() }
    internal lateinit var drawings: DrawingDrafts<android.graphics.Bitmap, android.graphics.Path>
        private set

    internal fun changed() {
        // Revocation can complete after the last Activity has paused.
        if (::drawings.isInitialized) delivery?.takeIf { it.state == Delivery.State.REVOKED }?.let {
            drawings.revoke(it.draftScope.channel)
        }
        overlays.values.forEach { it.deliveryChanged() }
    }
    internal var pairingTarget: PairingTarget? = null
    private val startup = WinkStartup()
    private val overlays = mutableMapOf<Activity, Overlay>()
    private var defaults = emptyMap<String, String>()
    private var currentScreen = emptyMap<String, String>()
    internal val metadata get() = defaults + currentScreen

    /** Replace the app-wide defaults on the main thread. The screen wins for matching keys. */
    @JvmStatic
    fun defaults(metadata: Map<String, String>) {
        defaults = metadata.toMap()
        overlays.values.forEach { it.screen(this.metadata) }
    }

    /** Existing calls from Application.onCreate are safe alongside automatic startup. */
    @JvmStatic
    fun start(application: Application) {
        val info = application.applicationInfo
        startup.register(info.flags, Application.getProcessName(), info.processName) {
            drawings = DrawingDrafts(
                java.io.File(application.noBackupFilesDir, "dev.trywink/drawings-v1"),
                { image, output -> check(image.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, output)) },
                { input -> checkNotNull(android.graphics.BitmapFactory.decodeStream(input)) }
            )
            application.registerActivityLifecycleCallbacks(Lifecycle())
        }
    }

    /** Replace the optional local screen context on the main thread. Pass an empty map to clear it. */
    @JvmStatic
    fun screen(metadata: Map<String, String>) {
        currentScreen = metadata.toMap()
        overlays.values.forEach { it.screen(this.metadata) }
    }

    private class Lifecycle : Application.ActivityLifecycleCallbacks {
        override fun onActivityResumed(activity: Activity) {
            if (activity in overlays || activity.isFinishing || activity.isDestroyed) return
            val content = activity.findViewById<ViewGroup>(android.R.id.content) as? FrameLayout ?: return
            try {
                val overlay = Overlay(activity, content)
                overlays[activity] = overlay
                var attached = false
                try {
                    content.addView(overlay, FrameLayout.LayoutParams(-1, -1))
                    attached = true
                } finally {
                    if (!attached) remove(activity)
                }
            } catch (_: RuntimeException) {
                Log.w("Wink", "Could not attach the native controls.")
            }
        }

        private fun remove(activity: Activity) {
            overlays.remove(activity)?.close()
        }

        override fun onActivityPaused(activity: Activity) = remove(activity)
        override fun onActivityDestroyed(activity: Activity) = remove(activity)
        override fun onActivityStarted(activity: Activity) = Unit
        override fun onActivityStopped(activity: Activity) = Unit
        override fun onActivityCreated(activity: Activity, state: Bundle?) = Unit
        override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) = Unit
    }
}
