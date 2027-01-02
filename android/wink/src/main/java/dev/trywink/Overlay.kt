package dev.trywink

import android.annotation.SuppressLint
import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.text.Editable
import android.text.TextWatcher
import android.text.InputType
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowInsets
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import java.lang.ref.WeakReference
import kotlin.math.abs
import kotlin.math.roundToInt

// Reserve the widest labels first, then divide the remaining pixels as evenly as possible.
internal fun inboxTabWidths(available: Int, minimum: IntArray): IntArray? {
    if (minimum.sum() > available) return null
    val widths = IntArray(minimum.size)
    var remaining = available
    for ((rank, index) in minimum.indices.sortedByDescending { minimum[it] }.withIndex()) {
        widths[index] = maxOf(minimum[index], remaining / (minimum.size - rank))
        remaining -= widths[index]
    }
    return widths
}

@SuppressLint("ViewConstructor", "SetTextI18n")
internal class Overlay(private val activity: Activity, private val content: FrameLayout) : FrameLayout(activity) {
    private enum class Mode { MARK, BAR, DRAW, PICK, VIDEO_AREA, RECORD, DRAFT, TALK, HISTORY, INBOX, CONNECTIONS, PAIR, BLOCKED }

    private val ui = NativeStyle(activity)
    private fun dp(value: Int) = ui.dp(value)
    private val capture = AppCapture(content, this)
    private var hostFocus: WeakReference<View>? = null
    private var mode = Mode.MARK
    private var inboxFilter = InboxFilter.ALL
    private var reading: Pair<Delivery, InboxEntry>? = null
    private var inboxOffset = 0
    private var connectionsFromInbox = false
    private var releaseBack: (() -> Unit)? = null
    private var closed = false
    private val expireConnection = Runnable {
        if (!closed && (mode == Mode.INBOX || mode == Mode.CONNECTIONS)) show(mode)
    }
    private var onLeft = false
    private var anchor = 0.8f
    private var dock: View? = null
    private val labelBounds = Rect()
    private val labels = mutableListOf<Pair<View, TextView>>()
    private var screenLabel: TextView? = null
    private var pairing: PairingPanel? = null
    private var editor: EditText? = null
    private val ordinary = DraftStore<Bitmap, Path>()
    private val followDrafts = ReplyDrafts<Bitmap, Path>()
    private val drawings = Wink.drawings
    private var savedCards = emptyList<DrawingDrafts.Card>()
    private var miniErase: ImageView? = null
    private var drafts = ordinary
    private var talking = false
    private var followRoot: String? = null
    private var draft: String
        get() = drafts.current.text
        set(value) { drafts.current.text = value }
    private var photo: Bitmap?
        get() = drafts.current.photo
        set(value) { drafts.current.photo = value }
    private var recorder: Recording? = null
    private var voiceNote = false
    private var pickerFrom = Mode.BAR
    private var videoArea: Rect? = null
    private var videoDiscard: View? = null
    private var videoSound: WinkPcmSource? = null
    private val picking get() = mode == Mode.PICK || mode == Mode.VIDEO_AREA
    private var media: Recordings?
        get() = drafts.current.media
        set(value) { drafts.current.media = value }
    private val paths get() = drafts.current.paths
    private var pending: Path? = null
    private val pen = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = ui.pink
        strokeWidth = dp(3).toFloat()
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private var downX = 0f
    private var downY = 0f
    private var selection: Rect? = null
    private var pickingPointer = MotionEvent.INVALID_POINTER_ID
    private var pickerTap = false
    private var selectingRegion = false

    init {
        layoutDirection = LAYOUT_DIRECTION_LTR
        isSaveFromParentEnabled = false
        importantForAutofill = IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        if (Build.VERSION.SDK_INT >= 30) importantForContentCapture = IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS
        setWillNotDraw(false)
        isFocusableInTouchMode = true
        setOnApplyWindowInsetsListener { _, insets ->
            if (Build.VERSION.SDK_INT >= 30) {
                val safe = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                setPadding(safe.left, safe.top, safe.right, safe.bottom)
            } else {
                applyLegacyInsets(insets)
            }
            resizeEditor(height)
            insets
        }
        show(Mode.MARK)
    }

    @Suppress("DEPRECATION")
    private fun applyLegacyInsets(insets: WindowInsets) {
        val cutout = insets.displayCutout
        setPadding(
            maxOf(insets.systemWindowInsetLeft, cutout?.safeInsetLeft ?: 0),
            maxOf(insets.systemWindowInsetTop, cutout?.safeInsetTop ?: 0),
            maxOf(insets.systemWindowInsetRight, cutout?.safeInsetRight ?: 0),
            maxOf(insets.systemWindowInsetBottom, cutout?.safeInsetBottom ?: 0)
        )
    }

    fun screen(metadata: Map<String, String>) {
        screenLabel?.text = metadata["screen"].orEmpty()
        screenLabel?.visibility = if (metadata["screen"].isNullOrBlank()) GONE else VISIBLE
    }

    private fun canEditDraft(): Boolean =
        Wink.delivery?.let { it.state != Delivery.State.REVOKED && it.draftScope.canEdit(it.state) } ?: true

    private fun isDraftTool(value: Mode) = value == Mode.DRAFT || value == Mode.DRAW || value == Mode.PICK || value == Mode.VIDEO_AREA

    fun channelChanged() {
        editor?.text?.clear()
        savedCards = emptyList()
        ordinary.clear()
        followDrafts.clear()
        followRoot = null
        inboxFilter = InboxFilter.ALL
        inboxOffset = 0
        connectionsFromInbox = false
        show(if (mode == Mode.MARK) Mode.MARK else Mode.CONNECTIONS)
    }

    fun deliveryChanged() {
        if (mode == Mode.PAIR && Wink.delivery != null && Wink.delivery?.state != Delivery.State.REVOKED) {
            return show(Mode.CONNECTIONS)
        }
        if (mode == Mode.RECORD) return show(Mode.INBOX)
        if (talking && drafts.scope?.channel != Wink.delivery?.draftScope?.channel) return channelChanged()
        if (mode == Mode.HISTORY) {
            if (reading?.first !== Wink.delivery) show(Mode.INBOX)
            return
        }
        if (mode == Mode.TALK) {
            show(Mode.TALK)
            return
        }
        if (isDraftTool(mode) && (!canEditDraft() || drafts.scope != Wink.delivery?.draftScope)) {
            show(if (Wink.delivery == null) Mode.BAR else Mode.INBOX)
            return
        }
        when (mode) {
            Mode.INBOX, Mode.CONNECTIONS, Mode.MARK, Mode.BAR, Mode.DRAFT -> show(mode)
            else -> Unit
        }
    }

    private fun show(next: Mode) {
        if (closed) return
        if (next != Mode.VIDEO_AREA && next != Mode.RECORD) videoSound = null
        recorder?.cancel()
        recorder = null
        if (isDraftTool(next) && !canEditDraft()) return show(Mode.INBOX)
        // Remember the host only when opening Wink, not when switching between panels.
        if (mode == Mode.MARK && next != Mode.MARK) {
            hostFocus = if (hasFocus()) null else content.findFocus()?.let { WeakReference(it) }
        }
        val restore = if (next == Mode.MARK && hasFocus()) hostFocus?.get() else null
        pairing?.close()
        pairing = null
        editor?.let {
            draft = it.text.toString()
            if (it.hasFocus()) context.getSystemService(android.view.inputmethod.InputMethodManager::class.java)
                .hideSoftInputFromWindow(it.windowToken, 0)
        }
        editor = null
        val delivery = Wink.delivery
        if (next != Mode.HISTORY) reading = null
        if (next != Mode.TALK) currentCard = null
        if (next == Mode.TALK) talking = true
        if (next in setOf(Mode.MARK, Mode.INBOX, Mode.CONNECTIONS, Mode.PAIR)) talking = false
        if (!talking) followRoot = null
        val channel = delivery?.draftScope?.channel
        val roots = delivery?.history?.mapNotNull { it.threadId }?.toMutableSet() ?: mutableSetOf()
        delivery?.conversation?.let { roots.add(it.root) }
        delivery?.draftScope?.thread?.let { roots.add(it) }
        if (delivery?.state == Delivery.State.REVOKED) {
            roots.clear()
            ordinary.clear()
        }
        savedCards = if (next in setOf(Mode.BAR, Mode.INBOX) && delivery?.state != Delivery.State.REVOKED &&
            activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE == 0)
            drawings.list(delivery?.draftScope).filter { card ->
                !ordinary.editing(card) && !followDrafts.editing(card) &&
                    (card.scope?.question == null || card.scope == delivery?.draftScope) &&
                    (card.root == null || card.root in roots)
            } else emptyList()
        followDrafts.retain(channel, roots)
        miniErase = null
        ordinary.select(delivery?.draftScope)
        if (talking && followRoot == null) followRoot = delivery?.conversation?.root
        val selected = followRoot
        drafts = if (talking && selected != null && delivery != null && delivery.draftScope.question == null) {
            followDrafts.select(delivery.draftScope, selected)
        } else ordinary
        screenLabel = null
        labels.clear()
        videoDiscard = null
        dock = null
        // The 24 dp badge extends 6 dp beyond the folded mark on two sides.
        clipChildren = next != Mode.MARK
        pending = null
        selection = null
        pickingPointer = MotionEvent.INVALID_POINTER_ID
        removeAllViews()
        // Redrawing a sheet or returning from pairing preserves the original presenter.
        if (next == Mode.CONNECTIONS && mode !in setOf(Mode.CONNECTIONS, Mode.PAIR)) {
            connectionsFromInbox = mode == Mode.INBOX && delivery != null
        }
        if (next !in setOf(Mode.INBOX, Mode.TALK, Mode.HISTORY, Mode.CONNECTIONS, Mode.PAIR)) {
            inboxFilter = InboxFilter.ALL
            connectionsFromInbox = false
        }
        if (!picking && (next == Mode.PICK || next == Mode.VIDEO_AREA)) pickerFrom = mode
        mode = next
        removeCallbacks(expireConnection)
        if (mode == Mode.INBOX || mode == Mode.CONNECTIONS) {
            delivery?.connectionInfo?.liveRemaining()?.let { postDelayed(expireConnection, it) }
        }
        updateBack()
        if (next != Mode.MARK) requestFocus()
        when (next) {
            Mode.MARK -> mark()
            Mode.BAR, Mode.DRAW -> tools()
            Mode.PICK, Mode.VIDEO_AREA -> chooseArea()
            Mode.RECORD -> record()
            Mode.HISTORY -> {
                val entry = reading?.second ?: return show(Mode.INBOX)
                val width = minOf(dp(440), (width - paddingLeft - paddingRight - dp(32)).coerceAtLeast(1))
                addView(ui.historyPanel(entry) { back() }, LayoutParams(width, -2, Gravity.CENTER).apply {
                    topMargin = dp(12)
                    bottomMargin = dp(12)
                })
            }
            Mode.TALK -> conversationPanel()
            else -> panel()
        }
        invalidate()
        // Focus callbacks can synchronously ask Wink to redraw. Finish mounting first.
        if (next == Mode.MARK) {
            hostFocus = null
            clearFocus()
            if (restore != null && activity.currentFocus == null && restore.isAttachedToWindow &&
                restore.rootView === rootView && restore.hasWindowFocus() && restore.isShown &&
                restore.isEnabled && restore.isFocusable) restore.requestFocus()
        }
    }

    // Only explicit navigation reads the queue. Repainting after a reply must never poll.
    private fun enterInbox() {
        val delivery = Wink.delivery ?: return show(if (savedCards.isEmpty()) Mode.MARK else Mode.INBOX)
        show(Mode.INBOX)
        if (delivery === Wink.delivery && delivery.state in setOf(Delivery.State.WAITING, Delivery.State.ASKING)) {
            delivery.refresh()
        }
    }

