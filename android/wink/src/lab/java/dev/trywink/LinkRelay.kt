package dev.trywink

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.google.gson.Strictness
import com.google.gson.stream.JsonReader
import com.google.gson.stream.JsonToken
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.StringReader
import java.net.HttpURLConnection
import java.net.Proxy
import java.net.URL
import java.util.Base64
import java.util.concurrent.TimeUnit

/** Local laboratory relay. Never dispatches a request on construction or while awaiting user confirmation. */
internal class LinkRelay(
    port: Int,
    private val device: LinkAgreement = LinkAgreement.generate(),
    private val now: () -> Long = { TimeUnit.NANOSECONDS.toMillis(System.nanoTime()) }
) : PairingExchange {
    private val origin = "http://127.0.0.1:" + port.also { require(it in 1..65535) }
    private var ticket: String? = null
    private var comparison: LinkAgreement.Comparison? = null
    private var deadline: Long? = null
    @Volatile private var stopping = false
    @Volatile private var closed = false
    @Volatile private var connection: HttpURLConnection? = null

    /** Run on a dedicated worker. A lost claim response is never replayed. */
    override fun start(code: String, name: String): String {
        check(deadline == null && !closed)
        require(code.matches(Regex("[0-9]{6}")))
        require(name.isNotBlank() && name.length <= 64 && !Regex("[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}\\p{Cs}]").containsMatchIn(name))
        deadline = now() + 180_000
        try {
            val answer = post("claim", JsonObject().apply {
                addProperty("version", 3)
                addProperty("code", code)
                addProperty("name", name)
                addProperty("publicKey", Base64.getEncoder().encodeToString(device.publicKey))
            })
            ticket = answer.string("ticket").also { require(it.encodeToByteArray().size in 1..2048) }
            val commitment = answer.bytes("commitment", 32)
            post("nonce", message().apply { addProperty("nonce", Base64.getEncoder().encodeToString(device.nonce)) })
            val peer = post("peer", message())
            val verified = device.reveal(origin, code, name, commitment, peer.bytes("publicKey", 97), peer.bytes("nonce", 32))
            synchronized(this) {
                if (closed) {
                    verified.close()
                    throw IOException()
                }
                comparison = verified
            }
            return verified.shown
        } catch (failure: Exception) {
            cancel()
            throw failure
        }
    }

    /** The caller must receive an explicit match from the person comparing both devices. */
    override fun confirm(): String {
        val verified = checkNotNull(comparison)
        try {
            val box = post("result", message()).bytes("box", 111)
            return verified.openAfterConfirmation(box)
        } finally { close() }
    }

    /** May be called from the UI. The worker stops polling and sends at most one cancellation. */
    override fun stopPolling() { stopping = true }

    override fun cancel() {
        try {
            if (ticket != null && !closed) post("cancel", message())
        } catch (_: Exception) {
            // The one-use ticket also expires at the relay.
        } finally { close() }
    }

    @Synchronized
    override fun close() {
        closed = true
        comparison?.close()
        comparison = null
        ticket = null
        connection?.disconnect()
    }

    private fun message() = JsonObject().apply { addProperty("ticket", checkNotNull(ticket)) }
    private fun JsonObject.string(key: String) = getAsJsonPrimitive(key).also { require(it.isString) }.asString
    private fun JsonObject.bytes(key: String, size: Int): ByteArray {
        val raw = string(key)
        return Base64.getDecoder().decode(raw).also {
            require(it.size == size && Base64.getEncoder().encodeToString(it) == raw)
        }
    }

    private fun remaining(cancelling: Boolean): Int {
        if (stopping && !cancelling) throw IOException()
        val left = checkNotNull(deadline) - now()
        if (closed || left <= 0 || Thread.currentThread().isInterrupted) throw IOException()
        return minOf(left, 15_000).toInt()
    }

    private fun post(path: String, message: JsonObject): JsonObject {
        val body = message.toString().encodeToByteArray()
        while (true) {
            val request = URL(origin + "/v2/link/" + path).openConnection(Proxy.NO_PROXY) as HttpURLConnection
            connection = request
            try {
                request.connectTimeout = remaining(path == "cancel")
                request.readTimeout = remaining(path == "cancel")
                request.instanceFollowRedirects = false
                request.useCaches = false
                request.doOutput = true
                request.requestMethod = "POST"
                request.setRequestProperty("Content-Type", "application/json")
                request.setFixedLengthStreamingMode(body.size)
                request.outputStream.use { it.write(body) }
                val status = request.responseCode
                if (status != 200 && !(status == 202 && (path == "peer" || path == "result"))) throw IOException()
                val output = ByteArrayOutputStream()
                request.inputStream.use { stream ->
                    val chunk = ByteArray(1024)
                    while (true) {
                        remaining(path == "cancel")
                        val size = stream.read(chunk)
                        if (size < 0) break
                        require(output.size() + size <= 4096)
                        output.write(chunk, 0, size)
                    }
                }
                remaining(path == "cancel")
                val input = JsonReader(StringReader(output.toByteArray().decodeToString(throwOnInvalidSequence = true)))
                input.strictness = Strictness.STRICT
                val result = JsonParser.parseReader(input).asJsonObject
                require(input.peek() == JsonToken.END_DOCUMENT)
                if (status == 200) return result
                require(result.getAsJsonPrimitive("pending").let { it.isBoolean && it.asBoolean })
            } finally {
                request.disconnect()
                connection = null
            }
            Thread.sleep(minOf(remaining(path == "cancel"), 1000).toLong())
        }
    }
}
