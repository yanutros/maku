package io.github.yanutros.plexr

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.support.v4.media.MediaBrowserCompat.MediaItem
import android.support.v4.media.MediaDescriptionCompat
import org.json.JSONObject
import java.io.File

/**
 * Bibliothèque musicale vue depuis Android Auto, sans la page : Maku peut être fermé quand la voiture s'y connecte.
 * Le compte et le serveur viennent du `config.json` écrit par la partie Rust (même dossier que `app_config_dir`) ;
 * le reste est lu directement auprès du serveur : Plex (PlexLibrary), Jellyfin ou Emby (JellyfinLibrary).
 */
interface MusicLibrary {
  fun children(id: String): List<MediaItem>

  /** File d'attente pour un élément choisi dans la voiture, et le morceau par lequel commencer. */
  fun queue(id: String): Pair<List<MusicTrack>, Int>

  /** Recherche vocale (« Joue … sur Maku »). */
  fun search(query: String): Pair<List<MusicTrack>, Int>

  fun streamUrl(t: MusicTrack): String

  /** Image réduite par le serveur (pour la notification et les pochettes de la voiture). */
  fun artUrl(thumb: String, size: Int = 400): String

  /** Progression envoyée au serveur (historique, « vu », statistiques), comme le fait la page. */
  fun timeline(t: MusicTrack, state: String, positionMs: Long)

  /** Après une erreur réseau, la prochaine requête cherche à nouveau la bonne adresse. */
  fun forgetServer()
}

/** `reason` : `config` (réglages illisibles, téléphone jamais déverrouillé depuis l'allumage), `server`, `token`. */
class NotSignedIn(val reason: String) : Exception(reason)

/** Réglages de Maku écrits par la partie Rust. */
internal fun readConfig(context: Context): JSONObject {
  val file = File(context.applicationInfo.dataDir, "config.json")
  return runCatching { JSONObject(file.readText()) }.getOrNull() ?: throw NotSignedIn("config")
}

/**
 * La bibliothèque du serveur choisi dans Maku : Plex, ou Jellyfin et Emby. Relue à chaque ouverture de la racine et
 * après une erreur, pour suivre un changement de serveur fait sur le téléphone.
 */
class AutoLibrary(private val context: Context) : MusicLibrary {
  private val lists = ListCache<List<MediaItem>>()
  private var kind: String? = null
  private var current: MusicLibrary? = null

  @Synchronized
  private fun library(): MusicLibrary {
    val saved = readConfig(context).optJSONObject("server") ?: throw NotSignedIn("server")
    val next = if (saved.optString("kind") in listOf("jellyfin", "emby")) "jellyfin" else "plex"
    current?.takeIf { kind == next }?.let { return it }
    kind = next
    return (if (next == "jellyfin") JellyfinLibrary(context) else PlexLibrary(context)).also { current = it }
  }

  /** Cette liste est-elle encore en mémoire ? (Le journal ne note pas celles qui en viennent.) */
  fun cached(id: String) = lists.get(id, SystemClock.elapsedRealtime()) != null

  override fun children(id: String): List<MediaItem> {
    if (id == "root") forgetIfSwitched()
    lists.get(id, SystemClock.elapsedRealtime())?.let { return it }
    // Une liste vide n'est pas gardée : elle peut venir d'un serveur encore en train de démarrer.
    return library().children(id).also { if (it.isNotEmpty()) lists.put(id, SystemClock.elapsedRealtime(), it) }
  }

  companion object {
    @Volatile private var instance: AutoLibrary? = null

    /** La même bibliothèque pour les listes et pour les pochettes : le serveur n'est cherché qu'une fois. */
    fun shared(context: Context): AutoLibrary =
      instance ?: synchronized(this) { instance ?: AutoLibrary(context.applicationContext).also { instance = it } }
  }

  /** Autre serveur choisi depuis la dernière visite : l'ancienne bibliothèque est oubliée. */
  @Synchronized
  private fun forgetIfSwitched() {
    val saved = runCatching { readConfig(context).optJSONObject("server") }.getOrNull()
    val key = saved?.let { it.optString("kind") + "|" + it.optString("uri") + "|" + it.optString("machine_id") + "|" + it.optString("user_id") }
    if (key != lastKey) {
      lastKey = key
      current = null
      lists.clear()
    }
  }

  private var lastKey: String? = null

  /** Serveur et compte en cours, sans son adresse : ce à quoi tient la dernière file de lecture (AutoResume). */
  fun serverKey(): String? = runCatching { readConfig(context).optJSONObject("server") }.getOrNull()?.let {
    it.optString("kind") + "|" + it.optString("machine_id").ifEmpty { it.optString("uri") } + "|" + it.optString("user_id")
  }

  override fun queue(id: String) = library().queue(id)
  override fun search(query: String) = library().search(query)
  override fun streamUrl(t: MusicTrack) = library().streamUrl(t)
  override fun artUrl(thumb: String, size: Int) = library().artUrl(thumb, size)
  override fun timeline(t: MusicTrack, state: String, positionMs: Long) {
    runCatching { library().timeline(t, state, positionMs) }
  }

  @Synchronized
  override fun forgetServer() {
    current?.forgetServer()
    current = null
    lists.clear()
  }
}

