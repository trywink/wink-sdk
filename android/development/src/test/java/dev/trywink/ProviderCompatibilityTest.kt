package dev.trywink

import com.google.gson.JsonParser
import java.io.File
import java.security.MessageDigest
import org.bouncycastle.crypto.params.ParametersWithContext
import org.bouncycastle.math.ec.rfc8032.Ed25519
import org.bouncycastle.pqc.crypto.mldsa.MLDSAParameters
import org.bouncycastle.pqc.crypto.mldsa.MLDSAPublicKeyParameters
import org.bouncycastle.pqc.crypto.mldsa.MLDSASigner
import org.bouncycastle.pqc.crypto.xwing.XWingPrivateKeyParameters
import org.bouncycastle.pqc.crypto.xwing.XWingKEMExtractor
import org.bouncycastle.pqc.crypto.mldsa.MLDSAPrivateKeyParameters
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.bouncycastle.crypto.digests.SHA256Digest
import org.bouncycastle.crypto.generators.HKDFBytesGenerator
import org.bouncycastle.crypto.params.HKDFParameters
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import org.junit.Assert.*
import org.junit.Test

/** Only checks the provider against the existing SDK fixtures. Never registers it globally. */
class ProviderCompatibilityTest {
    private fun vectors(name: String) = JsonParser.parseString(File("../../docs/vectors/sealed-1/$name.json").readText()).asJsonObject
    private fun key(name: String) = vectors("keys").getAsJsonArray("vectors").first { it.asJsonObject["name"].asString == name }.asJsonObject
    private fun String.bytes() = chunked(2).map { it.toInt(16).toByte() }.toByteArray()

    @Test fun compositeSignatures() {
        val context = "COMPSIG-MLDSA65-Ed25519-SHA512".encodeToByteArray()
        for (element in vectors("primitives").getAsJsonArray("signatures")) {
            val row = element.asJsonObject
            val label = if (row["labelHex"]?.asBoolean == true) row["label"].asString.bytes() else row["label"].asString.encodeToByteArray()
            val public = (row["signingPublicKey"] ?: key(row["signer"].asString)["signingPublicKey"]).asString.bytes()
            val data = row["data"].asString.bytes()
            val message = "CompositeAlgorithmSignatures2025".encodeToByteArray() + context + label.size.toByte() +
                label + MessageDigest.getInstance("SHA-512").digest(data)
            val signature = row["signature"].asString.bytes()
            val valid = label.size <= 255 && Ed25519.validatePublicKeyFull(public, 1952) &&
                Ed25519.verify(signature, 3309, public, 1952, message, 0, message.size) && MLDSASigner().run {
                    init(false, ParametersWithContext(MLDSAPublicKeyParameters(MLDSAParameters.ml_dsa_65, public.copyOf(1952)), context))
                    update(message, 0, message.size)
                    verifySignature(signature.copyOf(3309))
                }
            assertEquals(row["name"].asString, row["valid"].asBoolean, valid)
        }
    }

