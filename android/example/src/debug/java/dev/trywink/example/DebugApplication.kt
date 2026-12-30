package dev.trywink.example

import android.app.Application
import dev.trywink.Wink

class DebugApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // Optional context for this sample. The library starts itself.
        Wink.screen(mapOf("screen" to "Counter"))
    }
}
