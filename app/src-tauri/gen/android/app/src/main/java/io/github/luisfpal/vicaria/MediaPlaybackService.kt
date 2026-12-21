package io.github.luisfpal.vicaria

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat

// Foreground media playback service so audiobook narration continues smoothly when the Android
// screen locks or the user switches apps, with lock-screen play/pause/rewind/forward controls.
class MediaPlaybackService : Service() {
  private var wakeLock: PowerManager.WakeLock? = null

  companion object {
    const val CHANNEL_ID = "vicaria_audiobook"
    const val NOTIFICATION_ID = 4107
    const val ACTION_UPDATE = "io.github.luisfpal.vicaria.MEDIA_UPDATE"
    const val ACTION_CMD = "io.github.luisfpal.vicaria.MEDIA_CMD"
    const val EXTRA_TITLE = "title"
    const val EXTRA_CHAPTER = "chapter"
    const val EXTRA_PLAYING = "playing"
    const val EXTRA_CMD = "cmd"

    @Volatile var isPlaying: Boolean = false
    // true while the playback notification exists, playing or paused: the web view keeps running so a Play from the
    // lock screen or a headset can start the sound again with the screen off
    @Volatile var active: Boolean = false
    // the last notification shown, so it can be posted again once the reader allows notifications
    @Volatile var lastTitle: String = "Vicaria"
    @Volatile var lastChapter: String = ""
    @Volatile var onCommand: ((String) -> Unit)? = null
  }

  override fun onBind(intent: Intent?): IBinder? = null

  // Headset and Bluetooth buttons (play/pause, next, previous) reach an app only through a media session.
  private var session: MediaSession? = null
  private fun session(): MediaSession = session ?: MediaSession(this, "vicaria").also { ms ->
    ms.setCallback(object : MediaSession.Callback() {
      override fun onPlay() { onCommand?.invoke("play") }
      override fun onPause() { onCommand?.invoke("pause") }
      override fun onFastForward() { onCommand?.invoke("fwd") }
      override fun onSkipToNext() { onCommand?.invoke("fwd") }
      override fun onRewind() { onCommand?.invoke("back") }
      override fun onSkipToPrevious() { onCommand?.invoke("back") }
      override fun onStop() { stopPlayback() }
    })
    ms.isActive = true
    session = ms
  }

  private fun stopPlayback() {
    isPlaying = false
    active = false
    releaseWakeLock()
    onCommand?.invoke("stop")
    session?.let { it.isActive = false; it.release() }
    session = null
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  override fun onCreate() {
    super.onCreate()
    ensureChannel()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent == null) return START_NOT_STICKY
    when (intent.action) {
      ACTION_CMD -> {
        val cmd = intent.getStringExtra(EXTRA_CMD) ?: return START_NOT_STICKY
        if (cmd == "stop") {
          stopPlayback()
          return START_NOT_STICKY
        }
        onCommand?.invoke(cmd)
        return START_STICKY
      }
      ACTION_UPDATE -> {
        val title = intent.getStringExtra(EXTRA_TITLE)?.ifBlank { "Vicaria" } ?: "Vicaria"
        val chapter = intent.getStringExtra(EXTRA_CHAPTER) ?: ""
        val playing = intent.getBooleanExtra(EXTRA_PLAYING, false)
        isPlaying = playing
        active = true
        lastTitle = title; lastChapter = chapter
        val ms = session()
        ms.setMetadata(MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, title).putString(MediaMetadata.METADATA_KEY_ARTIST, chapter).build())
        ms.setPlaybackState(PlaybackState.Builder()
          .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
            PlaybackState.ACTION_FAST_FORWARD or PlaybackState.ACTION_REWIND or PlaybackState.ACTION_SKIP_TO_NEXT or
            PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_STOP)
          .setState(if (playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 1f)
          .build())
        if (playing) acquireWakeLock() else releaseWakeLock()
        val notif = buildNotification(title, chapter, playing)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          startForeground(NOTIFICATION_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
          startForeground(NOTIFICATION_ID, notif)
        }
        return START_STICKY
      }
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    isPlaying = false
    active = false
    session?.release()
    session = null
    releaseWakeLock()
    super.onDestroy()
  }

  private fun acquireWakeLock() {
    if (wakeLock?.isHeld == true) return
    val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "vicaria:audiobook").apply {
      setReferenceCounted(false)
      acquire(4 * 60 * 60 * 1000L) // safety cap: 4 hours
    }
  }

  private fun releaseWakeLock() {
    try {
      if (wakeLock?.isHeld == true) wakeLock?.release()
    } catch (_: Exception) {
    }
    wakeLock = null
  }

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val mgr = getSystemService(NotificationManager::class.java)
      if (mgr.getNotificationChannel(CHANNEL_ID) == null) {
        val ch = NotificationChannel(CHANNEL_ID, "Audiobook playback", NotificationManager.IMPORTANCE_LOW).apply {
          description = "Controls for reading books aloud while the screen is locked"
          setShowBadge(false)
        }
        mgr.createNotificationChannel(ch)
      }
    }
  }

  private fun cmdPending(cmd: String, reqCode: Int): PendingIntent {
    val i = Intent(this, MediaPlaybackService::class.java).apply {
      action = ACTION_CMD
      putExtra(EXTRA_CMD, cmd)
    }
    return PendingIntent.getService(
      this,
      reqCode,
      i,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }

  private fun buildNotification(title: String, chapter: String, playing: Boolean): Notification {
    val openIntent = Intent(this, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val openPending = PendingIntent.getActivity(
      this,
      1,
      openIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(R.drawable.ic_stat_vicaria)
      .setContentTitle(title)
      .setContentText(if (chapter.isNotBlank() && chapter.trim() != title.trim()) chapter else if (playing) "Reading aloud" else "Paused")
      .setContentIntent(openPending)
      .setOngoing(playing)
      .setOnlyAlertOnce(true)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .addAction(android.R.drawable.ic_media_rew, "-10s", cmdPending("back", 10))
      .addAction(
        if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play,
        if (playing) "Pause" else "Play",
        cmdPending(if (playing) "pause" else "play", 11),
      )
      .addAction(android.R.drawable.ic_media_ff, "+15s", cmdPending("fwd", 12))
      .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", cmdPending("stop", 13))
      .build()
  }
}
