package io.github.luisfpal.vicaria

import android.annotation.SuppressLint
import android.app.Dialog
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

// A video whose owner turned off embedding still plays as YouTube's own page. This overlay shows that page inside
// Vicaria, trimmed to the player: no YouTube app, no browser, no feed. It keeps playing with the screen off (the
// foreground media service holds the process, the page never learns it is hidden), closes itself when the video
// ends, and hands the reached second back to the reader so the transcript and the inline player pick up there.
// The reader's page shows it in the media card, whose buttons come back as `command`.
class WatchOverlay(
  private val activity: MainActivity,
  private val videoId: String,
  private val startSec: Int,
  private val tell: (js: String) -> Unit, // the reader's page: every second played, a pause, a new speed, the end
) {
  private var dialog: Dialog? = null
  private var web: WebView? = null
  private var lastSec: Int = startSec
  private var finished = false
  private var offlineView: TextView? = null
  private var failed = false
  private val retry = android.os.Handler(android.os.Looper.getMainLooper())

  companion object {
    @Volatile var active: WatchOverlay? = null
    private val ID = Regex("^[A-Za-z0-9_-]{11}$")
    fun validId(id: String) = ID.matches(id)

    // Runs before YouTube's own scripts: the page always believes it is visible (YouTube pauses a hidden page), the
    // player fills the screen, and the video reports its time and its end to Vicaria.
    private const val PAGE_SCRIPT = """
      (function(){
        try {
          Object.defineProperty(document, 'hidden', { get: function(){ return false; }, configurable: true });
          Object.defineProperty(document, 'visibilityState', { get: function(){ return 'visible'; }, configurable: true });
          document.addEventListener('visibilitychange', function(e){ e.stopImmediatePropagation(); }, true);
          window.addEventListener('pagehide', function(e){ e.stopImmediatePropagation(); }, true);
          window.addEventListener('blur', function(e){ e.stopImmediatePropagation(); }, true);
        } catch (e) {}
        var css = 'ytm-mobile-topbar-renderer,#header-bar,ytm-pivot-bar-renderer,.mobile-topbar-header{display:none!important}' +
          'html,body{background:#000!important;overflow:hidden!important}' +
          '#player-container-id,.player-container,#player{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-height:none!important;z-index:2147483646!important;background:#000!important;margin:0!important;padding:0!important;transform:none!important}' +
          '#player-container-id video,.player-container video{object-fit:contain!important}';
        function addCss(){ if (document.getElementById('vic-watch-css') || !document.documentElement) return; var s = document.createElement('style'); s.id = 'vic-watch-css'; s.textContent = css; document.documentElement.appendChild(s); }
        addCss(); document.addEventListener('DOMContentLoaded', addCss);
        var bound = null, userPaused = false, last = '', done = false, sec = 0, touched = 0, userMuted = false;
        // YouTube starts muted when it thinks nothing allowed sound (the "tap to unmute" box): the reader asked for this
        // video, so it plays with sound unless they mute it themselves
        document.addEventListener('touchstart', function(){ touched = Date.now(); }, true);
        var want = new URLSearchParams(location.search).get('v');
        // The end is YouTube's own player state 0, or this video's last second; YouTube plays the next video in the
        // same element (so 'ended' may never fire) and an ad plays in it too, so only an element as long as this
        // video counts, and a page that moved on to another video counts as the end as well.
        function finish(t){ if (done) return; done = true; try { VicariaWatch.ended(Math.floor(t || 0)); } catch (e) {} }
        function lengthOfThis(){ try { var r = window.ytInitialPlayerResponse; var n = r && r.videoDetails && r.videoDetails.videoId === want ? +r.videoDetails.lengthSeconds : 0; return n > 0 ? n : 0; } catch (e) { return 0; } }
        setInterval(function(){
          addCss();
          if (done) return;
          var pl = document.querySelector('#movie_player,.html5-video-player');
          var api = pl && typeof pl.getPlayerState === 'function' ? pl : null;
          var now = new URLSearchParams(location.search).get('v');
          try { if (api && api.getVideoData) now = api.getVideoData().video_id || now; } catch (e) {}
          if (want && now && now !== want) { finish(sec); return; }
          try { if (api && api.getPlayerState() === 0) { finish(api.getCurrentTime()); return; } } catch (e) {}
          var v = document.querySelector('video'); if (!v) return;
          var ad = !!pl && /ad-showing|ad-interrupting/.test(pl.className);
          if (v.muted && !userMuted) { try { if (api && api.unMute) { api.unMute(); api.setVolume(100); } } catch (e) {} v.muted = false; }
          var len = lengthOfThis();
          var isThis = !ad && isFinite(v.duration) && v.duration > 1 && (!len || Math.abs(v.duration - len) < 2.5);
          if (!isThis) return;
          if (len && v.currentTime >= v.duration - 0.9) { finish(v.duration); return; }
          if (v !== bound) {
            bound = v; userPaused = false;
            v.addEventListener('ended', function(){ if (!len || Math.abs(v.duration - len) < 2.5) finish(v.currentTime); });
            v.addEventListener('pause', function(){ if (!v.ended && document.hasFocus()) userPaused = true; });
            v.addEventListener('play', function(){ userPaused = false; });
            v.addEventListener('volumechange', function(){ if (Date.now() - touched < 1500) userMuted = v.muted; });
          }
          if (v.paused && !v.ended && !userPaused && v.readyState >= 2) { var p = v.play(); if (p && p.catch) p.catch(function(){}); }
          sec = Math.floor(v.currentTime || 0);
          var said = [sec, v.paused, v.playbackRate].join();
          if (said !== last) { last = said; try { VicariaWatch.time(sec, !v.paused, Math.round(v.duration), v.playbackRate); } catch (e) {} }
        }, 500);
        window.__vicWatchCmd = function(c){
          var v = document.querySelector('video'); if (!v) return;
          if (c === 'pause') { userPaused = true; v.pause(); }
          else if (c === 'play') { userPaused = false; v.play(); }
          else if (c.indexOf('seek:') === 0) v.currentTime = c.slice(5) / 1000;
          else if (c.indexOf('rate:') === 0) v.playbackRate = +c.slice(5);
        };
      })();
    """
  }

  inner class Bridge {
    @JavascriptInterface
    fun time(sec: Int, playing: Boolean, len: Int, rate: Double) = activity.runOnUiThread {
      if (sec >= 0 && !finished) {
        lastSec = sec
        // the screen stays on for a picture that moves
        if (playing) dialog?.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else dialog?.window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        tell("window.__vicWatchTime && window.__vicWatchTime($sec, $playing, $len, $rate)")
      }
    }

    @JavascriptInterface
    fun ended(sec: Int) = activity.runOnUiThread {
      if (sec >= 0) lastSec = sec
      close(true)
    }
  }

  // already checked against MainActivity.WATCH_COMMAND, so it is safe inside the script
  fun command(cmd: String) {
    if (cmd == "stop") close(false) else web?.evaluateJavascript("window.__vicWatchCmd && window.__vicWatchCmd('$cmd')", null)
  }

  fun keepAwake() { web?.onResume(); web?.resumeTimers() }

  @SuppressLint("SetJavaScriptEnabled")
  fun show() {
    if (active?.videoId == videoId) return // tapped twice
    active?.close(false)
    active = this
    // Chromium pauses a <video> whose window is hidden (screen off, app in the background): this one never hides.
    val wv = object : WebView(activity) {
      override fun onWindowVisibilityChanged(visibility: Int) { super.onWindowVisibilityChanged(View.VISIBLE) }
    }
    web = wv
    wv.setBackgroundColor(Color.BLACK)
    wv.settings.javaScriptEnabled = true
    wv.settings.domStorageEnabled = true
    wv.settings.mediaPlaybackRequiresUserGesture = false
    wv.addJavascriptInterface(Bridge(), "VicariaWatch")
    if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
      try { WebViewCompat.addDocumentStartJavaScript(wv, PAGE_SCRIPT, setOf("https://m.youtube.com", "https://www.youtube.com")) } catch (_: Exception) {}
    }
    wv.webViewClient = object : WebViewClient() {
      // Only YouTube's own pages (and Google's consent and sign-in steps) load here; any other link goes to the browser.
      override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
        val u = request?.url ?: return true
        val host = u.host ?: return true
        val ok = u.scheme == "https" && (host == "m.youtube.com" || host == "www.youtube.com" || host == "youtube.com" ||
          host.endsWith(".google.com") || host == "google.com" || host.endsWith(".youtube.com"))
        if (ok) return false
        if (u.scheme == "https" || u.scheme == "http") {
          try { activity.startActivity(Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE)) } catch (_: Exception) {}
        }
        return true
      }
      // no network: a black screen read as "still loading"; say so, and try again every 4 s until it loads
      override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
        if (request?.isForMainFrame != true) return
        failed = true
        view?.visibility = View.INVISIBLE
        offlineView?.visibility = View.VISIBLE
        waitForNetwork()
      }
      override fun onPageFinished(view: WebView?, url: String?) {
        if (failed) return
        offlineView?.visibility = View.GONE
        view?.visibility = View.VISIBLE
        // a WebView without document-start scripts still gets the trimming, a moment later
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) view?.evaluateJavascript(PAGE_SCRIPT, null)
      }
    }

    val root = FrameLayout(activity)
    root.setBackgroundColor(Color.BLACK)
    root.addView(wv, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    val density = activity.resources.displayMetrics.density
    offlineView = TextView(activity).apply {
      text = if (java.util.Locale.getDefault().language == "es") "Sin conexi\u00f3n" else "No connection"
      textSize = 17f
      setTextColor(Color.argb(200, 255, 255, 255))
      gravity = Gravity.CENTER
      visibility = View.GONE
    }
    root.addView(offlineView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    val closeBtn = TextView(activity).apply {
      text = "\u2715"
      textSize = 22f
      setTextColor(Color.WHITE)
      gravity = Gravity.CENTER
      contentDescription = activity.getString(android.R.string.cancel)
      setBackgroundColor(Color.argb(140, 0, 0, 0))
      setOnClickListener { close(false) }
    }
    val size = (48 * density).toInt()
    root.addView(closeBtn, FrameLayout.LayoutParams(size, size, Gravity.TOP or Gravity.END).apply {
      val m = (12 * density).toInt(); setMargins(m, m, m, m)
    })
    // from Android 15 on a window lies under the phone's own bars, and they cut the last line of the captions
    ViewCompat.setOnApplyWindowInsetsListener(root) { v, all ->
      val b = all.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      v.setPadding(b.left, b.top, b.right, b.bottom)
      WindowInsetsCompat.CONSUMED
    }

    val d = Dialog(activity, android.R.style.Theme_Black_NoTitleBar)
    d.setContentView(root)
    d.window?.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
    d.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    d.setOnCancelListener { close(false) }
    dialog = d
    d.show()
    val start = if (startSec > 0) "&t=${startSec}s" else ""
    wv.loadUrl("https://m.youtube.com/watch?v=$videoId$start")
  }

  // try again every 4 s until the page loads (no network permission needed to notice the network is back)
  private fun waitForNetwork() {
    retry.removeCallbacksAndMessages(null)
    retry.postDelayed({ val w = web; if (w != null && failed) { failed = false; w.reload() } }, 4000)
  }

  fun close(ended: Boolean) {
    if (finished) return
    finished = true
    retry.removeCallbacksAndMessages(null)
    if (active === this) active = null
    val w = web; web = null
    try { w?.evaluateJavascript("try{document.querySelector('video')&&document.querySelector('video').pause()}catch(e){}", null) } catch (_: Exception) {}
    try { dialog?.dismiss() } catch (_: Exception) {}
    dialog = null
    try { w?.stopLoading(); w?.loadUrl("about:blank"); w?.destroy() } catch (_: Exception) {}
    tell("window.__vicWatchDone && window.__vicWatchDone($lastSec, $ended, '$videoId')")
  }
}
