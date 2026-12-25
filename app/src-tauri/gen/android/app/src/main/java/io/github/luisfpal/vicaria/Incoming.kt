package io.github.luisfpal.vicaria

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import org.json.JSONArray
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList

// What other apps hand to Vicaria: links, phrases and files. On disk from the moment they arrive until the page says it
// has written them down, because the app may be closed, or its memory taken back, a second after the share.
object Incoming {
  val problems = CopyOnWriteArrayList<String>() // said by the page when somebody is there to read them
  @Volatile var wanted = ""

  private fun store(c: Context) = c.applicationContext.getSharedPreferences("shared", Context.MODE_PRIVATE)
  @Synchronized fun waiting(c: Context, kind: String) = JSONArray(store(c).getString(kind, "[]"))
  @Synchronized fun put(c: Context, kind: String, text: String) {
    store(c).edit().putString(kind, waiting(c, kind).put(text).toString()).commit()
  }
  // what the page took is the start of the list; anything after it arrived meanwhile
  @Synchronized fun got(c: Context, kind: String, json: String) {
    val all = waiting(c, kind)
    val rest = JSONArray()
    for (i in JSONArray(json).length() until all.length()) rest.put(all.get(i))
    store(c).edit().putString(kind, rest.toString()).commit()
  }

  fun text(c: Context, intent: Intent): String? = (intent.getStringExtra(Intent.EXTRA_TEXT)
    ?: intent.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(c)?.toString())?.takeIf { it.isNotBlank() }

  // Browsers and YouTube send a preview picture beside the address: the address is what was meant, unless the file is a book
  fun link(c: Context, intent: Intent): String? {
    if (intent.action != Intent.ACTION_SEND || files(intent).any { isBook(c, it, intent.type) }) return null
    return text(c, intent)?.let { Regex("https?://[^\\s<>\"']+").find(it)?.value }
  }

  fun isBook(c: Context, uri: Uri, type: String?): Boolean {
    val mime = c.contentResolver.getType(uri) ?: type ?: ""
    val name = runCatching { nameOf(c, uri) }.getOrNull() ?: ""
    return listOf("epub", "pdf").any { mime.contains(it, true) || name.endsWith(".$it", true) }
  }

  fun files(intent: Intent): List<Uri> {
    if (intent.action == Intent.ACTION_VIEW) return listOfNotNull(intent.data)
    @Suppress("DEPRECATION")
    val sent: List<Uri>? = when {
      intent.action == Intent.ACTION_SEND && Build.VERSION.SDK_INT >= 33 -> intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)?.let { listOf(it) }
      intent.action == Intent.ACTION_SEND -> intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)?.let { listOf(it) }
      Build.VERSION.SDK_INT >= 33 -> intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
      else -> intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
    }
    return sent ?: intent.clipData?.let { cd -> (0 until cd.itemCount).mapNotNull { cd.getItemAt(it).uri } } ?: emptyList()
  }

  // Copies files into filesDir/incoming/, from where the page imports them, and answers how many were kept.
  // Enforces a 150 MB hard cap and verifies EPUB (PK\x03\x04) or PDF (%PDF-) magic bytes before keeping each file.
  fun keep(c: Context, uris: List<Uri>, type: String?): Int {
    var kept = 0
    for ((idx, uri) in uris.withIndex()) {
      var dst: File? = null
      try {
        val name = nameOf(c, uri) ?: "shared_$idx"
        val mime = c.contentResolver.getType(uri) ?: type ?: ""
        val safeBase = name.replace(Regex("[^A-Za-z0-9._ -]"), "_").take(110)
        val dir = File(c.filesDir, "incoming")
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
        c.contentResolver.openInputStream(uri)?.use { input ->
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
          kept++
        } else {
          tmp.delete()
          problems.add(c.getString(R.string.share_unsupported, name))
        }
      } catch (e: Exception) {
        dst?.delete()
        android.util.Log.w("Vicaria", "shared file", e)
        problems.add(c.getString(R.string.share_unreadable))
      }
    }
    return kept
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

  fun nameOf(c: Context, uri: Uri): String? {
    c.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { row ->
      if (row.moveToFirst()) {
        val idx = row.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        if (idx >= 0) return row.getString(idx)
      }
    }
    return uri.lastPathSegment?.substringAfterLast('/')
  }
}
