package dev.trywink

import android.content.pm.ApplicationInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test

class WinkStartupTest {
    private val debug = ApplicationInfo.FLAG_DEBUGGABLE or ApplicationInfo.FLAG_HAS_CODE

    @Test
    fun onlyDebugMainProcessCanInstall() {
        val startup = WinkStartup()
        startup.register(ApplicationInfo.FLAG_HAS_CODE, "app", "app") { fail("Release registered callbacks") }
        startup.register(debug, "app:service", "app") { fail("Service registered callbacks") }
        startup.register(debug, null, null) { fail("Unknown process registered callbacks") }
        startup.register(debug, "", "") { fail("Empty process registered callbacks") }
    }

    @Test
    fun providerAndManualStartRegisterOnce() {
        val startup = WinkStartup()
        var installs = 0
        repeat(2) { startup.register(debug, "app", "app") { installs++ } }
        assertEquals(1, installs)
    }
}
