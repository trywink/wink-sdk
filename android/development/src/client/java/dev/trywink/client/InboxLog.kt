package dev.trywink.client

import dev.trywink.InboxEntry
import dev.trywink.WeeklyUsage
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream

/** Bounded history and a single durable mutation of the outstanding task. */
internal class InboxLog {
    private val completed = mutableListOf<InboxEntry>()
    val entries get() = completed.toList()
    var checkedAt = 0L
    @Volatile var usage: WeeklyUsage? = null
    var change: Change? = null
    enum class Progress { NONE, RECEIVED, WORKING, FAILED, CANCELLING, CORRECTING, CANCELLED, FAILED_ATTACHMENT, CANCELLATION_SENT, CORRECTION_SENT, ACTION_FAILED }
    var progress = Progress.NONE
    var awaitingRoot: String? = null
    var retryOf: String? = null
    var rootId: String? = null
    val notes = linkedMapOf<String, String>()
    fun appendNotes(values: Map<String, String>) {
        values.forEach { (id, text) ->
            require(notes[id]?.let { it == text } != false)
            notes[id] = text
        }
        var size = notes.values.sumOf { it.encodeToByteArray().size }
        while (notes.size > 128 || size > 96_000) {
            size -= notes.remove(notes.keys.first())!!.encodeToByteArray().size
        }
    }
    var rootText = ""
    var continuing = false
    var lastMessage = ""
    var selection = 0
    var resolvedPrompt = byteArrayOf()
    // UTF-8 JSON frozen before the first upload. Retries never consult the current screen.
    var metadata = byteArrayOf()
    // A second independent instruction can be in flight while the first is still being answered.
    class Parallel(val sealed: ByteArray, val text: String, val metadata: ByteArray, var accepted: Boolean = false) {
        val id get() = sealed.copyOfRange(24, 45).decodeToString()
    }
    var parallel: Parallel? = null
    val buffered = mutableListOf<ByteArray>()
    val diagnostics = mutableListOf<String>()
    private val retired = mutableListOf<String>()
    fun completed(id: String) = id in retired
    fun retire(id: String) {
        if (id !in retired) retired.add(0, id)
        if (retired.size > LIMIT * 2) retired.removeAt(retired.lastIndex)
    }
    class Change(val replacement: ByteArray, val text: String) {
        val withdraw get() = replacement.isEmpty()
        init {
            require(if (withdraw) text.isEmpty() else replacement.size in 4917..131072 && text.isNotBlank())
        }
    }

    fun record(
        text: String, reply: String, withdrawn: Boolean = false, completedAt: java.time.Instant? = null,
        result: InboxEntry.Result = InboxEntry.Result.UNKNOWN
    ) {
        completed.add(0, InboxEntry(text, reply, withdrawn).also {
            if (!withdrawn) it.result = result
            it.completedAt = completedAt
        })
        if (completed.size > LIMIT) completed.removeAt(LIMIT)
        var total = completed.sumOf { it.text.encodeToByteArray().size + it.reply.encodeToByteArray().size }
        while (total > 520_000 && completed.size > 1) {
            val old = completed.removeAt(completed.lastIndex)
            total -= old.text.encodeToByteArray().size + old.reply.encodeToByteArray().size
        }
    }

    // Keep only the newest verified receipt per root eligible for a continuation.
    fun remember(entry: InboxEntry, cancelledRoot: String? = null) {
        val root = rootId ?: return
        require(entry === completed.first() && entry.threadId == root)
        completed.drop(1).filter { it.threadId == root }.forEach { it.transcript = null }
        if (entry.result == InboxEntry.Result.REPLIED ||
            (entry.result == InboxEntry.Result.CANCELLED && cancelledRoot == root && completed(root))) {
            entry.transcript = dev.trywink.Conversation(root, rootText, lastMessage, notes.toMap())
        }
    }

    // Only the final receipt of the original task permits resumption, never a local withdrawal.
    val resumableCancellation get() = progress == Progress.CANCELLED && retryOf == null &&
        completed.firstOrNull()?.let { row ->
            row.result == InboxEntry.Result.CANCELLED && !row.withdrawn && row.threadId == rootId &&
                row.transcript?.root == rootId && rootId?.let(::completed) == true
        } == true

