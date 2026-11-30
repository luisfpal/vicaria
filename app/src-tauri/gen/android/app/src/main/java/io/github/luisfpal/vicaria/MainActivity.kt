package io.github.luisfpal.vicaria

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import java.io.File

class MainActivity : TauriActivity() {
  private var appWebView: WebView? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    // Remote WebView debugging (chrome://inspect) only in debug builds; a release build never exposes the page.
    WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    stashIncomingIntent(intent)
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    appWebView = webView
    webView.addJavascriptInterface(MediaBridge(), "VicariaMedia")
    MediaPlaybackService.onCommand = { cmd ->
      // Strictly allowlist playback commands forwarded from the notification/lock-screen receiver.
      val allowed = setOf("play", "pause", "toggle", "next", "prev", "back", "forward")
      if (cmd in allowed) {
        runOnUiThread {
          appWebView?.evaluateJavascript("window.__vicMediaAction && window.__vicMediaAction('$cmd')", null)
        }
      }
    }
  }

  override fun onPause() {
    super.onPause()
    // WryActivity.onPause() calls WebView.onPause(), which freezes audio when the screen locks.
    // Keep the WebView running ONLY while background audiobook playback is active.
    if (MediaPlaybackService.isPlaying) {
      appWebView?.onResume()
    }
  }

  override fun onDestroy() {
    MediaPlaybackService.onCommand = null
    stopService(Intent(this, MediaPlaybackService::class.java))
    super.onDestroy()
  }

  inner class MediaBridge {
    @JavascriptInterface
    fun update(title: String, chapter: String, playing: Boolean) {
      val safeTitle = title.replace(Regex("[\\r\\n\\u0000]"), " ").take(160)
      val safeChapter = chapter.replace(Regex("[\\r\\n\\u0000]"), " ").take(160)
      val i = Intent(this@MainActivity, MediaPlaybackService::class.java).apply {
        action = MediaPlaybackService.ACTION_UPDATE
        putExtra(MediaPlaybackService.EXTRA_TITLE, safeTitle)
        putExtra(MediaPlaybackService.EXTRA_CHAPTER, safeChapter)
        putExtra(MediaPlaybackService.EXTRA_PLAYING, playing)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        startForegroundService(i)
      } else {
        startService(i)
      }
    }

    @JavascriptInterface
    fun stop() {
      MediaPlaybackService.isPlaying = false
      stopService(Intent(this@MainActivity, MediaPlaybackService::class.java))
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    stashIncomingIntent(intent)
  }

  // Copy an opened/shared EPUB or PDF content URI into filesDir/incoming/ so the app imports it automatically.
  // Enforces a 150 MB hard cap and verifies EPUB (PK\x03\x04) or PDF (%PDF-) magic bytes before keeping the file.
  private fun stashIncomingIntent(intent: Intent?) {
    if (intent == null) return
    val uri: Uri? = when (intent.action) {
      Intent.ACTION_VIEW -> intent.data
      Intent.ACTION_SEND -> intent.getParcelableExtra(Intent.EXTRA_STREAM)
      else -> null
    }
    if (uri == null) return
    Thread {
      var dst: File? = null
      try {
        var name = resolveName(uri) ?: "book"
        val mime = contentResolver.getType(uri) ?: intent.type ?: ""
        if (!name.endsWith(".epub", ignoreCase = true) && !name.endsWith(".pdf", ignoreCase = true)) {
          name += if (mime.contains("pdf", ignoreCase = true)) ".pdf" else ".epub"
        }
        val safe = name.replace(Regex("[^A-Za-z0-9._ -]"), "_").take(120)
        val dir = File(filesDir, "incoming")
        dir.mkdirs()
        val tmp = File(dir, ".tmp_${System.currentTimeMillis()}_$safe")
        dst = tmp
        val maxBytes = 150L * 1024L * 1024L
        var total = 0L
        var validHeader = false
        contentResolver.openInputStream(uri)?.use { input ->
          tmp.outputStream().use { output ->
            val buf = ByteArray(64 * 1024)
            var checked = false
            while (true) {
              val n = input.read(buf)
              if (n <= 0) break
              if (!checked && n >= 4) {
                checked = true
                val isZip = buf[0] == 0x50.toByte() && buf[1] == 0x4B.toByte() && buf[2] == 0x03.toByte() && buf[3] == 0x04.toByte()
                val isPdf = buf[0] == 0x25.toByte() && buf[1] == 0x50.toByte() && buf[2] == 0x44.toByte() && buf[3] == 0x46.toByte()
                validHeader = isZip || isPdf
                if (!validHeader) break
              }
              total += n
              if (total > maxBytes) {
                validHeader = false
                break
              }
              output.write(buf, 0, n)
            }
          }
        }
        if (validHeader && total > 0) {
          val finalFile = File(dir, safe)
          if (!tmp.renameTo(finalFile)) {
            tmp.copyTo(finalFile, overwrite = true)
            tmp.delete()
          }
        } else {
          tmp.delete()
        }
      } catch (_: Exception) {
        dst?.delete()
      }
    }.start()
  }

  private fun resolveName(uri: Uri): String? {
    contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
      if (c.moveToFirst()) {
        val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        if (idx >= 0) return c.getString(idx)
      }
    }
    return uri.lastPathSegment?.substringAfterLast('/')
  }
}
