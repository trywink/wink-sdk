package dev.trywink

import com.google.gson.JsonParser
import com.sun.net.httpserver.HttpServer
import java.io.IOException
import java.net.InetSocketAddress
import java.nio.ByteBuffer
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.junit.Assert.*
import org.junit.Test

class LinkRelayTest {
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
    private val paths = CopyOnWriteArrayList<String>()
    private fun fixture(run: (LinkRelay) -> Unit, response: (String, String) -> Pair<Int, String>) {
        server.createContext("/v2/link/") { exchange ->
            val path = exchange.requestURI.path.substringAfterLast('/')
            paths.add(path)
            val (status, json) = response(path, exchange.requestBody.bufferedReader().use { it.readText() })
            val data = json.encodeToByteArray()
            exchange.sendResponseHeaders(status, data.size.toLong())
            exchange.responseBody.use { it.write(data) }
        }
        server.start()
        try {
            LinkRelay(server.address.port).use { run(it) }
        } finally { server.stop(0) }
    }

    @Test fun loopbackRequiresConfirmationBeforeResult() {
        val host = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp384r1")) }.generateKeyPair()
        val key = host.public.encoded.takeLast(97).toByteArray()
        val nonce = ByteArray(32) { it.toByte() }
        val origin = "http://127.0.0.1:" + server.address.port
        val name = "Android"
        val code = "000123"
        val reference = "WINK1-" + "A".repeat(77)
        fun digest(label: String, data: ByteArray) = MessageDigest.getInstance("SHA-256")
            .digest((label + "\u0000").encodeToByteArray() + data)
        fun encode(bytes: ByteArray) = Base64.getEncoder().encodeToString(bytes)
        val commitment = encode(digest("Wink Link v3 commit", key + nonce))
        lateinit var device: ByteArray
        lateinit var box: String
        lateinit var shown: String
        fixture({ relay ->
            val number = relay.start(code, name)
            assertEquals(shown, number)
            assertEquals(listOf("claim", "nonce", "peer", "peer"), paths)
            assertEquals(reference, relay.confirm())
            assertEquals("result", paths.last())
            assertThrows(IllegalStateException::class.java) { relay.confirm() }
        }) { path, json ->
            val fields = JsonParser.parseString(json).asJsonObject
            when (path) {
                "claim" -> {
                    device = Base64.getDecoder().decode(fields["publicKey"].asString)
                    200 to """{"ticket":"lab","commitment":"$commitment"}"""
                }
                "nonce" -> {
                    val deviceNonce = Base64.getDecoder().decode(fields["nonce"].asString)
                    val input = ByteBuffer.allocate(1024)
                    for (piece in listOf(origin.toByteArray(), code.toByteArray(), name.toByteArray(), key, nonce, device, deviceNonce)) {
                        input.putShort(piece.size.toShort()).put(piece)
                    }
                    val transcript = digest("Wink Link v3", input.array().copyOf(input.position()))
                    val number = java.math.BigInteger(1, digest("Wink Link v3 number", transcript).copyOf(6)).toLong() % 100000000
                    shown = number.toString().padStart(8, '0').chunked(2).joinToString(" ")
                    val peer = java.security.KeyFactory.getInstance("EC").generatePublic(java.security.spec.X509EncodedKeySpec(
                        host.public.encoded.dropLast(97).toByteArray() + device))
                    val secret = KeyAgreement.getInstance("ECDH").run { init(host.private); doPhase(peer, true); generateSecret() }
                    fun mac(salt: ByteArray, data: ByteArray) = Mac.getInstance("HmacSHA256").run {
                        init(SecretKeySpec(salt, "HmacSHA256"))
                        doFinal(data)
                    }
                    val wrap = mac(mac(transcript, secret), "Wink Link v3 box\u0001".toByteArray())
                    box = Cipher.getInstance("AES/GCM/NoPadding").run {
                        init(Cipher.ENCRYPT_MODE, SecretKeySpec(wrap, "AES"), GCMParameterSpec(128, ByteArray(12)))
                        encode(iv + doFinal(reference.toByteArray()))
                    }
                    200 to "{}"
                }
                "peer" -> if (paths.size == 3) 202 to """{"pending":true}"""
                    else 200 to """{"publicKey":"${encode(key)}","nonce":"${encode(nonce)}"}"""
                "result" -> 200 to """{"box":"$box"}"""
                else -> 400 to "{}"
            }
        }
    }

    @Test fun refusesRedirectAndNeverRetriesClaim() {
        fixture({ relay ->
            assertThrows(IOException::class.java) { relay.start("123456", "Android") }
            assertEquals(listOf("claim"), paths)
        }) { _, _ -> 307 to "{}" }
    }

    @Test fun noNonceBeforeCommitment() {
        fixture({ relay ->
            assertThrows(IllegalArgumentException::class.java) { relay.start("123456", "Android") }
            assertEquals(listOf("claim", "cancel"), paths)
        }) { _, _ -> 200 to """{"ticket":"lab","commitment":"AQ=="}""" }
    }
}
