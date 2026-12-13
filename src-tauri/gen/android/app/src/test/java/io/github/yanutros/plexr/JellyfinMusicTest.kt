package io.github.yanutros.plexr

import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import kotlin.concurrent.thread

/**
 * Musique d'un serveur Jellyfin ou Emby dans Android Auto (JellyfinMusic.kt), contre un faux serveur : parcours
 * (bibliothèques, onglets, artistes, albums, playlists), files de lecture, recherche vocale et progression envoyée.
 */
class JellyfinMusicTest {
  private lateinit var server: ServerSocket

  /** Demandes reçues : « MÉTHODE /chemin?requête », le corps, et l'en-tête d'authentification d'Emby. */
  private val seen = mutableListOf<Triple<String, String, String?>>()

  /** En-têtes `Authorization` (Jellyfin) et `X-Emby-Authorization` (Emby) de chaque demande. */
  private val auths = mutableListOf<Pair<String?, String?>>()

  /** Réponses du faux serveur, par chemin (sans la requête). */
  private val routes = mutableMapOf<String, String>()

  private lateinit var music: JellyfinMusic

  @Before
  fun start() {
    server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    thread(isDaemon = true) {
      while (!server.isClosed) {
        val socket = runCatching { server.accept() }.getOrNull() ?: break
        runCatching { answer(socket) }
        runCatching { socket.close() }
      }
    }
    val labels = JellyfinMusic.Labels("Accueil", "Artistes", "Albums", "Playlists", "Lecture aléatoire", "Ajouts récents")
    music = JellyfinMusic("http://127.0.0.1:${server.localPort}", "jeton", "u1", "appareil", "1.0", labels)
  }

  /** Une demande HTTP : la ligne, les en-têtes, le corps annoncé ; la réponse d'après `routes`. */
  private fun answer(socket: Socket) {
    val input = socket.getInputStream().buffered()
    fun line(): String {
      val out = StringBuilder()
      while (true) {
        val c = input.read()
        if (c == -1 || c == '\n'.code) break
        if (c != '\r'.code) out.append(c.toChar())
      }
      return out.toString()
    }
    val (method, target) = line().split(" ").let { it[0] to it[1] }
    val headers = generateSequence { line().takeIf { it.isNotEmpty() } }.associate { h ->
      h.substringBefore(":").trim().lowercase() to h.substringAfter(":").trim()
    }
    val length = headers["content-length"]?.toInt() ?: 0
    val body = String(ByteArray(length).also { b -> var n = 0; while (n < length) n += input.read(b, n, length - n) }, Charsets.UTF_8)
    synchronized(seen) {
      seen += Triple("$method $target", body, headers["x-emby-token"])
      auths += headers["authorization"] to headers["x-emby-authorization"]
    }
    // Par adresse entière d'abord (deux demandes au même chemin), sinon par chemin.
    val reply = routes[target] ?: routes[target.substringBefore("?")]
    val bytes = (reply ?: "").toByteArray()
    val status = if (reply != null) "200 OK" else if (method == "POST") "204 No Content" else "404 Not Found"
    val out = socket.getOutputStream()
    out.write("HTTP/1.1 $status\r\nContent-Type: application/json\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n".toByteArray())
    out.write(bytes)
    out.flush()
  }

  @After
  fun stop() {
    runCatching { server.close() }
  }

  private fun requests() = synchronized(seen) { seen.map { it.first } }

  private fun decoded(s: String) = URLDecoder.decode(s, "UTF-8")

  private val views = """{"Items":[
    {"Id":"m1","Name":"Musique","CollectionType":"music"},
    {"Id":"f1","Name":"Films","CollectionType":"movies"}]}"""

  private val albumTracks = """{"Items":[
    {"Id":"t1","Type":"Audio","Name":"Écume","AlbumArtist":"Les Vagues","Album":"Large","AlbumId":"a1","AlbumPrimaryImageTag":"at","RunTimeTicks":2000000000,"ImageTags":{"Primary":"t1own"}},
    {"Id":"t2","Type":"Audio","Name":"Ressac","Artists":["Les Vagues","Lou"],"Album":"Large","RunTimeTicks":1500000000,"ImageTags":{"Primary":"own"}},
    {"Id":"x","Type":"MusicVideo","Name":"Clip"}]}"""

