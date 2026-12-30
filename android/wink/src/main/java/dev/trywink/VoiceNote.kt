package dev.trywink

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.drawable.InsetDrawable
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout

@android.annotation.SuppressLint("ViewConstructor", "SetTextI18n")
internal class VoiceNote(
    private val ui: NativeStyle, compact: Boolean, capture: android.graphics.Bitmap?, room: Int, canSend: Boolean,
    phone: Boolean, discard: () -> Unit, finish: (Boolean) -> Unit
) : LinearLayout(ui.activity) {
    private fun dp(value: Int) = ui.dp(value)
    val wave = Waveform(ui)
    private val title = ui.label("Voice note", 13, ui.secondary).apply {
        includeFontPadding = false
        minimumHeight = dp(18)
    }
    private val time = ui.label("0:00", if (compact) 24 else 32,
        Color.parseColor(if (ui.dark) "#FF83B4" else "#CD0055"), ui.title)
    private val maximum = ui.label("Maximum 1:00", 13, ui.secondary)
    private val stop = object : View(ui.activity) {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = ui.ink }
        override fun getAccessibilityClassName() = android.widget.Button::class.java.name
        override fun onDraw(canvas: Canvas) {
            canvas.scale(width / 44f, height / 44f)
            paint.style = Paint.Style.STROKE
            paint.strokeWidth = 2f
            canvas.drawCircle(22f, 22f, 10f, paint)
            paint.style = Paint.Style.FILL
            canvas.drawRoundRect(18f, 18f, 26f, 26f, 1.5f, 1.5f, paint)
        }
    }
    private val send = ui.button("Send", canSend) { save(true, finish) }

    private val dismiss = ui.closePanel { save(false, finish) }
    private val erase = ui.action("Discard recording", R.drawable.wink_erase, run = discard)

    private fun save(submit: Boolean, finish: (Boolean) -> Unit) {
        if (!stop.isEnabled) return
        title.text = "Saving recording…"
        dismiss.isEnabled = false
        erase.isEnabled = false
        stop.isEnabled = false
        send.isEnabled = false
        finish(submit)
    }

    fun tick(value: String, spoken: String) {
        time.text = value
        time.contentDescription = spoken
    }

    init {
        orientation = VERTICAL
        background = ui.shape(ui.bg, 22, true)
        setPadding(dp(20), dp(16), dp(20), dp(if (phone) 20 else 16))
        if (!compact) {
            // Like the card X on iOS, stop for review. Only the eraser discards a take.
            val header = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
            header.addView(android.widget.ImageView(context).apply {
                setImageResource(if (capture != null) R.drawable.wink_capture else R.drawable.wink_chat)
                setColorFilter(ui.pink)
            }, dp(24), dp(24))
            header.addView(ui.label(if (capture != null) "Capture ready" else "New instruction", 20, ui.ink, ui.title).apply {
                includeFontPadding = false
                letterSpacing = -0.008f
            }, LayoutParams(0, -2, 1f).apply { marginStart = dp(8) })
            val preview = capture?.let { image ->
                ui.preview(image).also { header.addView(ui.thumbnail(image, it), dp(44), dp(44)) }
            }
            header.addView(dismiss, dp(44), dp(44))
            addView(header, LayoutParams(-1, -2).apply { bottomMargin = dp(if (phone) 12 else 8); if (phone) marginEnd = -dp(4) })
            if (preview != null) addView(preview, -1, dp(136))
        }
        addView(title, -1, -2)
        val stack = room < dp(140) + maximum.paint.measureText(maximum.text.toString())
        val face = LinearLayout(context).apply {
            orientation = if (stack) VERTICAL else HORIZONTAL
            minimumHeight = dp(if (compact) 81 else 104)
            gravity = Gravity.CENTER
            setPadding(dp(15), dp(15), dp(15), dp(15))
            background = ui.shape(ui.surface, 14).apply { setStroke(dp(1), ui.pink) }
        }
        face.addView(wave, LayoutParams(if (stack) -1 else 0, dp(if (compact) 44 else 56), if (stack) 0f else 1f))
        val clock = LinearLayout(context).apply {
            // Reserve the same width at every density, but allow a larger font to take more room.
            if (phone) minimumWidth = dp(89)
            orientation = VERTICAL
            gravity = Gravity.CENTER
            time.includeFontPadding = false
            time.fontFeatureSettings = "tnum"
            addView(time, -2, -2)
            addView(maximum, LayoutParams(-2, -2).apply { topMargin = dp(2) })
        }
        face.addView(clock, LayoutParams(-2, -2).apply { if (!stack) marginStart = dp(12) })
        addView(face, LayoutParams(-1, -2).apply { topMargin = dp(8) })
        val actions = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
        if (!phone) actions.addView(erase, dp(44), dp(44))
        actions.addView(View(context), LayoutParams(0, 1, 1f))
        stop.contentDescription = "Stop recording"
        stop.isFocusable = true
        stop.setOnClickListener { save(false, finish) }
        stop.pressFeedback()
        actions.addView(stop, dp(44), dp(44))
        val ink = if (canSend) Color.rgb(22, 22, 29) else ui.secondary
        val arrow = requireNotNull(context.getDrawable(R.drawable.wink_send)).mutate()
        arrow.setTint(ink)
        arrow.setBounds(0, 0, dp(18), dp(18))
        send.background = InsetDrawable(ui.shape(if (canSend) ui.pink else ui.muted, 18), 0, dp(4), 0, dp(4))
        send.setTextColor(ink)
        send.contentDescription = "Send"
        send.setCompoundDrawables(arrow, null, null, null)
        send.compoundDrawablePadding = dp(6)
        send.setPadding(dp(10), 0, dp(14), 0)
        if (room < dp(190) + send.paint.measureText("Send")) {
            send.text = ""
            send.compoundDrawablePadding = 0
            send.setPadding(dp(13), 0, dp(13), 0)
        }
        actions.addView(send, LayoutParams(-2, dp(44)).apply { marginStart = dp(8) })
        addView(actions, LayoutParams(-1, -2).apply { topMargin = dp(if (phone) 16 else 8) })
    }
}