    fun resume(entry: InboxEntry) {
        val thread = checkNotNull(entry.transcript)
        check(entry.threadId == thread.root && entry.resumable &&
            completed.firstOrNull { it.threadId == thread.root } === entry)
        rootId = thread.root
        rootText = thread.text
        lastMessage = thread.message
        notes.clear()
        appendNotes(thread.notes)
        resolvedPrompt = byteArrayOf()
        selection = 0
    }

    fun encode(): ByteArray {
        // Never evict a journal row, a pending upload or an acknowledgement to fit optional transcripts.
        val base = encode(0)
        var budget = MAX_BYTES - base.size - 2 - completed.size
        var keep = 0
        for ((index, entry) in completed.withIndex()) {
            val thread = entry.transcript ?: continue
            // All identifiers are ASCII. Account for the UTF and byte-array length prefixes too.
            budget -= 2 + thread.root.length + 4 + thread.text.encodeToByteArray().size +
                4 + thread.message.encodeToByteArray().size + 1 +
                thread.notes.entries.sumOf { (key, value) -> 2 + key.length + 4 + value.encodeToByteArray().size }
            if (budget < 0) break
            keep = index + 1
        }
        return if (keep == 0) base else encode(keep).also { check(it.size <= MAX_BYTES) }
    }

    private fun encode(keep: Int): ByteArray {
        val output = ByteArrayOutputStream()
        DataOutputStream(output).use { stream ->
            fun bytes(value: ByteArray, maximum: Int) {
                require(value.size <= maximum)
                stream.writeInt(value.size)
                stream.write(value)
            }
            stream.writeInt(completed.size)
            for (entry in completed) {
                bytes(entry.text.encodeToByteArray(), 65532)
                bytes(entry.reply.encodeToByteArray(), 65532)
                stream.writeBoolean(entry.withdrawn)
            }
            stream.writeBoolean(change != null)
            change?.let {
                bytes(it.replacement, 131072)
                bytes(it.text.encodeToByteArray(), 65532)
            }
            stream.writeByte(progress.ordinal)
            stream.writeByte(255)
            stream.writeUTF(awaitingRoot.orEmpty())
            stream.writeUTF(retryOf.orEmpty())
            stream.writeByte(retired.size)
            retired.forEach(stream::writeUTF)
            // Optional extension. The original rows stay intact for journals written before receipts were retained.
            usage?.let {
                stream.writeByte(247)
                stream.writeInt(it.media)
                stream.writeInt(it.mediaLimit)
                stream.writeInt(it.messages)
                stream.writeInt(it.limit)
                stream.writeLong(it.resetAt)
            }
            if (checkedAt > 0L || completed.any { it.result !in setOf(InboxEntry.Result.UNKNOWN, InboxEntry.Result.WITHDRAWN) || it.completedAt != null }) {
                stream.writeByte(248)
                stream.writeByte(1)
                stream.writeLong(checkedAt)
                stream.writeByte(completed.size)
                for (entry in completed) {
                    stream.writeUTF(entry.result.name)
                    stream.writeBoolean(entry.completedAt != null)
                    entry.completedAt?.let {
                        stream.writeLong(it.epochSecond)
                        stream.writeInt(it.nano)
                    }
                }
            }
            if (completed.any { it.followUp || it.threadId != null }) {
                stream.writeByte(246)
                stream.writeByte(completed.size)
                completed.forEach {
                    stream.writeBoolean(it.followUp)
                    stream.writeUTF(it.threadId.orEmpty())
                }
            }
            if (keep > 0) {
                stream.writeByte(245)
                stream.writeByte(completed.size)
                for ((index, entry) in completed.withIndex()) {
                    val thread = entry.transcript?.takeIf { index < keep }
                    stream.writeBoolean(thread != null)
                    if (thread == null) continue
                    require(thread.root == entry.threadId && thread.notes.size <= 128)
                    stream.writeUTF(thread.root)
                    bytes(thread.text.encodeToByteArray(), 65532)
                    bytes(thread.message.encodeToByteArray(), 65532)
                    stream.writeByte(thread.notes.size)
                    thread.notes.forEach { (key, value) ->
                        stream.writeUTF(key)
                        bytes(value.encodeToByteArray(), 65532)
                    }
                }
            }
            if (parallel != null || buffered.isNotEmpty()) {
                stream.writeByte(249)
                stream.writeBoolean(parallel != null)
                parallel?.let {
                    bytes(it.sealed, 70197)
                    bytes(it.text.encodeToByteArray(), 65532)
                    bytes(it.metadata, 65532)
                    stream.writeBoolean(it.accepted)
                }
                require(buffered.size <= 32)
                stream.writeByte(buffered.size)
                buffered.forEach { bytes(it, 70197) }
            }
            if (metadata.isNotEmpty()) {
                stream.writeByte(250)
                bytes(metadata, 65532)
            }
            if (diagnostics.isNotEmpty()) {
                require(diagnostics.size <= 16)
                stream.writeByte(251)
                stream.writeByte(diagnostics.size)
                diagnostics.forEach(stream::writeUTF)
            }
            if (selection != 0 || resolvedPrompt.isNotEmpty() || rootId != null) {
                require(selection in 0..255)
                stream.writeByte(254)
                stream.writeByte(selection)
                bytes(resolvedPrompt, 65532)
                rootId?.let {
                    stream.writeByte(253)
                    stream.writeUTF(it)
                    bytes(rootText.encodeToByteArray(), 65532)
                    stream.writeBoolean(continuing)
                    bytes(lastMessage.encodeToByteArray(), 65532)
                    if (notes.isNotEmpty()) {
                        stream.writeByte(252)
                        stream.writeByte(notes.size)
                        notes.forEach { (id, value) ->
                            stream.writeUTF(id)
                            bytes(value.encodeToByteArray(), 65532)
                        }
                    }
                }
            }
        }
        return output.toByteArray()
    }

