package io.github.yanutros.plexr

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.UUID

/**
 * Bibliothèque musicale d'un serveur Jellyfin ou Emby, vue depuis Android Auto (même API pour les deux). Sans rien
 * d'Android : la page arborescente est décrite par des [AutoNode], que [JellyfinLibrary] traduit pour la voiture ;
 * des tests ordinaires la vérifient contre un faux serveur.
 *
 * Même arborescence que pour Plex (voir PlexLibrary) : `root`, `section:<bibliothèque>`, `recent:`, `artists:`,
 * `albums:`, `shuffle:` (suivis de l'identifiant de la bibliothèque), `playlists`, `artist:`, `album:`, `playlist:`,
 * `artistshuffle:` (suivis d'un identifiant d'élément), et pour un morceau `track:<conteneur>|<identifiant>`.
 *
 * La progression part au serveur comme depuis la page (début, avancement, fin de chaque morceau) : historique,
 * « Écoutés récemment », nombre de lectures et reprise ailleurs.
 */
class JellyfinMusic(
  val base: String,
  private val token: String,
  private val userId: String,
  private val clientId: String,
  private val version: String,
  private val labels: Labels,
) {
  /** Titres des menus, traduits par Android. */
  data class Labels(
    val recent: String, val artists: String, val albums: String, val playlists: String, val shuffle: String,
    /** Titre des albums ajoutés récemment, sous les playlists de l'accueil. */
    val added: String = "",
  )

  private val u get() = enc(userId)

  // ---------- Serveur ----------

  private fun request(method: String, path: String, body: JSONObject? = null, timeout: Int = 10000): String {
    val conn = URL("$base$path").openConnection() as HttpURLConnection
    conn.connectTimeout = timeout
    conn.readTimeout = timeout
    conn.requestMethod = method
    conn.setRequestProperty("Accept", "application/json")
    // Jellyfin lit `Authorization`, Emby `X-Emby-Authorization` et `X-Emby-Token` : les trois partent.
    val auth = "MediaBrowser Client=\"Maku\", Device=\"Maku (Android Auto)\", DeviceId=\"$clientId\", Version=\"$version\", Token=\"$token\""
    conn.setRequestProperty("Authorization", auth)
    conn.setRequestProperty("X-Emby-Authorization", auth)
    conn.setRequestProperty("X-Emby-Token", token)
    try {
      if (body != null) {
        conn.doOutput = true
        conn.setRequestProperty("Content-Type", "application/json")
        conn.outputStream.use { it.write(body.toString().toByteArray()) }
      }
      if (conn.responseCode !in 200..299) throw java.io.IOException("HTTP ${conn.responseCode}")
      return conn.inputStream.bufferedReader().use { it.readText() }
    } finally {
      conn.disconnect()
    }
  }

  /** Le serveur répond-il à cette adresse ? */
  fun reachable(): Boolean = runCatching { request("GET", "/System/Info/Public", timeout = 3000); true }.getOrDefault(false)

  /** Éléments d'une liste du serveur (`Items` d'un objet, ou un tableau). */
  private fun items(path: String): List<JSONObject> {
    val text = request("GET", path)
    val list = if (text.trimStart().startsWith("[")) JSONArray(text) else JSONObject(text).optJSONArray("Items") ?: JSONArray()
    return (0 until list.length()).map { list.getJSONObject(it) }
  }

  /** Toute une liste, page par page (voir `allPages`) : une bibliothèque de plus de 500 albums ou artistes. */
  private fun allItems(path: String): List<JSONObject> = allPages(AUTO_PAGE, AUTO_MAX) { start, size ->
    val o = JSONObject(request("GET", "$path&StartIndex=$start&Limit=$size"))
    val list = o.optJSONArray("Items") ?: JSONArray()
    (0 until list.length()).map { list.getJSONObject(it) } to o.optInt("TotalRecordCount", start + list.length())
  }

  // ---------- Arborescence ----------

  fun children(id: String): List<AutoNode> {
    val (kind, arg) = split(id)
    return when (kind) {
      "root" -> {
        val sections = musicSections()
        if (sections.size == 1) categories(sections[0].first, withPlaylists = true)
        else sections.map { (key, title) -> AutoNode("section:$key", title, browsable = true) } + playlistsFolder()
      }
      "section" -> categories(arg, withPlaylists = false)
      "recent" -> {
        // Une rangée de playlists (les dernières écoutées), puis les albums récents, chaque groupe sous son titre.
        val lists = runCatching {
          homePlaylists(items("/Users/$u/Items?IncludeItemTypes=Playlist&Recursive=true&MediaTypes=Audio&SortBy=SortName"), AUTO_HOME_PLAYLISTS) {
            it.optJSONObject("UserData")?.optString("LastPlayedDate").orEmpty()
          }
        }.getOrDefault(emptyList())
        val albums = items("/Users/$u/Items?ParentId=${enc(arg)}&IncludeItemTypes=MusicAlbum&Recursive=true&SortBy=DateCreated&SortOrder=Descending&Limit=60").map(::album)
        lists.map { playlist(it).copy(group = labels.playlists) } + albums.map { if (lists.isEmpty()) it else it.copy(group = labels.added) }
      }
      "albums" -> allItems("/Users/$u/Items?ParentId=${enc(arg)}&IncludeItemTypes=MusicAlbum&Recursive=true&SortBy=SortName").map(::album)
      "artists" -> listOf(AutoNode("shuffle:$arg", labels.shuffle, playable = true)) +
        allItems("/Users/$u/Items?ParentId=${enc(arg)}&IncludeItemTypes=MusicArtist&Recursive=true&SortBy=SortName").map {
          AutoNode("artist:${it.getString("Id")}", it.optString("Name"), thumb = image(it), browsable = true, grid = true)
        }
      "artist" -> listOf(AutoNode("artistshuffle:$arg", labels.shuffle, playable = true)) +
        items("/Users/$u/Items?ArtistIds=${enc(arg)}&IncludeItemTypes=MusicAlbum&Recursive=true&SortBy=PremiereDate,SortName&SortOrder=Descending").map(::album)
      "playlists" -> items("/Users/$u/Items?IncludeItemTypes=Playlist&Recursive=true&MediaTypes=Audio&SortBy=SortName").map(::playlist)
      "album", "playlist" -> tracks(id).map { t -> AutoNode("track:$id|${t.id}", t.title, t.artist, t.thumb, playable = true) }
      else -> emptyList()
    }
  }

  /** Bibliothèques musicales de l'utilisateur. */
  private fun musicSections(): List<Pair<String, String>> =
    items("/Users/$u/Views").filter { it.optString("CollectionType") == "music" }.map { it.getString("Id") to it.optString("Name") }

  // Android Auto montre au plus quatre onglets : la lecture aléatoire ouvre la liste des artistes.
  private fun categories(section: String, withPlaylists: Boolean): List<AutoNode> = listOf(
    AutoNode("recent:$section", labels.recent, browsable = true, grid = true, icon = "home"),
    AutoNode("artists:$section", labels.artists, browsable = true, icon = "artists"),
    AutoNode("albums:$section", labels.albums, browsable = true, grid = true, icon = "albums"),
  ) + (if (withPlaylists) playlistsFolder() else emptyList())

  private fun playlist(it: JSONObject) =
    AutoNode("playlist:${it.getString("Id")}", it.optString("Name"), thumb = image(it), browsable = true, playable = true)

  private fun playlistsFolder() = listOf(AutoNode("playlists", labels.playlists, browsable = true, icon = "playlists"))

  private fun album(it: JSONObject) = AutoNode(
    "album:${it.getString("Id")}",
    it.optString("Name"),
    it.optString("AlbumArtist").ifEmpty { null },
    image(it),
    browsable = true,
    playable = true,
  )

  /** Image d'un élément (chemin sur le serveur, sans le jeton) : la sienne, sinon celle de son album. */
  private fun image(it: JSONObject): String? {
    it.optJSONObject("ImageTags")?.optString("Primary")?.takeIf { t -> t.isNotEmpty() }?.let { tag ->
      return "/Items/${it.getString("Id")}/Images/Primary?tag=$tag"
    }
    val album = it.optString("AlbumId")
    val tag = it.optString("AlbumPrimaryImageTag")
    return if (album.isNotEmpty() && tag.isNotEmpty()) "/Items/$album/Images/Primary?tag=$tag" else null
  }

  /** Image réduite par le serveur (pochette de la voiture, notification). */
  fun artUrl(thumb: String, size: Int = 400): String = "$base$thumb&maxWidth=$size&maxHeight=$size&quality=90"

  // ---------- Lecture ----------

  /** File d'attente pour un élément choisi dans la voiture, et le morceau par lequel commencer. */
  fun queue(id: String): Pair<List<MusicTrack>, Int> {
    val (kind, arg) = split(id)
    return when (kind) {
      "track" -> {
        val (parent, key) = arg.split("|", limit = 2).let { it[0] to it.getOrElse(1) { "" } }
        val list = tracks(parent)
        list to list.indexOfFirst { it.id == key }.coerceAtLeast(0)
      }
      "shuffle" -> items("/Users/$u/Items?ParentId=${enc(arg)}&IncludeItemTypes=Audio&Recursive=true&SortBy=Random&Limit=200").mapNotNull(::track) to 0
      "artistshuffle" -> tracks("artist:$arg").shuffled() to 0
      else -> tracks(id) to 0
    }
  }

  private fun tracks(id: String): List<MusicTrack> {
    val (kind, key) = split(id)
    val path = when (kind) {
      "album" -> "/Users/$u/Items?ParentId=${enc(key)}&IncludeItemTypes=Audio&Recursive=true&SortBy=ParentIndexNumber,IndexNumber,SortName"
      "playlist" -> "/Playlists/${enc(key)}/Items?UserId=$u"
      "artist" -> "/Users/$u/Items?ArtistIds=${enc(key)}&IncludeItemTypes=Audio&Recursive=true&SortBy=Album,ParentIndexNumber,IndexNumber"
      else -> return emptyList()
    }
    return items(path).mapNotNull(::track)
  }

  /** Recherche vocale (« Joue … sur Maku ») : le premier artiste, album ou morceau trouvé. */
  fun search(query: String): Pair<List<MusicTrack>, Int> {
    if (query.isBlank()) return musicSections().firstOrNull()?.let { queue("shuffle:${it.first}") } ?: (emptyList<MusicTrack>() to 0)
    val found = items("/Users/$u/Items?SearchTerm=${enc(query)}&IncludeItemTypes=MusicArtist,MusicAlbum,Audio&Recursive=true&Limit=10")
    // Un artiste ou un album qui porte ce nom passe avant un morceau qui le contient.
    val first = found.firstOrNull { it.optString("Type") == "MusicArtist" } ?: found.firstOrNull { it.optString("Type") == "MusicAlbum" } ?: found.firstOrNull()
      ?: return emptyList<MusicTrack>() to 0
    val id = first.getString("Id")
    return when (first.optString("Type")) {
      "MusicArtist" -> tracks("artist:$id").shuffled() to 0
      "MusicAlbum" -> tracks("album:$id") to 0
      else -> listOfNotNull(track(first)) to 0
    }
  }

  private fun track(it: JSONObject): MusicTrack? {
    if (it.optString("Type") != "Audio") return null
    val artists = it.optJSONArray("Artists")
    val artist = it.optString("AlbumArtist").ifEmpty { (0 until (artists?.length() ?: 0)).joinToString(", ") { i -> artists!!.optString(i) } }
    // Comme dans la page : la pochette de l'album, sinon l'image du morceau.
    val album = it.optString("AlbumId")
    val albumTag = it.optString("AlbumPrimaryImageTag")
    return MusicTrack(
      id = it.getString("Id"),
      title = it.optString("Name"),
      artist = artist,
      album = it.optString("Album"),
      durationMs = it.optLong("RunTimeTicks") / 10_000,
      thumb = if (album.isNotEmpty() && albumTag.isNotEmpty()) "/Items/$album/Images/Primary?tag=$albumTag" else image(it),
      source = it.getString("Id"),
    )
  }

  /** Fichier d'origine du morceau, lu tel quel par le lecteur de l'appareil. */
  fun streamUrl(t: MusicTrack): String = "$base/Audio/${enc(t.source)}/stream?static=true&api_key=${enc(token)}&DeviceId=${enc(clientId)}"

  // ---------- Progression ----------

  /** Morceau en cours, annoncé au serveur : son identifiant de lecture et la dernière position connue. */
  private var current: Triple<String, String, Long>? = null

  /**
   * Progression envoyée au serveur. Le premier envoi d'un morceau annonce son début (`/Sessions/Playing`) ; un
   * changement de morceau clôt d'abord le précédent (`/Sessions/Playing/Stopped`), à sa dernière position connue.
   */
  @Synchronized
  fun timeline(t: MusicTrack, state: String, positionMs: Long) {
    val playing = current
    if (playing != null && playing.first != t.id) {
      report("/Sessions/Playing/Stopped", playing.first, playing.second, playing.third, paused = false)
      current = null
    }
    if (current == null) {
      if (state == "stopped") return
      val session = UUID.randomUUID().toString().replace("-", "")
      current = Triple(t.id, session, positionMs)
      report("/Sessions/Playing", t.id, session, positionMs, state == "paused")
    }
    val session = current!!.second
    if (state == "stopped") {
      report("/Sessions/Playing/Stopped", t.id, session, positionMs, paused = false)
      current = null
    } else {
      current = Triple(t.id, session, positionMs)
      report("/Sessions/Playing/Progress", t.id, session, positionMs, state == "paused")
    }
  }

  private fun report(path: String, id: String, session: String, positionMs: Long, paused: Boolean) {
    val body = JSONObject()
      .put("ItemId", id)
      .put("PlaySessionId", session)
      .put("PositionTicks", positionMs * 10_000)
      .put("IsPaused", paused)
      .put("CanSeek", true)
      .put("PlayMethod", "DirectPlay")
    runCatching { request("POST", path, body) }
  }

  companion object {
    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")

    private fun split(id: String) = id.split(":", limit = 2).let { it[0] to it.getOrElse(1) { "" } }
  }
}

/** Un élément de l'arborescence de la voiture : dossier (`browsable`), à lire (`playable`), ou les deux. */
data class AutoNode(
  val id: String,
  val title: String,
  val subtitle: String? = null,
  val thumb: String? = null,
  val browsable: Boolean = false,
  val playable: Boolean = false,
  /** Ses éléments en grille plutôt qu'en liste. */
  val grid: Boolean = false,
  /** Pictogramme d'un onglet : `home`, `artists`, `albums` ou `playlists`. */
  val icon: String? = null,
  /** Titre du groupe sous lequel la voiture range l'élément (accueil : playlists, puis albums récents). */
  val group: String? = null,
)

/** Morceau prêt à lire. `source` : ce qui donne son fichier (chemin du fichier chez Plex, identifiant chez Jellyfin). */
data class MusicTrack(
  val id: String,
  val title: String,
  val artist: String,
  val album: String,
  val durationMs: Long,
  val thumb: String?,
  val source: String,
)