  @Test
  fun `une seule bibliothèque musicale — ses onglets à la racine, avec les playlists`() {
    routes["/Users/u1/Views"] = views
    val root = music.children("root")
    assertEquals(listOf("recent:m1", "artists:m1", "albums:m1", "playlists"), root.map { it.id })
    assertEquals(listOf("home", "artists", "albums", "playlists"), root.map { it.icon })
    assertTrue(root.all { it.browsable && !it.playable })
    assertEquals(listOf(true, false, true, false), root.map { it.grid })
    // Le jeton part dans l'en-tête d'Emby (et celui de Jellyfin), jamais dans l'adresse.
    assertEquals("jeton", seen.single().third)
    val (jellyfin, emby) = synchronized(seen) { auths.single() }
    assertTrue(jellyfin.orEmpty().startsWith("MediaBrowser ") && jellyfin!!.contains("Token=\"jeton\""))
    assertEquals(jellyfin, emby)
    assertEquals(listOf("GET /Users/u1/Views"), requests())
  }

  @Test
  fun `plusieurs bibliothèques musicales — un dossier chacune, puis les playlists`() {
    routes["/Users/u1/Views"] = """{"Items":[{"Id":"m1","Name":"Musique","CollectionType":"music"},{"Id":"m2","Name":"Concerts","CollectionType":"music"}]}"""
    val root = music.children("root")
    assertEquals(listOf("section:m1", "section:m2", "playlists"), root.map { it.id })
    assertEquals(listOf("Musique", "Concerts", "Playlists"), root.map { it.title })
    assertEquals(listOf("recent:m2", "artists:m2", "albums:m2"), music.children("section:m2").map { it.id })
  }

  @Test
  fun `albums et artistes — lus page par page jusqu'au nombre annoncé par le serveur`() {
    routes["/Users/u1/Items"] = """{"TotalRecordCount":3,"Items":[{"Id":"a1","Type":"MusicAlbum","Name":"Large"}]}"""
    assertEquals(3, music.children("albums:m1").size)
    // La lecture aléatoire, puis trois artistes.
    assertEquals(4, music.children("artists:m1").size)
    val pages = requests().map { it.substringAfter("SortBy=SortName") }
    assertEquals(List(2) { listOf("&StartIndex=0&Limit=500", "&StartIndex=1&Limit=500", "&StartIndex=2&Limit=500") }.flatten(), pages)
  }

  @Test
  fun `albums — une seule demande quand le serveur n'annonce rien de plus`() {
    routes["/Users/u1/Items"] = """{"Items":[{"Id":"a1","Type":"MusicAlbum","Name":"Large"}]}"""
    assertEquals(1, music.children("albums:m1").size)
    assertEquals(1, requests().size)
  }

  private val playlistsRequest = "/Users/u1/Items?IncludeItemTypes=Playlist&Recursive=true&MediaTypes=Audio&SortBy=SortName"

  @Test
  fun `accueil — une rangée de playlists, les dernières écoutées, puis les albums récents, sous leurs titres`() {
    routes[playlistsRequest] = """{"Items":[
      {"Id":"p1","Name":"Jamais"},
      {"Id":"p2","Name":"Hier","UserData":{"LastPlayedDate":"2026-11-07T20:00:00Z"}},
      {"Id":"p3","Name":"Aussi jamais"},
      {"Id":"p4","Name":"Ce matin","UserData":{"LastPlayedDate":"2026-11-08T08:00:00Z"}}]}"""
    routes["/Users/u1/Items"] = """{"Items":[{"Id":"a1","Type":"MusicAlbum","Name":"Large"},{"Id":"a2","Type":"MusicAlbum","Name":"Rive"}]}"""
    val home = music.children("recent:m1")
    assertEquals(listOf("playlist:p4", "playlist:p2", "playlist:p1", "album:a1", "album:a2"), home.map { it.id })
    assertEquals(listOf("Playlists", "Playlists", "Playlists", "Ajouts récents", "Ajouts récents"), home.map { it.group })
    assertTrue(home.all { it.browsable && it.playable })
    assertEquals("GET $playlistsRequest", requests()[0])
  }

  @Test
  fun `accueil sans playlist, ou playlists en échec — les albums récents seuls, sans titre de groupe`() {
    routes["/Users/u1/Items"] = """{"Items":[{"Id":"a1","Type":"MusicAlbum","Name":"Large"}]}"""
    routes[playlistsRequest] = """{"Items":[]}"""
    assertEquals(listOf("album:a1" to null), music.children("recent:m1").map { it.id to it.group })
    routes[playlistsRequest] = "illisible"
    assertEquals(listOf("album:a1" to null), music.children("recent:m1").map { it.id to it.group })
  }

