package dev.trywink.client

import java.net.URI
import java.util.Locale
import javax.net.ssl.HttpsURLConnection
import org.bouncycastle.util.encoders.Hex

/** Canonical application-supplied origin. No server discovery, redirects, or TLS overrides. */
internal class RelayOrigin(input: String) {
    val value: String
    val port: Int
    private val authority: String

    init {
        val uri = URI(input)
        val host = requireNotNull(uri.host).lowercase(Locale.ROOT)
        require(uri.scheme == "https" && uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null)
        require(uri.rawPath == "" || uri.rawPath == "/")
        require(host.length <= 253 && host.contains('.') && host.substringAfterLast('.').any { it in 'a'..'z' })
        require(host.split('.').all { it.matches(Regex("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")) })
        require(host != "localhost" && !host.endsWith(".localhost"))
        port = if (uri.port == -1) 443 else uri.port
        require(port in 1..65535)
        require(uri.rawAuthority.lowercase(Locale.ROOT) == host + if (uri.port == -1) "" else ":" + port)
        authority = host + if (port == 443) "" else ":" + port
        value = "https://" + authority
    }

    fun key(channel: String): String {
        require(channel.matches(Regex("[0-9a-f]{32}")))
        val scope = "dev.trywink.https.v1\u0000" + value + "\u0000" + channel
        return Hex.toHexString(sha(scope.encodeToByteArray()).copyOf(16))
    }

    fun connection(raw: String): HttpsURLConnection {
        val uri = URI(raw)
        require(uri.scheme == "https" && uri.rawAuthority == authority && uri.rawUserInfo == null)
        require(uri.rawFragment == null && uri.rawPath.startsWith("/") && !uri.rawPath.startsWith("//"))
        require(uri.normalize() == uri)
        return (uri.toURL().openConnection() as HttpsURLConnection).apply {
            instanceFollowRedirects = false
            useCaches = false
        }
    }
}
