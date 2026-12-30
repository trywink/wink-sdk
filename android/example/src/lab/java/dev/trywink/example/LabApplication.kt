package dev.trywink.example

import android.app.Application
import dev.trywink.Wink
import dev.trywink.lab.LoopbackSession

class LabApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        Wink.screen(mapOf("screen" to "Counter"))
        val port = BuildConfig.WINK_LOOPBACK_PORT
        if (port > 0) LoopbackSession.prepare(this, port)
    }
}
