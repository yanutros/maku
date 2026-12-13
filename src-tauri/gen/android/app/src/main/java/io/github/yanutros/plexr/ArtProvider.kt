package io.github.yanutros.plexr

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.SystemClock
import android.os.ParcelFileDescriptor
import java.io.File
import java.io.FileNotFoundException
import java.net.URL

/**
 * Pochettes pour Android Auto, qui n'accepte que des adresses locales : `content://…art/img?t=<thumb>`
 * télécharge l'image depuis le serveur (Plex, Jellyfin ou Emby ; une fois, gardée en cache) et la sert en fichier.
 * Non exporté : seule la voiture y a accès, par les droits accordés dans AutoItems.
 */
class ArtProvider : ContentProvider() {
  private val library: MusicLibrary by lazy { AutoLibrary.shared(context!!) }

  private val fetched = java.util.concurrent.atomic.AtomicInteger()

  override fun onCreate() = true

  override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
    val thumb = uri.getQueryParameter("t") ?: throw FileNotFoundException()
    val dir = File(context!!.cacheDir, "art").apply { mkdirs() }
    val file = File(dir, Integer.toHexString(thumb.hashCode()) + ".jpg")
    if (!file.exists()) {
      val tmp = File(dir, file.name + ".tmp")
      val started = SystemClock.elapsedRealtime()
      runCatching {
        URL(library.artUrl(thumb)).openStream().use { input -> tmp.outputStream().use { input.copyTo(it) } }
        tmp.renameTo(file)
      }.onFailure {
        DiagLog.log(AutoTrace.failed("pochette", it, SystemClock.elapsedRealtime() - started))
        tmp.delete()
        throw FileNotFoundException(thumb)
      }
      val ms = SystemClock.elapsedRealtime() - started
      // Une ligne par pochette lente ; les autres sont comptées, pour ne pas noyer le journal.
      if (ms >= AutoTrace.SLOW_ART_MS) DiagLog.log("Android Auto : pochette téléchargée en $ms ms")
      else if (fetched.incrementAndGet() % 20 == 1) DiagLog.log("Android Auto : pochettes téléchargées (${fetched.get()} depuis le démarrage, la dernière en $ms ms)")
    }
    return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
  }

  override fun getType(uri: Uri) = "image/jpeg"
  override fun query(uri: Uri, p: Array<String>?, s: String?, a: Array<String>?, o: String?): Cursor? = null
  override fun insert(uri: Uri, values: ContentValues?): Uri? = null
  override fun delete(uri: Uri, s: String?, a: Array<String>?) = 0
  override fun update(uri: Uri, v: ContentValues?, s: String?, a: Array<String>?) = 0
}