    @Test fun xWingReferenceKey() {
        val fixture = vectors("primitives").getAsJsonArray("hpke")[0].asJsonObject
        val privateKey = XWingPrivateKeyParameters(key("host")["xwingSeed"].asString.bytes())
        val result = XWingKEMExtractor(privateKey).extractSecret(fixture["enc"].asString.bytes())
        assertArrayEquals(fixture["sharedSecret"].asString.bytes(), result)
    }
    // Exercise RFC 9180 labels with the provider's extract and expand APIs.
    private fun open(wrapped: ByteArray, info: ByteArray, aad: ByteArray): ByteArray {
        val privateKey = XWingPrivateKeyParameters(key("host")["xwingSeed"].asString.bytes())
        val shared = XWingKEMExtractor(privateKey).extractSecret(wrapped.copyOf(1120))
        val prefix = "HPKE-v1HPKE".toByteArray() + "647a00010002".bytes()
        fun extract(label: String, data: ByteArray, salt: ByteArray = ByteArray(32)) =
            HKDFBytesGenerator(SHA256Digest()).extractPRK(salt, prefix + label.toByteArray() + data)
        val context = byteArrayOf(0) + extract("psk_id_hash", byteArrayOf()) + extract("info_hash", info)
        val secret = extract("secret", byteArrayOf(), shared)
        fun expand(label: String, count: Int): ByteArray {
            val value = byteArrayOf(0, count.toByte()) + prefix + label.toByteArray() + context
            val kdf = HKDFBytesGenerator(SHA256Digest())
            kdf.init(HKDFParameters.skipExtractParameters(secret, value))
            return ByteArray(count).also { kdf.generateBytes(it, 0, count) }
        }
        return Cipher.getInstance("AES/GCM/NoPadding").run {
            init(Cipher.DECRYPT_MODE, SecretKeySpec(expand("key", 32), "AES"), GCMParameterSpec(128, expand("base_nonce", 12)))
            updateAAD(aad)
            doFinal(wrapped, 1120, wrapped.size - 1120)
        }
    }

    @Test fun hpkeOpensPublishedContentKey() {
        val row = vectors("primitives").getAsJsonArray("hpke")[0].asJsonObject
        val wrapped = row["enc"].asString.bytes() + row["ct"].asString.bytes()
        assertArrayEquals(row["plaintext"].asString.bytes(), open(wrapped, row["info"].asString.bytes(), row["aad"].asString.bytes()))
    }

    @Test fun pairingRecordsMatchBothSignatureHalves() {
        val pairing = vectors("pairing")
        val channel = pairing["channel"].asString.bytes()
        val rows = pairing.getAsJsonArray("vectors").associate { it.asJsonObject["name"].asString to it.asJsonObject }
        val purpose = mapOf("channel request" to "channel", "invitation" to "invitation", "enrolment" to "enrol",
            "certificate" to "certificate", "session proof" to "session")
        val context = "COMPSIG-MLDSA65-Ed25519-SHA512".toByteArray()
        for ((name, usage) in purpose) {
            val row = rows.getValue(name)
            val signer = key(row["signer"].asString)
            val raw = row["bytes"].asString.bytes()
            val payload = raw.copyOf(raw.size - 3373)
            val label = ("wink/sealed/1 " + usage).toByteArray()
            val message = "CompositeAlgorithmSignatures2025".toByteArray() + context + label.size.toByte() + label +
                MessageDigest.getInstance("SHA-512").digest(payload)
            val ml = MLDSASigner().run {
                val privateKey = MLDSAPrivateKeyParameters(MLDSAParameters.ml_dsa_65, signer["mldsaSeed"].asString.bytes())
                init(true, ParametersWithContext(privateKey, context))
                update(message, 0, message.size)
                generateSignature()
            }
            val ed = Ed25519Signer().run {
                init(true, Ed25519PrivateKeyParameters(signer["ed25519Seed"].asString.bytes(), 0))
                update(message, 0, message.size)
                generateSignature()
            }
            assertArrayEquals(name, raw, payload + ml + ed)
        }
        val invitation = rows.getValue("invitation")
        val enrol = rows.getValue("enrolment")
        val device = key(enrol["signer"].asString)
        val secret = invitation["secret"].asString.bytes()
        val proof = Mac.getInstance("HmacSHA256").run {
            init(SecretKeySpec(secret, "HmacSHA256"))
            doFinal("wink/sealed/1 enrol proof\u0000".toByteArray() + channel + invitation["invitationId"].asString.bytes() +
                device["signingPublicKey"].asString.bytes() + device["receivingPublicKey"].asString.bytes())
        }
        assertArrayEquals(enrol["proof"].asString.bytes(), proof)
        val padded = open(enrol["sealedLabel"].asString.bytes(), "wink/sealed/1 label".toByteArray(),
            channel + device["kid"].asString.bytes())
        assertArrayEquals(enrol["labelPadded"].asString.bytes(), padded)
    }
}
