package dev.trywink

import android.app.Application
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.io.IOException
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * One opaque snapshot per channel, private to this installation. Use on a worker thread
 * in the main app process. Absence and unreadable data are distinct. Re-enrolment is
 * explicit: a stale writer cannot recreate a revoked channel through update().
 */
internal class WinkStateStore(context: Context, channel: String, visual: Boolean = false) {
    private val alias: String
    private val snapshot: AtomicFile
    private val aad: ByteArray
    private var generation: Any?

    init {
        val app = context.applicationContext
        require(!context.isDeviceProtectedStorage && Application.getProcessName() == app.applicationInfo.processName)
        require(channel.matches(Regex("[0-9a-f]{32}")))
        val digest = MessageDigest.getInstance("SHA-256").digest(channel.toByteArray(Charsets.US_ASCII))
        val name = digest.joinToString("") { "%02x".format(it) } + if (visual) ".visual" else ""
        alias = "dev.trywink.https.v1.$name"
        aad = "${app.packageName}:$alias".toByteArray(Charsets.UTF_8)
        snapshot = AtomicFile(File(app.noBackupFilesDir, "dev.trywink/https-v1/$name.bin"))
        generation = synchronized(lock) { generations[alias] }
    }

    // Called only under lock. A handle retained by an old session cannot touch a new enrolment.
    private fun requireCurrent() {
        if (generation !== generations[alias]) throw IOException("Obsolete state handle")
    }

    private fun changeGeneration() {
        val token = Any()
        generations[alias] = token
        generation = token
    }

    private fun keys() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    private fun newKey(): SecretKey {
        val purposes = KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        val spec = KeyGenParameterSpec.Builder(alias, purposes)
            .setKeySize(256)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(spec)
        }.generateKey()
    }

    private fun exists() = snapshot.baseFile.exists() || File(snapshot.baseFile.path + ".bak").exists()

    fun create(state: ByteArray) = synchronized(lock) {
        requireCurrent()
        require(state.size <= MAX_BYTES)
        check(!exists() && !keys().containsAlias(alias)) { "State already exists or needs explicit revocation" }
        val key = newKey()
        // Invalidate previous sessions before the commit. Verification may fail after the rename.
        changeGeneration()
        try {
            persist(state, key)
        } catch (failure: Throwable) {
            // Do not discard a key if the commit succeeded but verification failed.
            if (!exists()) {
                try { keys().deleteEntry(alias) } catch (cleanup: Exception) { failure.addSuppressed(cleanup) }
            }
            throw failure
        }
    }

    fun read(): ByteArray? = synchronized(lock) {
        requireCurrent()
        val key = keys().getKey(alias, null) as? SecretKey
        if (!exists() && key == null) return@synchronized null
        if (key == null) throw IOException("State key unavailable")
        restore(key)
    }

    fun update(state: ByteArray) = synchronized(lock) {
        requireCurrent()
        require(state.size <= MAX_BYTES)
        val key = keys().getKey(alias, null) as? SecretKey ?: throw IOException("State key unavailable")
        // Refuse to overwrite an unreadable snapshot with a fresh one.
        restore(key).fill(0)
        persist(state, key)
    }

    /** Re-authorizing the same channel must invalidate handles retained by the previous session. */
    fun replace(expected: ByteArray, state: ByteArray) = synchronized(lock) {
        requireCurrent()
        require(state.size <= MAX_BYTES)
        val key = keys().getKey(alias, null) as? SecretKey ?: throw IOException("State key unavailable")
        val current = restore(key)
        try { check(current.contentEquals(expected)) } finally { current.fill(0) }
        changeGeneration()
        persist(state, key)
    }

    fun revoke() = synchronized(lock) {
        requireCurrent()
        val store = keys()
        if (store.containsAlias(alias)) store.deleteEntry(alias)
        check(!store.containsAlias(alias)) { "Key removal failed" }
        changeGeneration()
        snapshot.delete()
        if (exists() || File(snapshot.baseFile.path + ".new").exists()) throw IOException("Snapshot removal failed")
    }

    private fun restore(key: SecretKey): ByteArray {
        val bytes = snapshot.openRead().use { input ->
            val length = input.channel.size()
            if (length !in OVERHEAD.toLong()..(MAX_BYTES + OVERHEAD).toLong()) throw IOException("Invalid state length")
            ByteArray(length.toInt()).also { java.io.DataInputStream(input).readFully(it) }
        }
        if (bytes[0] != VERSION) throw IOException("Unknown state version")
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, 1, IV_SIZE))
        cipher.updateAAD(aad)
        return cipher.doFinal(bytes, 1 + IV_SIZE, bytes.size - 1 - IV_SIZE)
    }

    private fun persist(state: ByteArray, key: SecretKey) {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val iv = cipher.iv
        check(iv.size == IV_SIZE)
        cipher.updateAAD(aad)
        val encrypted = cipher.doFinal(state)
        val out = snapshot.startWrite()
        try {
            out.write(VERSION.toInt())
            out.write(iv)
            out.write(encrypted)
            out.fd.sync()
            snapshot.finishWrite(out)
        } catch (failure: Throwable) {
            snapshot.failWrite(out)
            throw failure
        }
        // Some platform implementations only log rename failures.
        val expected = byteArrayOf(VERSION) + iv + encrypted
        val matches = snapshot.openRead().use { input ->
            input.channel.size() == expected.size.toLong() && input.readBytes().contentEquals(expected)
        }
        if (!matches) throw IOException("Snapshot commit failed")
    }

    private companion object {
        val lock = Any()
        val generations = mutableMapOf<String, Any>()
        const val VERSION: Byte = 1
        const val IV_SIZE = 12
        const val OVERHEAD = 1 + IV_SIZE + 16
        const val MAX_BYTES = 9_900_000
        const val TRANSFORMATION = "AES/GCM/NoPadding"
    }
}
