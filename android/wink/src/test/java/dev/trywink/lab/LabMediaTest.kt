package dev.trywink.lab

import com.google.gson.JsonParser
import java.io.File
import org.bouncycastle.util.encoders.Hex
import org.junit.Assert.*
import org.junit.Test

class LabMediaTest {
    @Test fun allPublishedFileVectors() {
        val data = JsonParser.parseString(File("../../docs/vectors/sealed-1/files.json").readText()).asJsonObject
        val vectors = data.getAsJsonArray("vectors")
        assertEquals(3, vectors.size())
        for (element in vectors) {
            val row = element.asJsonObject
            val source = ByteArray(row["plaintextSize"].asInt) { (it % 251).toByte() }
            val content = LabMedia.seal(source, Hex.decode(row["key"].asString))
            assertEquals(row["ciphertextSize"].asInt, content.size)
            assertEquals(row["sha256"].asString, Hex.toHexString(sha(content)))
        }
    }

    @Test fun rejectMismatchedSyntheticRecordings() {
        val audio = Hex.decode("0000001c667479704d344120")
        val video = Hex.decode("000000206674797069736f6d")
        assertThrows(IllegalArgumentException::class.java) { LabMedia(audio, LabMedia.Type.MP4, 1000) }
        assertThrows(IllegalArgumentException::class.java) { LabMedia(video, LabMedia.Type.M4A, 1000) }
        assertThrows(IllegalArgumentException::class.java) { LabMedia(audio, LabMedia.Type.M4A) }
        assertThrows(IllegalArgumentException::class.java) { LabMedia(video, LabMedia.Type.MP4, 0) }
        assertThrows(IllegalArgumentException::class.java) { LabMedia(audio) }
    }

    @Test fun noCrossOriginOrAmbiguousUploadTargets() {
        val base = "http://127.0.0.1:1234"
        assertEquals(base + "/upload", LabMedia.target(base, base + "/upload").toString())
        for (target in listOf("http://127.0.0.1:1235", "https://127.0.0.1:1234", "http://x@127.0.0.1:1234",
            "http://localhost:1234", base + "/upload#text")) {
            assertThrows(IllegalArgumentException::class.java) { LabMedia.target(base, target) }
        }
        assertThrows(IllegalArgumentException::class.java) { LabMedia(ByteArray(16)) }
    }
}
