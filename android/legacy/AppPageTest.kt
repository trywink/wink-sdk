package dev.trywink

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppPageTest {
    @Test
    fun onlyPackagedRuntimePathsMayLoad() {
        val origin = AppPage.origin
        assertEquals("/index.html", AppPage.asset(AppPage.index))
        assertEquals("/android.js", AppPage.asset("$origin/android.js"))
        assertEquals("/wink-sealed.mjs", AppPage.asset("$origin/wink-sealed.mjs"))
        assertEquals("/transport/generated/pack-worker.mjs", AppPage.asset("$origin/transport/generated/pack-worker.mjs"))
        for (address in listOf(
            "$origin/index.html?other", "$origin/../other", "$origin/%2e%2e/android.js", "$origin/fonts/unknown.woff2",
            "$origin.example/index.html", "$origin@evil.example/index.html", "file:///android_asset/dev.trywink/android.js"
        )) assertNull(address, AppPage.asset(address))
    }

    @Test
    fun onlyCloudSubresourcesMayReachTheNetwork() {
        val cloud = "cloud.trywink.dev"
        assertTrue(AppPage.isCloudRequest("https://$cloud/v2/link/claim", false))
        assertFalse(AppPage.isCloudRequest("https://$cloud/", true))
        for (address in listOf(
            "http://$cloud", "https://$cloud.evil.example", "https://$cloud@evil.example", "https://user@$cloud",
            "https://$cloud:8443", "https://$cloud\\@evil.example", "data:text/html,hi", "content://$cloud", "file://$cloud"
        )) assertFalse(address, AppPage.isCloudRequest(address, false))
    }
}
