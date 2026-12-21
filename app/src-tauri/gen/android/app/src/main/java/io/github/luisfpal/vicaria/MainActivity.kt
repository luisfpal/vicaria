package io.github.luisfpal.vicaria

import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.OpenableColumns
import android.provider.Settings
import android.util.Base64
import android.view.View
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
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
  private val pendingClips = Collections.synchronizedList(mutableListOf<String>())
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
    // Allow YouTube embeds to play smoothly inside Android WebView without Error 153 / black frame / green bugdroid poster.
    webView.settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
    webView.settings.mediaPlaybackRequiresUserGesture = false
    webView.settings.domStorageEnabled = true
    CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)
    val baseChrome = webView.webChromeClient
    webView.webChromeClient = object : WebChromeClient() {
      override fun getDefaultVideoPoster(): Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
      override fun onShowFileChooser(wv: WebView?, cb: ValueCallback<Array<Uri>>?, params: FileChooserParams?): Boolean =
        baseChrome?.onShowFileChooser(wv, cb, params) ?: super.onShowFileChooser(wv, cb, params)
      override fun onPermissionRequest(request: PermissionRequest?) {
        if (baseChrome != null) baseChrome.onPermissionRequest(request) else super.onPermissionRequest(request)
      }
      override fun onPermissionRequestCanceled(request: PermissionRequest?) {
        if (baseChrome != null) baseChrome.onPermissionRequestCanceled(request) else super.onPermissionRequestCanceled(request)
      }
      override fun onGeolocationPermissionsShowPrompt(origin: String?, callback: GeolocationPermissions.Callback?) {
        if (baseChrome != null) baseChrome.onGeolocationPermissionsShowPrompt(origin, callback) else super.onGeolocationPermissionsShowPrompt(origin, callback)
      }
      override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
        if (baseChrome != null) baseChrome.onShowCustomView(view, callback) else super.onShowCustomView(view, callback)
      }
      override fun onHideCustomView() {
        if (baseChrome != null) baseChrome.onHideCustomView() else super.onHideCustomView()
      }
      override fun onConsoleMessage(msg: ConsoleMessage?): Boolean =
        baseChrome?.onConsoleMessage(msg) ?: super.onConsoleMessage(msg)
      override fun onJsAlert(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean =
        baseChrome?.onJsAlert(view, url, message, result) ?: super.onJsAlert(view, url, message, result)
      override fun onJsConfirm(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean =
        baseChrome?.onJsConfirm(view, url, message, result) ?: super.onJsConfirm(view, url, message, result)
      override fun onJsPrompt(view: WebView?, url: String?, message: String?, defaultValue: String?, result: JsPromptResult?): Boolean =
        baseChrome?.onJsPrompt(view, url, message, defaultValue, result) ?: super.onJsPrompt(view, url, message, defaultValue, result)
      override fun onProgressChanged(view: WebView?, newProgress: Int) {
        if (baseChrome != null) baseChrome.onProgressChanged(view, newProgress) else super.onProgressChanged(view, newProgress)
      }
    }
    webView.addJavascriptInterface(MediaBridge(), "VicariaMedia")
    webView.addJavascriptInterface(UpdateBridge(), "VicariaUpdater")
    webView.addJavascriptInterface(InsetsBridge(), "VicariaInsets")
    webView.addJavascriptInterface(IncomingBridge(), "VicariaIncoming")
    webView.addJavascriptInterface(LinksBridge(), "VicariaLinks")
    webView.addJavascriptInterface(WatchBridge(), "VicariaWatchHost")
    ViewCompat.requestApplyInsets(window.decorView)
    webView.postDelayed({ pushInsetsToWebView() }, 250)
    webView.postDelayed({ pushInsetsToWebView() }, 1000)
    webView.postDelayed({ notifyIncomingReady() }, 450)
    webView.postDelayed({ notifyIncomingReady() }, 1600)
    // Brave-style background YouTube playback: prevent YouTube embeds from auto-pausing when the screen locks
    // or the user switches apps while Vicaria's foreground MediaPlaybackService keeps audio alive.
    if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
      val bgYtScript = """
        (function(){
          try {
            Object.defineProperty(document, 'hidden', { get: function(){ return false; }, configurable: true });
            Object.defineProperty(document, 'visibilityState', { get: function(){ return 'visible'; }, configurable: true });
            document.addEventListener('visibilitychange', function(e){ e.stopImmediatePropagation(); }, true);
            window.addEventListener('pagehide', function(e){ e.stopImmediatePropagation(); }, true);
          } catch (e) {}
        })();
      """.trimIndent()
      try {
        WebViewCompat.addDocumentStartJavaScript(
          webView,
          bgYtScript,
          setOf("https://www.youtube-nocookie.com", "https://www.youtube.com"),
        )
      } catch (_: Exception) {}
    }
    MediaPlaybackService.onCommand = { cmd ->
      // Strictly allowlist playback commands forwarded from the notification/lock-screen receiver.
      val allowed = setOf("play", "pause", "toggle", "next", "prev", "back", "fwd", "forward", "stop")
      val overlay = WatchOverlay.active
      if (overlay != null && cmd in allowed) overlay.command(cmd)
      else if (cmd in allowed) {
        runOnUiThread {
          appWebView?.evaluateJavascript("window.__vicMediaAction && window.__vicMediaAction('$cmd')", null)
        }
      }
    }
  }

  // Plays a YouTube video whose owner allows it only on YouTube, in Vicaria's own overlay (see WatchOverlay).
  inner class WatchBridge {
    @JavascriptInterface
    fun open(videoId: String, startSec: Int, title: String): Boolean {
      if (!WatchOverlay.validId(videoId)) return false
      runOnUiThread {
        WatchOverlay(this@MainActivity, videoId, startSec.coerceAtLeast(0), title,
          onDone = { sec, ended -> runOnUiThread { appWebView?.evaluateJavascript("window.__vicWatchDone && window.__vicWatchDone($sec, $ended)", null) } },
          onTime = { sec -> runOnUiThread { appWebView?.evaluateJavascript("window.__vicWatchTime && window.__vicWatchTime($sec)", null) } },
        ).show()
      }
      return true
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
        val low = n.lowercase()
        val ok = low.endsWith(".epub") || low.endsWith(".pdf") ||
          low.endsWith(".jpg") || low.endsWith(".jpeg") || low.endsWith(".png") ||
          low.endsWith(".webp") || low.endsWith(".gif") || low.endsWith(".avif") ||
          low.endsWith(".heic") || low.endsWith(".heif") || low.endsWith(".bmp")
        if (f.isFile && !n.startsWith(".") && ok) {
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
    fun popClips(): String {
      val arr = JSONArray()
      synchronized(pendingClips) {
        for (c in pendingClips) arr.put(c)
        pendingClips.clear()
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
    WatchOverlay.active?.keepAwake()
    // WryActivity.onPause() calls WebView.onPause(), which freezes audio when the screen locks.
    // Keep the WebView and timers running ONLY while background media playback (audiobook or YouTube) is active.
    if (MediaPlaybackService.active) {
      appWebView?.onResume()
      appWebView?.resumeTimers()
    }
  }

  override fun onStop() {
    super.onStop()
    WatchOverlay.active?.keepAwake()
    if (MediaPlaybackService.active) {
      appWebView?.onResume()
      appWebView?.resumeTimers()
    }
  }

  override fun onDestroy() {
    MediaPlaybackService.onCommand = null
    stopService(Intent(this, MediaPlaybackService::class.java))
    super.onDestroy()
  }

  // Android 13+ hides a media service's notification, and with it the lock-screen controls, until the reader allows
  // notifications. Asked once, the first time something plays, when the question makes sense.
  fun askForPlaybackControls() {
    if (Build.VERSION.SDK_INT < 33) return
    if (checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) == android.content.pm.PackageManager.PERMISSION_GRANTED) return
    val prefs = getSharedPreferences("vicaria", MODE_PRIVATE)
    if (prefs.getBoolean("askedPlaybackControls", false)) return
    prefs.edit().putBoolean("askedPlaybackControls", true).apply()
    runOnUiThread { requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 4108) }
  }

  override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    if (requestCode != 4108 || grantResults.firstOrNull() != android.content.pm.PackageManager.PERMISSION_GRANTED) return
    if (!MediaPlaybackService.isPlaying) return
    // the playback notification was posted while notifications were off: post it again so its controls appear now
    val i = Intent(this, MediaPlaybackService::class.java).apply {
      action = MediaPlaybackService.ACTION_UPDATE
      putExtra(MediaPlaybackService.EXTRA_TITLE, MediaPlaybackService.lastTitle)
      putExtra(MediaPlaybackService.EXTRA_CHAPTER, MediaPlaybackService.lastChapter)
      putExtra(MediaPlaybackService.EXTRA_PLAYING, true)
    }
    try { if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(i) else startService(i) } catch (_: Exception) {}
  }

  inner class MediaBridge {
    @JavascriptInterface
    fun update(title: String, chapter: String, playing: Boolean) {
      if (playing) askForPlaybackControls()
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
      MediaPlaybackService.active = false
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
          return
        }
        // Plain shared phrase/quote with no URL and no attachment -> route to Clips gallery.
        if (uris.isEmpty() && !sharedText.isNullOrBlank()) {
          pendingClips.add(sharedText.trim().take(8000))
          notifyIncomingReady()
          return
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
      for ((idx, uri) in uris.withIndex()) {
        var dst: File? = null
        try {
          val name = resolveName(uri) ?: "shared_$idx"
          val mime = contentResolver.getType(uri) ?: intent.type ?: ""
          val safeBase = name.replace(Regex("[^A-Za-z0-9._ -]"), "_").take(110)
          val dir = File(filesDir, "incoming")
          dir.mkdirs()
          val stamp = System.currentTimeMillis()
          val tmp = File(dir, ".tmp_${stamp}_${idx}_$safeBase")
          dst = tmp
          val maxBytes = 150L * 1024L * 1024L
          var total = 0L
          var detectedExt: String? = null
          val header = ByteArray(12)
          var headerLen = 0
          var checkedHeader = false
          contentResolver.openInputStream(uri)?.use { input ->
            tmp.outputStream().use { output ->
              val buf = ByteArray(64 * 1024)
              while (true) {
                val n = input.read(buf)
                if (n <= 0) break
                if (headerLen < 12) {
                  val take = minOf(12 - headerLen, n)
                  System.arraycopy(buf, 0, header, headerLen, take)
                  headerLen += take
                }
                if (!checkedHeader && headerLen >= 12) {
                  checkedHeader = true
                  detectedExt = detectSupportedExt(header, headerLen, mime)
                  if (detectedExt == null) break
                }
                total += n
                if (total > maxBytes) {
                  detectedExt = null
                  break
                }
                output.write(buf, 0, n)
              }
            }
          }
          if (!checkedHeader && headerLen >= 4) {
            detectedExt = detectSupportedExt(header, headerLen, mime)
          }
          if (detectedExt != null && total > 0) {
            var finalName = safeBase
            val low = finalName.lowercase()
            val hasKnownExt = low.endsWith(".epub") || low.endsWith(".pdf") ||
              low.endsWith(".jpg") || low.endsWith(".jpeg") || low.endsWith(".png") ||
              low.endsWith(".webp") || low.endsWith(".gif") || low.endsWith(".avif") ||
              low.endsWith(".heic") || low.endsWith(".heif") || low.endsWith(".bmp")
            if (!hasKnownExt) finalName += detectedExt
            var finalFile = File(dir, finalName)
            if (finalFile.exists()) finalFile = File(dir, "${stamp}_${idx}_$finalName")
            if (!tmp.renameTo(finalFile)) {
              tmp.copyTo(finalFile, overwrite = true)
              tmp.delete()
            }
            stagedAny = true
          } else {
            tmp.delete()
            pendingErrors.add("Unsupported file: $name (supported: EPUB, PDF, and images)")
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

  private fun detectSupportedExt(h: ByteArray, len: Int, mime: String): String? {
    if (len >= 4) {
      val b0 = h[0].toInt() and 0xFF
      val b1 = h[1].toInt() and 0xFF
      val b2 = h[2].toInt() and 0xFF
      val b3 = h[3].toInt() and 0xFF
      if (b0 == 0x50 && b1 == 0x4B && b2 == 0x03 && b3 == 0x04) return ".epub"
      if (b0 == 0x25 && b1 == 0x50 && b2 == 0x44 && b3 == 0x46) return ".pdf"
      if (b0 == 0xFF && b1 == 0xD8 && b2 == 0xFF) return ".jpg"
      if (b0 == 0x89 && b1 == 0x50 && b2 == 0x4E && b3 == 0x47) return ".png"
      if (b0 == 0x47 && b1 == 0x49 && b2 == 0x46 && b3 == 0x38) return ".gif"
      if (b0 == 0x42 && b1 == 0x4D) return ".bmp"
      if (len >= 12 && b0 == 0x52 && b1 == 0x49 && b2 == 0x46 && b3 == 0x46 &&
        h[8] == 'W'.code.toByte() && h[9] == 'E'.code.toByte() && h[10] == 'B'.code.toByte() && h[11] == 'P'.code.toByte()) {
        return ".webp"
      }
      if (len >= 8 && h[4] == 'f'.code.toByte() && h[5] == 't'.code.toByte() && h[6] == 'y'.code.toByte() && h[7] == 'p'.code.toByte()) {
        return if (mime.contains("avif", ignoreCase = true)) ".avif" else ".heic"
      }
    }
    return null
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