/** Ce que la voiture affiche : dossiers, onglets, morceaux, avec leurs pochettes servies par ArtProvider. */
class AutoItems(private val context: Context) {
  /** Android Auto n'affiche que des images locales : elles passent par ArtProvider, réservé à la voiture. */
  private fun artUri(thumb: String?): Uri? {
    if (thumb.isNullOrEmpty()) return null
    val uri = Uri.parse("content://${context.packageName}.art/img").buildUpon().appendQueryParameter("t", thumb).build()
    for (pkg in ART_READERS) runCatching { context.grantUriPermission(pkg, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
    return uri
  }

  /** `icon` : pictogramme d'un onglet (Android Auto l'affiche à la place du titre). */
  fun folder(id: String, title: String, thumb: String?, grid: Boolean = false, icon: Int = 0): MediaItem {
    val description = describe(id, title, null, thumb, if (grid) 2 else 1)
    if (icon == 0) return MediaItem(description, MediaItem.FLAG_BROWSABLE)
    val uri = Uri.parse("android.resource://${context.packageName}/$icon")
    return MediaItem(
      MediaDescriptionCompat.Builder().setMediaId(id).setTitle(title).setIconUri(uri).setExtras(description.extras).build(),
      MediaItem.FLAG_BROWSABLE,
    )
  }

  fun playable(id: String, title: String, subtitle: String?, thumb: String?) =
    MediaItem(describe(id, title, subtitle, thumb), MediaItem.FLAG_PLAYABLE)

  /** Dossier qui se lit aussi d'un coup (album, playlist). */
  fun both(id: String, title: String, subtitle: String?, thumb: String?, group: String? = null) =
    MediaItem(describe(id, title, subtitle, thumb, group = group), MediaItem.FLAG_BROWSABLE or MediaItem.FLAG_PLAYABLE)

  /** Un élément décrit sans Android (JellyfinMusic). */
  fun from(node: AutoNode): MediaItem {
    val icon = when (node.icon) {
      "home" -> R.drawable.ic_auto_home
      "artists" -> R.drawable.ic_auto_artists
      "albums" -> R.drawable.ic_auto_albums
      "playlists" -> R.drawable.ic_auto_playlists
      else -> 0
    }
    return when {
      node.browsable && node.playable -> both(node.id, node.title, node.subtitle, node.thumb, node.group)
      node.browsable -> folder(node.id, node.title, node.thumb, node.grid, icon)
      else -> playable(node.id, node.title, node.subtitle, node.thumb)
    }
  }

  /** `childStyle` : 1 = liste, 2 = grille, pour les éléments contenus dans ce dossier. */
  private fun describe(id: String, title: String, subtitle: String?, thumb: String?, childStyle: Int = 0, group: String? = null): MediaDescriptionCompat {
    val builder = MediaDescriptionCompat.Builder().setMediaId(id).setTitle(title).setSubtitle(subtitle).setIconUri(artUri(thumb))
    if (childStyle != 0 || group != null) {
      builder.setExtras(
        Bundle().apply {
          if (childStyle != 0) {
            putInt("android.media.browse.CONTENT_STYLE_BROWSABLE_HINT", childStyle)
            putInt("android.media.browse.CONTENT_STYLE_PLAYABLE_HINT", childStyle)
          }
          // La voiture range sous un même titre les éléments voisins qui le portent.
          if (group != null) putString("android.media.browse.CONTENT_STYLE_GROUP_TITLE_HINT", group)
        },
      )
    }
    return builder.build()
  }

  companion object {
    /** Android Auto (et son simulateur de bureau) lit les pochettes. */
    val ART_READERS = listOf("com.google.android.projection.gearhead", "com.google.android.autosimulator")
  }
}

/** Musique d'un serveur Jellyfin ou Emby pour la voiture : JellyfinMusic, traduit en éléments d'Android Auto. */
class JellyfinLibrary(private val context: Context) : MusicLibrary {
  private val items = AutoItems(context)
  private var music: JellyfinMusic? = null

  @Synchronized
  private fun music(): JellyfinMusic {
    music?.let { return it }
    val cfg = readConfig(context)
    val saved = cfg.optJSONObject("server") ?: throw NotSignedIn("server")
    val token = saved.optString("token").ifEmpty { throw NotSignedIn("server") }
    val user = saved.optString("user_id").ifEmpty { throw NotSignedIn("server") }
    val labels = JellyfinMusic.Labels(
      recent = context.getString(R.string.auto_recent),
      artists = context.getString(R.string.auto_artists),
      albums = context.getString(R.string.auto_albums),
      playlists = context.getString(R.string.auto_playlists),
      shuffle = context.getString(R.string.auto_shuffle),
      added = context.getString(R.string.auto_recent_albums),
    )
    val uri = saved.getString("uri").trimEnd('/')
    val m = JellyfinMusic(uri, token, user, cfg.optString("client_id"), BuildConfig.VERSION_NAME, labels)
    DiagLog.hide(Uri.parse(uri).host)
    val started = SystemClock.elapsedRealtime()
    val ok = m.reachable()
    DiagLog.log(AutoTrace.probe("enregistrée", uri, ok, SystemClock.elapsedRealtime() - started))
    if (!ok) throw java.io.IOException("server unreachable")
    return m.also { music = it }
  }

  override fun children(id: String) = music().children(id).map(items::from)
  override fun queue(id: String) = music().queue(id)
  override fun search(query: String) = music().search(query)
  override fun streamUrl(t: MusicTrack) = music().streamUrl(t)
  override fun artUrl(thumb: String, size: Int) = music().artUrl(thumb, size)
  override fun timeline(t: MusicTrack, state: String, positionMs: Long) = music().timeline(t, state, positionMs)

  @Synchronized
  override fun forgetServer() {
    music = null
  }
}
