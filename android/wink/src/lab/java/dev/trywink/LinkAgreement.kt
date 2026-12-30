package dev.trywink

import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** The one-use device half of Link v3. Only a verified reveal produces a comparison number. */
internal class LinkAgreement(
    private val privateKey: PrivateKey,
    private val parameters: ECParameterSpec,
    publicKey: ByteArray,
    nonce: ByteArray
) {
    private val device = publicKey.copyOf()
    private val random = nonce.copyOf()
    val publicKey get() = device.copyOf()
    val nonce get() = random.copyOf()

    companion object {
        fun generate(): LinkAgreement {
            val pair = KeyPairGenerator.getInstance("EC").apply {
                initialize(ECGenParameterSpec("secp384r1"))
            }.generateKeyPair()
            val key = pair.public as ECPublicKey
            fun coordinate(value: BigInteger) = (ByteArray(48) + value.toByteArray()).takeLast(48).toByteArray()
            return LinkAgreement(pair.private, key.params,
                byteArrayOf(4) + coordinate(key.w.affineX) + coordinate(key.w.affineY),
                ByteArray(32).also { SecureRandom().nextBytes(it) })
        }

        private fun hash(label: String, data: ByteArray) =
            MessageDigest.getInstance("SHA-256").digest(label.encodeToByteArray() + 0.toByte() + data)

        private fun hmac(key: ByteArray, data: ByteArray) = Mac.getInstance("HmacSHA256").run {
            init(SecretKeySpec(key, "HmacSHA256"))
            doFinal(data)
        }
    }

    private var used = false

    @Synchronized
    fun reveal(origin: String, code: String, name: String, commitment: ByteArray,
               host: ByteArray, hostNonce: ByteArray): Comparison {
        check(!used)
        used = true
        require(code.matches(Regex("[0-9]{6}")))
        require(name.length <= 64 && name.isNotBlank() && !Regex("[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}\\p{Cs}]").containsMatchIn(name))
        val peer = host.copyOf()
        val salt = hostNonce.copyOf()
        require(peer.size == 97 && peer[0] == 4.toByte() && salt.size == 32)
        require(MessageDigest.isEqual(commitment, hash("Wink Link v3 commit", peer + salt)))
        val point = ECPoint(BigInteger(1, peer.copyOfRange(1, 49)), BigInteger(1, peer.copyOfRange(49, 97)))
        val key = KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(point, parameters))
        val fields = listOf(origin.encodeToByteArray(), code.encodeToByteArray(), name.encodeToByteArray(),
            peer, salt, device, random)
        val transcript = hash("Wink Link v3", fields.fold(byteArrayOf()) { bytes, field ->
            require(field.size <= 65535)
            bytes + byteArrayOf((field.size shr 8).toByte(), field.size.toByte()) + field
        })
        val number = hash("Wink Link v3 number", transcript).take(6)
            .fold(0L) { acc, b -> acc * 256 + (b.toInt() and 255) } % 100_000_000
        val secret = KeyAgreement.getInstance("ECDH").run {
            init(privateKey)
            doPhase(key, true)
            generateSecret()
        }
        val extracted = try { hmac(transcript, secret) } finally { secret.fill(0) }
        val wrapping = try { hmac(extracted, "Wink Link v3 box".encodeToByteArray() + 1.toByte()) }
            finally { extracted.fill(0) }
        return Comparison(number.toString().padStart(8, '0').chunked(2).joinToString(" "), wrapping)
    }

    class Comparison(val shown: String, private val wrapping: ByteArray) : AutoCloseable {
        private var closed = false

        @Synchronized
        override fun close() {
            closed = true
            wrapping.fill(0)
        }

        @Synchronized
        fun openAfterConfirmation(box: ByteArray): String {
            check(!closed)
            try {
                require(box.size == 111)
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(wrapping, "AES"), GCMParameterSpec(128, box, 0, 12))
                val reference = cipher.doFinal(box, 12, 99).decodeToString(throwOnInvalidSequence = true)
                require(reference.matches(Regex("WINK1-[A-Z2-7]{76}[ACEGIKMOQSUWY246]")))
                return reference
            } finally { close() }
        }
    }
}
