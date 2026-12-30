package dev.trywink.client

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import java.net.HttpURLConnection
import java.nio.ByteBuffer
import javax.crypto.Cipher
import org.bouncycastle.util.encoders.Hex

/** Local capture and single-part recordings, sealed before the first network request. */
internal class MediaUpload(private val bytes: ByteArray, private val type: Type = Type.PNG, private val durationMs: Int? = null, voice: MediaUpload? = null,
    private val zone: dev.trywink.RecordingZone? = null, screenshot: ByteArray? = null) {
    enum class Type(val media: String, val filename: String, val mime: String) {
        PNG("screenshot", "capture.png", "image/png"),
        M4A("audio", "voice.m4a", "audio/mp4"),
        MP4("video", "recording.mp4", "video/mp4")
    }

    /** Relay policy charges the entire envelope to each media type it carries. */
    data class Policy(
        val video: Int = 8_000_000, val screenshot: Int = 5_000_000, val audio: Int = 1_000_000,
        val videoSeconds: Int = 45, val audioSeconds: Int = 60, val textWireBytes: Int = 10_000
    ) {
        fun check(type: Type, sealedBytes: Int, durationMs: Int?, envelope: Int) {
            require(envelope > 0 && sealedBytes > 0)
            val limit = when (type) {
                Type.PNG -> screenshot
                Type.M4A -> audio
                Type.MP4 -> video
            }
            require(sealedBytes.toLong() + envelope <= limit)
            if (type != Type.PNG) {
                val seconds = if (type == Type.MP4) videoSeconds else audioSeconds
                require(checkNotNull(durationMs).toLong() in 1..seconds * 1000L)
            }
        }
    }

    private val recording = type == Type.MP4
    // A movie can carry an explicitly selected still and an independent voice note.
    private val next = if (screenshot == null) voice else {
        require(recording)
        MediaUpload(screenshot, voice = voice)
    }

    init {
        if (voice != null) {
            require(type != Type.M4A && voice.type == Type.M4A && voice.next == null)
        }
        require(bytes.size.toLong() + (screenshot?.size ?: 0) + (voice?.bytes?.size ?: 0) <= 8_000_000)
        require(bytes.size in 8..(if (type == Type.MP4) 8_000_000 else 5_000_000))
        if (type == Type.PNG) {
            require(durationMs == null && bytes.copyOf(8).contentEquals(Hex.decode("89504e470d0a1a0a")))
        } else {
            require(durationMs != null && durationMs > 0 && bytes.size >= 12)
            require(bytes.copyOfRange(4, 12).decodeToString() == if (recording) "ftypisom" else "ftypM4A ")
        }
    }

    class Uploaded(val header: ByteArray, val metadata: JsonObject)

    fun prepare(key: ByteArray, pack: ((String, ByteArray) -> ByteArray?)? = null,
                voiceKey: () -> ByteArray = { error("Missing voice key") }): Upload {
        val packet = pack?.invoke(type.mime, bytes)?.takeIf { it.size in 8 until bytes.size }
        val payload = packet ?: bytes
        return try {
            Upload(type, durationMs, payload.size, key, seal(payload, key), sourceSize = packet?.let { bytes.size }, zone = zone)
                .apply { extra = next?.prepare(voiceKey(), pack, voiceKey) }
        } finally { packet?.fill(0) }
    }

    /** No bearer token or expiring URL goes in the protected journal. */
    class Upload(
        private val type: Type, private val durationMs: Int?, private val originalSize: Int,
        private val key: ByteArray, private val content: ByteArray,
        private var reservation: String = "", private var etag: String = "",
        private val sourceSize: Int? = null, private val zone: dev.trywink.RecordingZone? = null
    ) {
        init {
            require(zone == null || type == Type.MP4)
            require(originalSize in 8..(if (type == Type.MP4) 8_000_000 else 5_000_000) && key.size == 32)
            require(sourceSize == null || sourceSize in (originalSize + 1)..(if (type == Type.MP4) 8_000_000 else 5_000_000))
            require(content.size == originalSize + ((originalSize + 1048575) / 1048576) * 16)
            require(if (type == Type.PNG) durationMs == null else durationMs != null && durationMs > 0)
            require(reservation.isEmpty() || reservation.matches(Regex("[0-9a-f]{32}")))
            require(etag.isEmpty() || (reservation.isNotEmpty() && etag.split('\n').let { it.size <= 2 && it.all { tag -> tag.length in 1..256 } }))
        }

        var extra: Upload? = null
            set(value) {
                if (value != null) {
                    require(type != Type.M4A && (value.type == Type.M4A || type == Type.MP4 && value.type == Type.PNG))
                    require((sourceSize ?: originalSize) + value.parts().sumOf { it.sourceSize ?: it.originalSize } <= 8_000_000)
                }
                field = value
            }
        fun parts(): List<Upload> = listOfNotNull(this, extra, extra?.extra)
        val packed get() = parts().any { it.sourceSize != null }
        val reservationId get() = reservation

        fun recording(): JsonObject? = if (type != Type.MP4) null else JsonObject().apply {
            addProperty("kind", "screen")
            addProperty("duration", checkNotNull(durationMs) / 1000.0)
            zone?.let {
                add("zone", JsonObject().apply {
                    addProperty("x", it.x)
                    addProperty("y", it.y)
                    addProperty("width", it.width)
                    addProperty("height", it.height)
                })
            }
        }

        fun encode(): ByteArray {
            if (extra == null) return single()
            // Preserve the two-file layout. Only the last part consumes the remainder.
            val files = parts().map { it.single() }
            return try {
                val out = ByteBuffer.allocate(4 * files.size + files.sumOf { it.size })
                out.putInt(if (files.size == 2) PAIR else TRIPLE)
                files.forEachIndexed { index, bytes ->
                    if (index != files.lastIndex) out.putInt(bytes.size)
                    out.put(bytes)
                }
                out.array()
            } finally { files.forEach { it.fill(0) } }
        }

        private fun single(): ByteArray {
            val tag = etag.encodeToByteArray()
            val id = reservation.encodeToByteArray()
            return ByteBuffer.allocate(52 + content.size + tag.size + id.size +
                (if (sourceSize == null) 0 else 8) + (if (zone == null) 0 else 20))
                .apply { if (zone != null) putInt(-4).putFloat(zone.x).putFloat(zone.y).putFloat(zone.width).putFloat(zone.height) }
                .apply { if (sourceSize != null) putInt(-3).putInt(sourceSize) }
                .putInt(type.ordinal).putInt(durationMs ?: 0).putInt(originalSize).put(key)
                .putInt(id.size).put(id).putInt(tag.size).put(tag).put(content).array()
        }

        fun prepareAgain(newKey: ByteArray, voiceKey: () -> ByteArray = { error("Missing voice key") }): Upload {
            val plain = ByteBuffer.allocate(originalSize)
            try {
                var offset = 0
                var index = 0
                while (offset < content.size) {
                    val end = minOf(content.size, offset + 1048576 + 16)
                    val iv = nonce(index++, end == content.size)
                    val part = gcm(Cipher.DECRYPT_MODE, key, iv, byteArrayOf(), content.copyOfRange(offset, end))
                    try { plain.put(part) } finally { part.fill(0) }
                    offset = end
                }
                require(!plain.hasRemaining())
                val next = if (sourceSize == null) MediaUpload(plain.array(), type, durationMs, zone = zone).prepare(newKey)
                    else Upload(type, durationMs, originalSize, newKey, seal(plain.array(), newKey), sourceSize = sourceSize, zone = zone)
                return next.also {
                    it.extra = extra?.prepareAgain(voiceKey(), voiceKey)
                }
            } finally { plain.array().fill(0) }
        }

        fun validate(policy: Policy, envelope: Int) {
            policy.check(type, content.size, durationMs, envelope)
            extra?.validate(policy, envelope)
        }

        fun clear() { key.fill(0); content.fill(0); extra?.clear() }

        fun upload(relay: RelayOrigin, checkpoint: () -> Unit, refresh: (String) -> JsonObject?,
                   post: (String, Int, JsonObject) -> JsonObject): Uploaded {
            val recording = type == Type.MP4
            if (etag.isEmpty() || (content.size > 5 * 1024 * 1024 && !etag.contains('\n'))) {
                val parts = if (reservation.isEmpty()) {
                    val response = post("files", 201, JsonObject().apply {
                        addProperty("mediaType", type.media)
                        addProperty("recording", recording)
                        durationMs?.let { addProperty("durationMs", it) }
                        addProperty("size", content.size)
                    })
                    reservation = response["id"].asString.also { require(it.matches(Regex("[0-9a-f]{32}"))) }
                    checkpoint()
                    response
                } else refresh("files/" + reservation + "/upload")
                if (parts != null) {
                    val size = parts.getAsJsonPrimitive("partSize").asBigDecimal.intValueExact()
                    val addresses = parts.getAsJsonArray("parts")
                    require(size == 5 * 1024 * 1024 || (size in 5 * 1024 * 1024..64 * 1024 * 1024 && size >= content.size))
                    require(addresses.size() == (content.size + size - 1) / size)
                    val tags = if (etag.isEmpty()) mutableListOf() else etag.split('\n').toMutableList()
                    require(tags.size <= addresses.size())
                    for (index in tags.size until addresses.size()) {
                        val bytes = content.copyOfRange(index * size, minOf((index + 1) * size, content.size))
                        val tag = put(relay, addresses[index].asString, bytes)
                        require('\n' !in tag)
                        tags.add(tag)
                        etag = tags.joinToString("\n")
                        checkpoint()
                    }
                }
            }
            val id = reservation
            // After a lost PUT response the relay may already have the complete object.
            // Renewal then returns 404. Only a successful completion can confirm it.
            post("files/" + id + "/complete", 204, JsonObject().apply {
                add("etags", JsonArray().apply { if (etag.isNotEmpty()) etag.split('\n').forEach { add(it) } })
            })
            return description(id)
        }

        /** A reservation is always 32 hexadecimal characters, including on retry. */
        fun description(id: String = "0".repeat(32)): Uploaded {
            val recording = type == Type.MP4
            val file = JsonObject().apply {
                addProperty("id", id)
                if (sourceSize != null) {
                    addProperty("transfer", "wnkt1")
                    addProperty("sourceSize", sourceSize)
                }
                addProperty("key", Hex.toHexString(key))
                addProperty("sha256", Hex.toHexString(sha(content)))
                addProperty("size", content.size)
            }
            val metadata = JsonObject().apply {
                addProperty("name", type.filename)
                addProperty("contentType", type.mime)
                addProperty("size", originalSize)
                add("file", file)
            }
            val header = ByteBuffer.allocate(25).put(Hex.decode(id)).putLong(content.size.toLong()).put(if (recording) 1 else 0).array()
            return Uploaded(header, metadata)
        }
    }

    companion object {
        @Volatile var packer: ((String, ByteArray) -> ByteArray?)? = null
        // -3 and -4 already prefix packed data and recording coordinates.
        private const val PAIR = -2
        private const val TRIPLE = -5
        const val MAX_UPLOAD = 8_002_000

        fun restore(data: ByteArray): Upload {
            require(data.size in 52..MAX_UPLOAD)
            val input = ByteBuffer.wrap(data)
            val count = when (input.getInt(0)) {
                PAIR -> 2
                TRIPLE -> 3
                else -> return single(input)
            }
            input.int
            val files = List(count) { index ->
                if (index == count - 1) single(input) else {
                    val size = input.int
                    require(size in 52..input.remaining() - 52)
                    val part = input.slice().apply { limit(size) }
                    input.position(input.position() + size)
                    single(part)
                }
            }
            for (index in files.lastIndex downTo 1) files[index - 1].extra = files[index]
            return files.first()
        }

        private fun single(input: ByteBuffer): Upload {
            fun load(count: Int) = ByteArray(count).also { input.get(it) }
            fun string(max: Int): String {
                require(input.remaining() >= 4)
                val size = input.int
                require(size in 0..minOf(max, input.remaining()))
                return load(size).decodeToString(throwOnInvalidSequence = true)
            }
            val zone = if (input.getInt(input.position()) == -4) {
                input.int
                dev.trywink.RecordingZone(input.float, input.float, input.float, input.float)
            } else null
            val sourceSize = if (input.getInt(input.position()) == -3) { input.int; input.int } else null
            val type = requireNotNull(Type.entries.getOrNull(input.int))
            val duration = input.int.takeUnless { it == 0 }
            val size = input.int
            val key = load(32)
            val id = string(32)
            val tag = string(1024)
            return Upload(type, duration, size, key, load(input.remaining()), id, tag, sourceSize, zone)
        }

        private fun nonce(index: Int, last: Boolean) = ByteBuffer.allocate(12).apply {
            position(7)
        }.putInt(index).put(if (last) 1 else 0).array()

        internal fun seal(bytes: ByteArray, key: ByteArray): ByteArray {
            val chunk = 1048576
            val count = maxOf(1, (bytes.size + chunk - 1) / chunk)
            val output = ByteBuffer.allocate(bytes.size + count * 16)
            for (index in 0 until count) {
                val nonce = nonce(index, index == count - 1)
                val plain = bytes.copyOfRange(index * chunk, minOf((index + 1) * chunk, bytes.size))
                try { output.put(gcm(Cipher.ENCRYPT_MODE, key, nonce, byteArrayOf(), plain)) }
                finally { plain.fill(0) }
            }
            return output.array()
        }

        /** Upload capabilities never receive the session bearer or follow redirects. */
        private fun put(relay: RelayOrigin, raw: String, content: ByteArray): String {
            val connection = relay.connection(raw)
            try {
                connection.instanceFollowRedirects = false
                connection.useCaches = false
                connection.connectTimeout = 8000
                connection.readTimeout = 8000
                connection.doOutput = true
                connection.requestMethod = "PUT"
                connection.setFixedLengthStreamingMode(content.size)
                connection.outputStream.use { it.write(content) }
                if (connection.responseCode == 429) {
                    val bytes = ByteArray(16385)
                    val length = requireNotNull(connection.errorStream).use { input ->
                        var n = 0
                        while (n < bytes.size) {
                            val count = input.read(bytes, n, bytes.size - n)
                            if (count < 0) break
                            n += count
                        }
                        n
                    }
                    require(length < bytes.size)
                    val error = com.google.gson.JsonParser.parseString(bytes.decodeToString(0, length)).asJsonObject
                    if (error["error"].asString == "suspended") {
                        val deadline = error.getAsJsonPrimitive("retryAt")
                        require(deadline.isNumber)
                        throw DeviceClient.Suspended(deadline.asBigDecimal.longValueExact().also { require(it > 0) })
                    }
                }
                require(connection.responseCode in 200..299)
                return checkNotNull(connection.getHeaderField("ETag")).also { require(it.length in 1..256) }
            } finally { connection.disconnect() }
        }
    }
}
