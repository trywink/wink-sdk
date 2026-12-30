package dev.trywink

import android.content.pm.ApplicationInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test

class WinkStartupTest {
    private val debug = ApplicationInfo.FLAG_DEBUGGABLE or ApplicationInfo.FLAG_HAS_CODE
    private val main = "example.app:main"

    @Test
    fun startupWarningsNeverEchoWebViewText() {
        assertEquals("Wink did not start. Web Crypto could not generate a non-exportable Ed25519 key.", startupWarning("unsupported:ed25519"))
        assertEquals("Wink did not start. Web Crypto is unavailable.", startupWarning("unsupported:web-crypto"))
        assertEquals("Wink did not start. Web Locks are unavailable.", startupWarning("unsupported:web-locks"))
        assertEquals("Wink did not start. IndexedDB is unavailable.", startupWarning("unsupported:indexeddb"))
        for (message in listOf("unsupported", "unsupported:startup", "unsupported:ed25519\nprivate text", "unsupported:unknown")) {
            assertEquals("Wink did not start. WebView initialization failed.", startupWarning(message))
        }
    }

    @Test
    fun releaseAndAuxiliaryProcessesNeverReachWebView() {
        val startup = WinkStartup({ throw AssertionError("Unexpected WebView check") }, { fail("Unexpected warning") })
        startup.register(ApplicationInfo.FLAG_HAS_CODE, main, main) { fail("Release registered callbacks") }
        startup.register(debug, "example.app:service", main) { fail("Secondary process registered callbacks") }
        startup.register(debug, null, null) { fail("Unknown process registered callbacks") }
        startup.onActivityReady { fail("An ineligible process attached an overlay") }
    }

    @Test
    fun providerAndManualStartRegisterOnceAndDeferWebViewUntilAnActivityResumes() {
        val events = mutableListOf<String>()
        val startup = WinkStartup({ events.add("probe") }, { fail("Unexpected warning") })
        startup.register(debug, main, main) { events.add("register") }
        startup.register(debug, main, main) { fail("Duplicate registration") }
        events.add("host configured WebView")
        startup.onActivityReady { events.add("first") }
        startup.onActivityReady { events.add("second") }
        assertEquals(listOf("register", "host configured WebView", "probe", "first", "second"), events)
    }

    @Test
    fun unsupportedDisabledAndBrokenProvidersLeaveTheActivityAlone() {
        val checks = listOf<() -> Boolean>(
            { false },
            { throw IllegalStateException("WebView disabled") },
            { throw ExceptionInInitializerError("Broken WebView provider") }
        )
        for (check in checks) {
            var warnings = 0
            val startup = WinkStartup(check) { warnings++ }
            startup.register(debug, main, main) {}
            startup.onActivityReady { fail("Attached an unsupported WebView") }
            startup.register(debug, main, main) { fail("Registered twice") }
            startup.onActivityReady { fail("Retried a broken provider") }
            assertEquals(1, warnings)
        }
    }

    @Test
    fun aSuccessfulProbeDoesNotGuaranteeWebViewCreation() {
        for (failure in listOf(UnsupportedOperationException(), NoClassDefFoundError())) {
            var warnings = 0
            val startup = WinkStartup({ true }) { warnings++ }
            startup.register(debug, main, main) {}
            startup.onActivityReady { throw failure }
            startup.onActivityReady { fail("Retried a failed WebView constructor") }
            assertEquals(1, warnings)
        }
    }
}
