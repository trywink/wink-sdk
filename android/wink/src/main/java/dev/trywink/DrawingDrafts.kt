package dev.trywink

import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.security.MessageDigest
import java.util.UUID

/** Only parked cards reach this directory. Listing reads headers, never bitmaps or recordings. */
internal class DrawingDrafts<Image, Stroke>(
    private val directory: File,
    private val writeImage: (Image, DataOutputStream) -> Unit,
    private val readImage: (DataInputStream) -> Image
) {
    data class Card(val file: File, val id: String, val scope: DraftScope?, val root: String?, val text: String)

    private fun folder(channel: String?): File {
        val key = channel?.let { MessageDigest.getInstance("SHA-256").digest(it.toByteArray())
            .joinToString("") { byte -> "%02x".format(byte) } } ?: "local"
        return File(directory, key)
    }

    private fun DataInputStream.header(file: File): Card {
        val id = readUTF()
        val scope = if (readBoolean()) DraftScope(readUTF(), nullable(), nullable()) else null
        return Card(file, id, scope, nullable() ?: scope?.thread, readUTF())
    }

    private fun DataInputStream.nullable() = if (readBoolean()) readUTF() else null
    private fun DataOutputStream.nullable(value: String?) {
        writeBoolean(value != null)
        if (value != null) writeUTF(value)
    }

    private fun DataOutputStream.clip(clip: Clip?) {
        writeBoolean(clip != null)
        if (clip == null) return
        writeInt(clip.durationMs)
        writeBoolean(clip.zone != null)
        clip.zone?.let { writeFloat(it.x); writeFloat(it.y); writeFloat(it.width); writeFloat(it.height) }
        writeInt(clip.bytes.size)
        write(clip.bytes)
    }

    private fun DataInputStream.clip(): Clip? {
        if (!readBoolean()) return null
        val duration = readInt()
        val zone = if (readBoolean()) RecordingZone(readFloat(), readFloat(), readFloat(), readFloat()) else null
        val size = readInt()
        require(size in 1..minOf(available(), 64 * 1024 * 1024))
        return Clip(ByteArray(size).also { readFully(it) }, duration, zone)
    }

    fun list(scope: DraftScope?): List<Card> = folder(scope?.channel).listFiles().orEmpty()
        .filter {
            if (it.extension == "removed") it.delete()
            it.extension == "card"
        }
        .sortedByDescending { it.lastModified() }
        .mapNotNull { file ->
            try {
                file.inputStream().buffered().let(::DataInputStream).use { it.header(file) }
                    .takeIf { it.scope?.channel == scope?.channel }
            } catch (_: Exception) { null }
        }

    fun revoke(channel: String) = folder(channel).deleteRecursively()

    /** The editor stays untouched until the new file or replacement is committed. */
    private fun write(store: DraftStore<Image, Stroke>, root: String?, target: File) {
        val owner = store.current
        val dir = checkNotNull(target.parentFile)
        check(dir.mkdirs() || dir.isDirectory)
        val temp = File.createTempFile("drawing-", ".tmp", dir)
        try {
            temp.outputStream().use { out ->
                val data = DataOutputStream(out.buffered())
                data.writeUTF(UUID.randomUUID().toString())
                data.writeBoolean(store.scope != null)
                store.scope?.let { data.writeUTF(it.channel); data.nullable(it.thread); data.nullable(it.question) }
                data.nullable(root)
                data.writeUTF(owner.text)
                data.clip(owner.media?.video)
                data.clip(owner.media?.voice)
                data.writeBoolean(owner.photo != null)
                owner.photo?.let { writeImage(it, data) }
                data.flush()
                out.fd.sync()
            }
            Files.move(temp.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } finally {
            temp.delete()
        }
    }

    private fun matches(card: Card) = DataInputStream(card.file.inputStream().buffered()).use { it.header(card.file) == card }

    // Late callbacks may only delete the exact revision submitted for delivery.
    fun discard(card: Card?): Boolean {
        if (card == null) return true
        return try {
            val removed = File(card.file.parentFile, "${card.file.nameWithoutExtension}.removed")
            if (card.file.exists()) {
                if (!matches(card)) return false
                // A failed unlink must not turn a sent card into a draft again on restart.
                Files.move(card.file.toPath(), removed.toPath(), StandardCopyOption.ATOMIC_MOVE)
            }
            !removed.exists() || removed.delete()
        } catch (_: Exception) { false }
    }

    fun park(store: DraftStore<Image, Stroke>, root: String?): Boolean = try {
        val destination = root ?: store.scope?.thread
        check(store.scope?.thread == null || store.scope?.thread == destination)
        val original = store.current.editing
        if (original != null) check(original.scope == store.scope && original.root == destination && matches(original))
        write(store, destination, original?.file ?: File(folder(store.scope?.channel), "${UUID.randomUUID()}.card"))
        store.current.clear()
        true
    } catch (_: Exception) { false }

    fun resume(card: Card, store: DraftStore<Image, Stroke>, root: String?): Boolean {
        val owner = store.current
        val destination = root ?: store.scope?.thread
        if (card.scope?.thread != null && card.scope.thread != destination) return false
        if (store.scope != card.scope || card.root != destination || owner.editing == card || owner.paths.isNotEmpty() ||
            card.file.parentFile != folder(store.scope?.channel)) return false
        return try {
            val (media, photo) = DataInputStream(card.file.inputStream().buffered()).use { data ->
                check(data.header(card.file) == card)
                val video = data.clip()
                val voice = data.clip()
                val clips = if (video != null || voice != null) Recordings(video, voice) else null
                clips to if (data.readBoolean()) readImage(data) else null
            }
            if (owner.text.isNotEmpty() || owner.photo != null || owner.media != null) check(park(store, root))
            // The original survives a pause or process death while the editor holds a working copy.
            owner.editing = card
            owner.text = card.text
            owner.photo = photo
            owner.media = media
            true
        } catch (_: Exception) { false }
    }
}
