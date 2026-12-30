package dev.trywink.client

import org.junit.Test
import org.junit.Assert.*

class RelayOriginTest {
    @Test fun onlyExactOriginCanDispatch() {
        val relay = RelayOrigin("https://Test.Example:443/")
        assertEquals("https://test.example", relay.value)
        for (url in listOf("http://test.example/files", "https://sub.test.example/files",
            "https://test.example:444/files", "https://test.example/files#fragment", "https://u@test.example/upload",
            "https://test.example//other", "https://test.example/a/../b", "//test.example/upload")) {
            assertTrue(runCatching { relay.connection(url) }.isFailure)
        }
        // Opening an unconnected URLConnection does not dispatch a request.
        val request = relay.connection("https://test.example/upload?signed=1")
        assertEquals("signed=1", request.url.query)
    }

    @Test fun platformTlsWithoutRedirectsOrCaches() {
        val relay = RelayOrigin("https://test.example")
        val connection = relay.connection("https://test.example/envelopes")
        assertFalse(connection.instanceFollowRedirects)
        assertFalse(connection.useCaches)
        assertSame(javax.net.ssl.HttpsURLConnection.getDefaultHostnameVerifier(), connection.hostnameVerifier)
        assertSame(javax.net.ssl.HttpsURLConnection.getDefaultSSLSocketFactory(), connection.sslSocketFactory)
    }

    @Test fun invalidOriginsFailBeforeNetworkOrStorage() {
        for (origin in listOf("http://test.example", "https://127.0.0.1", "https://localhost",
            "https://[::1]", "https://x.localhost", "https://user@test.example", "https://test.example:0",
            "https://test.example:65536", "https://test.example/login", "https://test.example?",
            "https://test.example#", "https://test.example:", "https://test.example%2F")) {
            assertTrue(runCatching { RelayOrigin(origin) }.isFailure)
        }
    }

    @Test fun samePortDifferentHostCannotReopenBinding() {
        val channel = "1".repeat(32)
        val left = RelayOrigin("https://alpha.example")
        val key = left.key(channel)
        assertEquals(key, RelayOrigin("https://ALPHA.example:443/").key(channel))
        assertNotEquals(key, RelayOrigin("https://beta.example").key(channel))
        assertNotEquals(key, RelayOrigin("https://alpha.example:8443").key(channel))
        assertNotEquals(key, left.key("2".repeat(32)))
    }
}
