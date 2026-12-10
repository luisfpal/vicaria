package io.github.luisfpal.vicaria

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.provider.Settings
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import org.json.JSONArray
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.Collections
import kotlin.math.ceil

class MainActivity : TauriActivity() {
  private var appWebView: WebView? = null
  @Volatile private var pendingUpdateApk: File? = null
  @Volatile private var downloadingUpdate: Boolean = false
  @Volatile private var insetTopPx: Int = 0
  @Volatile private var insetBottomPx: Int = 0
  @Volatile private var insetLeftPx: Int = 0
  @Volatile private var insetRightPx: Int = 0
  private val pendingUrls = Collections.synchronizedList(mutableListOf<String>())
  private val pendingErrors = Collections.synchronizedList(mutableListOf<String>())

  override fun onCreate(savedInstanceState: Bundle?) {
    // Remote WebView debugging (chrome://inspect) only in debug builds; a release build never exposes the page.
    WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val density = resources.displayMetrics.density.coerceAtLeast(1f)
      insetTopPx = ceil(bars.top / density).toInt()
      insetBottomPx = ceil(bars.bottom / density).toInt()
      insetLeftPx = ceil(bars.left / density).toInt()
      insetRightPx = ceil(bars.right / density).toInt()
      pushInsetsToWebView()
      ViewCompat.onApplyWindowInsets(view, insets)
    }
    stashIncomingIntent(intent)
  }

  private fun pushInsetsToWebView() {
    val js = "try{var s=document.documentElement.style;" +
      "s.setProperty('--vic-sat','${insetTopPx}px');" +
      "s.setProperty('--vic-sab','${insetBottomPx}px');" +
      "s.setProperty('--vic-sal','${insetLeftPx}px');" +
      "s.setProperty('--vic-sar','${insetRightPx}px');" +
      "}catch(e){}"
    runOnUiThread {
      appWebView?.evaluateJavascript(js, null)
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    appWebView = webView
    webView.addJavascriptInterface(MediaBridge(), "VicariaMedia")
    webView.addJavascriptInterface(UpdateBridge(), "VicariaUpdater")
    webView.addJavascriptInterface(InsetsBridge(), "VicariaInsets")
    webView.addJavascriptInterface(IncomingBridge(), "VicariaIncoming")
    webView.addJavascriptInterface(LinksBridge(), "VicariaLinks")
    ViewCompat.requestApplyInsets(window.decorView)
    webView.postDelayed({ pushInsetsToWebView() }, 250)
    webView.postDelayed({ pushInsetsToWebView() }, 1000)
    webView.postDelayed({ notifyIncomingReady() }, 450)
    webView.postDelayed({ notifyIncomingReady() }, 1600)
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

  // Opens an https page in the system browser: sign-in pages (Sign in with ChatGPT) refuse an embedded web view.
  inner class LinksBridge {
    @JavascriptInterface
    fun open(url: String): Boolean {
      val uri = Uri.parse(url)
      if (uri.scheme != "https" || uri.host.isNullOrEmpty()) return false
      return try {
        startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        true
      } catch (e: Exception) { false }
    }
  }

  inner class InsetsBridge {
    @JavascriptInterface
    fun get(): String = "$insetTopPx,$insetBottomPx,$insetLeftPx,$insetRightPx"
  }

  private fun notifyIncomingReady() {
    runOnUiThread {
      appWebView?.evaluateJavascript("window.__vicIncomingReady && window.__vicIncomingReady()", null)
    }
  }

  inner class IncomingBridge {
    @JavascriptInterface
    fun listFiles(): String {
      val dir = File(filesDir, "incoming")
      val arr = JSONArray()
      dir.listFiles()?.forEach { f ->
        val n = f.name
        if (f.isFile && !n.startsWith(".") && (n.endsWith(".epub", true) || n.endsWith(".pdf", true))) {
          arr.put(n)
        }
      }
      return arr.toString()
    }

    @JavascriptInterface
    fun fileSize(name: String): Long {
      if (name.contains('/') || name.contains('\\') || name.contains("..")) return -1L
      val f = File(File(filesDir, "incoming"), name)
      return if (f.isFile) f.length() else -1L
    }

    @JavascriptInterface
    fun readChunkBase64(name: String, offset: Long, length: Int): String {
      if (name.contains('/') || name.contains('\\') || name.contains("..")) return ""
      val f = File(File(filesDir, "incoming"), name)
      if (!f.isFile) return ""
      return try {
        java.io.RandomAccessFile(f, "r").use { raf ->
          val len = minOf(length.toLong(), maxOf(0L, raf.length() - offset)).toInt()
          if (len <= 0) return ""
          raf.seek(offset)
          val buf = ByteArray(len)
          var read = 0
          while (read < len) {
            val n = raf.read(buf, read, len - read)
            if (n <= 0) break
            read += n
          }
          Base64.encodeToString(buf, 0, read, Base64.NO_WRAP)
        }
      } catch (_: Exception) {
        ""
      }
    }

    @JavascriptInterface
    fun consumeFile(name: String) {
      if (name.contains('/') || name.contains('\\') || name.contains("..")) return
      File(File(filesDir, "incoming"), name).delete()
    }

    @JavascriptInterface
    fun popUrls(): String {
      val arr = JSONArray()
      synchronized(pendingUrls) {
        for (u in pendingUrls) arr.put(u)
        pendingUrls.clear()
      }
      return arr.toString()
    }

    @JavascriptInterface
    fun popErrors(): String {
      val arr = JSONArray()
      synchronized(pendingErrors) {
        for (e in pendingErrors) arr.put(e)
        pendingErrors.clear()
      }
      return arr.toString()
    }
  }

  override fun onResume() {
    super.onResume()
    pushInsetsToWebView()
    notifyIncomingReady()
    val apk = pendingUpdateApk
    if (apk != null && apk.exists()) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packageManager.canRequestPackageInstalls()) {
        pendingUpdateApk = null
        launchApkInstaller(apk)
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

  private fun emitUpdate(state: String, value: Int) {
    val allowed = setOf("progress", "permission", "ready", "error")
    if (state !in allowed) return
    runOnUiThread {
      appWebView?.evaluateJavascript("window.__vicUpdateState && window.__vicUpdateState('$state', $value)", null)
    }
  }

  private fun launchApkInstaller(apk: File) {
    try {
      val uri = FileProvider.getUriForFile(this, "${packageName}.fileprovider", apk)
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(uri, "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      startActivity(intent)
      emitUpdate("ready", 100)
    } catch (_: Exception) {
      emitUpdate("error", 0)
    }
  }

  inner class UpdateBridge {
    @JavascriptInterface
    fun downloadAndInstall(url: String, version: String) {
      val clean = url.trim()
      // Only allow signed release APKs hosted on this repository's GitHub Releases.
      val allowedPrefix = clean.startsWith("https://github.com/luisfpal/vicaria/releases/download/") ||
        clean.startsWith("https://github.com/luisfpal/vicaria/releases/latest/download/")
      if (!allowedPrefix || !clean.endsWith(".apk")) {
        emitUpdate("error", 0)
        return
      }
      if (downloadingUpdate) return
      downloadingUpdate = true
      emitUpdate("progress", 0)
      Thread {
        var tmp: File? = null
        try {
          val dir = File(cacheDir, "updates").apply { mkdirs() }
          // Remove stale APKs so cache stays clean
          dir.listFiles()?.forEach { it.delete() }
          val safeVer = version.replace(Regex("[^0-9A-Za-z._-]"), "").take(24).ifEmpty { "latest" }
          tmp = File(dir, "vicaria-$safeVer.apk.part")
          val dest = File(dir, "vicaria-$safeVer.apk")

          // Follow HTTPS redirects manually (up to 5 hops) so GitHub -> objects.githubusercontent.com works safely.
          var currentUrl = clean
          var conn: HttpURLConnection? = null
          for (hop in 0..5) {
            val u = URL(currentUrl)
            if (u.protocol != "https") throw SecurityException("HTTPS required")
            val c = (u.openConnection() as HttpURLConnection).apply {
              instanceFollowRedirects = false
              connectTimeout = 20_000
              readTimeout = 45_000
              setRequestProperty("User-Agent", "Vicaria-Android-Updater")
            }
            val code = c.responseCode
            if (code in 300..399) {
              val loc = c.getHeaderField("Location") ?: throw IllegalStateException("missing redirect")
              c.disconnect()
              currentUrl = URL(u, loc).toString()
              continue
            }
            if (code != 200) {
              c.disconnect()
              throw IllegalStateException("HTTP $code")
            }
            conn = c
            break
          }
          val active = conn ?: throw IllegalStateException("too many redirects")
          val totalLen = active.contentLengthLong
          val maxBytes = 150L * 1024L * 1024L
          if (totalLen > maxBytes) {
            active.disconnect()
            throw IllegalStateException("APK too large")
          }
          var received = 0L
          var lastPct = -1
          val header = ByteArray(4)
          var headerLen = 0
          var validZip = false
          active.inputStream.use { input ->
            tmp!!.outputStream().use { output ->
              val buf = ByteArray(64 * 1024)
              while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                if (headerLen < 4) {
                  val take = minOf(4 - headerLen, n)
                  System.arraycopy(buf, 0, header, headerLen, take)
                  headerLen += take
                  if (headerLen == 4) {
                    validZip = header[0] == 0x50.toByte() && header[1] == 0x4B.toByte() && header[2] == 0x03.toByte() && header[3] == 0x04.toByte()
                    if (!validZip) break
                  }
                }
                received += n
                if (received > maxBytes) {
                  validZip = false
                  break
                }
                output.write(buf, 0, n)
                if (totalLen > 0) {
                  val pct = ((received * 100L) / totalLen).toInt().coerceIn(0, 99)
                  if (pct >= lastPct + 5 || (pct == 99 && lastPct < 99)) {
                    lastPct = pct
                    emitUpdate("progress", pct)
                  }
                }
              }
            }
          }
          active.disconnect()
          if (!validZip || received <= 0L) {
            tmp?.delete()
            emitUpdate("error", 0)
            return@Thread
          }
          if (!tmp!!.renameTo(dest)) {
            tmp!!.copyTo(dest, overwrite = true)
            tmp!!.delete()
          }
          runOnUiThread {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
              pendingUpdateApk = dest
              emitUpdate("permission", 100)
              try {
                startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
              } catch (_: Exception) {
                launchApkInstaller(dest)
              }
            } else {
              launchApkInstaller(dest)
            }
          }
        } catch (_: Exception) {
          tmp?.delete()
          emitUpdate("error", 0)
        } finally {
          downloadingUpdate = false
        }
      }.start()
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    stashIncomingIntent(intent)
  }

  // Copy opened/shared EPUB or PDF content URIs into filesDir/incoming/ so the app imports them automatically.
  // Enforces a 150 MB hard cap and verifies EPUB (PK\x03\x04) or PDF (%PDF-) magic bytes before keeping each file.
  private fun stashIncomingIntent(intent: Intent?) {
    if (intent == null) return
    val uris = mutableListOf<Uri>()
    when (intent.action) {
      Intent.ACTION_VIEW -> intent.data?.let { uris.add(it) }
      Intent.ACTION_SEND -> {
        val single: Uri? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
          @Suppress("DEPRECATION")
          intent.getParcelableExtra(Intent.EXTRA_STREAM)
        }
        val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)
          ?: intent.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(this)?.toString()
        val urlMatch = sharedText?.let { Regex("https?://[^\\s<>\"']+").find(it) }
        val streamMime = single?.let { contentResolver.getType(it) } ?: intent.type ?: ""
        val streamName = single?.let { resolveName(it) } ?: ""
        val streamLooksBook = single != null && (
          streamMime.contains("epub", ignoreCase = true) ||
          streamMime.contains("pdf", ignoreCase = true) ||
          streamName.endsWith(".epub", ignoreCase = true) ||
          streamName.endsWith(".pdf", ignoreCase = true)
        )
        // Browsers (Brave, Chrome) and YouTube attach a preview PNG in EXTRA_STREAM alongside the shared URL in EXTRA_TEXT.
        // Always prioritize the shared URL unless EXTRA_STREAM is explicitly an EPUB or PDF book file.
        if (urlMatch != null && !streamLooksBook) {
          pendingUrls.add(urlMatch.value)
          notifyIncomingReady()
          return
        }
        if (single != null) uris.add(single)
        else intent.clipData?.let { cd ->
          for (i in 0 until cd.itemCount) cd.getItemAt(i).uri?.let { uris.add(it) }
        }
        if (uris.isEmpty() && urlMatch != null) {
          pendingUrls.add(urlMatch.value)
          notifyIncomingReady()
        }
      }
      Intent.ACTION_SEND_MULTIPLE -> {
        val list: ArrayList<Uri>? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
        } else {
          @Suppress("DEPRECATION")
          intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
        }
        if (list != null) uris.addAll(list)
        else intent.clipData?.let { cd ->
          for (i in 0 until cd.itemCount) cd.getItemAt(i).uri?.let { uris.add(it) }
        }
      }
      else -> return
    }
    if (uris.isEmpty()) return
    Thread {
      var stagedAny = false
      for (uri in uris) {
        var dst: File? = null
        try {
          var name = resolveName(uri) ?: "book"
          val mime = contentResolver.getType(uri) ?: intent.type ?: ""
          val safeBase = name.replace(Regex("[^A-Za-z0-9._ -]"), "_").take(110)
          val dir = File(filesDir, "incoming")
          dir.mkdirs()
          val stamp = System.currentTimeMillis()
          val tmp = File(dir, ".tmp_${stamp}_$safeBase")
          dst = tmp
          val maxBytes = 150L * 1024L * 1024L
          var total = 0L
          var validHeader = false
          var detectedPdf = false
          val header = ByteArray(4)
          var headerLen = 0
          contentResolver.openInputStream(uri)?.use { input ->
            tmp.outputStream().use { output ->
              val buf = ByteArray(64 * 1024)
              while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                if (headerLen < 4) {
                  val take = minOf(4 - headerLen, n)
                  System.arraycopy(buf, 0, header, headerLen, take)
                  headerLen += take
                  if (headerLen == 4) {
                    val isZip = header[0] == 0x50.toByte() && header[1] == 0x4B.toByte() && header[2] == 0x03.toByte() && header[3] == 0x04.toByte()
                    val isPdf = header[0] == 0x25.toByte() && header[1] == 0x50.toByte() && header[2] == 0x44.toByte() && header[3] == 0x46.toByte()
                    detectedPdf = isPdf
                    validHeader = isZip || isPdf
                    if (!validHeader) break
                  }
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
            var finalName = safeBase
            if (!finalName.endsWith(".epub", ignoreCase = true) && !finalName.endsWith(".pdf", ignoreCase = true)) {
              finalName += if (detectedPdf || mime.contains("pdf", ignoreCase = true)) ".pdf" else ".epub"
            }
            var finalFile = File(dir, finalName)
            if (finalFile.exists()) finalFile = File(dir, "${stamp}_$finalName")
            if (!tmp.renameTo(finalFile)) {
              tmp.copyTo(finalFile, overwrite = true)
              tmp.delete()
            }
            stagedAny = true
          } else {
            tmp.delete()
            pendingErrors.add("Unsupported file: $name (only EPUB and PDF are supported)")
          }
        } catch (e: Exception) {
          dst?.delete()
          pendingErrors.add("Could not read shared file: ${e.message ?: "permission error"}")
        }
      }
      if (stagedAny || pendingErrors.isNotEmpty()) {
        notifyIncomingReady()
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
