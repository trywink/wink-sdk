package dev.trywink.example

import android.app.Activity
import android.os.Bundle
import android.view.Gravity
import android.widget.Button
import android.widget.FrameLayout

class MainActivity : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        var count = 0
        val content = FrameLayout(this)
        val button = Button(this).apply {
            setText(R.string.tap)
            setOnClickListener { text = getString(R.string.count, ++count) }
        }
        content.addView(button, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
        setContentView(content)
    }
}
