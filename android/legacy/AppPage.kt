package dev.trywink

import android.content.res.AssetManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.IOException
import java.net.URI

// An HTTPS origin which cannot resolve on the network. Only these packaged assets can run in Wink's profile.
internal object AppPage {
    const val origin = "https://wink.invalid"
    const val index = "$origin/index.html"
    private const val cloud = "cloud.trywink.dev"
    private const val policy = "default-src 'none'; script-src 'self'; worker-src 'self'; font-src 'self'; " +
        "connect-src 'self' https://$cloud wss://$cloud; img-src data: blob:; media-src blob:; base-uri 'none'; " +
        "form-action 'none'; frame-ancestors 'none'"
    private const val workerPolicy = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'"
    private val types = mapOf(
        "/index.html" to "text/html",
        "/android.js" to "text/javascript",
        "/wink-sealed.mjs" to "text/javascript",
        "/transport/generated/pack-worker.mjs" to "text/javascript",
        "/transport/generated/wink_transfer.wasm" to "application/wasm",
        "/fonts/Inter-Regular.woff2" to "font/woff2",
        "/fonts/Inter-Medium.woff2" to "font/woff2",
        "/fonts/Inter-SemiBold.woff2" to "font/woff2",
        "/fonts/SpaceGrotesk-Bold.woff2" to "font/woff2"
    )

    fun isCloudRequest(address: String, mainFrame: Boolean): Boolean {
        if (mainFrame) return false
        val uri = runCatching { URI(address) }.getOrNull() ?: return false
        return uri.scheme == "https" && uri.rawAuthority == cloud
    }

    fun asset(address: String): String? = address.removePrefix(origin).takeIf { address.startsWith(origin) && it in types }

    fun intercept(assets: AssetManager, request: WebResourceRequest): WebResourceResponse? {
        val address = request.url.toString()
        if (isCloudRequest(address, request.isForMainFrame)) return null
        val file = asset(address) ?: return denied()
        if (request.method != "GET" || request.isForMainFrame != (address == index)) return denied()
        val headers = mapOf(
            "Content-Security-Policy" to if (file.endsWith("/pack-worker.mjs")) workerPolicy else policy,
            "Referrer-Policy" to "no-referrer",
            "X-Content-Type-Options" to "nosniff",
            "Cache-Control" to "no-store"
        )
        return try {
            WebResourceResponse(types.getValue(file), null, 200, "OK", headers, assets.open("dev.trywink$file"))
        } catch (_: IOException) {
            denied()
        }
    }

    private fun denied() = WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(byteArrayOf()))
}
