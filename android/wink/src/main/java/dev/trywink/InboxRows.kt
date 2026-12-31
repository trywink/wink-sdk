package dev.trywink

import android.animation.ValueAnimator
import android.graphics.Color
import android.graphics.Paint
import android.view.accessibility.AccessibilityManager
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView

/** Summary rows keep long answers out of the list until the reader opens them. */
internal class InboxRows(private val ui: NativeStyle, private val column: LinearLayout) {
    private val accent = Color.parseColor(if (ui.dark) "#FF83B4" else "#CD0055")
    private fun dp(value: Int) = ui.dp(value)

    fun section(name: String, first: Boolean = false) {
        column.addView(ui.label(name, 12, ui.secondary, ui.semibold).apply {
            isAccessibilityHeading = true
            includeFontPadding = false
            letterSpacing = 0.065f
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(if (first) 10 else 17) })
    }

    fun card(
        title: String, detail: String, result: InboxEntry.Result, resolve: (() -> Unit)? = null,
        isSummary: Boolean = false, open: () -> Unit
    ) {
        val card = LinearLayout(column.context).apply {
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(67)
            background = ui.shape(ui.surface, 14)
            setPadding(dp(12), dp(12), dp(12), dp(12))
            isFocusable = true
        }
        val asking = result == InboxEntry.Result.QUESTION
        val badge = if (result == InboxEntry.Result.REPLIED) {
            // Avoid the device-dependent fallback font for the tick.
            object : View(column.context) {
                val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = ui.bg
                    style = Paint.Style.STROKE
                    strokeCap = Paint.Cap.ROUND
                    strokeJoin = Paint.Join.ROUND
                    strokeWidth = 2.4f
                }
                val tick = android.graphics.Path().apply {
                    moveTo(10.5f, 16.5f)
                    lineTo(14.2f, 20f)
                    lineTo(21.5f, 12.5f)
                }
                override fun onDraw(canvas: android.graphics.Canvas) {
                    canvas.scale(width / 32f, height / 32f)
                    canvas.drawPath(tick, stroke)
                }
            }
        } else {
            val size = if (asking) 18 else 17
            val face = if (asking) ui.title else ui.semibold
            ui.label(result.symbol, size, if (asking) Color.rgb(22, 22, 29) else ui.bg, face).apply {
                gravity = Gravity.CENTER
                setTextSize(android.util.TypedValue.COMPLEX_UNIT_DIP, size.toFloat())
            }
        }
        badge.background = ui.shape(if (asking) ui.pink else ui.ink, 16)
        badge.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        if (resolve == null) card.addView(badge, dp(32), dp(32))
        else card.addView(ResolveButton(ui, result, false, resolve), LinearLayout.LayoutParams(dp(44), dp(44)).apply {
            marginStart = -dp(6)
            marginEnd = -dp(6)
        })
        val copy = LinearLayout(column.context).apply { orientation = LinearLayout.VERTICAL }
        val heading = ui.label(title, 15, ui.ink, ui.semibold)
        val subtitle = ui.label(inboxDetail(detail, result, isSummary), 13, ui.secondary)
        for (line in listOf(heading, subtitle)) {
            line.includeFontPadding = false
            if (line === subtitle) {
                line.setLineSpacing(dp(2).toFloat(), 1f)
                line.setPadding(0, dp(1), 0, dp(1))
            } else line.minimumHeight = dp(20)
            line.maxLines = if (column.resources.configuration.fontScale > 1.3f) 3 else 2
            line.ellipsize = android.text.TextUtils.TruncateAt.END
            copy.addView(line, LinearLayout.LayoutParams(-1, -2).apply {
                if (line === subtitle) topMargin = dp(4)
            })
        }
        card.addView(copy, LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = dp(12) })
        val action = ui.label("View", 14, accent, ui.semibold)
        if (!asking && column.resources.configuration.fontScale <= 1.3f) {
            card.addView(action, LinearLayout.LayoutParams(-2, -2).apply { marginStart = dp(12) })
        }
        card.contentDescription = "$title. $detail. View"
        card.foreground = android.graphics.drawable.RippleDrawable(
            android.content.res.ColorStateList.valueOf(0x22777777), null, ui.shape(Color.WHITE, 14))
        card.setOnClickListener { open() }
        column.addView(card, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })
    }
}

