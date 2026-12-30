package dev.trywink

import android.annotation.SuppressLint
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.drawable.Drawable
import android.graphics.drawable.InsetDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.LinearLayout
import android.widget.TextView

/** The agent's latest question, with native controls that wrap without a horizontal scroller. */
@SuppressLint("ViewConstructor")
internal class ChoiceBubble(
    private val ui: NativeStyle,
    private val prompt: ChoicePrompt,
    private val enabledNow: Boolean,
    choose: (Int) -> Unit,
    send: () -> Unit
) : LinearLayout(ui.activity) {
    private val open = !prompt.resolved
    private val accentText = Color.parseColor(if (ui.dark) "#FF83B4" else "#CD0055")
    private fun dp(value: Int) = ui.dp(value)

    init {
        orientation = VERTICAL
        background = ui.shape(ui.surface, 18).apply {
            val r = dp(18).toFloat()
            val small = dp(6).toFloat()
            cornerRadii = floatArrayOf(r, r, r, r, r, r, small, small)
            if (open) setStroke(dp(1), ui.pink)
        }
        setPadding(dp(14), dp(10), dp(14), dp(6))
        if (prompt.header.isNotBlank()) {
            val header = ui.label(prompt.header.uppercase(), 11, accentText, ui.semibold).apply {
                includeFontPadding = false
                minimumHeight = dp(16)
                gravity = Gravity.CENTER_VERTICAL
                letterSpacing = 0.07f
            }
            addView(header, LayoutParams(-2, -2).apply { bottomMargin = dp(2) })
        }
        addView(ui.label(prompt.text, 14, ui.ink).apply {
            includeFontPadding = false
            minimumHeight = dp(20)
            gravity = Gravity.CENTER_VERTICAL
            accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE
        }, -2, -2)
        val pills = PillFlow(ui)
        prompt.options.forEachIndexed { index, label ->
            val selected = index in prompt
            val color = when {
                open && selected -> Color.rgb(22, 22, 29)
                open -> accentText
                selected -> if (ui.dark) Color.rgb(255, 171, 201) else Color.rgb(170, 36, 90)
                else -> ui.secondary
            }
            val fill = when {
                open && selected -> ui.pink
                open -> ui.bg
                selected -> if (ui.dark) Color.rgb(80, 29, 55) else Color.rgb(251, 229, 236)
                else -> Color.TRANSPARENT
            }
            val pill = ui.button(label) { choose(index) }.apply {
                background = InsetDrawable(ui.shape(fill, 18, !open && !selected).apply {
                    if (open) setStroke(dp(1), ui.pink)
                }, 0, dp(4), 0, dp(4))
                includeFontPadding = false
                setTextColor(color)
                setPadding(dp(14), dp(10), dp(14), dp(10))
                minimumHeight = dp(44)
                minimumWidth = dp(44)
                isEnabled = open && enabledNow && (prompt.multiple || TextPolicy.current.accepts(label))
                if (!open) alpha = 0.60f else if (isEnabled) pressFeedback()
                isSelected = selected
                if (prompt.multiple) {
                    val mark = CheckMark(color, selected)
                    mark.setBounds(0, 0, dp(16), dp(16))
                    setCompoundDrawablesRelative(mark, null, null, null)
                    compoundDrawablePadding = dp(6)
                    accessibilityDelegate = object : View.AccessibilityDelegate() {
                        override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfo) {
                            super.onInitializeAccessibilityNodeInfo(host, info)
                            info.className = "android.widget.CheckBox"
                            info.isCheckable = true
                            info.isChecked = selected
                        }
                    }
                }
            }
            pills.addView(pill)
        }
        if (prompt.multiple && open) {
            val active = enabledNow && prompt.canAnswerWith(TextPolicy.current)
            val color = if (active) Color.rgb(22, 22, 29) else ui.secondary
            val arrow = requireNotNull(context.getDrawable(R.drawable.wink_send)).mutate()
            arrow.setBounds(0, 0, dp(18), dp(18))
            arrow.setTint(color)
            val submit = ui.button("Send") { send() }.apply {
                background = InsetDrawable(ui.shape(if (active) ui.pink else ui.muted, 18), 0, dp(4), 0, dp(4))
                minimumWidth = dp(83)
                minimumHeight = dp(44)
                includeFontPadding = false
                setPadding(dp(10), dp(10), dp(14), dp(10))
                setTextColor(color)
                setCompoundDrawables(arrow, null, null, null)
                compoundDrawablePadding = dp(6)
                isEnabled = active
                if (!active) alpha = 0.62f else pressFeedback()
            }
            pills.addView(submit)
        }
        addView(pills, LayoutParams(-2, -2).apply { topMargin = dp(6) })
    }

    private class CheckMark(color: Int, private val marked: Boolean) : Drawable() {
        private val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            this.color = color
            style = Paint.Style.STROKE
            strokeCap = Paint.Cap.ROUND
            strokeJoin = Paint.Join.ROUND
        }
        private val tick = Path().apply { moveTo(4f, 8f); lineTo(7f, 11f); lineTo(12f, 5f) }
        override fun draw(canvas: Canvas) {
            val checkpoint = canvas.save()
            canvas.translate(bounds.left.toFloat(), bounds.top.toFloat())
            canvas.scale(bounds.width() / 16f, bounds.height() / 16f)
            pen.strokeWidth = 1.5f
            canvas.drawRoundRect(0.75f, 0.75f, 15.25f, 15.25f, 4.25f, 4.25f, pen)
            if (marked) {
                pen.strokeWidth = 1.5f
                canvas.drawPath(tick, pen)
            }
            canvas.restoreToCount(checkpoint)
        }
        override fun setAlpha(alpha: Int) { pen.alpha = alpha; invalidateSelf() }
        override fun setColorFilter(filter: ColorFilter?) { pen.colorFilter = filter; invalidateSelf() }
        @Deprecated("Deprecated in the platform")
        override fun getOpacity() = PixelFormat.TRANSLUCENT
    }

    private class PillFlow(ui: NativeStyle) : ViewGroup(ui.activity) {
        private val gap = ui.dp(8)
        private val positions = mutableListOf<Pair<Int, Int>>()

        override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
            val limit = MeasureSpec.getSize(widthMeasureSpec)
            val across = MeasureSpec.makeMeasureSpec(limit, MeasureSpec.AT_MOST)
            val unrestricted = MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED)
            var x = 0
            var y = 0
            var row = 0
            var widest = 0
            positions.clear()
            for (index in 0 until childCount) {
                val child = getChildAt(index)
                child.measure(across, unrestricted)
                if (x != 0 && x + child.measuredWidth > limit) {
                    x = 0
                    y += row
                    row = 0
                }
                positions.add(x to y)
                x += child.measuredWidth
                widest = maxOf(widest, x)
                row = maxOf(row, child.measuredHeight)
                x += gap
            }
            setMeasuredDimension(resolveSize(widest, widthMeasureSpec), resolveSize(y + row, heightMeasureSpec))
        }

        override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
            positions.forEachIndexed { index, (x, y) ->
                val child = getChildAt(index)
                child.layout(x, y, x + child.measuredWidth, y + child.measuredHeight)
            }
        }
    }
}