  @Test
  fun `albums récents, albums, artistes avec la lecture aléatoire, albums d'un artiste`() {
    routes[playlistsRequest] = """{"Items":[]}"""
    routes["/Users/u1/Items"] = """{"Items":[{"Id":"a1","Type":"MusicAlbum","Name":"Large","AlbumArtist":"Les Vagues","ImageTags":{"Primary":"at"}}]}"""
    val recent = music.children("recent:m1")
    assertEquals(listOf("album:a1"), recent.map { it.id })
    assertEquals("Les Vagues", recent[0].subtitle)
    assertEquals("/Items/a1/Images/Primary?tag=at", recent[0].thumb)
    assertTrue(recent[0].browsable && recent[0].playable)
    music.children("albums:m1")

    routes["/Users/u1/Items"] = """{"Items":[{"Id":"r1","Type":"MusicArtist","Name":"Les Vagues"}]}"""
    val artists = music.children("artists:m1")
    assertEquals(listOf("shuffle:m1", "artist:r1"), artists.map { it.id })
    assertEquals("Lecture aléatoire", artists[0].title)
    assertTrue(artists[0].playable && !artists[0].browsable)
    assertTrue(artists[1].browsable && artists[1].grid)
    assertEquals("artistshuffle:r1", music.children("artist:r1").first().id)

    val r = requests().drop(1)
    assertTrue(r[0], r[0].startsWith("GET /Users/u1/Items?ParentId=m1&IncludeItemTypes=MusicAlbum&Recursive=true&SortBy=DateCreated&SortOrder=Descending"))
    assertTrue(r[1], r[1].startsWith("GET /Users/u1/Items?ParentId=m1&IncludeItemTypes=MusicAlbum&Recursive=true&SortBy=SortName"))
    assertTrue(r[2], r[2].startsWith("GET /Users/u1/Items?ParentId=m1&IncludeItemTypes=MusicArtist&Recursive=true&SortBy=SortName"))
    assertTrue(r[3], r[3].startsWith("GET /Users/u1/Items?ArtistIds=r1&IncludeItemTypes=MusicAlbum&Recursive=true"))
  }

  @Test
  fun `playlists de musique, et morceaux d'un album avec la pochette de l'album`() {
    routes["/Users/u1/Items"] = """{"Items":[{"Id":"p1","Type":"Playlist","Name":"Route","ImageTags":{"Primary":"pt"}}]}"""
    val playlists = music.children("playlists")
    assertEquals(listOf("playlist:p1"), playlists.map { it.id })
    assertTrue(playlists[0].browsable && playlists[0].playable)
    assertTrue(requests()[0], requests()[0].startsWith("GET /Users/u1/Items?IncludeItemTypes=Playlist&Recursive=true&MediaTypes=Audio"))

    routes["/Users/u1/Items"] = albumTracks
    val tracks = music.children("album:a1")
    // Le clip de l'album n'est pas un morceau.
    assertEquals(listOf("track:album:a1|t1", "track:album:a1|t2"), tracks.map { it.id })
    assertEquals(listOf("Les Vagues", "Les Vagues, Lou"), tracks.map { it.subtitle })
    assertEquals(listOf("/Items/a1/Images/Primary?tag=at", "/Items/t2/Images/Primary?tag=own"), tracks.map { it.thumb })
    assertTrue(tracks.all { it.playable && !it.browsable })
    assertTrue(requests()[1], requests()[1].startsWith("GET /Users/u1/Items?ParentId=a1&IncludeItemTypes=Audio&Recursive=true&SortBy=ParentIndexNumber,IndexNumber"))
  }

  @Test
  fun `lire un morceau d'un album — toute la file, à partir de lui, depuis le fichier d'origine`() {
    routes["/Users/u1/Items"] = albumTracks
    val (queue, start) = music.queue("track:album:a1|t2")
    assertEquals(listOf("t1", "t2"), queue.map { it.id })
    assertEquals(1, start)
    val first = queue[0]
    assertEquals(MusicTrack("t1", "Écume", "Les Vagues", "Large", 200_000, "/Items/a1/Images/Primary?tag=at", "t1"), first)
    assertEquals("${music.base}/Audio/t1/stream?static=true&api_key=jeton&DeviceId=appareil", music.streamUrl(first))
    assertEquals("${music.base}/Items/a1/Images/Primary?tag=at&maxWidth=400&maxHeight=400&quality=90", music.artUrl(first.thumb!!))
  }

