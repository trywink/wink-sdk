package dev.trywink

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.drawable.InsetDrawable
import android.os.Build
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView

/** The header and composer stay in reach when the body needs to scroll. */
@SuppressLint("ViewConstructor", "SetTextI18n")
internal class ConversationCard(
    private val ui: NativeStyle,
    private val exchange: Delivery,
    private val thread: Conversation,
    private val room: Int,
    availableHeight: Int,
    words: String,
    capture: Bitmap?,
    private val media: Recordings?,
    private val record: (Boolean) -> Unit,
    removeVideo: (ConversationCard) -> Unit,
    private val discardVoice: (ConversationCard) -> Unit,
    back: () -> Unit,
    private val close: (() -> Unit)?,
    private val position: Int,
    private val count: Int,
    private val previous: (() -> Unit)?,
    private val next: (() -> Unit)?,
    private val readOnly: Boolean,
    private val resolve: (() -> Unit)?,
    take: () -> Unit,
    draw: () -> Unit,
    remove: () -> Unit,
    choose: (Int) -> Unit,
    sendPicked: () -> Unit,
    send: (String) -> Unit
) : LinearLayout(ui.activity) {
    private fun dp(value: Int) = ui.dp(value)
    val input = EditText(context)
    private val accentText = Color.parseColor(if (ui.dark) "#FF83B4" else "#CD0055")
    private val body = LinearLayout(context).apply { orientation = VERTICAL }

    private val scroller = ScrollView(context)
    private var anchor: Pair<String, Int>? = null
    private var followBottom = false

    private var viewport = scroller
    private val bodyOffset get() = if (viewport === scroller) 0 else scroller.top

    fun bindViewport(outer: ScrollView?) {
        if (outer != null && thread.notes.isNotEmpty()) viewport = outer
        if (thread.notes.isEmpty()) return
        viewport.addOnLayoutChangeListener(object : View.OnLayoutChangeListener {
            override fun onLayoutChange(view: View, left: Int, top: Int, right: Int, bottom: Int,
                oldLeft: Int, oldTop: Int, oldRight: Int, oldBottom: Int) {
                if (bottom <= top) return
                view.removeOnLayoutChangeListener(this)
                val position = anchor?.let { (id, offset) ->
                    body.findViewWithTag<View>(id)?.let { bodyOffset + it.top - offset } ?: 0
                }
                view.scrollTo(0, if (followBottom || position == null) viewport.getChildAt(0).height else position)
            }
        })
    }

    fun preservePosition(previous: ConversationCard) {
        if (previous.thread.root != thread.root || previous.thread.notes.isEmpty()) return
        val old = previous.viewport
        if (old.scrollY + old.height >= old.getChildAt(0).height - dp(2)) {
            followBottom = true
            return
        }
        for (index in 0 until previous.body.childCount) {
            val row = previous.body.getChildAt(index)
            val key = row.tag as? String ?: continue
            if (previous.bodyOffset + row.bottom > old.scrollY) {
                anchor = key to (previous.bodyOffset + row.top - old.scrollY)
                return
            }
        }
    }

    private fun line(item: View, top: Int, width: Int = -1, align: Int = Gravity.START) {
        body.addView(item, LayoutParams(width, -2).apply {
            topMargin = dp(top)
            gravity = align
        })
    }

    private fun arrow(label: String, reverse: Boolean, action: (() -> Unit)? = null) =
        ui.action(label, R.drawable.wink_back) { action?.invoke() }.apply {
            if (reverse) rotation = 180f
            background = InsetDrawable(ui.shape(ui.surface, 18), dp(4))
            isEnabled = action != null
            if (action == null) alpha = 0.4f
        }

    private val stackedPager = close == null && count > 1 &&
        (room < dp(if (resolve == null) 302 else 346) || resources.configuration.fontScale > 1.15f)

    private fun LinearLayout.pager() {
        addView(arrow("Previous conversation", false, previous), dp(44), dp(44))
        addView(ui.label("$position/$count", 13, ui.secondary), -2, -2)
        addView(arrow("Next conversation", true, next), dp(44), dp(44))
    }

    private fun header(back: () -> Unit): View = LinearLayout(context).apply {
        gravity = Gravity.CENTER_VERTICAL
        addView(arrow("Back to Inbox", false, back), dp(44), dp(44))
        addView(ui.label("Conversation", 20, ui.ink, ui.title).apply {
            includeFontPadding = false
            letterSpacing = -0.008f
        }, LayoutParams(0, -2, 1f).apply { marginStart = dp(4) })
        if (resolve != null) {
            addView(ResolveButton(ui, exchange.history.first().result, true, resolve), dp(44), dp(44))
        }
        if (close != null) {
            addView(ui.closePanel(close = close), dp(44), dp(44))
        } else if (!stackedPager && (count > 1 || resolve == null && room >= dp(320) && resources.configuration.fontScale <= 1.3f)) pager()
    }

    private fun original() = LinearLayout(context).apply {
        background = ui.shape(ui.surface, 16)
        setPadding(dp(12), dp(12), dp(12), dp(12))
        if (room >= dp(320) || resources.configuration.fontScale <= 1.3f) {
            addView(LinearLayout(context).apply {
                orientation = VERTICAL
                gravity = Gravity.CENTER_VERTICAL
                background = ui.shape(ui.muted, 10)
                for (length in listOf(40, 28, 34)) {
                    addView(View(context).apply { background = ui.shape(ui.iconMuted, 3); alpha = 0.14f },
                        LayoutParams(dp(length), dp(6)).apply { setMargins(dp(8), dp(3), 0, dp(3)) })
                }
            }, LayoutParams(dp(56), dp(56)).apply { marginEnd = dp(12) })
        }
        addView(ui.label(thread.text.ifBlank { "Capture" }, 15, ui.ink, ui.semibold), LayoutParams(0, -2, 1f))
    }

    private fun outgoing(text: String) {
        val sent = ui.label(text, 14, ui.bg).apply {
            background = ui.shape(ui.ink, 18).apply {
                val r = dp(18).toFloat()
                val small = dp(6).toFloat()
                cornerRadii = floatArrayOf(r, r, r, r, small, small, r, r)
            }
            setPadding(dp(14), dp(10), dp(14), dp(10))
            minimumHeight = dp(40)
            includeFontPadding = false
            gravity = Gravity.CENTER_VERTICAL
            maxWidth = room - dp(36)
        }
        line(sent, 10, -2, Gravity.END)
        line(ui.label("On your computer", 13, ui.secondary).apply {
            gravity = Gravity.END
            setPadding(0, 0, dp(8), 0)
        }, 4)
    }

    private fun answer() {
        line(ui.label(exchange.history.firstOrNull()?.result?.heading ?: "Details", 13, ui.secondary), 10)
        line(ui.label(exchange.answer, 14, ui.ink).apply {
            background = ui.shape(ui.surface, 14, true)
            setPadding(dp(14), dp(10), dp(14), dp(10))
            includeFontPadding = false
            minimumHeight = dp(40)
            gravity = Gravity.CENTER_VERTICAL
        }, 5)
        val row = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
        val copy = ui.button("Copy") {
            val clip = ClipData.newPlainText("Wink", exchange.answer)
            if (Build.VERSION.SDK_INT >= 33) {
                clip.description.extras = android.os.PersistableBundle().apply {
                    putBoolean(android.content.ClipDescription.EXTRA_IS_SENSITIVE, true)
                }
            }
            context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
        }.apply {
            background = null
            setPadding(0, 0, 0, 0)
            setCompoundDrawablesRelativeWithIntrinsicBounds(context.getDrawable(R.drawable.wink_copy)?.mutate()?.apply {
                setTint(ui.ink)
            }, null, null, null)
            compoundDrawablePadding = dp(6)
            minimumHeight = dp(44)
        }
        val reply = ui.button("Reply") {
            input.requestFocus()
            context.getSystemService(InputMethodManager::class.java).showSoftInput(input, 0)
        }.apply {
            background = null
            setTextColor(accentText)
            setPadding(0, 0, 0, 0)
            minimumHeight = dp(44)
            minimumWidth = dp(60)
            gravity = Gravity.END or Gravity.CENTER_VERTICAL
            pressFeedback()
        }
        copy.pressFeedback()
        row.addView(copy, -2, -2)
        row.addView(View(context), LayoutParams(0, 1, 1f))
        if (!readOnly) row.addView(reply, -2, -2)
        line(row, 2)
    }

    init {
        orientation = VERTICAL
        background = ui.shape(ui.bg, 22, true)
        elevation = dp(12).toFloat()
        isClickable = true
        val compact = availableHeight < dp(400)
        setPadding(dp(20), dp(16), dp(20), dp(21))
        // The 44 dp header targets extend 4 dp into the inset around the 36 dp circles.
        clipToPadding = false
        addView(header(back), LayoutParams(-1, -2).apply { marginStart = -dp(4); marginEnd = -dp(4) })
        if (stackedPager) addView(LinearLayout(context).apply {
            gravity = Gravity.CENTER
            pager()
        }, -1, dp(44))
        line(original().apply { tag = "root" }, 0)
        thread.notes.forEach { (key, text) ->
            if (key.startsWith("sent:")) outgoing(text)
            else line(ui.label(text, 14, ui.ink).apply {
                background = ui.shape(ui.surface, 14, true)
                setPadding(dp(14), dp(10), dp(14), dp(10))
            }, 8)
            body.getChildAt(body.childCount - 1).tag = key
        }
        val question = exchange.choice
        if (question != null) {
            val bubble = ChoiceBubble(ui, question, exchange.state == Delivery.State.ASKING, choose, sendPicked)
            body.addView(bubble, LayoutParams(-2, -2).apply { topMargin = dp(10); marginEnd = dp(36) })
        }
        if (exchange.state == Delivery.State.ASKING && exchange.answer.isNotBlank() && exchange.answer != question?.text) {
            line(ui.label(exchange.answer, 14, ui.ink).apply {
                accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE
            }, 8)
        }
        if (thread.message.isNotEmpty()) outgoing(thread.message)
        if (exchange.state == Delivery.State.REPLIED) {
            answer()
            if (compact && thread.message.isNotEmpty() && words.isEmpty()) body.setPadding(0, 0, 0, dp(18))
        }
        if (capture != null) {
            val media = LinearLayout(context).apply {
                gravity = Gravity.END
                addView(ImageView(context).apply { setImageBitmap(capture); contentDescription = "Local capture" }, dp(44), dp(44))
                addView(ui.action("Remove capture", R.drawable.wink_erase) { remove() }, dp(44), dp(44))
            }
            line(media, 6)
        }
        media?.video?.let { line(ui.attachment(Recordings(video = it)) { removeVideo(this) }, 6) }
        scroller.apply {
            isVerticalScrollBarEnabled = true
            addView(body, -1, -2)
        }
        addView(scroller, LayoutParams(-1, -2, 1f).apply { topMargin = dp(if (compact) 12 else 14) })
        if (compact && thread.notes.isEmpty()) {
            scroller.addOnLayoutChangeListener(object : View.OnLayoutChangeListener {
                override fun onLayoutChange(view: View, left: Int, top: Int, right: Int, bottom: Int,
                    oldLeft: Int, oldTop: Int, oldRight: Int, oldBottom: Int) {
                    if (bottom <= top) return
                    view.removeOnLayoutChangeListener(this)
                    val target = body.height
                    view.scrollTo(0, target)
                }
            })
        }

        if (readOnly) {
            addView(ui.label("Read only", 14, ui.secondary), -1, dp(44))
        } else if (exchange.state == Delivery.State.WAITING || exchange.state == Delivery.State.CHECKING) {
            addView(ui.label(if (exchange.state == Delivery.State.CHECKING) "Checking…" else "Waiting for a reply",
                14, ui.secondary).apply { gravity = Gravity.CENTER_VERTICAL }, -1, dp(44))
        } else {
            composer(words, capture, take, draw, send, compact)
        }
    }

    private fun composer(words: String, capture: Bitmap?, take: () -> Unit, draw: () -> Unit,
        send: (String) -> Unit, compact: Boolean) {
        val counter = DraftCounter(ui)
        input.apply {
            background = ui.shape(ui.surface, 14, true)
            setTextColor(ui.ink)
            setHintTextColor(ui.secondary)
            hint = "Write a message"
            minHeight = dp(48)
            maxLines = 4
            typeface = ui.regular
            textSize = 16f
            setLineSpacing(dp(5).toFloat(), 1f)
            includeFontPadding = false
            gravity = Gravity.CENTER_VERTICAL or Gravity.START
            setPadding(dp(14), dp(14), dp(14), dp(14))
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            imeOptions = EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
            isSaveEnabled = false
            setText(words)
        }
        addView(input, LayoutParams(-1, -2).apply { topMargin = dp(if (exchange.state == Delivery.State.ASKING) 18 else 11) })

        val actions = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
        val note = media?.voice
        if (note == null) {
            actions.addView(ui.action("Capture", R.drawable.wink_capture) { take() }, dp(44), dp(44))
            actions.addView(ui.recordAction(false, record), dp(44), dp(44))
            actions.addView(ui.action("Draw", R.drawable.wink_draw) { draw() }, dp(44), dp(44))
            actions.addView(ui.recordAction(true, record).apply {
                background = InsetDrawable(ui.shape(ui.surface, 20), dp(2))
            }, dp(44), dp(44))
        } else {
            actions.addView(ui.action("Voice note", R.drawable.wink_play) {
                if (actions.visibility != View.VISIBLE || !actions.isAttachedToWindow) return@action
                if (input.hasFocus()) {
                    context.getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(input.windowToken, 0)
                    input.clearFocus()
                }
                actions.visibility = View.GONE
                lateinit var preview: VoicePreview
                preview = VoicePreview(ui, note) {
                    if (preview.parent !== this) return@VoicePreview
                    removeView(preview)
                    actions.visibility = View.VISIBLE
                }
                addView(preview, LayoutParams(-1, dp(44)).apply { topMargin = dp(8) })
            }, dp(44), dp(44))
        }
        actions.addView(View(context), LayoutParams(0, 1, 1f))
        actions.addView(counter, dp(if (room < dp(265)) 34 else 44), dp(44))
        if (note != null) {
            val discard = ui.button("Discard") { discardVoice(this) }.apply {
                contentDescription = "Discard"
                includeFontPadding = false
                background = InsetDrawable(ui.shape(ui.bg, 18, true), 0, dp(4), 0, dp(4))
                val pad = dp(if (room < dp(265)) 8 else 14)
                setPadding(pad, 0, pad, 0)
            }
            actions.addView(discard, LayoutParams(-2, dp(44)).apply { marginEnd = dp(12) })
        }
        val arrow = requireNotNull(context.getDrawable(R.drawable.wink_send)).mutate()
        arrow.setBounds(0, 0, dp(18), dp(18))
        val submit = ui.button("Send") { send(input.text.toString()) }.apply {
            contentDescription = "Send"
            includeFontPadding = false
            minimumWidth = dp(83)
            setCompoundDrawables(arrow, null, null, null)
            compoundDrawablePadding = dp(6)
        }
        val compactSend = dp(220 + 48) + submit.paint.measureText("Send") > room
        if (compactSend) {
            submit.text = ""
            submit.minimumWidth = dp(44)
            submit.compoundDrawablePadding = 0
        }
        fun update() {
            counter.count(input.text.toString())
            submit.isEnabled = counter.valid && (media != null || capture != null || input.text.isNotBlank())
            val ink = if (submit.isEnabled) Color.rgb(22, 22, 29) else ui.secondary
            arrow.setTint(ink)
            submit.setTextColor(ink)
            submit.background = InsetDrawable(ui.shape(if (submit.isEnabled) ui.pink else ui.surface, 18), 0, dp(4), 0, dp(4))
            submit.alpha = if (submit.isEnabled) 1f else 0.62f
            // Round the whole compact target once at fractional screen densities.
            val end = if (compactSend) dp(44) - dp(13) - arrow.bounds.width() else dp(14)
            submit.setPadding(dp(if (compactSend) 13 else 9), 0, end, 0)
        }
        input.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) = update()
        })
        update()
        actions.addView(submit, -2, dp(44))
        addView(actions, LayoutParams(-1, -2).apply { topMargin = dp(8); marginStart = -dp(6) })
    }
}