// Keep the relative time together when a completed row wraps before the View action.
// Live replies can contain the same separator. Preserve their text verbatim.
internal fun inboxDetail(detail: String, result: InboxEntry.Result, isSummary: Boolean): String {
    if (!isSummary || result != InboxEntry.Result.REPLIED) return detail
    val split = detail.lastIndexOf(" · ")
    if (split < 0) return detail
    return detail.take(split + 3) + detail.drop(split + 3).replace(' ', '\u00a0')
}

internal data class InboxPlacement(val width: Int, val left: Int, val topAligned: Boolean)

internal fun inboxPlacement(width: Int, left: Int, right: Int, margin: Int, maximum: Int): InboxPlacement {
    val start = maxOf(left, margin)
    val room = (width - start - maxOf(right, margin)).coerceAtLeast(1)
    val panel = minOf(room, maximum)
    return InboxPlacement(panel, start - left + (room - panel) / 2, room <= maximum)
}

internal fun ConnectionInfo?.pathDescription(): String {
    val cloud = this?.cloudLabel?.lowercase() ?: "unknown"
    val computer = this?.computerLabel?.lowercase() ?: "unknown"
    val agent = this?.agentLabel ?: "unknown"
    val balance = this?.quota?.let { " Weekly quota remaining: ${it.remainingPercent}" }.orEmpty()
    val history = if (this?.resting == true) " ${notice()}." else ""
    return "Wink · Connections. This device to Wink Cloud, $cloud. Computer, $computer. Agent, $agent.$history$balance"
}

internal fun queuePulseEnabled(animations: Boolean, touchExploration: Boolean) = animations && !touchExploration