    private fun back() {
        when (mode) {
            Mode.MARK -> return
            Mode.PICK, Mode.VIDEO_AREA -> show(pickerFrom)
            Mode.BAR -> show(Mode.MARK)
            Mode.CONNECTIONS -> show(if (connectionsFromInbox && Wink.delivery != null) Mode.INBOX else Mode.MARK)
            Mode.PAIR -> show(Mode.CONNECTIONS)
            Mode.HISTORY, Mode.TALK -> enterInbox()
            else -> show(Mode.BAR)
        }
    }

    private fun updateBack() {
        releaseBack?.invoke()
        releaseBack = null
        if (mode != Mode.MARK && Build.VERSION.SDK_INT >= 33) {
            val dispatcher = activity.onBackInvokedDispatcher
            val callback = OnBackInvokedCallback { back() }
            dispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_OVERLAY, callback)
            releaseBack = { dispatcher.unregisterOnBackInvokedCallback(callback) }
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (mode == Mode.MARK || event.keyCode != KeyEvent.KEYCODE_BACK) return super.dispatchKeyEvent(event)
        if (event.action == KeyEvent.ACTION_UP && !event.isCanceled) back()
        return true
    }

    private fun mount(view: View, w: Int, h: Int) {
        dock = view
        addView(view, LayoutParams(w, h))
    }

    // Keep the folded mark 16 dp inside the safe area. A temporary inset or an open
    // bar may move the controls, but must never overwrite the user's resting position.
    private val markInset get() = dp(16) + dp(64) / 2f
    private val barInset get() = (markInset - dp(72) / 2f).roundToInt().coerceAtLeast(dp(8))

    private fun markCenterY(y: Float): Float {
        val top = paddingTop + markInset
        return y.coerceIn(top, (height - paddingBottom - markInset).coerceAtLeast(top))
    }

    private fun fieldHeight(total: Int): Int {
        val scale = resources.configuration.fontScale
        val largeText = (scale - 1f).coerceIn(0f, 1f)
        val local = if (Wink.delivery == null) 26 + (54 * largeText).roundToInt() else 0
        val reserved = 202 + local + (28 * largeText).roundToInt()
        val portrait = total - paddingTop - paddingBottom > width - paddingLeft - paddingRight
        // The local-only notice wraps to three lines on narrow displays at large font sizes.
        val growth = if (local > 0 && width - paddingLeft - paddingRight < dp(400)) 88 else 112
        val extra = if (portrait) (growth * largeText).roundToInt() else 0
        return (total - paddingTop - paddingBottom - dp(reserved)).coerceIn(dp(48), dp(113 + extra))
    }

    private fun resizeEditor(total: Int) {
        val frame = editor?.parent as? FrameLayout ?: return
        val params = frame.layoutParams ?: return
        val target = fieldHeight(total)
        if (params.height != target) {
            params.height = target
            frame.layoutParams = params
        }
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        resizeEditor(h)
    }

    private var displayAxis: Int? = null

    // A host handling orientation itself keeps this view alive. Window and IME resizes
    // alone must not erase the active strokes or touch any saved attachment.
    private fun updateDisplayAxis() {
        val axis = display?.rotation?.and(1) ?: return
        val previous = displayAxis
        displayAxis = axis
        if (previous == null || axis == previous || closed) return
        paths.clear()
        pending = null
        invalidate()
        if (mode == Mode.DRAW || mode == Mode.BAR) {
            val current = dock
            post {
                if (!closed && isAttachedToWindow && dock === current &&
                    (mode == Mode.DRAW || mode == Mode.BAR)) show(mode)
            }
        }
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        updateDisplayAxis()
        super.onLayout(changed, left, top, right, bottom)
        dock?.let { view ->
            val w = view.measuredWidth
            val h = view.measuredHeight
            val center = markCenterY(height * anchor)
            val bar = mode == Mode.BAR || mode == Mode.DRAW
            val margin = if (bar) dp(8) else dp(16)
            val insetX = if (bar) barInset else margin
            val start = paddingLeft + insetX
            val end = width - paddingRight - w - insetX
            val x = if (onLeft) start else end.coerceAtLeast(start)
            val low = paddingTop + margin
            val high = (height - paddingBottom - h - margin).coerceAtLeast(low)
            val above = if (!bar || w >= h) h / 2f else if (center > height / 2f) h - w / 2f else w / 2f
            val y = (center - above).roundToInt().coerceIn(low, high)
            view.layout(x, y, x + w, y + h)
            for ((action, label) in labels) {
                val bounds = labelBounds
                bounds.set(0, 0, action.width, action.height)
                offsetDescendantRectToMyCoords(action, bounds)
                val centerY = bounds.centerY()
                val lx = if (onLeft) x + w + dp(12) else x - dp(12) - label.measuredWidth
                val ly = centerY - label.measuredHeight / 2
                val fits = lx >= paddingLeft && lx + label.measuredWidth <= width - paddingRight &&
                    label.measuredHeight <= action.height && ly >= paddingTop && ly + label.measuredHeight <= height - paddingBottom
                label.visibility = if (fits) VISIBLE else INVISIBLE
                label.layout(lx, ly, lx + label.measuredWidth, ly + label.measuredHeight)
                videoDiscard?.let { discard ->
                    val dx = if (onLeft) lx + label.measuredWidth + dp(4) else lx - dp(48)
                    val dy = centerY - dp(22)
                    discard.layout(dx, dy, dx + dp(44), dy + dp(44))
                }
            }
        }
    }

