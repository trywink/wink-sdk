package dev.trywink

import android.graphics.Canvas
import android.graphics.Paint
import android.view.View

/** Draw at the display density. The latest 64 readings stay local to this note. */
@android.annotation.SuppressLint("ViewConstructor")
internal class Waveform(private val ui: NativeStyle) : View(ui.activity) {
    private val levels = FloatArray(64)
    private var heard = 0
    private var next = 0
    private val bar = ui.dp(4).toFloat()
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)

    init { importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO }

    fun add(level: Float) {
        levels[next] = level
        next = (next + 1) % levels.size
        heard = minOf(levels.size, heard + 1)
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        val count = maxOf(6, ((width + bar) / (2 * bar)).toInt())
        val visible = minOf(count, heard)
        val start = width - (2 * count - 1) * bar
        for (i in 0 until count) {
            val level = if (i < visible) levels[(next + levels.size - visible + i) % levels.size] else 0f
            val left = start + i * 2 * bar
            val half = bar + (height / 2f - bar) * level
            fill.color = if (i < visible) ui.pink else ui.muted
            canvas.drawRoundRect(left, height / 2f - half, left + bar, height / 2f + half, bar / 2, bar / 2, fill)
        }
    }
}
