package dev.trywink.client

import android.content.Context
import dev.trywink.WinkStateStore
import java.nio.ByteBuffer

internal typealias DeviceJournal = dev.trywink.PairingJournal

internal class ProtectedJournal(context: Context, channel: String, visual: Boolean = false) : dev.trywink.ReplaceableJournal {
    private val storage = WinkStateStore(context, channel, visual)
    override fun read() = storage.read()
    override fun replace(expected: ByteArray, data: ByteArray) { storage.replace(expected, data) }
    override fun revoke() { storage.revoke() }
    override fun create(data: ByteArray) { storage.create(data) }
    override fun update(data: ByteArray) { storage.update(data) }
}

/** No session token, invitation, or pairing code. One serialized task in flight per device. */
internal class DeviceSnapshot(
    val port: Int,
    val channel: ByteArray,
    val signing: ByteArray,
    val receiving: ByteArray,
    val identity: ByteArray,
    val cursor: Long,
    val pending: ByteArray,
    val question: String,
    val answer: String,
    val prompt: ByteArray = byteArrayOf(),
    val upload: ByteArray = byteArrayOf(),
    val inbox: ByteArray = byteArrayOf(),
    val policy: dev.trywink.TextPolicy = dev.trywink.TextPolicy.bootstrap,
    val blockedUntil: Long = 0,
    val revoked: Boolean = false
) {
    fun encode(): ByteArray {
        val text = question.encodeToByteArray()
        val reply = answer.encodeToByteArray()
        require(port in 1..65535 && channel.size == 16 && signing.size == 1984 && receiving.size == 1216)
        require(identity.size == 1312 && cursor >= 0 && pending.size <= 131072 && text.size <= 65532 && reply.size <= 65532)
        require(inbox.size <= InboxLog.MAX_BYTES && prompt.size <= 65532 && upload.size <= MediaUpload.MAX_UPLOAD)
        require(upload.isEmpty() || ((prompt.isEmpty() || answer.isEmpty()) &&
            (pending.isEmpty() || pending.size >= 4917 && pending[99].toInt() in 1..3 && answer.isEmpty())))
        require(blockedUntil >= 0 && (!revoked || blockedUntil == 0L))
        val extended = revoked || blockedUntil != 0L || policy != dev.trywink.TextPolicy.bootstrap
        val out = ByteBuffer.allocate((if (revoked) 17 else if (extended) 16 else 0) + FIXED + pending.size + text.size + reply.size + 12 + prompt.size + upload.size + inbox.size)
        out.putInt(if (revoked) 6 else if (extended) 5 else 4).putInt(port).put(channel).put(signing).put(receiving).put(identity).putLong(cursor)
        for (part in listOf(pending, text, reply, prompt, upload, inbox)) out.putInt(part.size).put(part)
        if (extended) out.putInt(policy.characters).putInt(policy.bytes).putLong(blockedUntil)
        // Keep ordinary snapshots readable by older builds. They must reject retired bindings.
        if (revoked) out.put(1)
        return out.array()
    }

    companion object {
        private const val FIXED = 4 + 4 + 16 + 1984 + 1216 + 1312 + 8 + 12

        fun decode(data: ByteArray, expectedPort: Int, expectedChannel: ByteArray): DeviceSnapshot {
            require(data.size in FIXED..9_900_000)
            val input = ByteBuffer.wrap(data)
            fun load(count: Int) = ByteArray(count).also { input.get(it) }
            fun sized(max: Int): ByteArray {
                require(input.remaining() >= 4)
                val count = input.int
                require(count in 0..minOf(max, input.remaining()))
                return load(count)
            }
            val version = input.int
            require(version in 1..6 && input.int == expectedPort)
            val channel = load(16)
            require(channel.contentEquals(expectedChannel))
            val signing = load(1984)
            val receiving = load(1216)
            val identity = load(1312)
            val cursor = input.long
            val pending = sized(131072)
            val question = sized(65532).decodeToString(throwOnInvalidSequence = true)
            val answer = sized(65532).decodeToString(throwOnInvalidSequence = true)
            val prompt = if (version >= 2) sized(65532) else byteArrayOf()
            val upload = if (version >= 3) sized(MediaUpload.MAX_UPLOAD) else byteArrayOf()
            val inbox = if (version >= 4) sized(InboxLog.MAX_BYTES) else byteArrayOf()
            require(upload.isEmpty() || ((prompt.isEmpty() || answer.isEmpty()) &&
            (pending.isEmpty() || pending.size >= 4917 && pending[99].toInt() in 1..3 && answer.isEmpty())))
            val policy = if (version >= 5) dev.trywink.TextPolicy(input.int, input.int) else dev.trywink.TextPolicy.bootstrap
            val deadline = if (version >= 5) input.long else 0L
            val revoked = version == 6
            if (revoked) require(input.remaining() == 1 && input.get().toInt() == 1 && deadline == 0L)
            require(!input.hasRemaining() && cursor >= 0 && deadline >= 0)
            // Cancellation refers to its original envelope, which can be a textless capture.
            val textlessCancellation = question.isEmpty() && upload.isEmpty() && pending.size >= 4917 &&
                pending[99].toInt() == 0 && inbox.isNotEmpty() &&
                InboxLog.decode(inbox).progress == InboxLog.Progress.CANCELLING &&
                pending.copyOfRange(45, 66).decodeToString().matches(Regex("[0-9]{8}T[0-9]{6}Z-[0-9a-f]{4}"))
            require(pending.isEmpty() || (pending.size >= 4917 && answer.isEmpty() &&
                (question.isNotEmpty() || upload.isNotEmpty() || textlessCancellation)))
            return DeviceSnapshot(expectedPort, channel, signing, receiving, identity, cursor, pending, question, answer, prompt, upload, inbox, policy, deadline, revoked)
        }
    }
}

/** One authenticated binding per private endpoint. No plain-text channel discovery files. */
internal class ChannelBinding(private val port: Int, open: (String) -> DeviceJournal) : dev.trywink.PairingIndex(
    org.bouncycastle.util.encoders.Hex.toHexString(
        sha("dev.trywink.client.binding.v1/$port".encodeToByteArray()).copyOf(16)
    ), open
) {
    override fun canReplace(channel: String, saved: ByteArray, candidate: ByteArray): Boolean {
        val id = org.bouncycastle.util.encoders.Hex.decode(channel)
        fun retired(bytes: ByteArray): Boolean {
            val state = DeviceSnapshot.decode(bytes, port, id)
            return try { state.revoked } finally {
                state.identity.fill(0)
                state.upload.fill(0)
                state.inbox.fill(0)
            }
        }
        return retired(saved) && !retired(candidate)
    }
}
