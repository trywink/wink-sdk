package dev.trywink.lab

import java.security.MessageDigest
import java.security.SecureRandom
import org.bouncycastle.crypto.params.ParametersWithContext
import org.bouncycastle.math.ec.rfc8032.Ed25519
import org.bouncycastle.pqc.crypto.mldsa.*
import org.bouncycastle.pqc.crypto.xwing.*
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.bouncycastle.crypto.digests.SHA256Digest
import org.bouncycastle.crypto.generators.HKDFBytesGenerator
import org.bouncycastle.crypto.params.HKDFParameters
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

internal fun sha(data: ByteArray) = MessageDigest.getInstance("SHA-256").digest(data)
internal fun mac(key: ByteArray, data: ByteArray) = Mac.getInstance("HmacSHA256").run {
    init(SecretKeySpec(key, "HmacSHA256"))
    doFinal(data)
}
internal fun gcm(mode: Int, key: ByteArray, nonce: ByteArray, aad: ByteArray, data: ByteArray) =
    Cipher.getInstance("AES/GCM/NoPadding").run {
        init(mode, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        updateAAD(aad)
        doFinal(data)
    }

/** Synthetic test keys only. No disk, provider registration or production endpoint. */
internal class LabWire(saved: ByteArray? = null) {
    private val random = SecureRandom()
    fun bytes(size: Int) = ByteArray(size).also(random::nextBytes)
    private val context = "COMPSIG-MLDSA65-Ed25519-SHA512".toByteArray()
    private val ml = MLDSAPrivateKeyParameters(MLDSAParameters.ml_dsa_65, saved?.copyOf(32) ?: bytes(32))
    private val ed = if (saved == null) Ed25519PrivateKeyParameters(random) else Ed25519PrivateKeyParameters(saved, 32)
    private val fresh = if (saved != null) null else XWingKeyPairGenerator().run {
        init(XWingKeyGenerationParameters(random))
        generateKeyPair()
    }
    private val signing = ml.publicKey + ed.generatePublicKey().encoded
    private val x = if (saved != null) XWingPrivateKeyParameters(saved.copyOfRange(64, 96))
        else checkNotNull(fresh).private as XWingPrivateKeyParameters
    private val receiving = saved?.copyOfRange(96, 1312) ?: (checkNotNull(fresh).public as XWingPublicKeyParameters).encoded
    val keys = signing + receiving
    fun snapshot() = ml.seed + ed.encoded + x.seed + receiving
    val kid = sha(signing).copyOf(16)
    private fun message(purpose: String, data: ByteArray): ByteArray {
        val label = ("wink/sealed/1 " + purpose).toByteArray()
        return "CompositeAlgorithmSignatures2025".toByteArray() + context + label.size.toByte() + label +
            MessageDigest.getInstance("SHA-512").digest(data)
    }

    fun sign(purpose: String, data: ByteArray): ByteArray {
        val message = message(purpose, data)
        val first = MLDSASigner().run {
            init(true, ParametersWithContext(ml, context))
            update(message, 0, message.size)
            generateSignature()
        }
        val second = Ed25519Signer().run {
            init(true, ed)
            update(message, 0, message.size)
            generateSignature()
        }
        return data + first + second
    }

    fun verify(purpose: String, signed: ByteArray, public: ByteArray) {
        require(signed.size > 3373 && public.size == 1984)
        val offset = signed.size - 3373
        val message = message(purpose, signed.copyOf(offset))
        require(Ed25519.validatePublicKeyFull(public, 1952))
        require(Ed25519.verify(signed, offset + 3309, public, 1952, message, 0, message.size))
        require(MLDSASigner().run {
            init(false, ParametersWithContext(MLDSAPublicKeyParameters(MLDSAParameters.ml_dsa_65, public.copyOf(1952)), context))
            update(message, 0, message.size)
            verifySignature(signed.copyOfRange(offset, offset + 3309))
        })
    }

    fun wrap(public: ByteArray, usage: String, aad: ByteArray, data: ByteArray): ByteArray {
        require(public.size == 1216)
        val result = XWingKEMGenerator(random).generateEncapsulated(XWingPublicKeyParameters(public))
        return try {
            result.encapsulation + process(Cipher.ENCRYPT_MODE, result.secret, usage, aad, data)
        } finally { result.destroy() }
    }

    fun unwrap(wrapped: ByteArray, aad: ByteArray): ByteArray {
        require(wrapped.size == 1168)
        val shared = XWingKEMExtractor(x).extractSecret(wrapped.copyOf(1120))
        return process(Cipher.DECRYPT_MODE, shared, "cek", aad, wrapped.copyOfRange(1120, wrapped.size))
    }

    private fun process(mode: Int, shared: ByteArray, usage: String, aad: ByteArray, data: ByteArray): ByteArray {
        val info = ("wink/sealed/1 " + usage).toByteArray()
        val prefix = "HPKE-v1HPKE".toByteArray() + byteArrayOf(0x64, 0x7a, 0, 1, 0, 2)
        fun extract(label: String, input: ByteArray, salt: ByteArray = ByteArray(32)) =
            HKDFBytesGenerator(SHA256Digest()).extractPRK(salt, prefix + label.toByteArray() + input)
        val schedule = byteArrayOf(0) + extract("psk_id_hash", byteArrayOf()) + extract("info_hash", info)
        val secret = extract("secret", byteArrayOf(), shared)
        fun expand(label: String, count: Int): ByteArray {
            val value = byteArrayOf(0, count.toByte()) + prefix + label.toByteArray() + schedule
            val kdf = HKDFBytesGenerator(SHA256Digest())
            kdf.init(HKDFParameters.skipExtractParameters(secret, value))
            return ByteArray(count).also { kdf.generateBytes(it, 0, count) }
        }
        return gcm(mode, expand("key", 32), expand("base_nonce", 12), aad, data)
    }
}
