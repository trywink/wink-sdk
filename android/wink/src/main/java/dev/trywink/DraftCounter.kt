package dev.trywink

import android.annotation.SuppressLint
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.icu.text.BreakIterator
import android.view.Gravity
import android.widget.TextView
import java.util.Locale

/** Use the negotiated limits without normalizing or truncating the draft. */
@SuppressLint("ViewConstructor") // Built in code with the overlay theme, never inflated from XML.
internal class DraftCounter(private val style: NativeStyle) : TextView(style.activity) {
    private val graphemes = BreakIterator.getCharacterInstance(Locale.ROOT)
    private val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        strokeWidth = this@DraftCounter.style.dp(2).toFloat()
        style = Paint.Style.STROKE
    }
    var valid = true
        private set
    private var fraction = 0f

    init {
        typeface = style.semibold
        gravity = Gravity.CENTER
        textSize = 11f
    }

    fun count(value: String) {
        graphemes.setText(value)
        val policy = TextPolicy.current
        var remaining = policy.characters
        while (graphemes.next() != BreakIterator.DONE) remaining--
        val bytes = policy.bytes - value.toByteArray(Charsets.UTF_8).size
        val showBytes = remaining >= 0 && bytes < remaining
        val left = if (showBytes) bytes else remaining
        valid = left >= 0
        fraction = 1f - left.coerceAtLeast(0) / (if (showBytes) policy.bytes.toFloat() else policy.characters.toFloat())
        contentDescription = if (showBytes) "Bytes remaining: $left" else "Characters remaining: $left"
        text = if (left <= 20) left.toString() + (if (showBytes) " B" else "") else ""
        setTextColor(when {
            left <= 0 -> Color.rgb(220, 38, 38)
            left <= 20 -> style.warning
            else -> style.pink
        })
        invalidate()
    }

    override fun onDraw(canvas: Canvas) {
        val radius = style.dp(if (fraction >= 1f) 16 else if (text.isNotEmpty()) 13 else 10).toFloat()
        val x = width / 2f
        val y = height / 2f
        val color = currentTextColor
        ring.strokeCap = Paint.Cap.ROUND
        ring.color = style.edge
        canvas.drawCircle(x, y, radius, ring)
        ring.color = color
        canvas.drawArc(x - radius, y - radius, x + radius, y + radius, -90f, fraction * 360f, false, ring)
        super.onDraw(canvas)
    }
}
