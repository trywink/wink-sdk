package dev.trywink.example

import android.app.Dialog
import android.app.UiAutomation
import android.graphics.Point
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.graphics.drawable.BitmapDrawable
import android.os.SystemClock
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.TextView
import androidx.lifecycle.Lifecycle
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import dev.trywink.Wink
import org.junit.Assert.*
import kotlin.math.roundToInt
import kotlin.math.sqrt
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class OverlayTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()

    private fun View.all(): Sequence<View> = sequence {
        yield(this@all)
        if (this@all is ViewGroup) for (i in 0 until childCount) yieldAll(getChildAt(i).all())
    }

    private fun View.find(name: String): View = all().first { it.contentDescription == name || (it is TextView && it.text.toString() == name) }
    private fun View.click(name: String) = assertTrue(find(name).performClick())

    private fun View.drag(x: Float, y: Float, x2: Float = x, y2: Float = y) {
        val time = SystemClock.uptimeMillis()
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_MOVE, MotionEvent.ACTION_UP)) {
            val down = action == MotionEvent.ACTION_DOWN
            val e = MotionEvent.obtain(time, SystemClock.uptimeMillis(), action, if (down) x else x2, if (down) y else y2, 0)
            try { assertTrue(dispatchTouchEvent(e)) } finally { e.recycle() }
        }
    }

    private fun ActivityScenario<MainActivity>.inspect(check: MainActivity.(FrameLayout) -> Unit) {
        instrumentation.waitForIdleSync()
        onActivity { it.check(it.findViewById(android.R.id.content)) }
    }

    @Test
    fun onlyOneOverlayAndTheHostStillReceivesTaps() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            lateinit var overlay: View
            scenario.inspect { root ->
                Wink.start(application)
                assertEquals(2, root.childCount)
                overlay = root.getChildAt(1)
                assertTrue(overlay.find("Wink").isShown)
                root.drag(root.width / 2f, root.height / 2f)
            }
            scenario.inspect { root ->
                assertEquals(getString(R.string.count, 1), root.all().filterIsInstance<Button>().first().text)
            }
            scenario.moveToState(Lifecycle.State.CREATED)
            instrumentation.runOnMainSync { assertFalse(overlay.isAttachedToWindow) }
            scenario.moveToState(Lifecycle.State.RESUMED)
            scenario.inspect { root -> assertNotSame(overlay, root.getChildAt(1)) }
        }
    }

    @Test
    fun collapsingWinkReturnsFocusOnlyToTheEligibleHost() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitHost { it.hasWindowFocus() && it.isLaidOut }
            scenario.inspect { root ->
                val first = View(this).apply { isFocusableInTouchMode = true }
                val other = View(this).apply { isFocusableInTouchMode = true }
                root.addView(first, 0, FrameLayout.LayoutParams(24, 24))
                root.addView(other, 0, FrameLayout.LayoutParams(24, 24))
                fun open() {
                    assertTrue(first.requestFocus())
                    assertSame(first, currentFocus)
                    root.click("Wink")
                    assertFalse(first.hasFocus())
                }
                open()
                root.click("Close panel")
                assertSame(first, currentFocus)
                open()
                root.click("Open local tools")
                root.click("Close Wink")
                assertSame(first, currentFocus)
                open()
                assertTrue(other.requestFocus())
                root.click("Close panel")
                assertSame(other, currentFocus)
                open()
                first.isEnabled = false
                root.click("Close panel")
                assertFalse(first.hasFocus())
                first.isEnabled = true
                open()
                first.visibility = View.INVISIBLE
                root.click("Close panel")
                assertFalse(first.hasFocus())
                first.visibility = View.VISIBLE
                open()
                root.removeView(first)
                root.click("Close panel")
                assertFalse(first.hasFocus())
            }
        }
    }

    @Test
    fun restoringFocusCanSynchronouslyRefreshTheMark() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitHost { it.hasWindowFocus() && it.isLaidOut }
            scenario.inspect { root ->
                val host = View(this).apply { isFocusableInTouchMode = true }
                root.addView(host, 0, FrameLayout.LayoutParams(24, 24))
                assertTrue(host.requestFocus())
                var restored = 0
                host.setOnFocusChangeListener { _, focused ->
                    if (focused) {
                        restored++
                        Wink.voiceSource(null)
                    }
                }
                repeat(2) { cycle ->
                    root.click("Wink")
                    assertFalse(host.hasFocus())
                    root.click("Close panel")
                    assertSame(host, currentFocus)
                    assertEquals(cycle + 1, restored)
                    assertEquals("Wink marks after focus callback", 1,
                        root.all().count { it.contentDescription == "Wink" })
                }
                root.click("Wink")
                root.click("Open local tools")
                root.click("Write")
                assertFalse(root.find("Send").isEnabled)
            }
        }
    }

    @Test
    fun backClosesTheDraftThenTheBarWithoutLeavingTheHost() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.inspect { root ->
                root.click("Wink")
                assertTrue(root.find("No computer connected").isShown)
                root.click("Open local tools")
                assertFalse(root.find("Inbox unavailable").isEnabled)
                assertFalse(root.find("Recording unavailable").isEnabled)
                root.click("Write")
                assertFalse(root.find("Send").isEnabled)
            }
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
            scenario.inspect { root -> assertTrue(root.find("Write").isShown) }
            instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
            scenario.inspect { root -> assertTrue(root.find("Wink").isShown) }
            assertEquals(Lifecycle.State.RESUMED, scenario.state)
        }
    }

    @Test
    fun dockUsesTheBrandOrderAndSizesWhenThereIsRoom() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.inspect { root ->
                val mark = root.find("Wink")
                val dp = resources.displayMetrics.density
                assertEquals(64f, mark.width / dp, 1f)
                assertEquals(64f, mark.height / dp, 1f)
                root.click("Wink")
                root.click("Open local tools")
            }
            scenario.inspect { root ->
                val dp = resources.displayMetrics.density
                val overlay = root.getChildAt(1) as ViewGroup
                val bar = overlay.getChildAt(0) as ViewGroup
                val actions = bar.all().mapNotNull { it.contentDescription?.toString() }.toList()
                assertEquals(listOf("Capture", "Recording unavailable", "Draw", "Erase strokes", "Write", "Inbox unavailable", "Close Wink"), actions)
                if ((overlay.height - overlay.paddingTop - overlay.paddingBottom) / dp >= 436f) {
                    assertEquals(72f, bar.width / dp, 1f)
                    assertEquals(420f, bar.height / dp, 2f)
                    for (i in 0..1) {
                        val group = bar.getChildAt(i)
                        assertEquals(56f, group.width / dp, 1f)
                        assertEquals(108f, group.height / dp, 1f)
                    }
                    assertEquals(48f, root.find("Capture").width / dp, 1f)
                }
                assertFalse(root.find("Erase strokes").isEnabled)
                root.click("Close Wink")
                assertTrue(root.find("Wink").isShown)
            }
        }
    }

    @Test
    fun screenReplacesMetadataAndDraftIsLocalToThisResume() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.inspect { root ->
                root.click("Wink")
                root.click("Open local tools")
                root.click("Write")
                Wink.screen(mapOf("screen" to "Editor"))
                assertTrue(root.find("Editor").isShown)
                Wink.screen(emptyMap())
                assertFalse(root.all().any { it is TextView && it.text == "Editor" })
                val input = root.all().filterIsInstance<EditText>().single()
                input.setText("👋🏽".repeat(280))
                assertTrue(root.find("Characters remaining: 0").isShown)
                input.setText("a" + "\u0301".repeat(2500))
                assertTrue(root.find("Bytes remaining: -1").isShown)
                input.setText("Local test")
                root.click("Close panel")
                root.click("Write")
                assertEquals("Local test", root.all().filterIsInstance<EditText>().single().text.toString())
                assertFalse(root.find("Send").isEnabled)
            }
            scenario.moveToState(Lifecycle.State.CREATED)
            scenario.moveToState(Lifecycle.State.RESUMED)
            scenario.inspect { root ->
                root.click("Wink")
                root.click("Open local tools")
                root.click("Write")
                assertTrue(root.all().filterIsInstance<EditText>().single().text.isEmpty())
            }
        }
    }

    @Test
    fun secureActivityRefusesTheCaptureAndNormalActivityCanReviewIt() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.inspect { root ->
                window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                root.click("Wink")
                root.click("Open local tools")
                root.click("Capture")
                root.click("Whole screen")
                assertTrue(root.find("Capture unavailable").isShown)
                assertFalse(root.all().any { it.contentDescription == "Local capture" })
                window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
                root.click("Close panel")
                root.click("Draw")
            }
            scenario.inspect { root ->
                val w = root.width.toFloat()
                val h = root.height.toFloat()
                root.drag(w * .3f, h * .55f, w * .6f, h * .55f)
                root.click("Wink")
                assertTrue(root.find("Erase strokes").isEnabled)
                root.click("Capture")
            }
            scenario.inspect { root ->
                val w = root.width.toFloat()
                val h = root.height.toFloat()
                root.drag(w * .25f, h * .4f, w * .7f, h * .6f)
                val image = root.find("Local capture") as ImageView
                assertTrue(root.find("Capture ready").isShown)
                assertTrue(root.find("What should it do?").isShown)
                val preview = root.find("Capture preview")
                assertEquals(View.GONE, preview.visibility)
                root.click("Local capture")
                assertEquals(View.VISIBLE, preview.visibility)
                root.click("Local capture")
                assertEquals(View.GONE, preview.visibility)
                val bitmap = (image.drawable as BitmapDrawable).bitmap
                assertEquals((w * .7f).roundToInt() - (w * .25f).roundToInt(), bitmap.width)
                assertEquals((h * .6f).roundToInt() - (h * .4f).roundToInt(), bitmap.height)
                var pink = 0
                var dark = 0
                for (i in 0 until bitmap.width) for (j in 0 until bitmap.height) {
                    val pixel = bitmap.getPixel(i, j)
                    if (pixel == Color.rgb(255, 61, 139)) pink++
                    if (Color.red(pixel) < 90) dark++
                }
                assertTrue("Missing annotation", pink > 20)
                assertTrue("Missing host content", dark > 20)
                root.click("Discard")
                root.click("Write")
                assertFalse(root.all().any { it.contentDescription == "Local capture" })
            }
        }
    }
    @Test
    fun drawingChatClosesToPencilAndParksIndependentCardsOutside() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.inspect { root ->
                root.click("Wink")
                root.click("Open local tools")
                root.click("Draw")
            }
            scenario.inspect { root ->
                assertFalse(root.find("Erase strokes").isEnabled)
                root.drag(root.width * .3f, root.height * .5f, root.width * .6f, root.height * .5f)
                assertTrue(root.find("Erase strokes").isEnabled)
                root.click("Write")
                val shot = root.captureBitmap()
                assertEquals(Color.rgb(255, 61, 139), shot.getPixel(shot.width / 2, shot.height / 2))
                assertFalse(root.find("Send").isEnabled)
                root.all().filterIsInstance<EditText>().single().setText("Discard this")
                root.click("Close panel")
                assertTrue(root.find("Erase strokes").isEnabled)
                root.click("Write")
                assertTrue(root.all().filterIsInstance<EditText>().single().text.isEmpty())
                root.all().filterIsInstance<EditText>().single().setText("First drawing")
            }
            for (name in listOf("Second drawing", null)) {
                scenario.inspect { root ->
                    root.drag(2f, 2f)
                    assertFalse(root.find("Erase strokes").isEnabled)
                    if (name != null) root.click("Draw")
                }
                if (name != null) scenario.inspect { root ->
                    root.drag(root.width * .3f, root.height * .4f, root.width * .6f, root.height * .4f)
                    root.click("Write")
                    assertTrue(root.all().filterIsInstance<EditText>().single().text.isEmpty())
                    root.all().filterIsInstance<EditText>().single().setText(name)
                }
            }
            scenario.recreate()
            scenario.inspect { root ->
                root.click("Wink")
                root.click("Open local tools")
                root.click("Inbox")
            }
            scenario.awaitHost { root -> root.find("Close panel").isLaidOut }
            scenario.inspect { root ->
                val close = root.find("Close panel")
                val visible = Rect()
                assertTrue(close.getGlobalVisibleRect(visible))
                assertEquals(close.width, visible.width())
                assertEquals(close.height, visible.height())
                assertTrue(root.find("All · 2").isShown)
                assertTrue(root.find("Second drawing").isShown)
                root.click("First drawing")
                assertEquals("First drawing", root.all().filterIsInstance<EditText>().single().text.toString())
                val shot = root.captureBitmap()
                assertEquals(Color.rgb(255, 61, 139), shot.getPixel(shot.width / 2, shot.height / 2))
                root.all().filterIsInstance<EditText>().single().setText("Uncommitted edit")
            }
            scenario.recreate()
            scenario.inspect { root ->
                root.click("Wink")
                root.click("Open local tools")
                root.click("Inbox")
                assertTrue(root.find("All · 2").isShown)
                root.click("First drawing")
                assertEquals("First drawing", root.all().filterIsInstance<EditText>().single().text.toString())
                root.click("Discard")
                root.click("Inbox")
                assertTrue(root.find("All · 1").isShown)
                root.click("Second drawing")
                root.click("Discard")
                assertFalse(root.find("Inbox unavailable").isEnabled)
            }
        }
    }

    @Test
    fun onlySendDeliversTheAnnotatedCardAndClearsTheNextDrawing() {
        DrawingReceiver().use { receiver ->
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                scenario.inspect { root ->
                    root.click("Wink")
                    root.click("Draw")
                }
                scenario.inspect { root ->
                    root.drag(root.width * .3f, root.height * .5f, root.width * .6f, root.height * .5f)
                    root.click("Stop drawing")
                    root.click("Write")
                    assertEquals(0, receiver.sends)
                    root.all().filterIsInstance<EditText>().single().setText("Review annotation")
                }
                scenario.inspect { root ->
                    root.drag(2f, 2f)
                    root.click("Inbox")
                    root.click("To send · 0")
                    assertFalse(root.all().filterIsInstance<TextView>().any { it.text == "Review annotation" })
                    root.click("All · 1")
                    root.click("Review annotation")
                    val image = root.captureBitmap()
                    assertEquals(0, receiver.sends)
                    root.click("Send")
                    assertTrue(root.find("All · 0").isShown)
                    assertSame(image, receiver.image)
                    assertEquals("Review annotation", receiver.text)
                    assertEquals(1, receiver.sends)
                    root.click("Close panel")
                    assertFalse(root.find("Erase strokes").isEnabled)
                    root.click("Draw")
                    root.click("Write")
                    assertTrue(root.all().filterIsInstance<EditText>().single().text.isEmpty())
                    assertFalse(root.all().any { it.contentDescription == "Local capture" })
                    assertEquals(1, receiver.sends)
                }
            }
        }
    }

    @Test
    fun readOnlyHistoryCannotParkOrDiscardTheActiveQuestionsCaptureAndVoice() {
        DrawingReceiver(true).use { receiver ->
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                scenario.awaitHost { it.hasWindowFocus() }
                scenario.inspect { root ->
                    root.click("Wink")
                    root.click("Inbox")
                    root.click("Saved answer")
                    assertTrue(root.find("Voice note").isShown)
                }
                instrumentation.sendKeyDownUpSync(KeyEvent.KEYCODE_BACK)
                for (outside in listOf(false, true)) {
                    scenario.inspect { root ->
                        assertTrue(root.all().first { it.contentDescription?.startsWith("Older thread.") == true }.performClick())
                        assertTrue(root.find("Read only").isShown)
                        assertFalse(root.all().any { it.contentDescription in setOf("Close panel", "Voice note", "Local capture") })
                    }
                    scenario.inspect { root ->
                        if (outside) root.drag(2f, 2f) else root.click("Back to Inbox")
                        assertFalse(root.all().filterIsInstance<TextView>().any { it.text == "Saved answer" })
                    }
                }
                scenario.inspect { root ->
                    assertTrue(root.all().first { it.contentDescription?.startsWith("Active question.") == true }.performClick())
                    assertEquals("Saved answer", root.all().filterIsInstance<EditText>().single().text.toString())
                    assertEquals(3, root.captureBitmap().width)
                    assertTrue(root.find("Voice note").isShown)
                    root.click("Discard")
                    assertEquals(0, receiver.sends)
                }
            }
        }
    }

    private fun View.captureBitmap(): Bitmap = ((find("Local capture") as ImageView).drawable as BitmapDrawable).bitmap

    @Test
    fun aTapOrWholeScreenCapturesTheActivityButAnInterruptedDragDoesNot() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            var snapshots = 0
            scenario.inspect { root ->
                val probe = object : View(this) {
                    override fun onDraw(canvas: Canvas) {
                        if (!canvas.isHardwareAccelerated) snapshots++
                    }
                }
                root.addView(probe, 0, FrameLayout.LayoutParams(-1, -1))
                root.click("Wink")
                root.click("Open local tools")
                root.click("Capture")
            }
            scenario.inspect { root ->
                val x = root.width / 3f
                val y = root.height / 3f
                val time = SystemClock.uptimeMillis()
                fun point(action: Int, px: Float, py: Float) {
                    val event = MotionEvent.obtain(time, SystemClock.uptimeMillis(), action, px, py, 0)
                    try { root.dispatchTouchEvent(event) } finally { event.recycle() }
                }
                fun stillSelecting() {
                    assertTrue(root.find("Whole screen").isShown)
                    assertFalse(root.all().any { it.contentDescription == "Local capture" })
                    assertEquals(0, snapshots)
                }
                val dp = resources.displayMetrics.density
                val button = Rect()
                val picker = root.getChildAt(root.childCount - 1) as ViewGroup
                val whole = picker.find("Whole screen")
                whole.getDrawingRect(button)
                root.offsetDescendantRectToMyCoords(whole, button)
                val bx = button.exactCenterX()
                val by = button.exactCenterY()
                point(MotionEvent.ACTION_DOWN, bx, by)
                point(MotionEvent.ACTION_MOVE, bx + 20 * dp, by)
                point(MotionEvent.ACTION_UP, bx, by)
                stillSelecting()
                point(MotionEvent.ACTION_DOWN, bx, by)
                val excursion = MotionEvent.obtain(time, time, MotionEvent.ACTION_MOVE, bx + 20 * dp, by, 0)
                excursion.addBatch(time + 1, bx, by, 1f, 1f, 0)
                try { root.dispatchTouchEvent(excursion) } finally { excursion.recycle() }
                point(MotionEvent.ACTION_UP, bx, by)
                stillSelecting()
                root.drag(x, y, x + 10 * dp, y)
                stillSelecting()
                // A move may contain an earlier excursion past the drag threshold.
                point(MotionEvent.ACTION_DOWN, x, y)
                val batched = MotionEvent.obtain(time, time, MotionEvent.ACTION_MOVE, x + 12 * dp, y, 0)
                batched.addBatch(time + 1, x, y, 1f, 1f, 0)
                try { root.dispatchTouchEvent(batched) } finally { batched.recycle() }
                point(MotionEvent.ACTION_UP, x, y)
                stillSelecting()
                root.drag(x, y, x + 1, y + 200)
                stillSelecting()
                point(MotionEvent.ACTION_DOWN, x, y)
                point(MotionEvent.ACTION_MOVE, x + 150, y + 180)
                point(MotionEvent.ACTION_UP, x + 1, y + 1)
                stillSelecting()
                point(MotionEvent.ACTION_DOWN, x, y)
                point(MotionEvent.ACTION_MOVE, x + 150, y + 180)
                point(MotionEvent.ACTION_CANCEL, x + 150, y + 180)
                stillSelecting()
                point(MotionEvent.ACTION_DOWN, x, y)
                val properties = Array(2) { i -> MotionEvent.PointerProperties().apply {
                    id = i
                    toolType = MotionEvent.TOOL_TYPE_FINGER
                } }
                val coords = Array(2) { i -> MotionEvent.PointerCoords().apply {
                    this.x = x + 50 * i
                    this.y = y + 80 * i
                } }
                for (action in listOf(MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_POINTER_UP)) {
                    val e = MotionEvent.obtain(time, SystemClock.uptimeMillis(), action or (1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT),
                        2, properties, coords, 0, 0, 1f, 1f, 0, 0, android.view.InputDevice.SOURCE_TOUCHSCREEN, 0)
                    try { root.dispatchTouchEvent(e) } finally { e.recycle() }
                }
                point(MotionEvent.ACTION_UP, x + 150, y + 180)
                stillSelecting()
                root.drag(x, y)
                val bitmap = root.captureBitmap()
                val scale = minOf(1.0, 2048.0 / maxOf(root.width, root.height), sqrt(1_048_576.0 / root.width / root.height))
                assertEquals((root.width * scale).toInt(), bitmap.width)
                assertEquals((root.height * scale).toInt(), bitmap.height)
                assertEquals(1, snapshots)
                root.click("Discard")
                root.click("Capture")
                root.click("Whole screen")
                assertEquals((root.width * scale).toInt(), root.captureBitmap().width)
                assertEquals((root.height * scale).toInt(), root.captureBitmap().height)
                assertEquals(2, snapshots)
                root.click("Close panel")
                root.click("Capture")
                window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                root.drag(x, y)
                assertTrue(root.find("Capture unavailable").isShown)
                assertEquals(2, snapshots)
                root.click("Close panel")
                root.click("Write")
                assertFalse(root.all().any { it.contentDescription == "Local capture" })
            }
        }
    }

    @Test
    fun reversedSelectionIncludesExactlyTheAsymmetricHostPixels() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            val pattern = Bitmap.createBitmap(173, 127, Bitmap.Config.ARGB_8888)
            for (x in 0 until pattern.width) for (y in 0 until pattern.height) {
                pattern.setPixel(x, y, Color.rgb(x, y, (3 * x + 5 * y) % 256))
            }
            val area = Rect()
            scenario.inspect { root ->
                val left = root.width / 5 + 13
                val top = root.height / 3 + 17
                area.set(left, top, left + pattern.width, top + pattern.height)
                val host = object : View(this) {
                    override fun onDraw(canvas: Canvas) {
                        canvas.drawColor(Color.GREEN)
                        canvas.drawBitmap(pattern, null, area, null)
                    }
                }
                root.addView(host, 1, FrameLayout.LayoutParams(-1, -1))
                root.click("Wink")
                root.click("Open local tools")
                root.click("Capture")
            }
            scenario.inspect { root ->
                root.drag(area.right.toFloat(), area.bottom.toFloat(), area.left.toFloat(), area.top.toFloat())
                val bitmap = root.captureBitmap()
                assertEquals(pattern.width, bitmap.width)
                assertEquals(pattern.height, bitmap.height)
                assertTrue("Wrong origin, outside pixels or selector controls in the crop", bitmap.sameAs(pattern))
            }
        }
    }

    private fun ActivityScenario<MainActivity>.awaitHost(condition: (FrameLayout) -> Boolean) {
        val deadline = SystemClock.uptimeMillis() + 5_000
        while (SystemClock.uptimeMillis() < deadline) {
            var ready = false
            inspect { root -> ready = condition(root) }
            if (ready) return
            SystemClock.sleep(40)
        }
        fail("The host did not reach the expected window state")
    }

    private fun ActivityScenario<MainActivity>.center(name: String): Point {
        val area = Rect()
        inspect { root -> assertTrue(root.find(name).getGlobalVisibleRect(area)) }
        return Point(area.centerX(), area.centerY())
    }

    // Inject through the window manager so the test exercises routing, hit targets and drag ownership.
    private fun gesture(from: Point, to: Point = from) {
        val start = SystemClock.uptimeMillis()
        for (i in 0..6) {
            val action = when (i) {
                0 -> MotionEvent.ACTION_DOWN
                6 -> MotionEvent.ACTION_UP
                else -> MotionEvent.ACTION_MOVE
            }
            val event = MotionEvent.obtain(start, SystemClock.uptimeMillis(), action,
                from.x + (to.x - from.x) * i / 6f, from.y + (to.y - from.y) * i / 6f, 0)
            event.source = android.view.InputDevice.SOURCE_TOUCHSCREEN
            try { instrumentation.sendPointerSync(event) } finally { event.recycle() }
        }
        instrumentation.waitForIdleSync()
    }

    @Test
    fun foldedMarkStartsAtFourFifthsAndReturnsAfterTheBarCloses() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitHost { it.hasWindowFocus() && it.isLaidOut }
            val initial = scenario.center("Wink")
            scenario.inspect { root ->
                val host = root.getChildAt(1)
                val origin = IntArray(2)
                host.getLocationOnScreen(origin)
                val edge = 48 * resources.displayMetrics.density
                val y = (host.height * .8f).coerceIn(host.paddingTop + edge, host.height - host.paddingBottom - edge)
                assertEquals(origin[0] + host.width - host.paddingRight - edge, initial.x.toFloat(), 1f)
                assertEquals(origin[1] + y, initial.y.toFloat(), 1f)
                root.click("Wink")
                root.click("Open local tools")
            }
            scenario.inspect { root ->
                val overlay = root.getChildAt(1) as ViewGroup
                val bar = overlay.getChildAt(0)
                val margin = (8 * resources.displayMetrics.density).roundToInt()
                assertTrue(bar.top >= overlay.paddingTop + margin)
                assertTrue(bar.bottom <= overlay.height - overlay.paddingBottom - margin)
                assertTrue(bar.left >= overlay.paddingLeft + margin)
                assertTrue(bar.right <= overlay.width - overlay.paddingRight - margin)
                if (bar.height > bar.width && overlay.height * .8f >= overlay.paddingTop + margin + bar.height - bar.width / 2f) {
                    val close = Rect()
                    assertTrue(root.find("Close Wink").getGlobalVisibleRect(close))
                    assertEquals(initial.x.toFloat(), close.exactCenterX(), 1f)
                    assertEquals(initial.y.toFloat(), close.exactCenterY(), 2f)
                }
                root.click("Close Wink")
            }
            assertEquals(initial, scenario.center("Wink"))
        }
    }

    @Test
    @androidx.test.filters.SdkSuppress(minSdkVersion = 30)
    fun asymmetricInsetsClampTheMarkWithoutMovingItsRestingPosition() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitHost { it.hasWindowFocus() && it.isLaidOut }
            val initial = scenario.center("Wink")
            lateinit var original: android.view.WindowInsets
            scenario.inspect { root ->
                val overlay = root.getChildAt(1)
                original = overlay.rootWindowInsets
                val synthetic = android.view.WindowInsets.Builder()
                    .setInsets(android.view.WindowInsets.Type.systemBars(), android.graphics.Insets.of(13, 37, 61, 43))
                    .setInsets(android.view.WindowInsets.Type.ime(), android.graphics.Insets.of(0, 0, 0, overlay.height / 3))
                    .build()
                overlay.dispatchApplyWindowInsets(synthetic)
            }
            scenario.inspect { root ->
                val overlay = root.getChildAt(1)
                val frame = root.find("Wink").parent as View
                val gap = (16 * resources.displayMetrics.density).roundToInt()
                assertEquals(overlay.width - 61 - gap, frame.right)
                assertEquals(overlay.height - overlay.height / 3 - gap, frame.bottom)
                overlay.dispatchApplyWindowInsets(original)
            }
            assertEquals(initial, scenario.center("Wink"))
        }
    }

    @Test
    @androidx.test.filters.SdkSuppress(minSdkVersion = 30)
    fun compactBarReservesBothMarginsIn360By320Dp() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitHost { it.hasWindowFocus() && it.isLaidOut }
            scenario.inspect { root ->
                val overlay = root.getChildAt(1)
                val dp = resources.displayMetrics.density
                overlay.layoutParams = FrameLayout.LayoutParams((360 * dp).roundToInt(), (320 * dp).roundToInt())
                overlay.dispatchApplyWindowInsets(android.view.WindowInsets.Builder().build())
            }
            scenario.inspect { root ->
                val overlay = root.getChildAt(1)
                val dp = resources.displayMetrics.density
                assertEquals(360f, (overlay.width - overlay.paddingLeft - overlay.paddingRight) / dp, 1f)
                assertEquals(320f, (overlay.height - overlay.paddingTop - overlay.paddingBottom) / dp, 1f)
                root.click("Wink")
                root.click("Open local tools")
            }
            scenario.inspect { root ->
                val overlay = root.getChildAt(1) as ViewGroup
                val bar = overlay.getChildAt(0)
                val dp = resources.displayMetrics.density
                val margin = (8 * dp).roundToInt()
                assertTrue(bar.width > bar.height)
                assertTrue(bar.left >= overlay.paddingLeft + margin)
                assertTrue(bar.right <= overlay.width - overlay.paddingRight - margin)
                if (dp == 2f) {
                    assertEquals(77, root.find("Capture").width)
                    assertEquals(670, bar.width)
                    assertEquals(26, bar.left)
                    assertEquals(24, overlay.width - bar.right)
                }
                val actions = bar.all().filter { it.contentDescription != null }.toList()
                assertEquals(7, actions.size)
                for (action in actions) {
                    val bounds = Rect()
                    assertTrue(action.getGlobalVisibleRect(bounds))
                    assertEquals(action.width, bounds.width())
                    assertEquals(action.height, bounds.height())
                }
            }
        }
    }

    @Test
    @Suppress("DEPRECATION")
    @androidx.test.filters.SdkSuppress(minSdkVersion = 29)
    fun legacyInsetsRespectBothSystemWindowsAndTheDisplayCutout() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitHost { it.hasWindowFocus() && it.isLaidOut }
            scenario.inspect { root ->
                val overlay = root.getChildAt(1)
                val cutout = android.view.DisplayCutout(Rect(51, 0, 0, 0), listOf(Rect(0, 30, 51, 90)))
                val insets = android.view.WindowInsets.Builder()
                    .setSystemWindowInsets(android.graphics.Insets.of(13, 37, 61, 43))
                    .setDisplayCutout(cutout)
                    .build()
                assertEquals(51, insets.displayCutout?.safeInsetLeft)
                // Exercise the AAR's actual API 28–29 fallback even on a modern test device.
                val legacy = overlay.javaClass.getDeclaredMethod("applyLegacyInsets", android.view.WindowInsets::class.java)
                legacy.isAccessible = true
                legacy.invoke(overlay, insets)
                assertEquals(51, overlay.paddingLeft)
                assertEquals(37, overlay.paddingTop)
                assertEquals(61, overlay.paddingRight)
                assertEquals(43, overlay.paddingBottom)
                legacy.invoke(overlay, insets.consumeDisplayCutout())
                assertEquals(13, overlay.paddingLeft)
            }
        }
    }

    @Test
    @androidx.test.filters.SdkSuppress(minSdkVersion = 30)
    fun uprightCompactBarKeepsCloseAtTheUpperAnchor() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitHost { it.hasWindowFocus() && it.isLaidOut }
            scenario.inspect { root ->
                val overlay = root.getChildAt(1)
                val dp = resources.displayMetrics.density
                overlay.layoutParams = FrameLayout.LayoutParams((360 * dp).roundToInt(), (390 * dp).roundToInt())
                overlay.dispatchApplyWindowInsets(android.view.WindowInsets.Builder().build())
            }
            scenario.inspect { root ->
                val mark = root.find("Wink").parent as View
                root.drag(mark.x + mark.width / 2f, mark.y + mark.height / 2f, 1f, 1f)
            }
            scenario.inspect { root ->
                root.click("Wink")
                root.click("Open local tools")
            }
            scenario.inspect { root ->
                val bar = (root.getChildAt(1) as ViewGroup).getChildAt(0) as ViewGroup
                val dp = resources.displayMetrics.density
                assertEquals(352f, bar.height / dp, 4f)
                assertEquals(72f, bar.width / dp, 1f)
                assertSame(root.find("Close Wink"), bar.getChildAt(0))
                assertEquals(44f, root.find("Capture").height / dp, 1f)
                assertEquals(48f, root.find("Capture").width / dp, 1f)
            }
        }
    }

    @Test
    fun markUsesTheLiftPointClampsBothEdgesAndIgnoresCancel() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitHost { it.hasWindowFocus() && it.isLaidOut }
            val initial = scenario.center("Wink")
            fun release(start: Point, cancel: Boolean, bottom: Boolean) {
                scenario.inspect { root ->
                    val time = SystemClock.uptimeMillis()
                    fun point(action: Int, x: Float, y: Float) {
                        val e = MotionEvent.obtain(time, SystemClock.uptimeMillis(), action, x, y, 0)
                        try { assertTrue(root.dispatchTouchEvent(e)) } finally { e.recycle() }
                    }
                    point(MotionEvent.ACTION_DOWN, start.x.toFloat(), start.y.toFloat())
                    point(MotionEvent.ACTION_MOVE, root.width / 2f, root.height / 2f)
                    point(if (cancel) MotionEvent.ACTION_CANCEL else MotionEvent.ACTION_UP,
                        if (bottom) root.width - 1f else 1f, if (bottom) root.height - 1f else 1f)
                }
            }
            release(initial, cancel = true, bottom = false)
            assertEquals(initial, scenario.center("Wink"))
            release(initial, cancel = false, bottom = false)
            scenario.inspect { root ->
                val overlay = root.getChildAt(1)
                val frame = root.find("Wink").parent as View
                val gap = (16 * resources.displayMetrics.density).roundToInt()
                assertEquals(overlay.paddingLeft + gap, frame.left)
                assertEquals(overlay.paddingTop + gap, frame.top)
            }
            release(scenario.center("Wink"), cancel = false, bottom = true)
            scenario.inspect { root ->
                val overlay = root.getChildAt(1)
                val frame = root.find("Wink").parent as View
                val gap = (16 * resources.displayMetrics.density).roundToInt()
                assertEquals(overlay.width - overlay.paddingRight - gap, frame.right)
                assertEquals(overlay.height - overlay.paddingBottom - gap, frame.bottom)
            }
        }
    }

    @Test
    fun realDragSnapsTheMarkAndTapsReachTheControlsAndHost() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitHost { it.hasWindowFocus() && it.isLaidOut }
            val mark = scenario.center("Wink")
            val target = Point(mark.x / 5, mark.y / 3)
            // Android can resample injected motion. Compare with the real UP received by this window.
            var liftY = Float.NaN
            scenario.inspect {
                val base = window.callback
                window.callback = object : android.view.Window.Callback by base {
                    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
                        if (event.actionMasked == MotionEvent.ACTION_UP) liftY = event.rawY
                        return base.dispatchTouchEvent(event)
                    }
                }
            }
            gesture(mark, target)
            scenario.awaitHost { root -> root.find("Wink").let { view ->
                val location = IntArray(2)
                view.getLocationOnScreen(location)
                location[0] < root.width / 2
            } }
            val chosen = scenario.center("Wink")
            scenario.inspect { root ->
                val overlay = root.getChildAt(1)
                val edge = 48 * resources.displayMetrics.density
                val origin = IntArray(2)
                overlay.getLocationOnScreen(origin)
                val expected = liftY.coerceIn(origin[1] + overlay.paddingTop + edge,
                    origin[1] + overlay.height - overlay.paddingBottom - edge)
                assertEquals(expected, chosen.y.toFloat(), 1f)
                val frame = root.find("Wink").parent as View
                assertEquals(overlay.paddingLeft + (16 * resources.displayMetrics.density).roundToInt(), frame.left)
                assertEquals(0, root.find("!").left)
            }
            gesture(chosen)
            gesture(scenario.center("Open local tools"))
            gesture(scenario.center("Close Wink"))
            assertEquals(chosen, scenario.center("Wink"))
            var counter = ""
            scenario.inspect { counter = getString(R.string.tap) }
            gesture(scenario.center(counter))
            scenario.inspect { root -> assertTrue(root.find(getString(R.string.count, 1)).isShown) }
        }
    }

    @Test
    fun losingFocusCancelsARegionAndRefusesWholeScreen() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            var snapshots = 0
            lateinit var dialog: Dialog
            scenario.awaitHost { it.hasWindowFocus() }
            scenario.inspect { root ->
                root.addView(object : View(this) {
                    override fun onDraw(canvas: Canvas) {
                        if (!canvas.isHardwareAccelerated) snapshots++
                    }
                }, 0, FrameLayout.LayoutParams(-1, -1))
                root.click("Wink")
                root.click("Open local tools")
                root.click("Capture")
            }
            val start = SystemClock.uptimeMillis()
            fun point(root: View, action: Int, offset: Float) {
                val e = MotionEvent.obtain(start, SystemClock.uptimeMillis(), action,
                    root.width / 3f + offset, root.height / 3f + offset, 0)
                try {
                    val consumed = root.dispatchTouchEvent(e)
                    if (action != MotionEvent.ACTION_UP) assertTrue(consumed)
                } finally { e.recycle() }
            }
            scenario.inspect { root ->
                point(root, MotionEvent.ACTION_DOWN, 0f)
                point(root, MotionEvent.ACTION_MOVE, 160f)
                dialog = Dialog(this).apply { setTitle("Focus test"); show() }
            }
            try {
                scenario.awaitHost { !it.hasWindowFocus() }
                scenario.inspect { dialog.dismiss() }
                scenario.awaitHost { it.hasWindowFocus() }
                scenario.inspect { root ->
                    point(root, MotionEvent.ACTION_UP, 160f)
                    assertTrue(root.find("Whole screen").isShown)
                    assertFalse(root.all().any { it.contentDescription == "Local capture" })
                    assertEquals(0, snapshots)
                    dialog.show()
                }
                scenario.awaitHost { !it.hasWindowFocus() }
                scenario.inspect { root ->
                    root.click("Whole screen")
                    assertTrue(root.find("Capture unavailable").isShown)
                    assertFalse(root.all().any { it.contentDescription == "Local capture" })
                    assertEquals(0, snapshots)
                }
            } finally {
                scenario.onActivity { dialog.dismiss() }
            }
        }
    }

    @Test
    fun wholeScreenExcludesPickerAndPauseDropsTheAttachmentAndNewStrokes() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            val fill = Color.rgb(19, 173, 91)
            scenario.awaitHost { it.hasWindowFocus() }
            scenario.inspect { root ->
                root.addView(View(this).apply { setBackgroundColor(fill) }, 1, FrameLayout.LayoutParams(-1, -1))
                root.click("Wink")
                root.click("Open local tools")
                root.click("Capture")
            }
            scenario.inspect { root ->
                assertTrue(root.find("Whole screen").isShown)
                root.click("Whole screen")
                val actual = root.captureBitmap()
                val expected = Bitmap.createBitmap(actual.width, actual.height, Bitmap.Config.ARGB_8888)
                expected.eraseColor(fill)
                assertTrue("Unexpected controls, tint or pixels outside the host", actual.sameAs(expected))
                root.click("Close panel")
                root.click("Draw")
            }
            scenario.inspect { root ->
                root.drag(root.width * .3f, root.height * .4f, root.width * .7f, root.height * .6f)
                root.click("Wink")
                assertTrue(root.find("Erase strokes").isEnabled)
                root.click("Write")
                assertTrue(root.find("Local capture").isShown)
            }
            scenario.moveToState(Lifecycle.State.CREATED)
            scenario.moveToState(Lifecycle.State.RESUMED)
            scenario.awaitHost { it.hasWindowFocus() }
            scenario.inspect { root ->
                root.click("Wink")
                root.click("Open local tools")
                assertFalse(root.find("Erase strokes").isEnabled)
                root.click("Write")
                assertFalse(root.all().any { it.contentDescription == "Local capture" })
                root.click("Close panel")
                root.click("Inbox")
                assertTrue(root.find("All · 1").isShown)
                root.click("Capture")
                assertEquals(fill, root.captureBitmap().getPixel(0, 0))
                root.click("Discard")
            }
        }
    }

    @Test
    fun protectionEnabledDuringHostDrawingRejectsTheResult() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitHost { it.hasWindowFocus() }
            scenario.inspect { root ->
                val activity = this
                val protection = object : View(this) {
                    override fun onDraw(canvas: Canvas) {
                        if (!canvas.isHardwareAccelerated) activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                    }
                }
                root.addView(protection, 1, FrameLayout.LayoutParams(-1, -1))
                root.click("Wink")
                root.click("Open local tools")
                root.click("Capture")
            }
            scenario.inspect { root ->
                root.click("Whole screen")
                assertTrue(window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0)
                assertTrue(root.find("Capture unavailable").isShown)
                root.click("Close panel")
                root.click("Write")
                assertFalse(root.all().any { it.contentDescription == "Local capture" })
            }
        }
    }

    @Test
    @androidx.test.filters.SdkSuppress(minSdkVersion = 30)
    fun compactDrawingSeparatesActionsAndMark() {
        val density = instrumentation.targetContext.resources.displayMetrics.density
        fun dp(value: Int) = (value * density).roundToInt()
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.awaitHost { it.hasWindowFocus() && it.isLaidOut }
            val sizes = listOf(360 to 320, 320 to 200, 240 to 180, 400 to 247, 400 to 248,
                568 to 320, 692 to 225, 692 to 226)
            for ((width, height) in sizes) {
                var fits = false
                scenario.inspect { root ->
                    fits = dp(width) <= root.width
                    if (fits) {
                        val overlay = root.getChildAt(1)
                        overlay.layoutParams = FrameLayout.LayoutParams(dp(width), dp(height))
                        overlay.dispatchApplyWindowInsets(android.view.WindowInsets.Builder().build())
                    }
                }
                if (!fits) continue
                scenario.inspect { root ->
                    val overlay = root.getChildAt(1)
                    assertEquals(dp(width), overlay.width - overlay.paddingLeft - overlay.paddingRight)
                    assertEquals(dp(height), overlay.height - overlay.paddingTop - overlay.paddingBottom)
                    val mark = root.find("Wink").parent as View
                    val reverse = height == 248 || width == 320
                    val x = if (reverse) 1f else overlay.width - 1f
                    val y = if (reverse) 1f else overlay.height - 1f
                    root.drag(mark.x + mark.width / 2f, mark.y + mark.height / 2f, x, y)
                }
                scenario.inspect { root ->
                    root.click("Wink")
                    root.click("Open local tools")
                    root.click("Draw")
                }
                scenario.inspect { root ->
                    val overlay = root.getChildAt(1) as ViewGroup
                    val bar = overlay.getChildAt(0) as ViewGroup
                    val flat = height < 248
                    val reverse = height == 248 || width == 320
                    val mark = root.find("Wink")
                    val draw = root.find("Stop drawing")
                    val erase = root.find("Erase strokes")
                    val write = root.find("Write")
                    val group = draw.parent as ViewGroup
                    assertSame(group, erase.parent)
                    assertSame(group, write.parent)
                    assertSame(bar, mark.parent)
                    assertSame(mark, bar.getChildAt(if (reverse) 0 else 1))
                    assertEquals(dp(if (flat) minOf(240, width - 32) else 72), bar.width)
                    assertEquals(dp(if (flat) 72 else 232), bar.height)
                    assertTrue(bar.left >= dp(8) && bar.top >= dp(8))
                    assertTrue(bar.right <= overlay.width - dp(8) && bar.bottom <= overlay.height - dp(8))
                    val gap = if (flat) {
                        if (reverse) group.left - mark.right else mark.left - group.right
                    } else {
                        if (reverse) group.top - mark.bottom else mark.top - group.bottom
                    }
                    assertEquals(dp(8), gap)
                    assertEquals(dp(4), if (flat) erase.left - draw.right else erase.top - draw.bottom)
                    assertEquals(dp(4), if (flat) write.left - erase.right else write.top - erase.bottom)
                    if (flat) {
                        assertEquals(dp(48), draw.height)
                        assertTrue(draw.width <= dp(48))
                        assertTrue(draw.left >= dp(4) && group.width - write.right >= dp(4))
                    } else {
                        assertEquals(dp(6), draw.top)
                        assertEquals(dp(6), group.height - write.bottom)
                        assertEquals(dp(44), draw.height)
                    }
                    for (view in listOf(draw, erase, write, mark)) {
                        val bounds = Rect()
                        assertTrue(view.getGlobalVisibleRect(bounds))
                        assertEquals(view.width, bounds.width())
                        assertEquals(view.height, bounds.height())
                    }
                    val bitmap = Bitmap.createBitmap(overlay.width, overlay.height, Bitmap.Config.ARGB_8888)
                    bitmap.eraseColor(Color.WHITE)
                    overlay.draw(Canvas(bitmap))
                    openFileOutput("drawing-${width}x$height.png", 0).use {
                        check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, it))
                    }
                    bitmap.recycle()
                    assertFalse(erase.isEnabled)
                    root.click("Stop drawing")
                    root.click("Close Wink")
                }
            }
        }
    }

    @Test
    fun rotatingTheDisposableDisplayDropsTheDraftAndRestoresOneOverlay() {
        val automation = instrumentation.uiAutomation
        try {
            assertTrue(automation.setRotation(UiAutomation.ROTATION_FREEZE_0))
            ActivityScenario.launch(MainActivity::class.java).use { scenario ->
                scenario.awaitHost { it.hasWindowFocus() && it.height > 0 }
                var portrait = false
                scenario.inspect { root ->
                    portrait = root.height > root.width
                    root.click("Wink")
                    root.click("Open local tools")
                    root.click("Write")
                    root.all().filterIsInstance<EditText>().single().setText("Temporary test")
                }
                assertTrue(automation.setRotation(UiAutomation.ROTATION_FREEZE_90))
                scenario.awaitHost { it.hasWindowFocus() && it.height > 0 && (it.height > it.width) != portrait }
                scenario.inspect { root ->
                    assertEquals(1, root.all().count { it.contentDescription == "Wink" })
                    root.click("Wink")
                    root.click("Open local tools")
                    root.click("Write")
                    assertTrue(root.all().filterIsInstance<EditText>().single().text.isEmpty())
                }
            }
        } finally {
            automation.setRotation(UiAutomation.ROTATION_UNFREEZE)
        }
    }
}