/** Only show a successful hop when the session has evidence for it. */
internal fun NativeStyle.connectionPath(info: ConnectionInfo?, checking: Boolean, room: Int, compactHeader: Boolean, open: () -> Unit): View {
    val quota = info?.quota
    val compact = compactHeader || (quota != null && room < dp(200))
    val density = activity.resources.displayMetrics.density
    val text = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
        typeface = semibold
        textSize = (if (compact) 11 else 12) * density
        fontFeatureSettings = "tnum"
        color = if (quota?.isLow == true) Color.parseColor(if (dark) "#FBBF24" else "#A65A00") else ink
    }
    val space = if (quota == null) 0 else kotlin.math.ceil(text.measureText(quota.remainingPercent)).toInt() +
        dp(if (compact) 11 else 15)
    val requestedWidth = minOf(room, dp(if (compact) 122 else 148) + space)
    val idle = if (checking || info?.resting == true) secondary else Color.parseColor(if (dark) "#DB7890" else "#992C46")
    val relay = if (info?.showsCloud == true) success else idle
    val computer = if (info?.showsComputer == true) success else idle
    val agent = if (info?.showsAgent == true) success else idle
    val arrow = if (checking || info?.resting == true) secondary else Color.parseColor(if (dark) "#FF83B4" else "#E12C34")
    return object : View(activity) {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        private val accessibility = context.getSystemService(AccessibilityManager::class.java)
        private val exploration = AccessibilityManager.TouchExplorationStateChangeListener { updateMotion() }
        private val active = !checking && info?.online == true
        private var position = -1f
        private var animator: ValueAnimator? = null
        private var visibleHere = false
        private val expiry = Runnable {
            contentDescription = info.pathDescription()
            if (info?.quota == null) {
                layoutParams = layoutParams.apply { width = minOf(room, dp(if (compactHeader) 122 else 148)) }
                invalidate()
            }
        }

        private fun allowMotion() = active && queuePulseEnabled(
            ValueAnimator.areAnimatorsEnabled(), accessibility?.isTouchExplorationEnabled == true
        )

        private fun updateMotion() {
            if (visibleHere && isAttachedToWindow && allowMotion()) {
                if (animator != null) return
                animator = ValueAnimator.ofFloat(-1f, 1f).apply {
                    duration = 1350L
                    repeatCount = ValueAnimator.INFINITE
                    repeatMode = ValueAnimator.REVERSE
                    addUpdateListener {
                        if (!allowMotion()) updateMotion() else {
                            position = it.animatedValue as Float
                            invalidate()
                        }
                    }
                    start()
                }
            } else if (animator != null) {
                animator?.cancel()
                animator = null
                invalidate()
            }
        }

        override fun onAttachedToWindow() {
            super.onAttachedToWindow()
            if (active) accessibility?.addTouchExplorationStateChangeListener(exploration)
        }

        override fun onVisibilityAggregated(isVisible: Boolean) {
            super.onVisibilityAggregated(isVisible)
            visibleHere = isVisible
            updateMotion()
            removeCallbacks(expiry)
            if (isVisible && quota != null) {
                postDelayed(expiry, (quota.resetAt - System.currentTimeMillis()).coerceAtLeast(0L))
            }
        }

        override fun onDetachedFromWindow() {
            visibleHere = false
            updateMotion()
            removeCallbacks(expiry)
            if (active) accessibility?.removeTouchExplorationStateChangeListener(exploration)
            super.onDetachedFromWindow()
        }
        private val star = android.graphics.Path().apply {
            moveTo(0f, -1f)
            quadTo(.1f, -.1f, 1f, 0f)
            quadTo(.1f, .1f, 0f, 1f)
            quadTo(-.1f, .1f, -1f, 0f)
            quadTo(-.1f, -.1f, 0f, -1f)
            close()
        }
        override fun onDraw(canvas: android.graphics.Canvas) {
            val balance = info?.quota
            val sx = (width - if (balance == null) 0 else space) / 148f
            val gap = if (balance == null) 0f else space / sx
            val save = canvas.save()
            canvas.scale(sx, height / 44f)
            paint.color = surface
            if (balance != null) canvas.drawRoundRect(34f, 8f, 64f + gap, 36f, 12f, 12f, paint)
            canvas.drawRoundRect(80f + gap, 8f, 148f + gap, 36f, 13f, 13f, paint)
            paint.color = relay
            canvas.drawRoundRect(2f, 13f, 15f, 31f, 2f, 2f, paint)
            paint.color = bg
            canvas.drawRect(3.5f, 14.5f, 13.5f, 29.5f, paint)
            paint.color = relay
            paint.alpha = 64
            canvas.drawRect(3.5f, 14.5f, 13.5f, 29.5f, paint)
            paint.alpha = 255
            canvas.drawRoundRect(6f, 27.5f, 11f, 28.5f, .5f, .5f, paint)
            canvas.drawCircle(49f, 21f, 6f, paint)
            canvas.drawRoundRect(39f, 20f, 59f, 28f, 4f, 4f, paint)
            canvas.translate(gap, 0f)
            paint.color = computer
            canvas.drawRoundRect(86f, 14f, 105f, 27f, 2f, 2f, paint)
            canvas.drawRect(94f, 27f, 97f, 29f, paint)
            canvas.drawRect(91f, 29f, 100f, 30f, paint)
            paint.color = surface
            canvas.drawRect(88f, 16f, 103f, 24f, paint)
            paint.color = computer
            paint.alpha = 64
            canvas.drawRect(88f, 16f, 103f, 24f, paint)
            paint.color = agent
            fun sparkle(x: Float, y: Float, size: Float) {
                val save = canvas.save()
                canvas.translate(x, y)
                canvas.scale(size, size)
                canvas.drawPath(star, paint)
                canvas.restoreToCount(save)
            }
            sparkle(135f, 25f, 7f)
            sparkle(129f, 19f, 3.8f)
            sparkle(133f, 15f, 2.4f)
            canvas.translate(-gap, 0f)
            paint.strokeWidth = 1f
            val pulse = allowMotion()
            fun link(x: Float, color: Int, grouped: Boolean = false) {
                paint.color = color
                if (grouped) paint.alpha = 127
                if (!grouped && color == success && pulse) {
                    val radius = 2.5f * density / sx
                    val center = x + position * (if (compact) 2f else 4f) * density / sx
                    canvas.drawOval(center - radius, 19.5f, center + radius, 24.5f, paint)
                    return
                }
                canvas.drawLine(x - 5, 22f, x + 5, 22f, paint)
                for (direction in -1..1 step 2) {
                    val end = x + direction * 5
                    canvas.drawLine(end, 22f, x + direction * 2, 19f, paint)
                    canvas.drawLine(end, 22f, x + direction * 2, 25f, paint)
                }
            }
            link(if (balance != null) 25f else 27f, if (info?.showsCloud == true) success else arrow)
            link(if (balance != null) 72f + gap else 70f, if (info?.showsComputer == true) success else arrow)
            link(115f + gap, if (info?.showsAgent == true) success else arrow, grouped = true)
            canvas.restoreToCount(save)
            if (balance != null) {
                val baseline = height / 2f - (text.ascent() + text.descent()) / 2f
                canvas.drawText(balance.remainingPercent, 59f * sx + 3f * density, baseline, text)
            }
        }
    }.apply {
        layoutParams = LinearLayout.LayoutParams(requestedWidth, dp(44)).apply { marginEnd = dp(4) }
        contentDescription = info.pathDescription()
        tooltipText = "Wink · Connections"
        isFocusable = true
        setOnClickListener { open() }
    }
}