  @Test
  fun `playlist, lecture aléatoire d'une bibliothèque et d'un artiste`() {
    routes["/Playlists/p1/Items"] = albumTracks
    routes["/Users/u1/Items"] = albumTracks
    assertEquals(listOf("t1", "t2"), music.queue("playlist:p1").first.map { it.id })
    assertEquals(setOf("t1", "t2"), music.queue("shuffle:m1").first.map { it.id }.toSet())
    assertEquals(setOf("t1", "t2"), music.queue("artistshuffle:r1").first.map { it.id }.toSet())
    val r = requests()
    assertEquals("GET /Playlists/p1/Items?UserId=u1", r[0])
    assertTrue(r[1], r[1].startsWith("GET /Users/u1/Items?ParentId=m1&IncludeItemTypes=Audio&Recursive=true&SortBy=Random&Limit=200"))
    assertTrue(r[2], r[2].startsWith("GET /Users/u1/Items?ArtistIds=r1&IncludeItemTypes=Audio&Recursive=true"))
  }

  @Test
  fun `recherche vocale — un artiste passe avant un morceau, un album se lit en entier`() {
    routes["/Users/u1/Items"] = """{"Items":[
      {"Id":"t9","Type":"Audio","Name":"Les Vagues (live)"},
      {"Id":"r1","Type":"MusicArtist","Name":"Les Vagues"}]}"""
    music.search("les vagues")
    val r = requests()
    assertTrue(decoded(r[0]), decoded(r[0]).startsWith("GET /Users/u1/Items?SearchTerm=les vagues&IncludeItemTypes=MusicArtist,MusicAlbum,Audio"))
    assertTrue(r[1], r[1].startsWith("GET /Users/u1/Items?ArtistIds=r1&IncludeItemTypes=Audio"))

    routes["/Users/u1/Items"] = """{"Items":[{"Id":"t9","Type":"Audio","Name":"Écume","Album":"Large"}]}"""
    val (single, _) = music.search("écume")
    assertEquals(listOf("t9"), single.map { it.id })
  }

  @Test
  fun `progression — début, avancement, changement de morceau puis fin`() {
    val t1 = MusicTrack("t1", "Écume", "Les Vagues", "Large", 200_000, null, "t1")
    val t2 = t1.copy(id = "t2", source = "t2")
    music.timeline(t1, "playing", 0)
    music.timeline(t1, "paused", 9_000)
    music.timeline(t2, "playing", 1_000)
    music.timeline(t2, "stopped", 30_000)
    // Un « arrêt » sans morceau en cours n'envoie rien.
    music.timeline(t2, "stopped", 30_000)

    val sent = synchronized(seen) { seen.toList() }
    assertEquals(
      listOf(
        "POST /Sessions/Playing", "POST /Sessions/Playing/Progress", "POST /Sessions/Playing/Progress",
        "POST /Sessions/Playing/Stopped", "POST /Sessions/Playing", "POST /Sessions/Playing/Progress", "POST /Sessions/Playing/Stopped",
      ),
      sent.map { it.first },
    )
    val bodies = sent.map { JSONObject(it.second) }
    assertEquals(listOf("t1", "t1", "t1", "t1", "t2", "t2", "t2"), bodies.map { it.getString("ItemId") })
    assertEquals(90_000_000L, bodies[2].getLong("PositionTicks"))
    assertTrue(bodies[2].getBoolean("IsPaused"))
    // Le morceau quitté est clos à sa dernière position connue.
    assertEquals(90_000_000L, bodies[3].getLong("PositionTicks"))
    assertEquals(300_000_000L, bodies[6].getLong("PositionTicks"))
    // Une même lecture garde son identifiant ; le morceau suivant en a un autre.
    assertEquals(setOf(bodies[0].getString("PlaySessionId")), bodies.take(4).map { it.getString("PlaySessionId") }.toSet())
    assertTrue(bodies[4].getString("PlaySessionId") != bodies[0].getString("PlaySessionId"))
  }

  @Test
  fun `serveur joignable ou non`() {
    // Un serveur qui répond, mais pas en Jellyfin (page absente) : injoignable pour Maku.
    assertTrue(!music.reachable())
    routes["/System/Info/Public"] = """{"ServerName":"Grenier"}"""
    assertTrue(music.reachable())
    // Personne n'écoute à l'adresse : un port réservé mais jamais ouvert, plutôt que le faux serveur juste fermé
    // (sous Linux, sa fermeture se termine après coup, dans le fil qui l'attendait : la connexion pouvait encore passer).
    Socket().use { reserved ->
      reserved.bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0))
      val labels = JellyfinMusic.Labels("Accueil", "Artistes", "Albums", "Playlists", "Lecture aléatoire", "Ajouts récents")
      val absent = JellyfinMusic("http://127.0.0.1:${reserved.localPort}", "jeton", "u1", "appareil", "1.0", labels)
      assertTrue(!absent.reachable())
    }
  }
}