    // A visible caption belongs to its accessibility node. It remains transparent to touch.
    private fun View.announceAs(name: String, caption: View? = null) {
        accessibilityDelegate = object : AccessibilityDelegate() {
            override fun onInitializeAccessibilityEvent(host: View, event: AccessibilityEvent) {
                super.onInitializeAccessibilityEvent(host, event)
                event.contentDescription = name
            }

            override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfo) {
                super.onInitializeAccessibilityNodeInfo(host, info)
                info.contentDescription = name
                if (caption == null || !caption.isShown || !caption.isLaidOut) return
                val bounds = Rect()
                info.getBoundsInScreen(bounds)
                val point = IntArray(2)
                caption.getLocationOnScreen(point)
                bounds.union(point[0], point[1], point[0] + caption.width, point[1] + caption.height)
                info.setBoundsInScreen(bounds)
            }
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun mark() {
        val frame = FrameLayout(context).apply {
            clipChildren = false
            elevation = dp(8).toFloat()
            outlineProvider = object : android.view.ViewOutlineProvider() {
                override fun getOutline(view: View, outline: android.graphics.Outline) {
                    outline.setRoundRect(dp(6), dp(6), dp(58), dp(58), dp(14).toFloat())
                }
            }
        }
        fun icon() = when {
            onLeft && ui.dark -> R.drawable.wink_mark_dark_left
            onLeft -> R.drawable.wink_mark_left
            ui.dark -> R.drawable.wink_mark_dark
            else -> R.drawable.wink_mark
        }
        val open = ui.action("Wink", icon(), null) {
            if (mode == Mode.RECORD) {
                videoDiscard?.let { it.visibility = if (it.visibility == VISIBLE) GONE else VISIBLE }
            } else show(if (Wink.delivery != null) Mode.BAR else Mode.CONNECTIONS)
        }
        if (mode == Mode.RECORD) open.contentDescription = "Wink, recording controls"
        val unpaired = Wink.delivery == null
        val asking = Wink.delivery?.state == Delivery.State.ASKING
        val waiting = Wink.delivery?.pendingCount() ?: 0
        if (mode == Mode.MARK) {
            open.announceAs(countLabel(when {
                unpaired -> "Connections"
                asking -> "Agent is asking you"
                else -> "Instructions"
            }, waiting, Build.VERSION.SDK_INT))
        }
        if (Build.VERSION.SDK_INT >= 30) open.stateDescription = when {
            Wink.delivery?.state == Delivery.State.REVOKED -> "Revoked"
            unpaired -> "Not paired"
            waiting > 0 -> waiting.toString()
            else -> null
        }
        val badge = ui.label(if (unpaired) "!" else if (asking) "?" else waiting.toString(), 14, if (unpaired) Color.WHITE else Color.rgb(22, 22, 29), ui.semibold).apply {
            gravity = Gravity.CENTER
            translationX = dp(if (onLeft) -6 else 6).toFloat()
            translationY = -dp(6).toFloat()
            background = ui.shape(if (unpaired) Color.rgb(220, 38, 38) else ui.pink, 12).apply { setStroke(dp(2), ui.bg) }
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        fun badgeSide() = Gravity.TOP or if (onLeft) Gravity.START else Gravity.END
        var x = 0f
        var y = 0f
        var moved = false
        val slop = ViewConfiguration.get(context).scaledTouchSlop
        open.setOnTouchListener { v, e ->
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> { x = e.rawX; y = e.rawY; moved = false }
                MotionEvent.ACTION_MOVE -> {
                    moved = moved || abs(e.rawX - x) > slop || abs(e.rawY - y) > slop
                    if (moved) {
                        val start = (paddingLeft + dp(16)).toFloat()
                        val end = (width - paddingRight - dp(16) - frame.width).toFloat().coerceAtLeast(start)
                        frame.translationX = (frame.left + e.rawX - x).coerceIn(start, end) - frame.left
                        val center = frame.top + frame.height / 2f
                        frame.translationY = markCenterY(center + e.rawY - y) - center
                        frame.alpha = 0.45f
                        if (mode == Mode.RECORD) {
                            labels.forEach { it.second.visibility = INVISIBLE }
                            videoDiscard?.visibility = GONE
                        }
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    if (e.actionMasked == MotionEvent.ACTION_UP) {
                        val dx = e.rawX - x
                        val dy = e.rawY - y
                        moved = moved || abs(dx) > slop || abs(dy) > slop
                        if (moved && height > 0) {
                            onLeft = frame.left + frame.width / 2f + dx < width / 2f
                            anchor = markCenterY(frame.top + frame.height / 2f + dy) / height
                            (badge.layoutParams as? LayoutParams)?.gravity = badgeSide()
                            badge.translationX = dp(if (onLeft) -6 else 6).toFloat()
                            open.setImageResource(icon())
                        }
                    }
                    frame.translationX = 0f
                    frame.translationY = 0f
                    frame.alpha = 1f
                    requestLayout()
                    if (!moved && e.actionMasked == MotionEvent.ACTION_UP) v.performClick()
                }
            }
            true
        }
        frame.addView(open, LayoutParams(-1, -1))
        if (mode == Mode.MARK && (unpaired || waiting > 0 || asking)) frame.addView(badge, LayoutParams(dp(24), dp(24), badgeSide()))
        mount(frame, dp(64), dp(64))
    }

    private fun finishSent(original: DrawingDrafts.Card?) {
        if (drawings.discard(original)) return
        val app = context.applicationContext
        android.widget.Toast.makeText(app, "Sent. Retrying local draft cleanup.", android.widget.Toast.LENGTH_LONG).show()
        android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({
            if (!drawings.discard(original)) {
                android.widget.Toast.makeText(app, "Sent. Check local drafts before sending again.", android.widget.Toast.LENGTH_LONG).show()
            } else if (!closed && mode == Mode.INBOX) show(Mode.INBOX)
        }, 1000)
    }

    private fun draftError(): Boolean {
        android.widget.Toast.makeText(context, "Could not save or open the draft.", android.widget.Toast.LENGTH_SHORT).show()
        return false
    }

    private fun parkCapture(): Boolean {
        // A read-only page has no editor. It must never park the active question's card.
        if (mode == Mode.TALK && editor == null) return true
        if (followRoot != null && drafts.scope?.thread != null && drafts.scope?.thread != followRoot) return false
        if (photo == null && drafts.current.editing == null) return true
        editor?.let { draft = it.text.toString() }
        if (!canCapture() || drafts.scope != Wink.delivery?.draftScope || !canEditDraft() ||
            !drawings.park(drafts, followRoot)) return draftError()
        editor?.text?.clear()
        return true
    }

    private fun startDrawing() {
        if (!canEditDraft()) return
        if (parkCapture()) show(Mode.DRAW)
    }

    private fun write() {
        if (pending != null || !canEditDraft()) return
        if (paths.isEmpty()) show(if (talking) Mode.TALK else Mode.DRAFT)
        else photograph(Rect(0, 0, width, height), annotated = true)
    }

    private val reviewingDrawing get() = photo != null && paths.isNotEmpty()

    private fun closeCard() {
        val resumePencil = reviewingDrawing
        if (!resumePencil && drafts.current.editing == null) return back()
        if (!drawings.discard(drafts.current.editing)) {
            draftError()
            return
        }
        editor?.text?.clear()
        val ink = paths.toList()
        drafts.current.clear()
        paths.addAll(ink)
        if (resumePencil) show(Mode.DRAW) else back()
    }

    private fun tools() {
        val mini = mode == Mode.DRAW
        val room = height - paddingTop - paddingBottom
        val drawingGroup = 3 * dp(44) + 2 * dp(4) + 2 * dp(6)
        val drawingFrame = 3 * dp(8) + dp(56)
        val horizontal = if (mini) room < drawingGroup + drawingFrame + 2 * dp(8) else room < 4 * dp(8) + 6 * dp(44) + 2 * dp(4) + 4 * dp(2) + dp(56)
        val tight = !horizontal && room < dp(436)
        val reverse = if (horizontal) onLeft else markCenterY(height * anchor) <= height / 2f
        val compact = !mini && horizontal && width - paddingLeft - paddingRight < dp(452)
        // Reserve both margins, bar padding, group padding, Close and four gaps before
        // sharing the remaining pixels. Each dp measurement rounds independently.
        val fixed = 2 * barInset + 2 * dp(8) + 2 * dp(12) + dp(56) + 4 * dp(2)
        val buttonSize = when {
            compact -> ((width - paddingLeft - paddingRight - fixed) / 6).coerceIn(dp(16), dp(48))
            tight -> dp(44)
            else -> dp(48)
        }
        val axis = if (horizontal) LinearLayout.HORIZONTAL else LinearLayout.VERTICAL
        val bar = LinearLayout(context).apply {
            orientation = axis
            gravity = Gravity.CENTER
            background = ui.shape(ui.bg, 36, true)
            elevation = dp(12).toFloat()
            setPadding(dp(8), dp(8), dp(8), dp(8))
            isClickable = true
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        fun slot(child: View, size: Int = buttonSize, gap: Int = 8, cross: Int = dp(56)) {
            val lp = LinearLayout.LayoutParams(if (horizontal) size else cross, if (horizontal) cross else size)
            if (bar.childCount > 0) {
                val padding = dp(if (!mini && (compact || tight)) 2 else gap)
                if (horizontal) {
                    if (reverse) lp.marginEnd = padding else lp.marginStart = padding
                } else {
                    if (reverse) lp.bottomMargin = padding else lp.topMargin = padding
                }
            }
            bar.addView(child, if (reverse) 0 else -1, lp)
        }
        fun group(first: View, second: View) {
            val group = LinearLayout(context).apply {
                orientation = axis
                gravity = Gravity.CENTER
                background = ui.shape(ui.surface, 28)
                val w = if (horizontal) buttonSize else dp(48)
                val h = if (horizontal) dp(48) else buttonSize
                addView(first, w, h)
                addView(second, LinearLayout.LayoutParams(w, h).apply {
                    if (horizontal) marginStart = dp(4) else if (!tight) topMargin = dp(4)
                })
            }
            slot(group, buttonSize * 2 + dp(if (tight) 4 else 12))
        }
        val camera = ui.action("Capture", R.drawable.wink_capture) { show(Mode.PICK) }
        val record = ui.recordAction(false, ::beginRecording).apply {
            if (!isEnabled) alpha = 0.35f
        }
        val draw = ui.action(if (mini) "Stop drawing" else "Draw", R.drawable.wink_draw, if (mini) ui.pink else ui.ink) {
            if (mini) show(Mode.BAR) else startDrawing()
        }
        val erase = ui.action("Erase strokes", R.drawable.wink_erase, if (paths.isEmpty()) ui.iconMuted else ui.ink) {
            paths.clear()
            show(mode)
        }.apply {
            isEnabled = paths.isNotEmpty()
            if (!isEnabled) imageAlpha = 128
        }
        val write = ui.action("Write", R.drawable.wink_chat, run = ::write)
        write.announceAs("Chat")
        if (!canEditDraft()) {
            listOf(camera, record, draw, erase, write).forEach {
                it.isEnabled = false
                it.alpha = 0.35f
            }
        }
        if (mini) {
            miniErase = erase
            if (horizontal || tight) {
                val available = width - paddingLeft - paddingRight - dp(32) - drawingFrame
                val extent = if (horizontal) available.coerceIn(dp(72), dp(160)) else drawingGroup
                val inset = dp(if (horizontal) 4 else 6)
                val gap = dp(4)
                val face = (extent - 2 * inset - 2 * gap) / 3
                val actions = LinearLayout(context).apply {
                    orientation = axis
                    gravity = Gravity.CENTER
                    background = ui.shape(ui.surface, 28)
                }
                draw.setColorFilter(ui.bg)
                listOf(draw, erase, write).forEachIndexed { index, action ->
                    val cross = dp(48)
                    val w = if (horizontal) face else cross
                    val h = if (horizontal) cross else face
                    val dx = (w - face) / 2
                    val dy = (h - face) / 2
                    fun circle(color: Int) = android.graphics.drawable.InsetDrawable(
                        ui.shape(color, 24), dx, dy, w - face - dx, h - face - dy)
                    if (action === draw) action.background = circle(ui.ink)
                    action.foreground = android.graphics.drawable.RippleDrawable(
                        android.content.res.ColorStateList.valueOf(0x33777777), null, circle(Color.WHITE))
                    actions.addView(action, LinearLayout.LayoutParams(w, h).apply {
                        if (index > 0) {
                            if (horizontal) marginStart = gap else topMargin = gap
                        }
                    })
                }
                slot(actions, extent)
            } else {
                group(draw, erase)
                slot(write, cross = dp(48))
            }
            val icon = if (onLeft && ui.dark) R.drawable.wink_mark_dark_left else if (onLeft) R.drawable.wink_mark_left
                else if (ui.dark) R.drawable.wink_mark_dark else R.drawable.wink_mark
            slot(ui.action("Wink", icon, null) { show(Mode.BAR) }, dp(56))
            mount(bar, if (horizontal) -2 else dp(72), if (horizontal) dp(72) else -2)
            return
        }
        group(camera, record)
        group(draw, erase)
        slot(write, cross = dp(48))
        val inbox = if (Wink.delivery != null || savedCards.isNotEmpty()) ui.action("Inbox", R.drawable.wink_queue) { enterInbox() }
        else ui.action("Inbox unavailable", R.drawable.wink_queue) {}.apply { isEnabled = false; alpha = 0.35f }
        val pending = Wink.delivery?.pendingCount() ?: 0
        if (pending > 0) {
            if (Build.VERSION.SDK_INT >= 30) inbox.stateDescription = pending.toString()
            else inbox.announceAs(countLabel("Inbox", pending, Build.VERSION.SDK_INT))
            val badge = ui.label(pending.toString(), 13, Color.rgb(22, 22, 29), ui.semibold).apply {
                gravity = Gravity.CENTER
                background = ui.shape(ui.pink, 11).apply { setStroke(dp(2), ui.bg) }
                importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
            }
            slot(FrameLayout(context).apply {
                addView(inbox, LayoutParams(-1, -1))
                addView(badge, LayoutParams(dp(22), dp(22), Gravity.TOP or if (onLeft) Gravity.START else Gravity.END))
            }, cross = dp(48))
        } else slot(inbox, cross = dp(48))
        val closeIcon = if (onLeft) R.drawable.wink_collapse_left else R.drawable.wink_collapse
        slot(ui.action("Close Wink", closeIcon, null) { show(Mode.MARK) }.apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
            announceAs("Close")
        }, dp(56), 12)
        mount(bar, if (horizontal) -2 else dp(72), if (horizontal) dp(72) else -2)
        if (!horizontal) {
            fun annotate(action: View) {
                if (action is android.view.ViewGroup) {
                    for (i in 0 until action.childCount) annotate(action.getChildAt(i))
                    return
                }
                val name = when (val description = action.contentDescription?.toString()) {
                    "Close Wink" -> "Close"
                    "Write" -> "Chat"
                    null -> return
                    else -> description
                }
                val label = ui.label(name, 13, if (ui.dark) Color.rgb(22, 22, 29) else Color.rgb(255, 246, 239),
                    android.graphics.Typeface.create(ui.regular, 500, false)).apply {
                    background = ui.shape(ui.ink, 8)
                    minimumHeight = dp(30)
                    setPadding(dp(10), 0, dp(10), 0)
                    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
                    isSingleLine = true
                }
                if (action === write || action === inbox) {
                    label.setPaddingRelative(dp(10), 0, dp(11), 0)
                    action.announceAs(if (action === inbox) countLabel(name, pending, Build.VERSION.SDK_INT) else name, label)
                }
                action.tooltipText = null
                labels.add(action to label)
                addView(label, LayoutParams(-2, -2))
            }
            annotate(bar)
        }
    }

    private fun chooseArea() {
        val hint = ui.label("Drag an area or tap for everything", 13, if (ui.dark) Color.rgb(22, 22, 29) else Color.rgb(255, 246, 239)).apply {
            background = ui.shape(ui.ink, 8)
            setPadding(dp(10), 0, dp(10), 0)
            minimumHeight = dp(30)
            gravity = Gravity.CENTER
        }
        addView(hint, LayoutParams(-2, -2, Gravity.TOP or Gravity.CENTER_HORIZONTAL).apply { topMargin = dp(12) })

        val panel = object : LinearLayout(context) {
            override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
                val limit = minOf(dp(440), MeasureSpec.getSize(widthMeasureSpec))
                super.onMeasure(MeasureSpec.makeMeasureSpec(limit, MeasureSpec.EXACTLY), heightMeasureSpec)
            }
        }.apply {
            orientation = LinearLayout.VERTICAL
            // The space between controls is not part of the selection surface.
            isClickable = true
            importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
            setPadding(dp(12), dp(16), dp(16), dp(16))
            background = ui.shape(ui.bg, 22, true)
            elevation = dp(8).toFloat()
        }
        val strip = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
        val close = ui.closePanel { back() }.apply {
            contentDescription = if (mode == Mode.VIDEO_AREA) "Cancel recording" else "Cancel capture"
            announceAs("Close")
        }
        strip.addView(close, dp(44), dp(44))
        strip.addView(View(context), LinearLayout.LayoutParams(0, 1, 1f))
        val available = Wink.pcm
        if (mode == Mode.VIDEO_AREA && available != null) {
            val sound = ui.action("Include audio", R.drawable.wink_voice) { }
            fun update() {
                sound.isSelected = videoSound != null
                sound.contentDescription = if (sound.isSelected) "Exclude audio" else "Include audio"
                sound.tooltipText = sound.contentDescription
                sound.background = android.graphics.drawable.InsetDrawable(
                    ui.shape(if (sound.isSelected) ui.pink else ui.surface, 18), dp(4))
                sound.setColorFilter(if (sound.isSelected) Color.rgb(22, 22, 29) else ui.ink)
            }
            sound.setOnClickListener {
                videoSound = if (videoSound == null && Wink.pcm === available) available else null
                update()
            }
            update()
            strip.addView(sound, dp(44), dp(44))
        } else if (mode == Mode.VIDEO_AREA) {
            panel.addView(ui.label("Microphone unavailable.", 13, ui.secondary).apply {
                gravity = Gravity.CENTER
            }, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(8) })
        }
        val whole = ui.button("Whole screen") { takeArea(Rect(0, 0, width, height)) }.apply {
            background = null
            textSize = 15f
            minimumWidth = dp(132)
            setPadding(dp(8), 0, dp(8), 0)
        }
        strip.addView(whole, -2, dp(44))
        panel.addView(strip, -1, -2)
        addView(panel, LayoutParams(-1, -2, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply {
            setMargins(dp(16), 0, dp(16), dp(12))
        })
    }

    private fun beginRecording(audio: Boolean) {
        if (Wink.delivery !is RecordingDelivery || !canEditDraft() || audio && (Wink.pcm == null || media?.voice != null)) return
        if (!audio && (Wink.delivery as? RecordingDelivery)?.supportsStillWithVideo != true && !parkCapture()) return
        voiceNote = audio
        videoArea = null
        videoSound = null
        show(if (audio) Mode.RECORD else Mode.VIDEO_AREA)
    }

    private fun takeArea(area: Rect) {
        if (mode == Mode.PICK) return photograph(area)
        if (mode != Mode.VIDEO_AREA) return
        if (!canCapture()) return show(Mode.BLOCKED)
        if (area.width() < width || area.height() < height) videoArea = Rect(area)
        show(Mode.RECORD)
    }

    private fun discardRecording() = show(if (talking) Mode.TALK else Mode.DRAFT)

    private fun recordingPill(): TextView {
        mark()
        val ink = Color.rgb(22, 22, 29)
        val pill = ui.button("0:00") { recorder?.finish() }.apply {
            background = android.graphics.drawable.InsetDrawable(ui.shape(ui.pink, 8), 0, dp(7), 0, dp(7))
            minimumHeight = dp(44)
            minimumWidth = dp(62)
            textSize = 13f
            typeface = ui.semibold
            fontFeatureSettings = "tnum"
            includeFontPadding = false
            maxLines = 1
            setTextColor(ink)
            val dot = ui.shape(ink, 4)
            dot.setBounds(0, 0, dp(7), dp(7))
            setCompoundDrawablesRelative(dot, null, null, null)
            compoundDrawablePadding = dp(6)
            setPadding(dp(10), 0, dp(10), 0)
            pressFeedback()
        }
        labels.add(checkNotNull(dock) to pill)
        addView(pill, LayoutParams(-2, -2))
        videoDiscard = ui.action("Discard recording", R.drawable.wink_close) { discardRecording() }.apply {
            background = ui.shape(ui.bg, 22, true)
            visibility = GONE
            this@Overlay.addView(this, dp(44), dp(44))
        }
        return pill
    }

    private fun phoneCardPlacement(): InboxPlacement? {
        if (resources.configuration.smallestScreenWidthDp >= 600) return null
        return inboxPlacement(width, paddingLeft, paddingRight, dp(16), dp(440)).takeIf { it.topAligned }
    }

    private fun record() {
        val delivery = Wink.delivery
        val owner = drafts.current
        val source = if (voiceNote) Wink.pcm ?: return show(Mode.DRAFT) else null
        val soundtrack = videoSound
        videoSound = null
        val frame = videoArea ?: Rect(0, 0, width, height)
        val windowWidth = width
        val windowHeight = height
        var submit = false
        val words = draft
        val image = photo
        val continuing = talking && delivery?.state in setOf(Delivery.State.REPLIED, Delivery.State.READY)
        val recordingPage = if (continuing) delivery?.pages()?.firstOrNull { it.root == followRoot } else null
        fun canSubmit() = delivery is RecordingDelivery && delivery === Wink.delivery &&
            delivery.state in setOf(Delivery.State.READY, Delivery.State.REPLIED, Delivery.State.ASKING) &&
            delivery.blockedUntil <= System.currentTimeMillis() && delivery.textPolicy.accepts(words) &&
            (!continuing || recordingPage != null && recordingPage.root == followRoot &&
                delivery.pages().any { it.thread === recordingPage.thread && it.entry === recordingPage.entry } &&
                (!recordingPage.archived || delivery is HistoryReplies && delivery.canReplyToHistory))
        val note = if (voiceNote) {
            val position = if (talking) null else phoneCardPlacement()
            val room = position?.width ?: minOf(dp(440), width - paddingLeft - paddingRight - dp(32))
            VoiceNote(ui, talking, image, room, canSubmit(), position != null, { discardRecording() }) { send ->
                if (recorder?.accepting == true) {
                    submit = send
                    recorder?.finish()
                }
            }.also { panel ->
                val scroll = ScrollView(context).apply {
                    isVerticalScrollBarEnabled = false
                    // Cast the shadow outside the viewport, including the rounded corners.
                    elevation = dp(12).toFloat()
                    outlineProvider = object : android.view.ViewOutlineProvider() {
                        override fun getOutline(view: View, outline: android.graphics.Outline) {
                            outline.setRoundRect(0, 0, view.width, view.height, dp(22).toFloat())
                        }
                    }
                    addView(panel, -1, -2)
                }
                val gravity = if (position == null) Gravity.CENTER else Gravity.TOP or Gravity.START
                addView(scroll, LayoutParams(room, -2, gravity).apply {
                    leftMargin = position?.left ?: 0
                    topMargin = dp(if (position == null) 12 else 8)
                    bottomMargin = dp(12)
                })
            }
        } else null
        val pill = if (voiceNote) null else recordingPill()
        var shown = -1
        fun safe() = canCapture() && (voiceNote || width == windowWidth && height == windowHeight) &&
            mode == Mode.RECORD && delivery === Wink.delivery && canEditDraft() &&
            owner === drafts.current && drafts.scope == delivery?.draftScope && (!voiceNote || source === Wink.pcm) &&
            (soundtrack == null || soundtrack === Wink.pcm)
        val session = Recording(context.cacheDir, source, ::safe,
            { capture.snapshot(frame, ::drawPaths, video = true) },
            { seconds ->
                if (shown != seconds) {
                    shown = seconds
                    val value = "0:" + seconds.toString().padStart(2, '0')
                    val spoken = "Elapsed, " + seconds + (if (seconds == 1) " second" else " seconds")
                    note?.tick(value, spoken)
                    pill?.text = value
                    pill?.contentDescription = "Stop recording. $spoken"
                }
            }, soundtrack, note?.wave?.let { it::add }) { clip ->
            if (clip == null || !safe()) show(Mode.BLOCKED)
            else {
                if (voiceNote) {
                    val clips = Recordings(media?.video, clip)
                    media = clips
                    if (submit && canSubmit() && owner.text == words && owner.photo === image) {
                        val original = owner.editing
                        val saved: () -> Unit = {
                            finishSent(original)
                            if (!closed && owner.media === clips) owner.saved(words, image)
                        }
                        val archive = recordingPage?.entry
                        val sent = if (archive != null) {
                            (delivery as? HistoryReplies)?.replyTo(archive, words, image, clips, saved) == true
                        } else (delivery as RecordingDelivery).sendRecording(words, image, clips, continuing, saved)
                        if (sent) {
                            owner.paths.clear()
                            show(Mode.INBOX)
                            return@Recording
                        }
                    }
                } else {
                    if ((delivery as? RecordingDelivery)?.supportsStillWithVideo != true) photo = null
                    paths.clear()
                    val density = resources.displayMetrics.density
                    val zone = videoArea?.let {
                        RecordingZone(it.left / density, it.top / density, it.width() / density, it.height() / density)
                    }
                    media = Recordings(Clip(clip.bytes, clip.durationMs, zone), media?.voice)
                }
                show(if (talking) Mode.TALK else Mode.DRAFT)
            }
        }
        recorder = session
        session.begin()
    }

    private fun canCapture() = !closed && isShown && hasWindowFocus() && !activity.isFinishing && !activity.isDestroyed &&
        activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE == 0

    private fun photograph(area: Rect, annotated: Boolean = false) {
        val owner = drafts.current
        val delivery = Wink.delivery
        val source = mode
        val bitmap = if (canCapture()) capture.snapshot(area, ::drawPaths) else null
        if (closed || owner !== drafts.current || delivery !== Wink.delivery || mode != source ||
            drafts.scope != delivery?.draftScope || !canEditDraft()) {
            bitmap?.recycle()
            return
        }
        if (bitmap == null || !canCapture()) {
            bitmap?.recycle()
            photo = null
            show(Mode.BLOCKED)
            return
        }
        // Preserve the existing card before replacing an attachment the transport cannot combine.
        if (photo != null || media?.video != null && (delivery as? RecordingDelivery)?.supportsStillWithVideo != true) {
            val ink = paths.toList()
            if (!drawings.park(drafts, followRoot)) {
                bitmap.recycle()
                draftError()
                return
            }
            paths.addAll(ink)
        }
        photo = bitmap
        if (!annotated) paths.clear()
        show(if (talking) Mode.TALK else Mode.DRAFT)
    }

    private fun drawPaths(canvas: Canvas) {
        paths.forEach { canvas.drawPath(it, pen) }
        pending?.let { canvas.drawPath(it, pen) }
    }

    override fun draw(canvas: Canvas) {
        if (!capture.drawing) super.draw(canvas)
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (!isPanel() && mode != Mode.MARK) drawPaths(canvas)
        if (picking) {
            canvas.save()
            selection?.let { canvas.clipOutRect(it) }
            canvas.drawColor(0x5516161D)
            canvas.restore()
            selection?.let { canvas.drawRect(it, pen) }
        } else if (isPanel() && mode != Mode.DRAFT && mode != Mode.TALK && mode != Mode.HISTORY) canvas.drawColor(0x3316161D)
    }

    private fun isPanel() = when (mode) {
        Mode.TALK, Mode.HISTORY, Mode.INBOX, Mode.PAIR, Mode.CONNECTIONS, Mode.DRAFT, Mode.BLOCKED -> true
        else -> false
    }

    // A second finger can land on the whole-screen button while a region is being selected.
    // Cancel the entire stream, including any child target, until a fresh down event.
    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (!picking) return super.dispatchTouchEvent(event)
        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
            pickingPointer = event.getPointerId(0)
            downX = event.x
            downY = event.y
            pickerTap = true
            selectingRegion = false
        }
        if (pickingPointer == MotionEvent.INVALID_POINTER_ID) return true
        // Observe the entire stream before routing to children. A drag over Whole screen must
        // cancel its click even if the finger returns between two delivered frames.
        if (pickerTap) {
            val limit = 10f * resources.displayMetrics.density
            fun movedTo(px: Float, py: Float) = kotlin.math.hypot(px - downX, py - downY) >= limit
            if (movedTo(event.x, event.y) || (0 until event.historySize).any {
                    movedTo(event.getHistoricalX(it), event.getHistoricalY(it))
                }) pickerTap = false
        }
        if ((!selectingRegion && !pickerTap) || event.pointerCount != 1 || event.getPointerId(0) != pickingPointer ||
            event.actionMasked == MotionEvent.ACTION_CANCEL || !hasWindowFocus()) {
            pickingPointer = MotionEvent.INVALID_POINTER_ID
            val cancel = MotionEvent.obtain(event)
            try {
                cancel.action = MotionEvent.ACTION_CANCEL
                super.dispatchTouchEvent(cancel)
            } finally {
                cancel.recycle()
            }
            selection = null
            invalidate()
            return true
        }
        if (event.actionMasked == MotionEvent.ACTION_UP) pickingPointer = MotionEvent.INVALID_POINTER_ID
        return super.dispatchTouchEvent(event)
    }

    override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
        super.onWindowFocusChanged(hasWindowFocus)
        if (!hasWindowFocus && mode == Mode.RECORD) show(Mode.BLOCKED)
        if (!hasWindowFocus && picking) {
            pickingPointer = MotionEvent.INVALID_POINTER_ID
            selection = null
            invalidate()
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (mode == Mode.MARK || mode == Mode.RECORD) return false
        if (mode == Mode.BAR) {
            if (event.actionMasked == MotionEvent.ACTION_DOWN) show(Mode.MARK)
            return false
        }
        if (isPanel()) {
            if (event.actionMasked == MotionEvent.ACTION_UP) {
                if ((mode == Mode.DRAFT || mode == Mode.TALK) && !parkCapture()) return true
                back()
            }
            return true
        }
        val x = event.x.coerceIn(0f, width.toFloat())
        val y = event.y.coerceIn(0f, height.toFloat())
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = x
                downY = y
                if (picking) selectingRegion = true
                if (mode == Mode.DRAW) {
                    dock?.alpha = 0f
                    pending = Path().apply { moveTo(x, y) }
                }
            }
            MotionEvent.ACTION_MOVE, MotionEvent.ACTION_UP -> {
                if (mode == Mode.DRAW) pending?.lineTo(x, y)
                else selection = Rect(downX.roundToInt(), downY.roundToInt(), x.roundToInt(), y.roundToInt()).apply { sort() }
                if (event.actionMasked == MotionEvent.ACTION_UP) {
                    dock?.alpha = 1f
                    pending?.let {
                        if (paths.size >= 128) paths.removeAt(0)
                        paths.add(it)
                        miniErase?.apply {
                            isEnabled = true
                            imageAlpha = 255
                            setColorFilter(ui.ink)
                        }
                    }
                    pending = null
                    selection?.let {
                        if (pickerTap && event.x >= 0 && event.x < width && event.y >= 0 && event.y < height) {
                            takeArea(Rect(0, 0, width, height))
                        } else if (it.width() >= dp(24) && it.height() >= dp(24) &&
                            (it.width() < width || it.height() < height)) takeArea(it)
                    }
                    selection = null
                }
            }
            MotionEvent.ACTION_CANCEL -> { pending = null; selection = null; dock?.alpha = 1f }
        }
        invalidate()
        return true
    }

    private fun waitingRow(delivery: Delivery, column: LinearLayout): View {
        val target = WaitingTarget((delivery as WaitingTask).waitingTaskId, delivery.received)
        fun active() = mode == Mode.INBOX && Wink.delivery === delivery && column.isAttachedToWindow &&
            target.matches(delivery.waitingTaskId, delivery.received, delivery.state)
        val card = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            background = ui.shape(ui.surface, 14)
            setPadding(dp(12), dp(12), dp(12), dp(12))
            isFocusable = true
            addView(ui.label(delivery.question.ifBlank { "Capture" }, 15, ui.ink, ui.semibold))
            addView(ui.label("Waiting for a reply", 13, ui.secondary))
        }
        val actions = LinearLayout(context).apply {
            visibility = GONE
            if (resources.configuration.fontScale > 1.25f) orientation = LinearLayout.VERTICAL
        }
        fun action(title: String, icon: Int, run: () -> Unit) {
            val button = ui.button(title) {
                if (active() && actions.visibility == VISIBLE) {
                    actions.visibility = GONE
                    run()
                }
            }
            button.background = ui.shape(ui.muted, 18)
            val glyph = context.getDrawable(icon)?.mutate()?.apply {
                setBounds(0, 0, dp(18), dp(18))
                setTint(ui.ink)
            }
            button.setCompoundDrawablesRelative(glyph, null, null, null)
            button.compoundDrawablePadding = dp(6)
            actions.addView(button, LinearLayout.LayoutParams(-2, -2).apply {
                if (actions.childCount > 0) {
                    if (actions.orientation == LinearLayout.VERTICAL) topMargin = dp(8) else marginStart = dp(8)
                }
            })
            button.minimumHeight = dp(36)
        }
        action("Edit", R.drawable.wink_draw) { editWaiting(column, delivery, false) }
        action("Cancel", R.drawable.wink_close) { delivery.followUp(null) }
        card.addView(actions, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) })
        card.setOnLongClickListener {
            if (active()) actions.visibility = if (actions.visibility == VISIBLE) GONE else VISIBLE
            true
        }
        card.setOnClickListener {
            if (active() && delivery.conversation != null) show(Mode.TALK)
            else actions.visibility = GONE
        }
        return card
    }

    private fun editWaiting(column: LinearLayout, delivery: Delivery, withdraw: Boolean) {
        val target = (delivery as? WaitingTask)?.let { WaitingTarget(it.waitingTaskId, delivery.received) }
        while (column.childCount > 1) column.removeViewAt(1)
        val received = delivery.received
        val title = if (received) {
            if (withdraw) "Request cancellation?" else "Send a correction"
        } else if (withdraw) "Withdraw this instruction?" else "Edit instruction"
        column.addView(ui.label(title, 16, ui.ink, ui.semibold))
        val input = EditText(context).apply {
            isSaveEnabled = false
            contentDescription = "Edit instruction"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            imeOptions = android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
            setText(delivery.question)
            setTextColor(ui.ink)
            typeface = ui.regular
            setSelection(text.length)
        }
        if (withdraw) {
            column.addView(ui.label(delivery.question, 15))
            column.addView(ui.label(if (received) "The computer will receive a cancellation request."
                else "Withdrawal is available until delivery. It does not restore quota.", 13, ui.secondary))
        } else column.addView(input, -1, -2)
        val action = if (received) {
            if (withdraw) "Request cancellation" else "Send correction"
        } else if (withdraw) "Confirm withdrawal" else "Save"
        column.addView(ui.button(action) {
            if (Wink.delivery !== delivery || delivery.state != Delivery.State.WAITING) return@button
            if (target != null && !target.matches((delivery as WaitingTask).waitingTaskId, delivery.received, delivery.state)) return@button
            val text = input.text.toString()
            if (!withdraw && (text.isBlank() || !DraftCounter(ui).apply { count(text) }.valid)) {
                input.error = "Enter up to ${TextPolicy.current.characters} characters and ${TextPolicy.current.bytes} UTF-8 bytes."
                return@button
            }
            val change = if (withdraw) null else text
            if (delivery.received != received) return@button
            if (received) delivery.followUp(change) else delivery.change(change)
        }.apply { minimumHeight = dp(48) }, -1, -2)
        column.addView(ui.button("Cancel") { show(Mode.INBOX) }, -1, dp(48))
        if (!withdraw) input.requestFocus()
    }

    private fun showAliasEditor(column: LinearLayout, field: EditText, actions: LinearLayout, ui: NativeStyle) {
        while (column.childCount > 1) column.removeViewAt(1)
        column.addView(ui.label("Device alias", 16, ui.ink, ui.semibold))
        column.addView(field, -1, -2)
        column.addView(ui.label("Wink Cloud shares this name across linked apps. Use up to 48 characters or leave it blank to clear it.", 13, ui.secondary))
        column.addView(actions, -1, -2)
        field.requestFocus()
    }

    private var currentCard: ConversationCard? = null

    private fun conversationPanel() {
        val delivery = Wink.delivery ?: return show(Mode.BAR)
        val pages = delivery.pages()
        val index = pages.indexOfFirst { it.root == followRoot }
        val page = pages.getOrNull(index)
            ?: delivery.queuedConversation(followRoot)?.let { ConversationPage(it, null) }
            ?: return show(Mode.INBOX)
        val thread = page.thread
        val entry = page.entry
        val wrongQuestion = delivery.draftScope.thread?.let { it != page.root } == true
        val readOnly = wrongQuestion || if (entry == null) index < 0 ||
            delivery.state !in setOf(Delivery.State.ASKING, Delivery.State.REPLIED, Delivery.State.WAITING, Delivery.State.CHECKING)
            else delivery !is HistoryReplies || !delivery.canReplyToHistory
        val displayed = if (entry == null) delivery else object : Delivery by delivery {
            override val state = Delivery.State.REPLIED
            override val answer = entry.reply
            override val history = listOf(entry)
            override val choice: ChoicePrompt? = null
        }
        fun movement(offset: Int): (() -> Unit)? {
            if (index < 0) return null
            val to = pages.getOrNull(index + offset) ?: return null
            return {
                if (mode == Mode.TALK && delivery === Wink.delivery && followRoot == page.root &&
                    delivery.pages().map { it.root } == pages.map { it.root } && parkCapture()) {
                    followRoot = to.root
                    show(Mode.TALK)
                }
            }
        }
        val owner = drafts.current
        val activeChoice = delivery.choice
        val available = minOf(dp(440), width - paddingLeft - paddingRight - dp(32))
        fun active() = !closed && mode == Mode.TALK && delivery === Wink.delivery && owner === drafts.current &&
            !readOnly && followRoot == page.root && drafts.scope == delivery.draftScope &&
            (entry == null || delivery is HistoryReplies && delivery.canReplyToHistory) &&
            delivery.pages().any { it.thread === thread && it.entry === entry } && delivery.choice === activeChoice &&
            (delivery.state == Delivery.State.REPLIED || if (entry == null) delivery.state == Delivery.State.ASKING
                else delivery.state == Delivery.State.READY)
        val bodyHeight = height - paddingTop - paddingBottom - dp(24)
        val card = ConversationCard(ui, displayed, thread, available - dp(40), bodyHeight,
            if (readOnly) "" else draft, if (readOnly) null else photo,
            position = index + 1, count = pages.size, previous = movement(-1), next = movement(1), readOnly = readOnly,
            media = if (readOnly) null else media, record = { if (active()) beginRecording(it) },
            removeVideo = { source ->
                if (active() && currentCard === source && media?.video != null) {
                    media = media?.voice?.let { Recordings(voice = it) }
                    show(Mode.TALK)
                }
            },
            discardVoice = { source ->
                if (active() && currentCard === source && media?.voice != null) {
                    // show() saves the editor before rebuilding the conversation.
                    if (drawings.discard(owner.editing)) {
                        source.input.text.clear()
                        owner.clear()
                    } else draftError()
                    show(Mode.TALK)
                }
            },
            back = {
                if (mode == Mode.TALK && followRoot == page.root && owner === drafts.current &&
                    (readOnly || parkCapture())) enterInbox()
            },
            close = if (active() && (reviewingDrawing || owner.editing != null)) ({
                if (active()) closeCard()
            }) else if (index >= 0) null else ({
                if (mode == Mode.TALK && delivery === Wink.delivery && followRoot == page.root &&
                    delivery.queuedConversation(page.root) === thread) show(Mode.MARK)
            }),
            resolve = displayed.history.firstOrNull()?.takeIf {
                !readOnly && it.followUp && delivery is FollowUps && delivery.state == Delivery.State.REPLIED
            }?.let { entry ->
                {
                    if (active() && delivery.history.any { it === entry }) {
                        (delivery as FollowUps).resolve(entry)
                        show(Mode.INBOX)
                    }
                }
            },
            take = { if (active()) show(Mode.PICK) },
            draw = { if (active()) startDrawing() },
            remove = { if (active()) { photo = null; show(Mode.TALK) } },
            choose = { index ->
                if (active() && delivery.choose(index) && activeChoice?.multiple != true) show(Mode.INBOX)
            },
            sendPicked = { if (active() && delivery.answerPicked()) show(Mode.INBOX) },
            send = send@{ text ->
                if (!active()) return@send
                val image = photo
                val clips = media
                if ((image != null || clips != null) && !canCapture()) {
                    media = null
                    photo = null
                    show(Mode.BLOCKED)
                    return@send
                }
                owner.text = text
                val original = owner.editing
                val saved: () -> Unit = {
                    finishSent(original)
                    if (!closed && owner.media === clips && owner.saved(text, image) &&
                        owner === drafts.current && mode == Mode.TALK && editor?.text?.toString() == text) {
                        editor?.text?.clear()
                    }
                }
                val started = if (entry != null) (delivery as? HistoryReplies)?.replyTo(entry, text, image, clips, saved) == true
                    else if (clips != null) (delivery as? RecordingDelivery)?.sendRecording(
                    text, image, clips, delivery.state == Delivery.State.REPLIED, saved) == true
                    else if (delivery.state == Delivery.State.ASKING) delivery.send(text, image, saved)
                    else delivery.continueThread(text, image, saved)
                if (started) {
                    owner.paths.clear()
                    show(Mode.INBOX)
                }
            })
        currentCard?.let { card.preservePosition(it) }
        currentCard = card
        editor = card.input.takeIf { it.parent != null }
        val largeText = resources.configuration.fontScale > 1.3f
        val panel = if (bodyHeight < dp(if (largeText) 480 else 288)) {
            ScrollView(context).apply { addView(card, -1, -2) }
        } else card
        card.bindViewport(panel as? ScrollView)
        addView(panel, LayoutParams(available, -2, Gravity.CENTER).apply {
            topMargin = dp(12)
            bottomMargin = dp(12)
        })
    }

    private fun panel() {
        val inbox = mode == Mode.INBOX
        val placement = when {
            inbox -> inboxPlacement(width, paddingLeft, paddingRight, dp(16), dp(440))
            mode == Mode.DRAFT -> phoneCardPlacement()
            else -> null
        }
        val panelWidth = placement?.width ?: minOf(dp(440), (width - paddingLeft - paddingRight - dp(32)).coerceAtLeast(1))
        val compactLocal = mode == Mode.DRAFT && Wink.delivery == null &&
            height - paddingTop - paddingBottom <= dp(344) && resources.configuration.fontScale > 1.5f
        val column = LinearLayout(context).apply {
            // The header extends 4 dp into the end padding for the Close touch target.
            if (inbox) clipToPadding = false
            orientation = LinearLayout.VERTICAL
            isClickable = true
            val top = dp(if (compactLocal) 12 else 16)
            setPadding(dp(20), top, dp(20), dp(if (compactLocal) 12 else 20))
        }
        val conversation = mode == Mode.DRAFT && Wink.delivery?.state == Delivery.State.ASKING
        val title = when (mode) {
            Mode.INBOX -> "Inbox"
            Mode.CONNECTIONS -> "Wink · Connections"
            Mode.BLOCKED -> "Capture unavailable"
            else -> if (photo != null) "Capture ready" else if (conversation) "Reply" else "New instruction"
        }
        val header = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
        val icon = when {
            mode == Mode.INBOX || mode == Mode.CONNECTIONS -> R.drawable.wink_queue
            mode == Mode.DRAFT && photo == null -> R.drawable.wink_chat
            else -> R.drawable.wink_capture
        }
        if (!inbox) header.addView(ImageView(context).apply { setImageResource(icon); setColorFilter(ui.pink) }, dp(24), dp(24))
        val heading = ui.label(title, if (inbox) 17 else 20, ui.ink, ui.title).apply {
            includeFontPadding = false
            letterSpacing = -0.008f
        }
        val room = panelWidth - dp(40)
        val splitPreview = photo != null && conversation &&
            heading.paint.measureText("Capture") > room - dp(164)
        val previewRow = if (splitPreview) LinearLayout(context).apply { gravity = Gravity.END } else header
        header.addView(heading, LinearLayout.LayoutParams(0, -2, 1f).apply { if (!inbox) marginStart = dp(8) })
        if (inbox) {
            val info = Wink.delivery?.connectionInfo
            // The regular path takes 148 dp, the Close face 36 and the three header gaps 8 each.
            val compact = heading.paint.measureText(title) + dp(148 + 36 + 3 * 8) > room
            if (compact) heading.textSize = 15f
            val pathWidth = room - dp(48) - heading.paint.measureText(title).toInt()
            if (pathWidth >= dp(120)) {
                header.addView(ui.connectionPath(info, Wink.delivery?.state == Delivery.State.CHECKING, pathWidth, compact) {
                    show(Mode.CONNECTIONS)
                })
            } else {
                header.addView(ui.action(info.pathDescription(), R.drawable.wink_queue) { show(Mode.CONNECTIONS) }, dp(44), dp(44))
            }
        }
        val preview = if (mode == Mode.DRAFT) photo?.let { image ->
            ui.preview(image).also { previewRow.addView(ui.thumbnail(image, it), dp(44), dp(44)) }
        } else null
        if (conversation && photo != null) {
            previewRow.addView(ui.action("Remove capture", R.drawable.wink_erase) {
                photo = null
                show(Mode.DRAFT)
            }, dp(44), dp(44))
        }
        val close = if (inbox) R.drawable.wink_inbox_close else R.drawable.wink_close
        header.addView(ui.closePanel(close, if (mode == Mode.DRAFT) ::closeCard else ::back), dp(44), dp(44))
        if (mode != Mode.PAIR) column.addView(header, LinearLayout.LayoutParams(-1, -2).apply {
            marginEnd = -dp(4)
            if (inbox) bottomMargin = dp(2)
        })
        if (splitPreview) column.addView(previewRow, -1, -2)
        fun row(view: View, h: Int = -2) {
            column.addView(view, LinearLayout.LayoutParams(-1, h).apply { topMargin = dp(16) })
        }
        fun drawingRows(rows: InboxRows) {
            if (inboxFilter != InboxFilter.ALL || savedCards.isEmpty()) return
            rows.section("DRAFTS")
            for (card in savedCards) {
                val delivery = Wink.delivery
                val root = card.root.takeUnless { card.scope?.question != null && delivery?.conversation == null }
                fun available() = card.scope == delivery?.draftScope && canEditDraft() &&
                    (root == null || delivery?.pages()?.any { page ->
                        page.root == root && if (page.archived) delivery is HistoryReplies && delivery.canReplyToHistory
                        else delivery.state == Delivery.State.REPLIED || delivery.state == Delivery.State.ASKING
                    } == true)
                row(ui.button(card.text.ifBlank { "Capture" }, available()) {
                    if (mode != Mode.INBOX || delivery !== Wink.delivery || !available()) return@button
                    val store = if (root != null && delivery != null && delivery.draftScope.question == null)
                        followDrafts.select(delivery.draftScope, root) else ordinary
                    if (!canCapture() || !drawings.resume(card, store, root)) {
                        draftError()
                        return@button
                    }
                    followRoot = root
                    show(if (root == null) Mode.DRAFT else Mode.TALK)
                }.apply {
                    maxLines = 2
                    ellipsize = android.text.TextUtils.TruncateAt.END
                }, dp(52))
            }
        }
        when (mode) {
            Mode.INBOX -> run {
                val rows = InboxRows(ui, column)
                val delivery = Wink.delivery
                if (delivery == null) {
                    row(ui.label("All · ${savedCards.size}", 14, ui.ink, ui.semibold))
                    drawingRows(rows)
                    return@run
                }
                val info = delivery.connectionInfo
                val listedState = info?.checkingHistory ?: delivery.state
                val connection = when {
                    delivery.state == Delivery.State.REVOKED -> "Revoked"
                    delivery.state == Delivery.State.CHECKING -> "Checking…"
                    info == null -> "Computer connection unknown"
                    else -> info.notice()
                }
                if (connection != null) column.addView(ui.label(connection, 13, ui.secondary).apply {
                    includeFontPadding = false
                    accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
                },
                    LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(4) })
                if (info?.checkFailed == true) {
                    row(ui.label(info.status, 14, ui.secondary).apply {
                        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
                    })
                }
                val tabs = LinearLayout(context).apply {
                    background = ui.shape(ui.surface, 22)
                }
                val choices = InboxFilter.entries.map { filter ->
                    val extra = delivery.parallel
                    val includeExtra = extra != null && (filter == InboxFilter.ALL ||
                        (filter == InboxFilter.OUTBOX) == (extra.parallelState == InboxEntry.ParallelState.QUEUED))
                    val count = filter.count(listedState, delivery.history.size + savedCards.size) + if (includeExtra) 1 else 0
                    ui.label(filter.label + " · " + count, 14, ui.secondary, ui.semibold).apply {
                        gravity = Gravity.CENTER
                        minimumHeight = dp(44)
                        includeFontPadding = false
                        fontFeatureSettings = "tnum"
                        contentDescription = text
                        isSelected = inboxFilter == filter
                        pressFeedback()
                        isScreenReaderFocusable = true
                        if (isSelected) setTextColor(ui.bg)
                        isFocusable = true
                        setOnClickListener {
                            if (inboxFilter == filter) return@setOnClickListener
                            inboxFilter = filter
                            inboxOffset = 0
                            show(Mode.INBOX)
                        }
                    }
                }
                layoutInboxTabs(tabs, choices, room)
                column.addView(tabs, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })
                drawingRows(rows)
                if (delivery.blockedUntil == UPDATE_NEEDED) {
                    row(ui.label("Update needed", 16, ui.secondary))
                } else if (delivery.blockedUntil == Long.MAX_VALUE) {
                    row(ui.label("Account inactive. Check Wink Cloud to restore access.", 14, ui.secondary))
                } else if (delivery.blockedUntil > System.currentTimeMillis()) {
                    val deadline = java.text.DateFormat.getDateTimeInstance().format(java.util.Date(delivery.blockedUntil))
                    row(ui.label("Account suspended until " + deadline, 14, ui.secondary))
                }
                if ((info == null || info.resting) && delivery.state in setOf(Delivery.State.READY, Delivery.State.REPLIED, Delivery.State.UNAVAILABLE,
                        Delivery.State.ASKING, Delivery.State.WAITING)) {
                    row(ui.button("Check Wink Cloud") { if (Wink.delivery === delivery) delivery.checkAccess() }.apply { minimumHeight = dp(48) })
                }
                val other = delivery.parallel?.takeIf {
                    inboxFilter == InboxFilter.ALL || (inboxFilter == InboxFilter.OUTBOX) == (it.parallelState == InboxEntry.ParallelState.QUEUED)
                }
                val visible = inboxFilter == InboxFilter.ALL || inboxFilter.count(listedState, delivery.history.size) > 0
                val asking = delivery.state == Delivery.State.ASKING
                val replied = listedState == Delivery.State.REPLIED
                val thread = delivery.conversation
                val summary = thread != null && (asking || replied)
                val followable = delivery is FollowUps && delivery.state != Delivery.State.REVOKED
                val current = delivery.history.firstOrNull()
                val currentFollow = followable && current?.followUp == true && replied && summary && info?.checkingHistory == null
                val previous = delivery.history.drop(if ((replied && info?.checkingHistory == null) || asking) 1 else 0)
                val archivedFollow = previous.filter { followable && it.followUp && inboxFilter == InboxFilter.ALL }
                fun resolver(entry: InboxEntry?): (() -> Unit)? {
                    if (!followable || entry?.followUp != true) return null
                    return {
                        if (mode == Mode.INBOX && Wink.delivery === delivery) (delivery as FollowUps).resolve(entry)
                    }
                }
                fun archived(entry: InboxEntry) {
                    rows.card(entry.text.ifBlank { "Capture" }, entry.summary(), entry.result, resolver(entry), isSummary = true) {
                        if (mode == Mode.INBOX && Wink.delivery === delivery && column.parent is ScrollView) {
                            inboxOffset = (column.parent as ScrollView).scrollY
                            if (delivery.pages().any { it.entry === entry }) {
                                followRoot = entry.threadId
                                show(Mode.TALK)
                            } else {
                                reading = delivery to entry
                                show(Mode.HISTORY)
                            }
                        }
                    }
                }
                val topFollow = visible && summary && (asking || currentFollow) && info?.checkingHistory == null
                if (topFollow || archivedFollow.isNotEmpty()) rows.section("FOLLOW-UPS", first = true)
                if (!topFollow) archivedFollow.forEach { archived(it) }
                if (!visible && other == null) row(ui.label("No tasks here", 15, ui.secondary))
                if (visible && summary && info?.checkingHistory == null) {
                    if (!topFollow) rows.section("DONE", first = archivedFollow.isEmpty())
                    val detail = if (asking) "Asks you: " + (delivery.choice?.text ?: delivery.answer) else delivery.answer
                    val result = if (asking) InboxEntry.Result.QUESTION
                        else delivery.history.firstOrNull()?.result ?: InboxEntry.Result.UNKNOWN
                    rows.card(checkNotNull(thread).text.ifBlank { "Capture" }, detail, result, if (currentFollow) resolver(current) else null) {
                        if (Wink.delivery === delivery && delivery.conversation === thread) show(Mode.TALK)
                    }
                    if (topFollow) archivedFollow.forEach { archived(it) }
                    if (replied && delivery.canResend) {
                        row(ui.button("Send again") { if (Wink.delivery === delivery) delivery.resend() }.apply { minimumHeight = dp(48) })
                    }
                } else if (visible && delivery.state != Delivery.State.REVOKED && info?.checkingHistory == null && (delivery.state != Delivery.State.READY || (delivery.history.isEmpty() && other == null && savedCards.isEmpty()))) {
                    val inline = delivery is WaitingTask && delivery.waitingTaskId.isNotEmpty() &&
                        delivery.state == Delivery.State.WAITING && delivery.received
                    if (inline) {
                        rows.section("IN PROGRESS", first = archivedFollow.isEmpty())
                        column.addView(waitingRow(delivery, column), LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })
                    } else if (delivery.state == Delivery.State.WAITING && thread != null) {
                        rows.card(thread.text.ifBlank { "Capture" }, "Waiting for a reply", InboxEntry.Result.UNKNOWN) {
                            if (Wink.delivery === delivery && delivery.conversation === thread) show(Mode.TALK)
                        }
                    } else if (delivery.question.isNotEmpty()) row(ui.label(delivery.question, 16, ui.ink, ui.semibold))
                    val status = when (delivery.state) {
                        Delivery.State.READY -> if (delivery.history.isEmpty()) "No tasks yet" else "No pending tasks"
                        Delivery.State.SENDING -> "Sending…"
                        Delivery.State.WAITING -> "Waiting for a reply"
                        Delivery.State.CHECKING -> "Checking…"
                        Delivery.State.ASKING, Delivery.State.REPLIED -> delivery.answer
                        Delivery.State.UNAVAILABLE, Delivery.State.REVOKED -> "Delivery unavailable"
                    }
                    val choice = delivery.choice
                    if (choice != null && (choice.resolved || delivery.state == Delivery.State.ASKING)) {
                        val bubble = ChoiceBubble(ui, choice, delivery.state == Delivery.State.ASKING, { index ->
                            if (Wink.delivery === delivery && delivery.choice === choice && delivery.choose(index)) show(Mode.INBOX)
                        }, {
                            if (Wink.delivery === delivery && delivery.choice === choice && delivery.answerPicked()) show(Mode.INBOX)
                        })
                        column.addView(bubble, LinearLayout.LayoutParams(-2, -2).apply {
                            topMargin = dp(16)
                            marginEnd = dp(36)
                        })
                    }
                    if (!inline && !(delivery.state == Delivery.State.WAITING && thread != null) && (delivery.state != Delivery.State.ASKING || choice == null || status != choice.text)) {
                        row(ui.label(status, 16, ui.secondary).apply { accessibilityLiveRegion = ACCESSIBILITY_LIVE_REGION_POLITE })
                    }
                    if (delivery.state == Delivery.State.ASKING) {
                        if (delivery.conversation == null) row(ui.button("Write") { show(Mode.DRAFT) }, dp(48))
                    }
                    if (delivery.state == Delivery.State.UNAVAILABLE) {
                        if (draft.isNotEmpty() || photo != null) {
                            row(ui.label("The draft is still on this screen. It clears when the app pauses.", 13, ui.secondary))
                            if (canEditDraft()) row(ui.button("Review draft") { show(Mode.DRAFT) }, dp(48))
                            else row(ui.label("Retry to reopen the question before editing.", 13, ui.secondary))
                        }
                        row(ui.label("Retry resumes a saved upload or sends the saved pending instruction.", 13, ui.secondary))
                        row(ui.button("Retry") {
                            if (Wink.delivery === delivery) delivery.recover()
                        }, dp(48))
                    }
                    if (delivery.progress.isNotEmpty() && delivery.progress != status) row(ui.label(delivery.progress, 14, ui.secondary))
                    if (delivery.state == Delivery.State.REPLIED && delivery.canResend) {
                        row(ui.button("Send again") { if (Wink.delivery === delivery) delivery.resend() }.apply { minimumHeight = dp(48) })
                    }
                    if (delivery.state == Delivery.State.WAITING) {
                        if (delivery.received && !inline) {
                            row(ui.button("Correct") { editWaiting(column, delivery, false) }, dp(48))
                            row(ui.button("Cancel task") { editWaiting(column, delivery, true) }.apply { minimumHeight = dp(48) })
                        }
                        if (delivery.editable) row(ui.button("Edit") { editWaiting(column, delivery, false) }, dp(48))
                        if (delivery.withdrawable) row(ui.button("Withdraw") { editWaiting(column, delivery, true) }, dp(48))
                    }
                    if (delivery.changeStatus.isNotEmpty()) row(ui.label(delivery.changeStatus, 14, ui.secondary))
                }
                if (other != null) {
                    rows.section(if (other.parallelState == InboxEntry.ParallelState.QUEUED) "TO SEND" else "IN PROGRESS")
                    row(ui.label(other.text, 15, ui.ink, ui.semibold))
                    row(ui.label(other.reply, 14, ui.secondary))
                }
                val done = previous.filterNot { it.followUp && followable }
                if (inboxFilter == InboxFilter.ALL && done.isNotEmpty()) {
                    if (!summary || !replied || currentFollow || other != null || info?.checkingHistory != null) {
                        rows.section(if (delivery.state == Delivery.State.REVOKED) "HISTORY" else "DONE")
                    }
                    done.forEach { archived(it) }
                }
            }
            Mode.CONNECTIONS -> {
                if (Wink.delivery == null) row(ui.label("No computer connected", 16, ui.ink, ui.semibold))
                if (Wink.delivery?.state == Delivery.State.REVOKED) {
                    row(ui.label("Revoked", 16, ui.secondary))
                    if (Wink.pairingTarget != null) row(ui.button("Pair") { show(Mode.PAIR) }, dp(48))
                } else if (Wink.delivery == null && Wink.pairingTarget == null) {
                    row(ui.label("Pairing and delivery are unavailable in this local build.", 15, ui.secondary))
                } else {
                    val linked = Wink.delivery != null
                    val section = LinearLayout(context).apply {
                        orientation = LinearLayout.VERTICAL
                        background = ui.shape(ui.surface, 12)
                    }
                    fun connection(name: String, detail: String, color: Int, pair: Boolean = false) {
                        val line = LinearLayout(context).apply {
                            minimumHeight = dp(48)
                            gravity = Gravity.CENTER_VERTICAL
                            setPadding(dp(12), dp(6), dp(12), dp(6))
                            addView(ui.label(name, 15), LinearLayout.LayoutParams(0, -2, 1f))
                            addView(ui.label(detail, 14, ui.secondary), -2, -2)
                            if (pair) {
                                addView(ui.label("  ›", 20, ui.secondary), -2, -2)
                                isFocusable = true
                                contentDescription = name
                                setOnClickListener { show(Mode.PAIR) }
                            } else {
                                addView(View(context).apply { background = ui.shape(color, 5) },
                                    LinearLayout.LayoutParams(dp(9), dp(9)).apply { marginStart = dp(10) })
                            }
                        }
                        if (section.childCount > 0) section.addView(View(context).apply { setBackgroundColor(ui.edge) }, -1, 1)
                        section.addView(line, -1, -2)
                    }
                    connection("Wink Cloud", if (linked) "Not updated" else "Not paired", ui.iconMuted, !linked)
                    connection("Computer", if (linked) "Unknown" else "Disconnected", ui.iconMuted)
                    connection("Agent", "Unknown", ui.warning)
                    val linkedDelivery = Wink.delivery
                    val info = linkedDelivery?.connectionInfo
                    if (linkedDelivery == null || info == null) row(section)
                    else {
                        val deadline = linkedDelivery.blockedUntil
                        val block = when {
                            deadline == UPDATE_NEEDED -> "Update needed"
                            deadline == Long.MAX_VALUE -> "Blocked"
                            deadline > System.currentTimeMillis() -> "Blocked until " +
                                java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.MEDIUM,
                                    java.text.DateFormat.SHORT).format(java.util.Date(deadline))
                            else -> ""
                        }
                        val busy = linkedDelivery.state in setOf(Delivery.State.SENDING, Delivery.State.CHECKING)
                        row(ConnectionSections(ui, info, block, busy,
                            { if (Wink.delivery === linkedDelivery) linkedDelivery.checkAccess() },
                            { if (Wink.delivery === linkedDelivery) linkedDelivery.testRoundTrip() }))
                    }
                    Wink.delivery?.let { delivery ->
                        val names = delivery.names
                        if (delivery.aliasStatus.isNotEmpty()) row(ui.label(delivery.aliasStatus, 13, ui.secondary))
                        if (names == null) {
                            row(ui.button("Load aliases", !delivery.naming) {
                                if (Wink.delivery === delivery) delivery.alias()
                            }, dp(44))
                        } else {
                            if (names.account.isNotEmpty()) {
                                row(ui.label("Account alias", 13, ui.secondary))
                                row(ui.label(names.account, 15))
                            }
                            row(ui.label("Device alias", 13, ui.secondary))
                            row(ui.button(names.device.ifEmpty { "Add alias" }, !delivery.naming) {
                                if (Wink.delivery !== delivery || delivery.names !== names) return@button
                                val field = EditText(context).apply {
                                    contentDescription = "Device alias"
                                    inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
                                    imeOptions = android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
                                    isSaveEnabled = false
                                    setText(names.device)
                                    setSelection(text.length)
                                }
                                val actions = LinearLayout(context).apply {
                                    orientation = if (resources.configuration.fontScale > 1.5f) LinearLayout.VERTICAL else LinearLayout.HORIZONTAL
                                    gravity = Gravity.END
                                    addView(ui.button("Cancel") { show(Mode.CONNECTIONS) }, -2, dp(44))
                                    addView(ui.button("Save") save@{
                                        if (Wink.delivery !== delivery || delivery.names !== names) return@save
                                        val value = DeviceNames.normalize(field.text.toString())
                                        if (value == null) field.error = "Use up to 48 characters on one line."
                                        else delivery.alias(value, names.revision)
                                    }, -2, dp(44))
                                }
                                showAliasEditor(column, field, actions, ui)
                            }.apply { minimumHeight = dp(48) })
                        }
                    }
                }
                row(ui.button("Open local tools") { show(Mode.BAR) }, dp(44))
            }
            Mode.PAIR -> {
                if (Wink.delivery?.state?.let { it != Delivery.State.REVOKED } == true) return show(Mode.CONNECTIONS)
                val target = Wink.pairingTarget ?: return show(Mode.CONNECTIONS)
                val view = PairingPanel(ui, target) { back() }
                pairing = view
                column.addView(view, -1, -2)
            }
            Mode.BLOCKED -> row(ui.label("This screen could not be captured. Protected windows cannot be captured.", 15, ui.secondary))
            else -> {
                if (preview != null) row(preview, dp(124))
                media?.let { row(ui.attachment(it) { media = null; show(Mode.DRAFT) }) }
                val prompt = ui.label(if (conversation) "Write a message" else "What should it do?", 13, ui.secondary)
                val caption = LinearLayout(context).apply {
                    gravity = Gravity.CENTER_VERTICAL
                    addView(prompt, -2, -2)
                    if (photo == null) {
                        screenLabel = ui.label("", 13, ui.secondary).apply {
                            gravity = Gravity.END
                            isSingleLine = true
                            ellipsize = android.text.TextUtils.TruncateAt.END
                        }
                        addView(requireNotNull(screenLabel), LinearLayout.LayoutParams(0, -2, 1f).apply { marginStart = dp(8) })
                    }
                }
                screen(Wink.metadata)
                column.addView(caption, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(if (compactLocal) 7 else 11) })
                val inlineCounter = conversation && room >= dp(265)
                val counter = DraftCounter(ui)
                val input = EditText(context).apply {
                    id = View.generateViewId()
                    prompt.labelFor = id
                    setOnFocusChangeListener { _, focused ->
                        background = ui.shape(ui.surface, 8, true).apply {
                            if (focused) setStroke(dp(1), ui.pink)
                        }
                    }
                    setTextColor(ui.ink)
                    textDirection = TEXT_DIRECTION_FIRST_STRONG
                    typeface = ui.regular
                    textSize = 16f
                    gravity = Gravity.TOP or Gravity.START
                    background = ui.shape(ui.surface, 8, true)
                    if (Build.VERSION.SDK_INT >= 29) {
                        textCursorDrawable = android.graphics.drawable.GradientDrawable().apply {
                            setColor(ui.pink)
                            setSize(dp(2), -1)
                        }
                    }
                    setPadding(dp(8), dp(6), dp(if (inlineCounter) 8 else 54), dp(8))
                    inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
                    imeOptions = android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING
                    addTextChangedListener(object : TextWatcher {
                        override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
                        override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
                        override fun afterTextChanged(s: Editable?) { counter.count(s?.toString().orEmpty()) }
                    })
                    isSaveEnabled = false
                    setText(draft)
                }
                editor = input
                column.addView(FrameLayout(context).apply {
                    addView(input, LayoutParams(-1, -1))
                    if (!inlineCounter) addView(counter, LayoutParams(dp(54), dp(46), Gravity.TOP or Gravity.END))
                }, LinearLayout.LayoutParams(-1, fieldHeight(height)).apply {
                    topMargin = dp(7)
                })
                val delivery = Wink.delivery
                val canSend = delivery?.state in setOf(Delivery.State.READY, Delivery.State.REPLIED, Delivery.State.ASKING) ||
                    (delivery?.state == Delivery.State.WAITING && delivery.canQueue && photo == null && media == null)
                val actions = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL }
                val voice = ui.recordAction(true, ::beginRecording).apply {
                    setPadding(dp(12), dp(12), dp(12), dp(12))
                    background = ui.shape(ui.surface, 22)
                }
                val tool = dp(44)
                if (conversation) {
                    actions.addView(ui.action("Capture", R.drawable.wink_capture) { show(Mode.PICK) }, tool, dp(44))
                    actions.addView(ui.recordAction(false, ::beginRecording), tool, dp(44))
                    actions.addView(ui.action("Draw", R.drawable.wink_draw, run = ::startDrawing), tool, dp(44))
                }
                if (media?.voice == null) actions.addView(voice, if (conversation) tool else dp(44), dp(44))
                actions.addView(View(context), LinearLayout.LayoutParams(0, 1, 1f))
                if (inlineCounter) {
                    actions.addView(View(context).apply { setBackgroundColor(ui.edge) }, dp(1), dp(20))
                    actions.addView(counter, dp(44), dp(44))
                }
                fun pill(color: Int, outline: Boolean = false) =
                    android.graphics.drawable.InsetDrawable(ui.shape(color, 18, outline), 0, dp(4), 0, dp(4))
                val discard = ui.button("Discard") {
                    if (editor !== input) return@button
                    if (!drawings.discard(drafts.current.editing)) {
                        draftError()
                        return@button
                    }
                    input.text.clear()
                    drafts.current.clear()
                    show(Mode.BAR)
                }.apply {
                    background = pill(ui.bg, true)
                    includeFontPadding = false
                    setPadding(dp(13), dp(2), dp(13), 0)
                    minimumWidth = dp(80)
                }
                if (!conversation) actions.addView(discard, -2, dp(44))
                val owner = drafts.current
                val send = ui.button("Send") {
                    val text = input.text.toString()
                    if (mode != Mode.DRAFT || editor !== input || !canEditDraft() || owner !== drafts.current ||
                        drafts.scope != Wink.delivery?.draftScope) return@button
                    if ((text.isBlank() && photo == null && media == null) || !counter.valid) {
                        input.requestFocus()
                    } else if ((photo != null || media != null) && !canCapture()) {
                        media = null
                        photo = null
                        show(Mode.BLOCKED)
                    } else if (delivery != null && delivery === Wink.delivery) {
                        owner.text = text
                        val attachment = photo
                        val clips = media
                        val original = owner.editing
                        val saved: () -> Unit = {
                            finishSent(original)
                            if (!closed && owner.media === clips && owner.saved(text, attachment)) {
                                if (owner === drafts.current && mode == Mode.DRAFT && editor?.text?.toString() == text) {
                                    editor?.text?.clear()
                                    show(Mode.INBOX)
                                }
                            }
                        }
                        val started = if (clips != null) (delivery as? RecordingDelivery)?.sendRecording(
                            text, attachment, clips, false, saved) == true else delivery.send(text, attachment, saved)
                        if (started) {
                            owner.paths.clear()
                            show(Mode.INBOX)
                        }
                    }
                }
                val arrow = requireNotNull(context.getDrawable(R.drawable.wink_send)).mutate()
                arrow.setBounds(0, 0, dp(18), dp(18))
                send.apply {
                    minimumWidth = dp(83)
                    includeFontPadding = false
                    setCompoundDrawables(arrow, null, null, null)
                    compoundDrawablePadding = dp(6)
                    contentDescription = "Send"
                }
                val leading = if (conversation) 4 * tool + if (inlineCounter) dp(45).toFloat() else 0f else
                    dp(44 + 12) + maxOf(dp(80).toFloat(), discard.paint.measureText("Discard") + dp(26))
                val compactSend = leading + maxOf(dp(83).toFloat(), send.paint.measureText("Send") + dp(48)) > room
                if (compactSend) {
                    send.text = ""
                    send.minimumWidth = dp(44)
                    send.compoundDrawablePadding = 0
                    if (!conversation && discard.paint.measureText("Discard") + dp(128) > room) voice.visibility = GONE
                }
                fun updateSend() {
                    send.isEnabled = canSend && counter.valid && (media != null || photo != null || input.text.isNotBlank())
                    send.background = pill(if (send.isEnabled) ui.pink else ui.muted)
                    // InsetDrawable supplies padding when the background changes.
                    send.setPadding(dp(if (compactSend) 13 else 9), dp(if (compactSend) 0 else 2), dp(if (compactSend) 13 else 14), 0)
                    val ink = if (send.isEnabled) Color.rgb(22, 22, 29) else ui.secondary
                    arrow.setTint(ink)
                    send.setTextColor(ink)
                }
                input.addTextChangedListener(object : TextWatcher {
                    override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
                    override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
                    override fun afterTextChanged(s: Editable?) = updateSend()
                })
                updateSend()
                actions.addView(send, LinearLayout.LayoutParams(-2, dp(44)).apply { if (!conversation) marginStart = dp(12) })
                if (compactLocal) column.addView(actions, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(8) })
                else row(actions)
                if (delivery == null) {
                    val notice = when {
                        drafts.current.editing != null -> "Tap outside to save changes. Discard deletes the saved draft."
                        photo != null -> "Tap outside to save this capture in Inbox."
                        else -> "Local draft only. Cleared when the app pauses."
                    }
                    column.addView(ui.label(notice, 12, ui.secondary),
                        LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(6) })
                }
            }
        }
        val scroll = ScrollView(context).apply {
            val connections = mode == Mode.CONNECTIONS && Wink.delivery?.connectionInfo != null
            background = ui.shape(if (connections && !ui.dark) Color.rgb(242, 242, 247) else ui.bg, 22, true)
            elevation = dp(12).toFloat()
            clipToOutline = true
            addView(column, LayoutParams(-1, -2))
        }
        if (inbox && inboxOffset > 0) {
            val position = inboxOffset
            inboxOffset = 0
            scroll.addOnLayoutChangeListener(object : OnLayoutChangeListener {
                override fun onLayoutChange(v: View, l: Int, t: Int, r: Int, b: Int, ol: Int, ot: Int, or: Int, ob: Int) {
                    v.removeOnLayoutChangeListener(this)
                    v.scrollTo(0, position)
                }
            })
        }
        val position = when {
            placement == null -> Gravity.CENTER
            placement.topAligned -> Gravity.TOP or Gravity.START
            else -> Gravity.CENTER_VERTICAL or Gravity.START
        }
        addView(scroll, LayoutParams(panelWidth, -2, position).apply {
            leftMargin = placement?.left ?: 0
            topMargin = dp(if (placement?.topAligned == true) 8 else 12)
            bottomMargin = dp(12)
        })
    }

    private fun layoutInboxTabs(tabs: LinearLayout, choices: List<TextView>, room: Int) {
        val inset = dp(4)
        tabs.setPadding(inset, 0, inset, 0)
        fun selectFace(choice: TextView, radius: Int) {
            if (choice.isSelected) {
                choice.background = android.graphics.drawable.InsetDrawable(ui.shape(ui.ink, radius), 0, inset, 0, inset)
            }
            choice.setPadding(0, inset, 0, inset)
        }
        fun fit(size: Int, spacing: Int, padding: Int, stacked: Boolean = false): Boolean {
            val gap = dp(spacing)
            val minimum = IntArray(choices.size) { i ->
                val choice = choices[i]
                choice.textSize = size.toFloat()
                val label = choice.contentDescription.toString()
                val width = if (stacked) label.split(" · ").maxOf { choice.paint.measureText(it) }
                    else choice.paint.measureText(label)
                maxOf(dp(44), kotlin.math.ceil(width).toInt() + 2 * dp(padding))
            }
            val widths = inboxTabWidths(room - 2 * inset - (choices.size - 1) * gap, minimum) ?: return false
            choices.forEachIndexed { index, choice ->
                if (stacked) {
                    choice.text = choice.contentDescription.toString().replace(" · ", "\n")
                    choice.minimumHeight = dp(48)
                }
                selectFace(choice, if (stacked) 14 else 18)
                tabs.addView(choice, LinearLayout.LayoutParams(widths[index], -2).apply {
                    if (index > 0) marginStart = gap
                })
            }
            return true
        }
        if (fit(14, 4, 8) || fit(14, 2, 5) || fit(13, 2, 5)) return
        for (size in 13 downTo 10) if (fit(size, 2, 5, stacked = true)) return
        // At large accessibility sizes, keep the full text and allow each tab to grow vertically.
        tabs.orientation = LinearLayout.VERTICAL
        choices.forEach { choice ->
            choice.textSize = 13f
            selectFace(choice, 18)
            tabs.addView(choice, -1, -2)
        }
    }

    fun close() {
        closed = true
        removeCallbacks(expireConnection)
        recorder?.cancel()
        recorder = null
        reading = null
        pairing?.close()
        pairing = null
        releaseBack?.invoke()
        releaseBack = null
        content.removeView(this)
        editor?.text?.clear()
        editor = null
        savedCards = emptyList()
        ordinary.clear()
        followDrafts.clear()
        removeAllViews()
    }
}
