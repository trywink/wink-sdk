package dev.trywink

import android.content.pm.ApplicationInfo

// All calls run on the main thread. A provider and a manual Wink.start share this registration.
internal class WinkStartup {
    private var registered = false

    fun register(flags: Int, process: String?, mainProcess: String?, install: () -> Unit) {
        if (registered || flags and ApplicationInfo.FLAG_DEBUGGABLE == 0) return
        if (process.isNullOrEmpty() || process != mainProcess) return
        install()
        registered = true
    }
}
