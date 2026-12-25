package io.github.luisfpal.vicaria

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.drawable.AdaptiveIconDrawable
import android.graphics.drawable.Icon
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Base64
import android.view.KeyEvent
import androidx.core.content.ContextCompat

// The media card (quick settings, lock screen, watch, car) and the foreground service behind it: from the first sound
// until it is stopped, Android lets the web view run with the screen off. What the card says comes from the page
// (src/core/media-card.ts) through `show` and `art`; every button goes back to the page through `onCommand`.
class MediaPlaybackService : Service() {
  class Card(val title: String, val author: String, val playing: Boolean, val busy: Boolean, val atMs: Long, val lenMs: Long, val rate: Float) {
    val toldAt = SystemClock.elapsedRealtime() // Android counts on from here by itself
  }

  companion object {
    private const val CHANNEL = "vicaria_audiobook"
    private const val NOTE = 4107
    private const val COMMAND = "command"
    private const val MAX_ART = 1_500_000
    private const val REST_MS = 60 * 60_000L // paused this long, the card goes; the page keeps the place
    private const val AWAKE_MS = 30 * 60_000L // the page speaks at least every ten minutes while it plays
    private val main = Handler(Looper.getMainLooper())

    // there is a card, playing or paused: the activity keeps the web view awake, so Play on the lock screen or on a
    // headset works with the screen off
    @Volatile var card: Card? = null
      private set
    @Volatile var onCommand: ((String) -> Unit)? = null
    @Volatile private var cover: Bitmap? = null
    private var self: MediaPlaybackService? = null // main thread

    fun show(context: Context, next: Card) {
      card = next
      main.post {
        val s = self
        if (s != null) s.publish()
        else try { ContextCompat.startForegroundService(context, Intent(context, MediaPlaybackService::class.java)) } catch (_: Exception) { /* refused in the background: it sounds without a card */ }
      }
    }

    // the cover of what sounds, made by the page as a small JPEG; empty while it has none
    fun art(dataUrl: String) {
      cover = try {
        if (dataUrl.isEmpty() || dataUrl.length > MAX_ART) null
        else Base64.decode(dataUrl.substringAfter(','), Base64.DEFAULT).let { BitmapFactory.decodeByteArray(it, 0, it.size) }
      } catch (_: IllegalArgumentException) { null } catch (_: OutOfMemoryError) { null }
      main.post { if (card != null) self?.publish() }
    }

    fun stop() {
      card = null
      cover = null
      // not at once: what sounds next comes a moment later, and Android starts no new service behind a locked screen
      main.postDelayed({ if (card == null) self?.leave() }, 800)
    }

    private fun send(cmd: String) { onCommand?.invoke(cmd) }
  }

  private lateinit var session: MediaSession
  private lateinit var awake: PowerManager.WakeLock
  private lateinit var logo: Bitmap
  private var told: List<Any?>? = null
  private val rest = Runnable { stop() }

