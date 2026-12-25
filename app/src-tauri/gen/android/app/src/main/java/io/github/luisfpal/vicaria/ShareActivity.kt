package io.github.luisfpal.vicaria

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.view.accessibility.AccessibilityManager
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

// "Share to Vicaria" never takes the reader out of YouTube, Spotify or the browser: a small card says it is saved and
// goes by itself. Ten shares in a minute are ten taps. "Open" goes to what was shared.
class ShareActivity : Activity() {
  private var working = false
  private var due = false
  private var opening = false

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (savedInstanceState != null) { finish(); return } // drawn again after a turn of the phone: it is already saved
    take()
  }

  // A second share while the first card is still there
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    startActivity(Intent(intent).setClass(this, ShareActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_DOCUMENT or Intent.FLAG_ACTIVITY_MULTIPLE_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION))
  }

  private fun take() {
    val link = Incoming.link(this, intent)
    val files = if (link == null) Incoming.files(intent) else emptyList()
    val phrase = if (link == null && files.isEmpty()) Incoming.text(this, intent)?.trim()?.take(8000) else null
    if (link == null && files.isEmpty() && phrase == null) { finish(); return }
    setContentView(R.layout.share_card)
    WindowCompat.setDecorFitsSystemWindows(window, false)
    window.setLayout(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.WRAP_CONTENT)
    window.setGravity(Gravity.BOTTOM)
    // the app behind keeps its touches: a tap beside the card is a tap in that app
    window.addFlags(WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH)
    ViewCompat.setOnApplyWindowInsetsListener(findViewById(R.id.share_root)) { v, i ->
      v.setPadding(0, 0, 0, i.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom); WindowInsetsCompat.CONSUMED
    }
    findViewById<View>(R.id.share_open).setOnClickListener { open(link ?: if (phrase != null) "clips" else "*") }
    if (link != null) {
      Incoming.put(this, "urls", link)
      MainActivity.here?.work()
      say(titleOf(link))
    } else if (phrase != null) {
      Incoming.put(this, "clips", phrase)
      MainActivity.here?.work()
      say(phrase)
    } else keep(files)
    val touch = getSystemService(AccessibilityManager::class.java)?.isTouchExplorationEnabled == true
    window.decorView.postDelayed({ due = true; leave() }, if (touch) 8000 else 2600)
  }

  // A file is copied before the card goes: the right to read it ends with this screen
  private fun keep(files: List<Uri>) {
    working = true
    say(files.singleOrNull()?.let { Incoming.nameOf(this, it) }?.substringBeforeLast('.') ?: getString(R.string.share_files, files.size))
    Thread {
      val kept = Incoming.keep(applicationContext, files, intent.type)
      runOnUiThread {
        working = false
        if (kept > 0) MainActivity.here?.work()
        if (kept < files.size) {
          val why = Incoming.problems.lastOrNull(); Incoming.problems.clear()
          findViewById<TextView>(R.id.share_done).setText(R.string.share_failed)
          say(why ?: getString(R.string.share_unreadable))
          findViewById<View>(R.id.share_open).visibility = View.GONE
          due = false; window.decorView.postDelayed({ due = true; leave() }, 5000)
        } else if (opening) open("*") else if (due) leave()
      }
    }.start()
  }

  private fun say(what: String) { findViewById<TextView>(R.id.share_what).text = what }

  // YouTube: Watch "How to speak" on YouTube. Browsers send the page's title. Without one, the site's name.
  private fun titleOf(link: String): String {
    val sent = (intent.getStringExtra(Intent.EXTRA_SUBJECT) ?: intent.getStringExtra(Intent.EXTRA_TITLE) ?: "").trim()
    val title = Regex("[\"\u201C](.+)[\"\u201D]").find(sent)?.groupValues?.get(1) ?: sent
    return title.ifBlank { Uri.parse(link).host?.removePrefix("www.") ?: link }
  }

  private fun open(what: String) {
    if (working) { opening = true; return } // as soon as the file is copied
    Incoming.wanted = what
    startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    due = true; leave()
  }

  private fun leave() { if (due && !working && !isFinishing) finish() }

  // the next share, or a tap in the app behind, does not wait for this card
  override fun onTouchEvent(event: android.view.MotionEvent): Boolean {
    if (event.action == android.view.MotionEvent.ACTION_OUTSIDE) { due = true; leave() }
    return super.onTouchEvent(event)
  }
}