    companion object {
        const val LIMIT = 12
        const val MAX_BYTES = 1_000_000

        fun decode(data: ByteArray): InboxLog {
            val result = InboxLog()
            if (data.isEmpty()) return result
            DataInputStream(ByteArrayInputStream(data)).use { stream ->
                fun bytes(maximum: Int): ByteArray {
                    val size = stream.readInt()
                    require(size in 0..minOf(maximum, stream.available()))
                    return ByteArray(size).also(stream::readFully)
                }
                fun text(maximum: Int) = bytes(maximum).decodeToString(throwOnInvalidSequence = true)
                fun flag() = stream.readUnsignedByte().also { require(it in 0..1) } == 1
                val count = stream.readInt()
                require(count in 0..LIMIT)
                repeat(count) { result.completed.add(InboxEntry(text(65532), text(65532), flag())) }
                if (flag()) result.change = Change(bytes(131072), text(65532))
                if (stream.available() > 0) result.progress = requireNotNull(Progress.entries.getOrNull(stream.readUnsignedByte()))
                if (stream.available() >= 6) {
                    stream.mark(1)
                    if (stream.readUnsignedByte() == 255) {
                        fun id() = stream.readUTF().takeIf { it.isNotEmpty() }?.also {
                            require(it.matches(Regex("[0-9]{8}T[0-9]{6}Z-[0-9a-f]{4}")))
                        }
                        result.awaitingRoot = id()
                        result.retryOf = id()
                        val size = stream.readUnsignedByte()
                        require(size <= LIMIT * 2)
                        repeat(size) { result.retired.add(checkNotNull(id())) }
                        if (stream.available() > 0) {
                            stream.mark(1)
                            if (stream.readUnsignedByte() == 247) {
                                result.usage = WeeklyUsage(stream.readInt(), stream.readInt(), stream.readInt(),
                                    stream.readInt(), stream.readLong())
                            } else stream.reset()
                        }
                        if (stream.available() > 0) {
                            stream.mark(1)
                            if (stream.readUnsignedByte() == 248) {
                                require(stream.readUnsignedByte() == 1)
                                result.checkedAt = stream.readLong().also { require(it >= 0L) }
                                require(stream.readUnsignedByte() == count)
                                for (entry in result.completed) {
                                    entry.result = InboxEntry.Result.valueOf(stream.readUTF())
                                    require(entry.withdrawn == (entry.result == InboxEntry.Result.WITHDRAWN))
                                    require(entry.result != InboxEntry.Result.REPLIED || entry.reply.isNotBlank())
                                    if (flag()) {
                                        val seconds = stream.readLong()
                                        val nanos = stream.readInt().also { require(it in 0..999_999_999) }
                                        entry.completedAt = java.time.Instant.ofEpochSecond(seconds, nanos.toLong())
                                    }
                                }
                            } else stream.reset()
                        }
                        if (stream.available() > 0) {
                            stream.mark(1)
                            if (stream.readUnsignedByte() == 246) {
                                require(stream.readUnsignedByte() == count)
                                for (entry in result.completed) {
                                    entry.followUp = flag()
                                    entry.threadId = id()
                                    require(!entry.followUp || entry.result in setOf(InboxEntry.Result.REPLIED,
                                        InboxEntry.Result.FAILED, InboxEntry.Result.COMPLETED, InboxEntry.Result.CANCELLED))
                                }
                            } else stream.reset()
                        }
                        if (stream.available() > 0) {
                            stream.mark(1)
                            if (stream.readUnsignedByte() == 245) {
                                require(stream.readUnsignedByte() == count)
                                for (entry in result.completed) {
                                    if (!flag()) continue
                                    val root = checkNotNull(id())
                                    require(entry.threadId == root && entry.resumable)
                                    require(result.completed.first { it.threadId == root } === entry)
                                    val title = text(65532)
                                    val message = text(65532)
                                    val lines = linkedMapOf<String, String>()
                                    repeat(stream.readUnsignedByte().also { require(it <= 128) }) {
                                        val key = stream.readUTF()
                                        require(key.matches(Regex("(?:(?:sent|reply):)?[0-9]{8}T[0-9]{6}Z-[0-9a-f]{4}")))
                                        require(lines.put(key, text(65532)) == null)
                                    }
                                    require(lines.values.sumOf { it.encodeToByteArray().size } <= 96_000)
                                    entry.transcript = dev.trywink.Conversation(root, title, message, lines)
                                }
                            } else stream.reset()
                        }
                        if (stream.available() > 0) {
                            stream.mark(1)
                            if (stream.readUnsignedByte() == 249) {
                                if (flag()) result.parallel = Parallel(bytes(70197).also { require(it.size >= 4917) },
                                    text(65532), bytes(65532), flag())
                                repeat(stream.readUnsignedByte().also { require(it <= 32) }) {
                                    result.buffered.add(bytes(70197).also { require(it.size >= 4917) })
                                }
                            } else stream.reset()
                        }
                        if (stream.available() > 0) {
                            stream.mark(1)
                            if (stream.readUnsignedByte() == 250) result.metadata = bytes(65532)
                            else stream.reset()
                        }
                        if (stream.available() > 0) {
                            stream.mark(1)
                            if (stream.readUnsignedByte() == 251) {
                                val count = stream.readUnsignedByte().also { require(it in 1..16) }
                                repeat(count) { result.diagnostics.add(checkNotNull(id())) }
                            } else stream.reset()
                        }
                        if (stream.available() > 0) {
                            require(stream.readUnsignedByte() == 254)
                            result.selection = stream.readUnsignedByte()
                            result.resolvedPrompt = bytes(65532)
                            if (stream.available() > 0) {
                                require(stream.readUnsignedByte() == 253)
                                result.rootId = checkNotNull(id())
                                result.rootText = text(65532)
                                result.continuing = flag()
                                result.lastMessage = text(65532)
                                if (stream.available() > 0) {
                                    require(stream.readUnsignedByte() == 252)
                                    val count = stream.readUnsignedByte().also { require(it in 1..128) }
                                    repeat(count) {
                                        val key = stream.readUTF()
                                        require(key.matches(Regex("(?:(?:sent|reply):)?[0-9]{8}T[0-9]{6}Z-[0-9a-f]{4}")))
                                        require(result.notes.put(key, text(65532)) == null)
                                    }
                                    require(result.notes.values.sumOf { it.encodeToByteArray().size } <= 96_000)
                                }
                            }
                        }
                        require(stream.available() == 0)
                    } else stream.reset()
                }
                if (stream.available() == 21) {
                    require(result.progress == Progress.CANCELLATION_SENT || result.progress == Progress.CORRECTION_SENT)
                    val value = ByteArray(21).also(stream::readFully).decodeToString(throwOnInvalidSequence = true)
                    require(value.matches(Regex("[0-9]{8}T[0-9]{6}Z-[0-9a-f]{4}")))
                    result.awaitingRoot = value
                }
                require(stream.available() == 0)
            }
            return result
        }
    }
}
