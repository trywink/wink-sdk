package dev.trywink

import android.animation.ValueAnimator
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.view.View
import android.widget.Button

/** One 44 dp target around the same 32 dp ring in the inbox and conversation. */
@android.annotation.SuppressLint("ViewConstructor")
internal class ResolveButton(
    private val ui: NativeStyle, result: InboxEntry.Result, private val inCard: Boolean,
    resolve: () -> Unit
) : View(ui.activity) {
    private val success = result == InboxEntry.Result.REPLIED || result == InboxEntry.Result.COMPLETED
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val check = Path().apply { moveTo(-5.5f, 0.5f); lineTo(-1.8f, 4f); lineTo(5.5f, -3.5f) }
    private var ticked = false

    init {
        isFocusable = true
        contentDescription = "Mark as resolved"
        if (!inCard && android.os.Build.VERSION.SDK_INT >= 30) {
            stateDescription = if (success) "Handled" else "Could not be completed"
        }
        setOnClickListener {
            if (ticked) return@setOnClickListener
            ticked = true
            isEnabled = false
            invalidate()
            if (ValueAnimator.areAnimatorsEnabled()) {
                alpha = 0.55f
                animate().alpha(1f).setDuration(150).start()
                postDelayed({ if (isAttachedToWindow) resolve() }, if (inCard) 300 else 200)
            } else resolve()
        }
    }

    override fun getAccessibilityClassName() = Button::class.java.name

    override fun onDraw(canvas: Canvas) {
        canvas.translate(width / 2f, height / 2f)
        canvas.scale(width / 44f, height / 44f)
        stroke.style = if (ticked) Paint.Style.FILL else Paint.Style.STROKE
        stroke.strokeWidth = 2f
        stroke.color = if (ticked) ui.ink else ui.iconMuted
        stroke.alpha = if (isPressed) 110 else 255
        canvas.drawCircle(0f, 0f, if (ticked) 16f else 15f, stroke)
        if (!ticked && inCard) return
        if (!ticked) {
            canvas.translate(13f, 13f)
            stroke.style = Paint.Style.FILL
            stroke.color = ui.surface
            canvas.drawCircle(0f, 0f, 10f, stroke)
            stroke.color = if (success) ui.success else ui.pink
            canvas.drawCircle(0f, 0f, 8f, stroke)
            canvas.scale(0.58f, 0.58f)
        }
        stroke.color = if (ticked || success) ui.bg else android.graphics.Color.rgb(22, 22, 29)
        stroke.style = Paint.Style.STROKE
        stroke.strokeWidth = if (ticked) 2.5f else 3f
        if (ticked || success) canvas.drawPath(check, stroke)
        else {
            canvas.drawLine(0f, -6f, 0f, 1f, stroke)
            canvas.drawPoint(0f, 6f, stroke)
        }
    }
}

internal fun View.pressFeedback() {
    val pressed = android.animation.ObjectAnimator.ofFloat(this, "alpha", 0.55f).setDuration(75)
    val released = android.animation.ObjectAnimator.ofFloat(this, "alpha", 1f).setDuration(150)
    stateListAnimator = android.animation.StateListAnimator().apply {
        addState(intArrayOf(android.R.attr.state_enabled, android.R.attr.state_pressed), pressed)
        addState(intArrayOf(android.R.attr.state_enabled), released)
    }
}
