package io.github.luisfpal.vicaria

import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.util.Base64
import android.view.ActionMode
import android.view.Menu
import android.view.MenuItem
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
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.content.FileProvider
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.ceil

class MainActivity : TauriActivity() {
  companion object {
    const val OPEN_SOUND = "io.github.luisfpal.vicaria.OPEN_SOUND"
    @Volatile var here: MainActivity? = null; private set
    private val MEDIA_COMMAND = Regex("play|pause|toggle|back|fwd|stop|open|seek:\\d{1,12}")
    private val WATCH_COMMAND = Regex("play|pause|stop|seek:\\d{1,12}|rate:\\d(\\.\\d{1,2})?")
  }

  private var appWebView: WebView? = null
  @Volatile private var pendingUpdateApk: File? = null
  @Volatile private var downloadingUpdate: Boolean = false
  @Volatile private var insetTopPx: Int = 0
  @Volatile private var insetBottomPx: Int = 0
  @Volatile private var insetLeftPx: Int = 0
  @Volatile private var insetRightPx: Int = 0
  @Volatile private var saving = false // the page is saving what was shared
  private var away = false

  override fun onCreate(savedInstanceState: Bundle?) {
    // Remote WebView debugging (chrome://inspect) only in debug builds; a release build never exposes the page.
    WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
    enableEdgeToEdge()
    // Back with nowhere left to go sends Vicaria to the background, so what is playing goes on. Tauri would end the
    // activity, and the process with it. Added before Tauri's own callbacks, so it is asked last.
    onBackPressedDispatcher.addCallback(this) { moveTaskToBack(true) }
    super.onCreate(savedInstanceState)
    ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      // The page gets the room above the keyboard. Drawn edge to edge it was told nothing (before WebView 139) or only had
      // its visible part shrunk (since), and the field being typed in, or its buttons, stayed under the keys.
      val keys = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom.let { if (it > bars.bottom) it else 0 }
      findViewById<View>(android.R.id.content)?.setPadding(0, 0, 0, keys)
      val density = resources.displayMetrics.density.coerceAtLeast(1f)
      insetTopPx = ceil(bars.top / density).toInt()
      insetBottomPx = if (keys > 0) 0 else ceil(bars.bottom / density).toInt()
      insetLeftPx = ceil(bars.left / density).toInt()
      insetRightPx = ceil(bars.right / density).toInt()
      pushInsetsToWebView()
      ViewCompat.onApplyWindowInsets(view, if (keys > 0) WindowInsetsCompat.Builder(insets).setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE).build() else insets)
    }
    here = this
    stashIncomingIntent(intent)
  }

  // Something was shared while another app is in front (ShareActivity): the page works on it out of sight
  fun work() = runOnUiThread { appWebView?.onResume(); appWebView?.resumeTimers(); notifyIncomingReady() }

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
    webView.addJavascriptInterface(SelectionBridge(), "VicariaSelection")
    try {
      WebViewCompat.addDocumentStartJavaScript(webView, "addEventListener('touchstart',e=>VicariaSelection.own(!!e.target.closest?.('.prose')),{capture:true,passive:true})", setOf("http://tauri.localhost", "https://tauri.localhost"))
    } catch (_: Throwable) { /* the system's menu stays beside the page's */ }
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
    // a button of the media card, the lock screen or a headset: the page obeys it, for whatever sounds
    MediaPlaybackService.onCommand = { cmd ->
      if (cmd.matches(MEDIA_COMMAND)) runOnUiThread { appWebView?.evaluateJavascript("window.__vicMediaAction && window.__vicMediaAction('$cmd')", null) }
    }
  }

  // Plays a YouTube video whose owner allows it only on YouTube, in Vicaria's own overlay (see WatchOverlay). The page
  // hears its time and its end, shows it in the media card like any other sound, and controls it through `command`.
  inner class WatchBridge {
    @JavascriptInterface
    fun open(videoId: String, startSec: Int): Boolean {
      if (!WatchOverlay.validId(videoId)) return false
      runOnUiThread { WatchOverlay(this@MainActivity, videoId, startSec.coerceAtLeast(0)) { js -> runOnUiThread { appWebView?.evaluateJavascript(js, null) } }.show() }
      return true
    }

    @JavascriptInterface
    fun command(cmd: String) {
      if (cmd.matches(WATCH_COMMAND)) runOnUiThread { WatchOverlay.active?.command(cmd) }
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

  // One menu for a selection. The text of a book has the page's own tools, and Android laid its Copy and Share over the very
  // words; everywhere else (an answer, a field that wants Paste) the system's menu is the only one and stays
  @Volatile private var ownTools = false
  private var wrapping = false

  inner class SelectionBridge {
    @JavascriptInterface
    fun own(on: Boolean) { ownTools = on }
  }

  override fun onWindowStartingActionMode(callback: ActionMode.Callback, type: Int): ActionMode? {
    if (type != ActionMode.TYPE_FLOATING || !ownTools || wrapping) return super.onWindowStartingActionMode(callback, type)
    wrapping = true
    try {
      return window.decorView.startActionMode(object : ActionMode.Callback {
        override fun onCreateActionMode(m: ActionMode, menu: Menu) = callback.onCreateActionMode(m, menu).also { menu.clear() }
        override fun onPrepareActionMode(m: ActionMode, menu: Menu) = callback.onPrepareActionMode(m, menu).also { menu.clear() }
        override fun onActionItemClicked(m: ActionMode, item: MenuItem) = callback.onActionItemClicked(m, item)
        override fun onDestroyActionMode(m: ActionMode) = callback.onDestroyActionMode(m)
      }, type)
    } finally { wrapping = false }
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
    fun urls(): String = Incoming.waiting(this@MainActivity, "urls").toString()

    @JavascriptInterface
    fun gotUrls(json: String) { Incoming.got(this@MainActivity, "urls", json) }

    @JavascriptInterface
    fun clips(): String = Incoming.waiting(this@MainActivity, "clips").toString()

    @JavascriptInterface
    fun gotClips(json: String) { Incoming.got(this@MainActivity, "clips", json) }

    // While links are being saved the page goes on working after the reader went back to the browser; then it rests
    @JavascriptInterface
    fun saving(on: Boolean) {
      saving = on
      if (!on) runOnUiThread { if (away && MediaPlaybackService.card == null) appWebView?.onPause() }
    }

    @JavascriptInterface
    fun popErrors(): String = JSONArray(Incoming.problems.toList().also { Incoming.problems.removeAll(it) }).toString()

    // What is to be shown: the link whose "Open" was tapped on the share card, "*" for a file; asked once
    @JavascriptInterface
    fun wanted(): String = Incoming.wanted.also { Incoming.wanted = "" }
  }

  override fun onResume() {
    super.onResume()
    away = false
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
    // Keep the WebView and timers running ONLY while something plays or a shared link is being saved.
    away = true
    stayAwake()
  }

  override fun onStop() {
    super.onStop()
    WatchOverlay.active?.keepAwake()
    stayAwake()
  }

  private fun stayAwake() {
    if (MediaPlaybackService.card == null && !saving && Incoming.waiting(this, "urls").length() == 0) return
    appWebView?.onResume()
    appWebView?.resumeTimers()
  }

  override fun onDestroy() {
    if (here === this) here = null
    MediaPlaybackService.onCommand = null
    MediaPlaybackService.stop()
    super.onDestroy()
  }

  // Android 13+ hides a media service's notification, and with it the lock-screen controls, until the reader allows
  // notifications. Asked once, the first time something plays, when the question makes sense.
  private fun askForPlaybackControls() {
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
    // the card was posted while notifications were off: posted again, its controls appear now
    MediaPlaybackService.card?.let { MediaPlaybackService.show(this, it) }
  }

  // What sounds, told by the page (src/core/media-card.ts)
  inner class MediaBridge {
    private fun line(s: String) = s.replace(Regex("\\p{Cntrl}+"), " ").trim().take(160)

    @JavascriptInterface
    fun show(title: String, author: String, playing: Boolean, busy: Boolean, atMs: Double, lenMs: Double, rate: Double) {
      if (playing) askForPlaybackControls()
      MediaPlaybackService.show(this@MainActivity, MediaPlaybackService.Card(line(title), line(author), playing, busy, atMs.toLong(), lenMs.toLong(), rate.toFloat()))
    }

    @JavascriptInterface
    fun art(jpeg: String) = MediaPlaybackService.art(jpeg)

    @JavascriptInterface
    fun stop() = MediaPlaybackService.stop()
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
    if (intent.action == OPEN_SOUND) MediaPlaybackService.onCommand?.invoke("open") // a tap on the media card
    stashIncomingIntent(intent)
  }

  // "Open with Vicaria": the file is copied first (Incoming.kt), then the page is told, and shows it. What is shared
  // comes through ShareActivity.
  private fun stashIncomingIntent(intent: Intent?) {
    val files = if (intent?.action == Intent.ACTION_VIEW) Incoming.files(intent) else return
    if (files.isEmpty()) return
    Thread { if (Incoming.keep(applicationContext, files, intent.type) > 0) Incoming.wanted = "*"; notifyIncomingReady() }.start()
  }
}