  // headphones pulled out or switched off: the sound stops instead of going on through the loudspeaker
  private val unplugged = object : BroadcastReceiver() {
    override fun onReceive(c: Context?, i: Intent?) { if (card?.playing == true) send("pause") }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    getSystemService(NotificationManager::class.java).createNotificationChannel(
      NotificationChannel(CHANNEL, getString(R.string.media_channel), NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) },
    )
    awake = (getSystemService(Context.POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "vicaria:audio").apply { setReferenceCounted(false) }
    logo = drawLogo()
    session = MediaSession(this, "vicaria").apply {
      setCallback(Buttons(), main)
      setSessionActivity(open())
      isActive = true
    }
    ContextCompat.registerReceiver(this, unplugged, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), ContextCompat.RECEIVER_NOT_EXPORTED)
    self = this
  }

  // Started by `show`, or by a button of the notification. Android closes an app whose foreground service does not
  // show its notification, so it is always shown first, also when the sound has stopped in the meantime.
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    publish()
    intent?.getStringExtra(COMMAND)?.let { send(it) }
    if (card == null) leave()
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    self = null
    main.removeCallbacks(rest)
    unregisterReceiver(unplugged)
    session.release()
    if (awake.isHeld) awake.release()
    super.onDestroy()
  }

  private fun leave() {
    if (awake.isHeld) awake.release()
    session.isActive = false
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
    self = null // Android takes this one away a little later: a sound that starts before then needs a new one
  }

  private inner class Buttons : MediaSession.Callback() {
    private var tapped = false
    private val single = Runnable { tapped = false; send("toggle") }

    override fun onPlay() = send("play")
    override fun onPause() = send("pause")
    override fun onStop() = send("stop")
    override fun onSeekTo(pos: Long) = send("seek:${pos.coerceAtLeast(0)}")
    override fun onCustomAction(action: String, extras: Bundle?) = send(action)

    // a headset's next and previous are the same fifteen seconds as on screen, and two quick taps on its one button
    // are "forward"
    override fun onMediaButtonEvent(intent: Intent): Boolean {
      @Suppress("DEPRECATION")
      val key = intent.getParcelableExtra<KeyEvent>(Intent.EXTRA_KEY_EVENT) ?: return super.onMediaButtonEvent(intent)
      val pressed = key.action == KeyEvent.ACTION_DOWN && key.repeatCount == 0
      when (key.keyCode) {
        KeyEvent.KEYCODE_MEDIA_NEXT, KeyEvent.KEYCODE_MEDIA_FAST_FORWARD, KeyEvent.KEYCODE_MEDIA_SKIP_FORWARD, KeyEvent.KEYCODE_MEDIA_STEP_FORWARD -> if (pressed) send("fwd")
        KeyEvent.KEYCODE_MEDIA_PREVIOUS, KeyEvent.KEYCODE_MEDIA_REWIND, KeyEvent.KEYCODE_MEDIA_SKIP_BACKWARD, KeyEvent.KEYCODE_MEDIA_STEP_BACKWARD -> if (pressed) send("back")
        KeyEvent.KEYCODE_HEADSETHOOK, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> if (pressed) {
          main.removeCallbacks(single)
          if (tapped) { tapped = false; send("fwd") } else { tapped = true; main.postDelayed(single, 300) }
        }
        else -> return super.onMediaButtonEvent(intent)
      }
      return true
    }
  }

  private fun publish() {
    val c = card ?: Card("Vicaria", "", false, false, 0, 0, 1f)
    val art = cover ?: logo
    if (c.playing) awake.acquire(AWAKE_MS) else if (awake.isHeld) awake.release()
    main.removeCallbacks(rest)
    if (!c.playing) main.postDelayed(rest, REST_MS)
    val about = listOf(c.title, c.author, c.lenMs, art)
    if (about != told) {
      told = about
      session.setMetadata(
        MediaMetadata.Builder()
          .putString(MediaMetadata.METADATA_KEY_TITLE, c.title)
          .putString(MediaMetadata.METADATA_KEY_ARTIST, c.author)
          .putLong(MediaMetadata.METADATA_KEY_DURATION, if (c.lenMs > 0) c.lenMs else -1)
          .putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art)
          .build(),
      )
    }
    val state = if (!c.playing) PlaybackState.STATE_PAUSED else if (c.busy) PlaybackState.STATE_BUFFERING else PlaybackState.STATE_PLAYING
    session.setPlaybackState(
      PlaybackState.Builder()
        .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_STOP or (if (c.lenMs > 0) PlaybackState.ACTION_SEEK_TO else 0))
        .setState(state, c.atMs, if (c.playing && !c.busy) c.rate else 0f, c.toldAt)
        // Android 13 and later draws the card from here: with no "previous" and "next" declared, the first two take
        // their places, with their own icons
        .addCustomAction(PlaybackState.CustomAction.Builder("back", getString(R.string.media_back), R.drawable.ic_media_back_15).build())
        .addCustomAction(PlaybackState.CustomAction.Builder("fwd", getString(R.string.media_forward), R.drawable.ic_media_forward_15).build())
        .build(),
    )
    val note = notification(c, art)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) startForeground(NOTE, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK) else startForeground(NOTE, note)
  }

  private fun notification(c: Card, art: Bitmap): Notification {
    val b = Notification.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.ic_stat_vicaria)
      .setLargeIcon(art)
      .setContentTitle(c.title)
      .setContentText(c.author)
      .setContentIntent(open())
      .setDeleteIntent(button("stop", 13)) // swiped away while paused
      .setOngoing(c.playing)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setCategory(Notification.CATEGORY_TRANSPORT)
      .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1, 2))
      // up to Android 12 the card is drawn from these
      .addAction(action(R.drawable.ic_media_back_15, R.string.media_back, "back", 10))
      .addAction(if (c.playing) action(R.drawable.ic_media_pause, R.string.media_pause, "pause", 11) else action(R.drawable.ic_media_play, R.string.media_play, "play", 11))
      .addAction(action(R.drawable.ic_media_forward_15, R.string.media_forward, "fwd", 12))
    if (!c.playing) b.addAction(action(R.drawable.ic_media_stop, R.string.media_stop, "stop", 13))
    return b.build()
  }

  private fun action(icon: Int, label: Int, cmd: String, code: Int) = Notification.Action.Builder(Icon.createWithResource(this, icon), getString(label), button(cmd, code)).build()

  private fun button(cmd: String, code: Int): PendingIntent = PendingIntent.getService(
    this, code, Intent(this, MediaPlaybackService::class.java).setAction(cmd).putExtra(COMMAND, cmd), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )

  // a tap on the card opens what sounds (MainActivity passes it on to the page)
  private fun open(): PendingIntent = PendingIntent.getActivity(
    this, 1, Intent(this, MainActivity::class.java).setAction(MainActivity.OPEN_SOUND).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
  )

  // The app's icon as a full square: an adaptive icon keeps a sixth of its size on each side for the launcher's mask
  private fun drawLogo(): Bitmap {
    val size = 320
    val out = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(out)
    val icon = ContextCompat.getDrawable(this, R.mipmap.ic_launcher) ?: return out
    if (icon is AdaptiveIconDrawable) {
      val edge = size / 4
      for (layer in listOf(icon.background, icon.foreground)) { layer?.setBounds(-edge, -edge, size + edge, size + edge); layer?.draw(canvas) }
    } else { icon.setBounds(0, 0, size, size); icon.draw(canvas) }
    return out
  }
}
