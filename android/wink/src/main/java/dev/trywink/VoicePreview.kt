package dev.trywink

import android.media.MediaDataSource
import android.media.MediaPlayer
import android.view.Gravity
import android.widget.LinearLayout

/** An in-memory preview of the saved M4A. The draft keeps ownership of the bytes. */
internal class VoicePreview(private val ui: NativeStyle, private val clip: Clip, close: () -> Unit) :
    LinearLayout(ui.activity) {

    private var player: MediaPlayer? = null
    private val play = ui.action("Play voice note", R.drawable.wink_play) { toggle() }
    private val clock = ui.label("", 14, ui.ink, ui.semibold)
    private val tick = object : Runnable {
        override fun run() {
            val current = player ?: return
            if (current.isPlaying) {
                showTime(current.currentPosition)
                postDelayed(this, 200)
            }
        }
    }

    init {
        gravity = Gravity.CENTER_VERTICAL
        background = ui.shape(ui.surface, 14)
        val tool = ui.dp(44)
        addView(play, tool, tool)
        addView(clock, LayoutParams(0, -2, 1f))
        addView(ui.action("Close voice preview", R.drawable.wink_close) {
            release()
            close()
        }, tool, tool)
        showTime(0)
    }

    private fun showTime(position: Int) {
        fun time(seconds: Int) = "${seconds / 60}:${(seconds % 60).toString().padStart(2, '0')}"
        clock.text = "${time(position / 1000)} / ${time((clip.durationMs + 999) / 1000)}"
    }

    private fun toggle() {
        if (!isShown || !hasWindowFocus()) return
        try {
            val current = player
            if (current == null) {
                play.isEnabled = false
                val next = MediaPlayer()
                player = next
                next.setOnErrorListener { source, _, _ ->
                    if (source === player) release(failed = true)
                    true
                }
                next.setOnCompletionListener { if (it === player) release() }
                next.setOnPreparedListener {
                    if (it === player) {
                        if (isShown && hasWindowFocus()) start(it) else release()
                    }
                }
                next.setDataSource(VoiceData(clip.bytes))
                next.prepareAsync()
            } else if (current.isPlaying) {
                current.pause()
                removeCallbacks(tick)
                playing(false)
            } else start(current)
        } catch (_: Exception) {
            release(failed = true)
        }
    }

    private fun start(current: MediaPlayer) {
        try {
            current.start()
            playing(true)
            removeCallbacks(tick)
            post(tick)
        } catch (_: IllegalStateException) {
            release(failed = true)
        }
    }

    private fun playing(active: Boolean) {
        play.setImageResource(if (active) R.drawable.wink_pause else R.drawable.wink_play)
        play.contentDescription = if (active) "Pause voice note" else "Play voice note"
        play.tooltipText = play.contentDescription
        play.isEnabled = true
    }

    private fun release(failed: Boolean = false) {
        val current = player
        player = null
        removeCallbacks(tick)
        current?.release()
        playing(false)
        if (failed) clock.text = "Playback unavailable" else showTime(0)
    }

    override fun onDetachedFromWindow() {
        release()
        super.onDetachedFromWindow()
    }

    override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
        super.onWindowFocusChanged(hasWindowFocus)
        if (!hasWindowFocus) release()
    }

    override fun onVisibilityAggregated(isVisible: Boolean) {
        super.onVisibilityAggregated(isVisible)
        if (!isVisible) release()
    }
}

private class VoiceData(private val bytes: ByteArray) : MediaDataSource() {
    override fun getSize() = bytes.size.toLong()
    override fun close() = Unit

    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
        if (size == 0) return 0
        if (position < 0 || position >= bytes.size) return -1
        val count = minOf(size, bytes.size - position.toInt())
        bytes.copyInto(buffer, offset, position.toInt(), position.toInt() + count)
        return count
    }
}
