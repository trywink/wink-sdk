package dev.trywink

import android.graphics.Bitmap
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteOrder
import java.util.concurrent.Executors

/** The host supplies mono 16 kHz PCM. Fill one block on the worker thread, without blocking.
 * Return false to abort. Wink never opens an input device or requests a permission. */
fun interface WinkPcmSource {
    fun read(samples: ShortArray): Boolean
}

internal data class RecordingZone(val x: Float, val y: Float, val width: Float, val height: Float) {
    init {
        require(x.isFinite() && y.isFinite() && width.isFinite() && height.isFinite())
        require(x >= 0 && y >= 0 && width > 0 && height > 0)
    }
}

internal class Clip @JvmOverloads constructor(val bytes: ByteArray, val durationMs: Int, val zone: RecordingZone? = null)
internal class Recordings(val video: Clip? = null, val voice: Clip? = null)

internal interface RecordingDelivery {
    val supportsStillWithVideo: Boolean get() = false
    fun sendRecording(text: String, image: Bitmap?, media: Recordings, continuing: Boolean, saved: () -> Unit): Boolean
}

/** One bounded encode at a time. Only the main thread may sample the activity or accept a result. */
internal class Recording @JvmOverloads constructor(
    private val cache: File, private val source: WinkPcmSource?, private val allowed: () -> Boolean,
    private val snapshot: () -> Bitmap?, private val tick: (Int) -> Unit,
    private val soundtrack: WinkPcmSource? = null, private val level: ((Float) -> Unit)? = null,
    private val done: (Clip?) -> Unit
) {
    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val limit = if (source == null) 45 else 60
    private var start = 0L
    private var encoder: Encoder? = null
    private var narration: Encoder? = null
    private var nextVideo = 0L
    private val provider = source ?: soundtrack
    private val meter = if (level != null) VoiceMeter() else null
    val accepting get() = !closed && !stopped
    // Only the serial worker touches the failure gate. Stop queues behind the last submitted input.
    private var failed = false
    private var written = 0
    @Volatile private var stopped = false
    @Volatile private var closed = false
    private var frames = 0
    private val next = Runnable { sample() }

    fun begin() {
        start = SystemClock.elapsedRealtime()
        sample()
    }

    private fun sample() {
        if (closed || stopped) return
        val elapsed = SystemClock.elapsedRealtime() - start
        if (!allowed()) return fail()
        if (elapsed >= limit * 1000L || source != null && frames >= MAX_PCM_BLOCKS ||
            soundtrack != null && frames >= 45000 / 64 - 2) return finish()
        tick((elapsed / 1000).toInt())
        val videoDue = source == null && elapsed >= nextVideo
        val bitmap = if (videoDue) snapshot() else null
        if (videoDue) nextVideo = (elapsed / 100 + 1) * 100
        if (!allowed() || bitmap == null && videoDue) {
            bitmap?.recycle()
            return fail()
        }
        val number = frames++
        worker.execute {
            val ok = try {
                if (closed || stopped) return@execute
                val writer = encoder ?: Encoder(cache, bitmap).also { encoder = it }
                // Starting the codec can outlive the activity. Admit input only after startup.
                if (bitmap != null) {
                    if (closed || stopped) return@execute
                    writer.frame(bitmap, elapsed * 1000)
                }
                if (provider != null) {
                    if (closed || stopped) return@execute
                    val audio = if (source != null) writer else narration ?: Encoder(cache, null).also { narration = it }
                    val block = ShortArray(1024)
                    if (closed || stopped) return@execute
                    try {
                        check(provider.read(block))
                        // Stop drains an admitted read, whereas cancellation discards it.
                        if (closed) return@execute
                        meter?.add(block) { value ->
                            main.post { if (accepting) level?.invoke(value) }
                        }
                        audio.pcm(block, number)
                    } finally { block.fill(0) }
                }
                written++
                true
            } catch (_: Exception) { failed = true; false } finally { bitmap?.recycle() }
            main.post {
                if (!closed && !stopped) {
                    if (!ok) fail()
                    else {
                        val target = if (provider == null) elapsed + 100 else frames * 64L
                        main.postDelayed(next, (start + target - SystemClock.elapsedRealtime()).coerceAtLeast(0))
                    }
                }
            }
        }
    }

    fun finish() {
        if (closed || stopped) return
        stopped = true
        main.removeCallbacks(next)
        val elapsed = (SystemClock.elapsedRealtime() - start).toInt().coerceIn(1, limit * 1000)
        worker.execute {
            if (closed) return@execute
            val result = try {
                val video = encoder
                when {
                    failed || written == 0 || video == null -> null
                    soundtrack == null -> video.finish(if (source == null) elapsed else written * 64)
                    else -> {
                        val audio = checkNotNull(narration)
                        video.complete(elapsed)
                        audio.complete(written * 64)
                        video.combine(cache, audio)
                    }
                }
            } catch (_: Exception) { null }
            main.post {
                if (!closed) {
                    cancel()
                    done(result?.takeIf { allowed() })
                }
            }
        }
    }

    private fun fail() {
        cancel()
        done(null)
    }

    fun cancel() {
        if (closed) return
        closed = true
        main.removeCallbacks(next)
        worker.execute { try { encoder?.close() } finally { narration?.close() } }
        worker.shutdown()
    }

    companion object {
        // Leave headroom for AAC priming and padding, then check the actual muxed duration.
        const val MAX_PCM_BLOCKS = 60000 / 64 - 3

        fun size(width: Int, height: Int): Pair<Int, Int> {
            val scale = minOf(1.0, 1280.0 / maxOf(width, height), 720.0 / minOf(width, height))
            return (width * scale / 2).toInt() * 2 to (height * scale / 2).toInt() * 2
        }
    }

    /** Mux into an unlinked private file descriptor. Even a crash leaves no named media file. */
    private class Encoder(cache: File, first: Bitmap?) {
        private val audio = first == null
        private val size = if (first == null) 0 to 0 else Recording.size(first.width, first.height)
        private val w = size.first
        private val h = size.second
        private val pixels = IntArray(w * h)
        private val file = temporary(cache)
        private fun temporary(cache: File) = File.createTempFile("wink-", ".tmp", cache).let { path ->
            val handle = RandomAccessFile(path, "rw")
            if (!path.delete()) { handle.close(); error("No anonymous storage") }
            handle
        }
        private val muxer: MediaMuxer
        private val codec: MediaCodec
        private val info = MediaCodec.BufferInfo()
        private var track = -1
        private var samples = 0

        init {
            try {
                muxer = MediaMuxer(file.fd, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
                try {
                    val format = if (audio) MediaFormat.createAudioFormat("audio/mp4a-latm", 16000, 1).apply {
                        setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
                        setInteger(MediaFormat.KEY_BIT_RATE, 48000)
                    } else MediaFormat.createVideoFormat("video/avc", w, h).apply {
                        setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible)
                        setInteger(MediaFormat.KEY_FRAME_RATE, 10)
                        setInteger(MediaFormat.KEY_BIT_RATE, 1100000)
                        setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
                    }
                    codec = MediaCodec.createEncoderByType(checkNotNull(format.getString(MediaFormat.KEY_MIME)))
                    try {
                        codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
                        codec.start()
                    } catch (e: Exception) { codec.release(); throw e }
                } catch (e: Exception) { muxer.release(); throw e }
            } catch (e: Exception) { file.close(); throw e }
        }

        private fun input(): Int {
            repeat(50) {
                drain(false)
                val index = codec.dequeueInputBuffer(10000)
                if (index >= 0) return index
            }
            error("Encoder stalled")
        }

        fun pcm(shorts: ShortArray, number: Int) {
            val index = input()
            checkNotNull(codec.getInputBuffer(index)).order(ByteOrder.nativeOrder()).asShortBuffer().put(shorts)
            codec.queueInputBuffer(index, 0, 2048, number * 64000L, 0)
        }

        fun frame(image: Bitmap, timeUs: Long) {
            val scaled = Bitmap.createScaledBitmap(image, w, h, true)
            scaled.getPixels(pixels, 0, w, 0, 0, w, h)
            if (scaled !== image) scaled.recycle()
            val index = input()
            val planes = checkNotNull(codec.getInputImage(index)).planes
            val y = planes[0].buffer
            val u = planes[1].buffer
            val v = planes[2].buffer
            for (row in 0 until h) {
                val luma = row * planes[0].rowStride
                val chroma = row / 2 * planes[1].rowStride
                val stride = planes[1].pixelStride
                for (col in 0 until w) {
                    val rgb = pixels[row * w + col]
                    val red = rgb shr 16 and 255
                    val green = rgb shr 8 and 255
                    val blue = rgb and 255
                    y.put(luma + col, (((66 * red + 129 * green + 25 * blue + 128) shr 8) + 16).toByte())
                    if ((row or col) and 1 == 0) {
                        val pos = chroma + col / 2 * stride
                        u.put(pos, (((-38 * red - 74 * green + 112 * blue + 128) shr 8) + 128).toByte())
                        v.put(pos, (((112 * red - 94 * green - 18 * blue + 128) shr 8) + 128).toByte())
                    }
                }
            }
            codec.queueInputBuffer(index, 0, w * h * 3 / 2, timeUs, 0)
        }

        private fun drain(end: Boolean) {
            val deadline = SystemClock.elapsedRealtime() + 2000
            while (SystemClock.elapsedRealtime() < deadline) {
                val index = codec.dequeueOutputBuffer(info, if (end) 20000L else 0L)
                when {
                    index == MediaCodec.INFO_TRY_AGAIN_LATER -> if (!end) return
                    index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                        track = muxer.addTrack(codec.outputFormat)
                        muxer.start()
                    }
                    index >= 0 -> {
                        if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                            muxer.writeSampleData(track, checkNotNull(codec.getOutputBuffer(index)), info)
                            samples++
                        }
                        codec.releaseOutputBuffer(index, false)
                        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return
                    }
                }
            }
            error("Encoder timed out")
        }

        fun finish(ms: Int): Clip {
            complete(ms)
            return read(file, false)
        }

        fun complete(ms: Int) {
            codec.queueInputBuffer(input(), 0, 0, ms * 1000L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
            drain(true)
            check(samples > 0)
            if (!audio) {
                // Specify the final frame duration instead of repeating an arbitrary previous interval.
                info.set(0, 0, ms * 1000L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                muxer.writeSampleData(track, java.nio.ByteBuffer.allocateDirect(1), info)
            }
            muxer.stop()
        }

        /** Remux the two encoded tracks directly, without transcoding or named files. */
        fun combine(cache: File, sound: Encoder): Clip = temporary(cache).use { output ->
            val video = MediaExtractor()
            val voice = MediaExtractor()
            try {
                video.setDataSource(file.fd)
                voice.setDataSource(sound.file.fd)
                val target = MediaMuxer(output.fd, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
                try {
                    val movie = video.getTrackFormat(0)
                    val movieId = target.addTrack(movie)
                    val audioId = target.addTrack(voice.getTrackFormat(0))
                    target.start()
                    video.selectTrack(0)
                    voice.selectTrack(0)
                    val data = java.nio.ByteBuffer.allocateDirect(1024 * 1024)
                    while (video.sampleTime >= 0 || voice.sampleTime >= 0) {
                        val fromVideo = voice.sampleTime < 0 || video.sampleTime in 0..voice.sampleTime
                        val input = if (fromVideo) video else voice
                        data.clear()
                        val size = input.readSampleData(data, 0)
                        check(size > 0)
                        val key = input.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0
                        info.set(0, size, input.sampleTime, if (key) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0)
                        target.writeSampleData(if (fromVideo) movieId else audioId, data, info)
                        input.advance()
                    }
                    info.set(0, 0, movie.getLong(MediaFormat.KEY_DURATION), MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                    target.writeSampleData(movieId, data, info)
                    target.stop()
                } finally { target.release() }
                read(output, true)
            } finally { video.release(); voice.release() }
        }

        private fun read(file: RandomAccessFile, combined: Boolean): Clip {
            val extractor = MediaExtractor()
            val duration = try {
                extractor.setDataSource(file.fd)
                check(extractor.trackCount == if (combined) 2 else 1)
                val us = (0 until extractor.trackCount).maxOf {
                    extractor.getTrackFormat(it).getLong(MediaFormat.KEY_DURATION).also { value -> check(value > 0) }
                }
                check(us in 1L..(if (audio) 60000000L else 45000000L))
                ((us + 999) / 1000).toInt()
            } finally { extractor.release() }
            check(file.length() in 12L..(if (audio) 990000L else 6900000L))
            val data = ByteArray(file.length().toInt())
            file.seek(0)
            file.readFully(data)
            check(data.copyOfRange(4, 8).decodeToString() == "ftyp")
            // Android writes mp42 for both audio-only and video ISO base media containers.
            (if (audio) "M4A " else "isom").encodeToByteArray().copyInto(data, 8)
            return Clip(data, duration)
        }

        fun close() {
            try { codec.release() } finally { try { muxer.release() } finally { file.close() } }
        }
    }
}

internal fun NativeStyle.recordAction(audio: Boolean, start: (Boolean) -> Unit): android.widget.ImageButton {
    val enabled = Wink.delivery is RecordingDelivery && Wink.delivery?.state != Delivery.State.REVOKED &&
        (!audio || Wink.pcm != null)
    val name = if (audio) (if (enabled) "Record voice" else "Voice unavailable")
        else (if (enabled) "Record screen" else "Recording unavailable")
    return action(name, if (audio) R.drawable.wink_voice else R.drawable.wink_record,
        if (!enabled) iconMuted else if (audio || dark) ink else null) { start(audio) }.apply { isEnabled = enabled }
}

internal fun NativeStyle.attachment(media: Recordings, remove: () -> Unit) =
    android.widget.FrameLayout(activity).apply {
        val tools = android.widget.LinearLayout(activity)
        tools.gravity = android.view.Gravity.CENTER_VERTICAL
        addView(tools, -1, -2)
        media.voice?.let { clip ->
            tools.addView(action("Voice note", R.drawable.wink_play) {
                tools.visibility = android.view.View.GONE
                val preview = VoicePreview(this@attachment, clip) {
                    removeViewAt(1)
                    tools.visibility = android.view.View.VISIBLE
                }
                addView(preview, -1, -2)
            }, dp(44), dp(44))
        }
        val descriptions = listOfNotNull(media.video?.let { "Video · ${(it.durationMs + 999) / 1000}s" },
            media.voice?.let { "Voice · ${(it.durationMs + 999) / 1000}s" })
        tools.addView(label(descriptions.joinToString("   "), 14, ink, semibold),
            android.widget.LinearLayout.LayoutParams(0, -2, 1f))
        tools.addView(action("Remove recording", R.drawable.wink_erase, run = remove), dp(44), dp(44))
    }
