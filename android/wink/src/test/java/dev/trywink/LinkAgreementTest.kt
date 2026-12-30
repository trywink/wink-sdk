package dev.trywink

import com.google.gson.JsonParser
import java.io.File
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPrivateKeySpec
import java.util.Base64
import javax.crypto.AEADBadTagException
import org.junit.Assert.*
import org.junit.Test

class LinkAgreementTest {
    @Test fun allLinkVectors() {
        val vectors = JsonParser.parseString(File("../../docs/vectors/link-3.json").readText()).asJsonObject
        val params = AlgorithmParameters.getInstance("EC").run {
            init(ECGenParameterSpec("secp384r1"))
            getParameterSpec(ECParameterSpec::class.java)
        }
        val links = vectors.getAsJsonArray("links")
        assertEquals(6, links.size())
        for (link in links) {
            val row = link.asJsonObject
            fun field(key: String) = row[key].asString
            fun bytes(key: String, side: String? = null) = Base64.getDecoder().decode(
                if (side == null) field(key) else row.getAsJsonObject(side)[key].asString)
            val key = KeyFactory.getInstance("EC").generatePrivate(
                ECPrivateKeySpec(BigInteger(1, bytes("privateKey", "device")), params))
            fun device() = LinkAgreement(key, params, bytes("publicKey", "device"), bytes("nonce", "device"))
            fun reveal(client: LinkAgreement, commitment: ByteArray = bytes("commitment")) =
                client.reveal(field("origin"), field("code"), field("name"), commitment,
                    bytes("publicKey", "host"), bytes("nonce", "host"))
            val client = device()
            val comparison = reveal(client)
            assertEquals(field("shown"), comparison.shown)
            assertEquals(field("reference"), comparison.openAfterConfirmation(bytes("box")))
            assertThrows(IllegalStateException::class.java) { comparison.openAfterConfirmation(bytes("box")) }
            assertThrows(IllegalStateException::class.java) { reveal(client) }
            assertThrows(IllegalArgumentException::class.java) { reveal(device(), ByteArray(32)) }
            val damaged = bytes("box")
            damaged[90] = (damaged[90].toInt() xor 1).toByte()
            assertThrows(AEADBadTagException::class.java) { reveal(device()).openAfterConfirmation(damaged) }
        }
    }

    @Test fun freshKeysForEveryAttempt() {
        val a = LinkAgreement.generate()
        val b = LinkAgreement.generate()
        assertEquals(97, a.publicKey.size)
        assertEquals(32, a.nonce.size)
        assertFalse(a.publicKey.contentEquals(b.publicKey))
        assertFalse(a.nonce.contentEquals(b.nonce))
    }
}
