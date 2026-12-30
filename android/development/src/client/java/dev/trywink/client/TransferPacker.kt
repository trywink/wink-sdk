package dev.trywink.client

import dev.trywink.transfer.WinkTransfer
import java.io.File

/** The native file API runs on the delivery worker, before sealing. */
internal class TransferPacker(cache: File) {
    private val scratch = File(cache, "wink-transfer-v1")

    // A killed worker cannot run its finally block. Clear abandoned input on next launch.
    fun cleanup() = synchronized(lock) { scratch.deleteRecursively() }

    fun pack(mime: String, bytes: ByteArray): ByteArray? = synchronized(lock) {
        try {
            if (!scratch.deleteRecursively() || !scratch.mkdirs()) return null
            val input = File(scratch, "source")
            val media = when (mime) {
                "image/png" -> WinkTransfer.Media.Png(input)
                "audio/mp4" -> WinkTransfer.Media.Audio(input)
                "video/mp4" -> WinkTransfer.Media.Video(input)
                else -> return null
            }
            input.writeBytes(bytes)
            val packet = WinkTransfer.compress(media, File(scratch, "packet")).file
            if (packet.length() in 8L until bytes.size.toLong()) packet.readBytes() else null
        } catch (_: Exception) {
            null
        } catch (_: LinkageError) {
            // The official library ships only for supported Android ABIs.
            null
        } finally {
            scratch.deleteRecursively()
        }
    }

    private companion object { val lock = Any() }
}