/** Archived entries carry no addressable thread. Never bind their reader to the active composer. */
internal fun NativeStyle.historyPanel(entry: InboxEntry, back: () -> Unit): View {
    val panel = LinearLayout(activity).apply {
        orientation = LinearLayout.VERTICAL
        background = shape(bg, 22, true)
        elevation = dp(12).toFloat()
        clipToOutline = true
        isClickable = true
        setPadding(dp(20), dp(16), dp(20), dp(20))
    }
    val header = LinearLayout(activity).apply {
        gravity = Gravity.CENTER_VERTICAL
        addView(action("Back to Inbox", R.drawable.wink_back, run = back).apply {
            background = android.graphics.drawable.InsetDrawable(shape(surface, 18), dp(4))
        }, dp(44), dp(44))
        addView(label("Conversation", 20, ink, title).apply {
            includeFontPadding = false
            isAccessibilityHeading = true
            letterSpacing = -0.008f
        }, LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = dp(4) })
    }
    panel.addView(header, LinearLayout.LayoutParams(-1, -2).apply { marginStart = -dp(4) })
    val body = LinearLayout(activity).apply {
        orientation = LinearLayout.VERTICAL
        addView(label(entry.text.ifBlank { "Capture" }, 15, ink, semibold).apply {
            background = shape(surface, 16)
            setPadding(dp(12), dp(12), dp(12), dp(12))
        }, -1, -2)
        addView(label(entry.result.heading, 13, secondary).apply {
            isAccessibilityHeading = true
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(10) })
        if (entry.reply.isNotEmpty()) addView(label(entry.reply, 14).apply {
            background = shape(surface, 14, true)
            setPadding(dp(14), dp(10), dp(14), dp(10))
            includeFontPadding = false
            minimumHeight = dp(40)
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(5) })
    }
    panel.addView(ScrollView(activity).apply { addView(body, -1, -2) }, -1, -2)
    return panel
}
