package io.github.yanutros.plexr

import androidx.media3.common.C
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException

/**
 * Règles du lecteur vidéo natif (NativeVideo.kt) qui ne dépendent ni d'Android ni d'ExoPlayer : elles sont
 * vérifiées par des tests ordinaires (app/src/test), sans appareil. Seules des constantes de Media3 y figurent.
 */

/**
 * Volume choisi dans Maku (0 à 1) et son coupé. Chaque épisode ouvre un nouveau lecteur, qui repartait au volume
 * maximal : il reprend celui-ci.
 */
class Sound {
  var volume = 1f
    private set
  private var muted = false

  /** Ce que le lecteur doit jouer. */
  val level get() = if (muted) 0f else volume

  /** Commande de la page, voir `NativeVideo.command` : « volume » (0-100) ou « mute » (1 ou 0). */
  fun command(name: String, value: String) {
    if (name == "mute") muted = value == "1" else volume = (value.toFloat() / 100f).coerceIn(0f, 1f)
  }
}

/**
 * Vidéo figée : le lecteur se dit prêt, n'est pas en pause, a au moins 2 s de données d'avance, mais la position
 * ne bouge plus depuis 5 s. Une coupure réseau n'en est pas une (le lecteur est alors en chargement, sans avance).
 * Appelée toutes les 500 ms ; chaque appel dit ce qui vient de changer, ou rien.
 */
class StallWatch {
  sealed interface Event
  /** La lecture est figée à `at` (ms) depuis `frozenMs`. */
  data class Stalled(val at: Long, val frozenMs: Long) : Event
  /** Un petit pas en avant après un blocage : la lecture a vraiment repris. */
  data class Resumed(val at: Long, val frozenMs: Long) : Event
  /** Un grand écart pendant un blocage : un saut (Passer 10 s…), qui sera de nouveau surveillé. */
  data class Jumped(val at: Long) : Event

  /** Blocage déjà signalé. */
  var stalled = false
    private set
  /** Position surveillée, et depuis quand elle n'a pas bougé (en lecture). */
  private var pos = -1L
  private var since = 0L

  /** Nouvelle lecture, ou relance au même endroit : la surveillance repart de zéro. */
  fun reset() {
    stalled = false
    pos = -1L
  }

  /** `playing` : prêt et pas en pause ; `buffered` : position jusqu'où les données sont chargées (ms). */
  fun update(now: Long, position: Long, playing: Boolean, buffered: Long): Event? {
    if (pos < 0 || kotlin.math.abs(position - pos) > MOVED_MS) {
      var event: Event? = null
      if (stalled) {
        val step = position - pos
        event = if (step in 1..RESUME_STEP_MS) Resumed(position, now - since) else Jumped(position)
        stalled = false
      }
      pos = position
      since = now
      return event
    }
    // En pause ou en chargement, le temps ne compte pas.
    if (!playing || buffered - position < AHEAD_MS) {
      if (!stalled) since = now
      return null
    }
    if (stalled || now - since < FROZEN_MS) return null
    stalled = true
    return Stalled(position, now - since)
  }

  companion object {
    /** Écart en deçà duquel la position est considérée immobile. */
    const val MOVED_MS = 300L
    /** Données d'avance minimales pour parler de blocage (sinon, c'est un chargement). */
    const val AHEAD_MS = 2000L
    /** Durée d'immobilité avant de signaler le blocage. */
    const val FROZEN_MS = 5000L
    /** Pas en avant maximal pour une reprise (au-delà, un saut). */
    const val RESUME_STEP_MS = 3000L
  }
}

/**
 * Son envoyé tel quel à la sortie audio (Dolby, DTS…) : le réglage automatique le permet, aucun décodeur son ne
 * s'est ouvert ici, et le format du son est connu. Certaines TV calent dessus après un saut ; la page passe alors
 * en « Décodé ici ».
 */
fun soundSentAsIs(passthroughOn: Boolean, audioDecoded: Boolean, audioMime: String?) =
  passthroughOn && !audioDecoded && audioMime != null

/**
 * Garde le format de l'image (bandes noires en haut et en bas pour un film en 2.39:1, comme dans Plex) : la plus
 * grande taille qui tient dans l'écran. Rien tant que l'image ou l'écran n'ont pas de taille.
 */
fun fitVideo(videoWidth: Int, videoHeight: Int, pixelRatio: Float, screenWidth: Int, screenHeight: Int): Pair<Int, Int>? {
  if (videoWidth == 0 || videoHeight == 0 || screenWidth == 0 || screenHeight == 0) return null
  val ratio = videoWidth * pixelRatio / videoHeight
  return if (screenWidth.toFloat() / screenHeight > ratio) {
    (screenHeight * ratio).toInt() to screenHeight
  } else {
    screenWidth to (screenWidth / ratio).toInt()
  }
}

/** Type d'un fichier de sous-titres externe, d'après le codec annoncé par le serveur (SRT sinon). */
fun subtitleMime(codec: String) = when (codec.lowercase()) {
  "ass", "ssa" -> MimeTypes.TEXT_SSA
  "vtt", "webvtt" -> MimeTypes.TEXT_VTT
  "ttml", "dfxp" -> MimeTypes.APPLICATION_TTML
  else -> MimeTypes.APPLICATION_SUBRIP
}

/** Erreur de décodage (format ou codec que l'appareil ne sait pas lire) : la page demande alors la conversion. */
fun isDecodingError(errorCode: Int) =
  errorCode in 4000..4999 || errorCode == PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED

/**
 * Le serveur ne donne plus le fichier (réseau coupé, refus passager) : le fichier n'est pas en cause, la page le
 * rouvre au même endroit.
 */
fun isNetworkError(errorCode: Int) = errorCode in 2000..2999

/** Piste demandée par la page, numérotée comme dans mpv : « no » (aucune), ou un numéro à partir de 1. */
sealed interface TrackChoice {
  data object Off : TrackChoice
  /** Position dans les pistes de ce type (à partir de 0). */
  data class At(val index: Int) : TrackChoice

  companion object {
    /** Rien pour une valeur illisible (ou 0) : la sélection reste telle quelle. */
    fun parse(value: String): TrackChoice? {
      if (value == "no") return Off
      val n = value.toIntOrNull() ?: return null
      return if (n >= 1) At(n - 1) else null
    }
  }
}

/**
 * Comme Moonfin : au démarrage à froid, la sortie audio peut répondre qu'elle n'accepte rien tel quel, le temps que
 * la liaison HDMI avec l'ampli s'établisse — le son serait alors décodé ici, sans Dolby ni DTS. La dernière réponse
 * valable est gardée (pour ce système : une mise à jour l'efface) et reprise dans les minutes qui suivent le
 * démarrage, si la réponse du moment est vide. Une vraie réponse, même différente (barre de son débranchée), la
 * remplace : elle n'est jamais écrasée par une réponse vide.
 */
object AudioMemory {
  /** Après le démarrage de l'appareil, la liaison HDMI peut ne pas être encore établie. */
  const val BOOT_WINDOW_MS = 10 * 60 * 1000L

  sealed interface Choice
  /** La sortie accepte des formats tels quels : on les garde en mémoire, et on la laisse répondre elle-même. */
  data class Remember(val encodings: List<Int>, val channels: Int) : Choice
  /** Rien à reprendre : la réponse du moment fait foi. */
  data object Live : Choice
  /** Réponse vide juste après le démarrage : on reprend la dernière valable (le son décodé ici reste possible). */
  data class Saved(val encodings: IntArray, val channels: Int) : Choice {
    override fun equals(other: Any?) = other is Saved && encodings.contentEquals(other.encodings) && channels == other.channels
    override fun hashCode() = 31 * encodings.contentHashCode() + channels
  }

  /**
   * `liveEncodings` : formats que la sortie accepte tels quels en ce moment ; `savedEncodings` : ceux gardés, séparés
   * par des virgules, pour le système `savedBuild`.
   */
  fun choose(
    liveEncodings: List<Int>,
    liveChannels: Int,
    sinceBootMs: Long,
    build: String,
    savedBuild: String?,
    savedEncodings: String?,
    savedChannels: Int,
  ): Choice {
    if (liveEncodings.isNotEmpty()) return Remember(liveEncodings, liveChannels)
    if (sinceBootMs > BOOT_WINDOW_MS || savedBuild != build) return Live
    val saved = savedEncodings?.split(",")?.mapNotNull { it.toIntOrNull() } ?: return Live
    if (saved.isEmpty()) return Live
    return Saved((listOf(C.ENCODING_PCM_16BIT) + saved).toIntArray(), savedChannels)
  }
}

/**
 * L'écran reste-t-il allumé ? Tant que la lecture est demandée (en cours, ou en chargement), pas en pause ni une
 * fois le fichier fini : sur un téléviseur OLED, une image fixe ne doit pas empêcher l'économiseur d'écran, et un
 * téléphone en pause doit pouvoir s'éteindre.
 */
fun keepsScreenOn(playWhenReady: Boolean, state: Int): Boolean =
  playWhenReady && (state == androidx.media3.common.Player.STATE_READY || state == androidx.media3.common.Player.STATE_BUFFERING)

/**
 * Mémoire tampon du lecteur vidéo, en octets, d'après la mémoire que l'appareil accorde à Maku (`memoryClassMb`).
 * Le réglage par défaut du lecteur (jusqu'à 144 Mo) est pris sur cette mémoire-là : un téléviseur qui en accorde
 * 192 Mo y laissait les trois quarts avec un film à très haut débit, au risque de s'arrêter faute de mémoire.
 * Jamais plus de 45 % de la mémoire accordée, jamais moins de 32 Mo, et jamais plus que le réglage par défaut.
 */
fun videoBufferBytes(memoryClassMb: Int): Int {
  val mb = (memoryClassMb * 45 / 100).coerceIn(MIN_VIDEO_BUFFER_MB, DEFAULT_VIDEO_BUFFER_MB)
  return mb * 1024 * 1024
}

const val MIN_VIDEO_BUFFER_MB = 32
/** Réglage par défaut du lecteur : 131 Mo pour l'image et 13 Mo pour le son. */
const val DEFAULT_VIDEO_BUFFER_MB = 144

/**
 * Commandes du service de musique (MediaService.kt) : celles de la notification, de la voiture ou d'un casque.
 * Le service est visible des autres applications (Android Auto doit pouvoir s'y relier) : une action qui n'est
 * pas l'une de celles-ci est ignorée, et rien d'autre n'est jamais écrit dans le script envoyé à la page.
 */
object MediaActions {
  private val SIMPLE = setOf("play", "pause", "next", "previous", "stop", "shuffle")
  /** Position en millisecondes : des chiffres seulement, et pas plus qu'un `Long` n'en contient. */
  private val SEEK = Regex("""seek:\d{1,15}""")

  /** L'action, si c'en est une ; sinon rien. */
  fun valid(action: String?): String? = action?.takeIf { it in SIMPLE || SEEK.matches(it) }

  /** Script qui transmet l'action à la page, ou rien si elle n'est pas reconnue. */
  fun script(action: String?): String? = valid(action)?.let { "window.__plexrMedia && window.__plexrMedia('$it')" }

  /**
   * L'application `client` peut-elle parcourir la bibliothèque et y lancer une lecture ? Maku lui-même, celles de la
   * liste (Android Auto, l'Assistant) et le système. Les autres gardent les commandes de la lecture en cours
   * (pause, suivant…), comme un casque, mais ne font rien jouer.
   */
  fun trusted(client: String?, own: String, allowed: Collection<String>, uid: Int, systemUid: Int): Boolean =
    uid == systemUid || (client != null && (client == own || client in allowed))
}

/**
 * Porte du pont entre la page et Android (`MakuBridge`).
 *
 * Android montre l'objet du pont à toute page affichée dans le WebView, y compris dans un cadre : la bande-annonce
 * d'un autre site pouvait donc lire le journal, piloter le lecteur ou ouvrir le partage. La page de Maku tire une
 * clé au hasard et la présente en tout premier, avant d'afficher quoi que ce soit ; cette clé est retenue, aucune
 * autre ne le sera, et chaque méthode du pont la demande. Un cadre ne peut ni la lire (elle vit dans la page de
 * Maku, d'une autre origine) ni en présenter une autre.
 */
class BridgeGate {
  private var key: String? = null

  /** Première clé présentée : retenue. Ensuite : vrai pour elle seule (la page rechargée la présente de nouveau). */
  @Synchronized
  fun claim(candidate: String?): Boolean {
    if (candidate == null || !KEY.matches(candidate)) return false
    val current = key ?: return true.also { key = candidate }
    return same(current, candidate)
  }

  @Synchronized
  fun allows(candidate: String?): Boolean {
    val current = key ?: return false
    return candidate != null && same(current, candidate)
  }

  private fun same(a: String, b: String) = java.security.MessageDigest.isEqual(a.toByteArray(), b.toByteArray())

  private companion object {
    /** 128 bits au moins, en hexadécimal. */
    val KEY = Regex("[0-9a-f]{32,64}")
  }
}

/** Icône du lanceur aux couleurs du thème : une entrée par couleur dans AndroidManifest.xml, une seule active. */
object DeviceRules {
  /**
   * L'appareil tel que Maku se présente aux serveurs, « sorte|modèle|version d'Android » (lu par device.rs) :
   * « Fire TV|AFTKA|11 », « Android phone|Samsung SM-S918B|15 ». Jamais le nom donné par son propriétaire. `width` : plus petit côté de
   * l'écran, en dp ; une tablette en a au moins 600.
   */
  fun describe(tv: Boolean, width: Int, manufacturer: String, model: String, version: String): String {
    val brand = manufacturer.trim().replaceFirstChar { it.uppercase() }
    val amazon = brand.equals("Amazon", ignoreCase = true)
    val kind = when {
      tv && amazon -> "Fire TV"
      tv -> "Android TV"
      width >= 600 -> "Android tablet"
      else -> "Android phone"
    }
    val name = model.trim()
    // La marque, sauf si le modèle la donne déjà (« OnePlus KB2003 »), ou si la sorte d'appareil la dit (Fire TV).
    return kind + "|" + (if (name.startsWith(brand, ignoreCase = true) || (tv && amazon)) name else "$brand $name".trim()) + "|" + version
  }
}

object IconRules {
  val THEMES = listOf("jaune", "rouge", "vert", "violet", "azur", "corail", "lagon")

  /** Entrée du lanceur active à l'installation (AndroidManifest.xml). */
  const val DEFAULT = "jaune"

  /**
   * Entrées du lanceur à changer pour la couleur `theme` : la nouvelle d'abord, pour que le lanceur ne se retrouve jamais
   * sans Maku ; rien quand l'icône est déjà la bonne.
   */
  fun changes(theme: String, enabled: (String) -> Boolean): List<Pair<String, Boolean>> =
    if (theme !in THEMES) emptyList() else THEMES.sortedBy { it != theme }.filter { enabled(it) != (it == theme) }.map { it to (it == theme) }

  /**
   * Peut-on changer l'icône, Maku passant à l'arrière-plan ? Android peut alors fermer Maku : pas pendant une musique
   * ou une vidéo, ni quand l'activité se recrée, ni pendant l'installation d'une mise à jour. Ce sera la fois suivante.
   */
  fun mayApply(music: Boolean, video: Boolean, recreating: Boolean, installing: Boolean) = !music && !video && !recreating && !installing
}

/**
 * Ce que la page peut demander à l'appareil (MainActivity.kt) : un nom d'image à partager, un APK à installer.
 * Le pont est visible de toute page affichée dans Maku (voir BridgeGate, qui le ferme aux autres) : en plus, rien
 * de ce qu'il reçoit ne doit pouvoir désigner un autre fichier que ceux prévus.
 */
object BridgeRules {
  private val NAME = Regex("[A-Za-z0-9_-]{1,40}")

  /** Nom de l'image partagée : lettres, chiffres et tirets ; sinon un nom fixe (jamais un chemin). */
  fun shareName(name: String?): String = name?.takeIf { NAME.matches(it) } ?: "maku"

  /** L'APK à installer est-il bien une mise à jour téléchargée par Maku (dossier `updates` de son cache) ? */
  fun isUpdateApk(path: String?, cacheDir: java.io.File): Boolean {
    if (path.isNullOrEmpty() || !path.endsWith(".apk", ignoreCase = true)) return false
    val updates = runCatching { java.io.File(cacheDir, "updates").canonicalFile }.getOrNull() ?: return false
    val file = runCatching { java.io.File(path).canonicalFile }.getOrNull() ?: return false
    return file.parentFile == updates
  }
}

/**
 * Ce que le journal de diagnostic (DiagLog.kt) retire d'une ligne avant de l'écrire : adresses de serveur (le chemin
 * est gardé, il dit si le serveur convertit), jetons, adresses IP, identifiants et chemins de fichiers.
 */
object DiagClean {
  private val URL = Regex("""https?://[^/\s"'<>]+(/[^\s"'<>?]*)?(\?[^\s"'<>]*)?""")
  private val FILE = Regex("""file://[^\s"'<>]+""")
  private val SECRET = Regex("""(?i)(api_?key|x-plex-token|token|accesstoken|deviceid|userid|playsessionid|mediasourceid)=[^&\s"']+""")
  /** Un jeton écrit autrement qu'en « clé=valeur » : en-tête (« X-Plex-Token: … ») ou JSON (« "AccessToken":"…" »). */
  private val HEADER = Regex("""(?i)(x-plex-token|x-emby-token|x-mediabrowser-token|x-maku-token|access_?token|api_?key|authorization)["']?\s*:\s*["']?[^\s"',;}]+""")
  private val IP = Regex("""\b\d{1,3}(\.\d{1,3}){3}\b""")
  /** IPv6 : au moins quatre groupes (une heure « 20:12:34 » n'en a que trois), ou la forme abrégée « :: ». */
  private val IP6 = Regex("""(?i)(?<![0-9a-f:.])(?:(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,6}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,5})?)(?![0-9a-f:])""")
  /** Identifiants : de 32 à 64 chiffres hexadécimaux (Jellyfin, Plex), ou un UUID avec ses tirets. */
  private val ID = Regex("""(?i)\b[0-9a-f]{32,64}\b|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b""")

  /** `hosts` : noms de serveur déjà vus, masqués aussi hors d'une adresse (« Unable to resolve host … »). */
  fun clean(text: String, hosts: Collection<String> = emptyList()): String = text
    .replace(URL) { "<serveur>" + (it.groupValues[1].ifEmpty { "/" }) }
    .replace(FILE, "<fichier>")
    .let { t -> hosts.fold(t) { acc, h -> acc.replace(h, "<serveur>", ignoreCase = true) } }
    .replace(SECRET) { it.value.substringBefore('=') + "=…" }
    .replace(HEADER) { it.groupValues[1] + ": …" }
    .replace(ID, "<id>")
    .replace(IP, "<ip>")
    .replace(IP6, "<ip>")
}

/**
 * Maku ne répond plus : un fil (le fil principal, qui reçoit les touches et pilote le lecteur, ou celui du journal)
 * n'a pas traité la petite tâche qu'on lui a confiée depuis `limitMs`. Appelée toutes les secondes par le fil de
 * surveillance (DiagLog.kt) ; `answered` : la dernière tâche a été traitée. Chaque appel dit ce qui vient de changer,
 * ou rien, et s'il faut confier une nouvelle tâche.
 *
 * Un écart de plus de `frozenGapMs` entre deux appels veut dire que toute l'application était suspendue (téléviseur
 * en veille, Android qui gèle Maku en arrière-plan) : l'attente repart de zéro, ce n'est pas un blocage de Maku.
 */
class HangWatch(private val limitMs: Long = 5_000, private val frozenGapMs: Long = 3_000) {
  sealed interface Event
  /** Pas de réponse depuis `ms`. */
  data class Hung(val ms: Long) : Event
  /** Réponse revenue après un blocage signalé, qui a duré `ms`. */
  data class Recovered(val ms: Long) : Event

  data class Step(val event: Event?, val ask: Boolean)

  private var askedAt = -1L
  private var lastCheck = -1L
  private var reported = false

  fun check(now: Long, answered: Boolean): Step {
    val suspended = lastCheck >= 0 && now - lastCheck > frozenGapMs
    lastCheck = now
    if (askedAt < 0) {
      askedAt = now
      return Step(null, true)
    }
    if (answered) {
      val event = if (reported) Recovered(now - askedAt) else null
      reported = false
      askedAt = now
      return Step(event, true)
    }
    if (suspended && !reported) {
      askedAt = now
      return Step(null, false)
    }
    if (!reported && now - askedAt >= limitMs) {
      reported = true
      return Step(Hung(now - askedAt), false)
    }
    return Step(null, false)
  }
}

/**
 * Décodeurs vidéo proposés à ExoPlayer, dans l'ordre d'essai. Pour le MPEG-4 « Part 2 » (anciennes vidéos DivX et
 * Xvid, souvent en petite définition), le décodeur logiciel d'Android passe avant celui de la puce : sur un
 * téléviseur MediaTek, le décodeur de la puce vidait la mémoire de l'appareil (200 Mo toutes les 30 s) sur un fichier
 * de ce type, jusqu'à figer la TV. Celui de la puce reste en secours, si le logiciel ne s'ouvre pas. Les autres
 * formats gardent l'ordre d'Android (décodeur de la puce d'abord).
 */
fun <T> softwareFirst(mime: String?, decoders: List<T>, software: (T) -> Boolean): List<T> =
  if (mime != MimeTypes.VIDEO_MP4V) decoders else decoders.sortedBy { if (software(it)) 0 else 1 }

/**
 * Mémoire de l'appareil qui s'effondre pendant une vidéo, alors que celle de Maku reste stable : c'est le système
 * (un décodeur de la puce, le plus souvent) qui la consomme, et l'appareil finit par se figer. Sur un téléviseur
 * MediaTek, la mémoire libre est passée de 626 à 164 Mo en une minute avant que la TV ne redémarre d'elle-même.
 *
 * Signalé une fois par lecture quand il reste moins de `floorMb` libres, après une chute d'au moins `dropMb` en
 * `windowMs` au plus, pendant laquelle Maku a grossi de moins de `ownGrowthMb`. Les relevés des `warmUpMs` premières
 * millisecondes sont ignorés : les décodeurs réservent leur mémoire à l'ouverture du fichier.
 */
class MemoryGuard(
  private val floorMb: Long = 200,
  private val dropMb: Long = 200,
  private val windowMs: Long = 60_000,
  private val ownGrowthMb: Long = 50,
  private val warmUpMs: Long = 30_000,
) {
  data class Collapse(val freeMb: Long, val droppedMb: Long, val overMs: Long, val ownGrowthMb: Long)

  private data class Sample(val at: Long, val freeMb: Long, val ownMb: Long)

  private val samples = ArrayDeque<Sample>()
  private var openedAt = -1L
  private var fired = false

  /** Nouvelle lecture (ou relance par le serveur) : la surveillance repart de zéro. */
  fun reset(now: Long) {
    samples.clear()
    openedAt = now
    fired = false
  }

  /** `freeMb` : mémoire libre de l'appareil ; `ownMb` : mémoire utilisée par Maku (Java et natif). */
  fun update(now: Long, freeMb: Long, ownMb: Long): Collapse? {
    if (fired || openedAt < 0 || now - openedAt < warmUpMs) return null
    samples.addLast(Sample(now, freeMb, ownMb))
    while (now - samples.first().at > windowMs) samples.removeFirst()
    if (freeMb >= floorMb) return null
    val top = samples.maxBy { it.freeMb }
    val dropped = top.freeMb - freeMb
    val grown = ownMb - top.ownMb
    if (dropped < dropMb || grown >= ownGrowthMb) return null
    fired = true
    return Collapse(freeMb, dropped, now - top.at, grown)
  }
}

/**
 * Android Auto dans le journal de diagnostic : chaque étape (adresse essayée, liste, pochette) avec sa durée, pour
 * voir en voiture où part le temps. Une adresse n'y est jamais écrite : seulement son genre (locale ou non, plage
 * privée, publique), ce qui suffit à comprendre pourquoi elle ne répond pas hors de la maison.
 */
object AutoTrace {
  /** « https · plex.direct · privée (10.x) · port 32400 », sans le nom ni l'adresse. */
  fun address(uri: String): String {
    val m = Regex("""^(https?)://(\[[^\]]+\]|[^/:]+)(?::(\d+))?""").find(uri) ?: return "adresse illisible"
    val (scheme, host, port) = m.destructured
    val direct = host.endsWith(".plex.direct")
    // Adresse sécurisée de Plex : l'IP est dans le premier mot du nom (« 10-0-0-2.<identifiant>.plex.direct »).
    val ip = if (direct) host.substringBefore('.').replace('-', '.') else host
    return listOfNotNull(scheme, "plex.direct".takeIf { direct }, range(ip), port.takeIf { it.isNotEmpty() }?.let { "port $it" }).joinToString(" · ")
  }

  private fun range(host: String): String {
    val n = host.split('.').map { it.toIntOrNull() }
    if (n.size != 4 || n.any { it == null || it !in 0..255 }) return if (':' in host) "IPv6" else "nom de domaine"
    val (a, b) = n[0]!! to n[1]!!
    return when {
      a == 10 -> "privée (10.x)"
      a == 172 && b in 16..31 -> "privée (172.16-31)"
      a == 192 && b == 168 -> "privée (192.168)"
      a == 100 && b in 64..127 -> "privée (100.64-127, VPN ou opérateur)"
      a == 127 -> "cet appareil"
      else -> "publique"
    }
  }

  /** Une adresse essayée : « locale · https · … : répond en 120 ms ». */
  fun probe(role: String, uri: String, ok: Boolean, ms: Long) =
    "Android Auto : adresse $role · ${address(uri)} : ${if (ok) "répond" else "ne répond pas"} en $ms ms"

  /** Une liste demandée par la voiture : son genre seulement (« album », sans le numéro du titre). */
  /** Rien pour une liste relue depuis la mémoire (`cached`) : la voiture les redemande à chaque retour sur un onglet. */
  fun list(id: String, count: Int, ms: Long, cached: Boolean = false): String? =
    if (cached) null else "Android Auto : liste « ${kind(id)} » : $count éléments en $ms ms"

  fun failed(what: String, error: Throwable, ms: Long) =
    "✖ Android Auto : $what : ${error.javaClass.simpleName}${error.message?.let { " ($it)" } ?: ""} après $ms ms"

  fun kind(id: String) = id.substringBefore(':')

  /** Une pochette ne vaut une ligne que si elle a tardé ; les autres sont comptées. */
  const val SLOW_ART_MS = 1_000L
}

/** Taille d'une page demandée au serveur, et plafond d'une liste envoyée à la voiture. */
const val AUTO_PAGE = 500
const val AUTO_MAX = 5_000

/**
 * Une liste du serveur lue page par page, jusqu'au bout ou jusqu'à `max` éléments : une bibliothèque de plus de
 * `pageSize` albums ou artistes ne s'arrête plus à la première page. `fetch(début, taille)` renvoie la page et le
 * nombre total d'éléments annoncé par le serveur.
 */
fun <T> allPages(pageSize: Int, max: Int, fetch: (start: Int, size: Int) -> Pair<List<T>, Int>): List<T> {
  val all = ArrayList<T>()
  while (all.size < max) {
    val (page, total) = fetch(all.size, minOf(pageSize, max - all.size))
    all += page
    if (page.isEmpty() || all.size >= total) break
  }
  return all.take(max)
}

/**
 * Adresses qui n'ont pas répondu, pour le journal : une seule ligne pour toutes (un serveur en annonce souvent une
 * quinzaine, toutes muettes hors de la maison), avec leur rôle et la durée de la plus lente.
 */
class SilentAddresses {
  private val roles = LinkedHashMap<String, Int>()
  private var slowest = 0L

  fun add(role: String, ms: Long) {
    roles[role] = (roles[role] ?: 0) + 1
    if (ms > slowest) slowest = ms
  }

  /** La ligne du journal, ou rien si toutes ont répondu ; les adresses comptées sont alors oubliées. */
  fun summary(): String? {
    val count = roles.values.sum()
    if (count == 0) return null
    val detail = roles.entries.joinToString(", ") { if (it.value == 1) it.key else "${it.key} × ${it.value}" }
    val text = "Android Auto : $count adresse${if (count > 1) "s" else ""} sans réponse ($detail), ${if (count > 1) "la plus lente " else ""}en $slowest ms"
    roles.clear()
    slowest = 0
    return text
  }
}

/**
 * Adresses du serveur essayées toutes en même temps (PlexLibrary). Elles sont rangées de la meilleure à la moins
 * bonne : celle enregistrée par Maku, puis les locales, la distante, le relais. La meilleure qui répond est retenue
 * dès que toutes celles d'avant ont dit non ; et pour ne pas attendre des adresses qui ne répondront jamais (celles
 * de la maison, une fois en voiture : 3 s chacune), `graceMs` après la première réponse on prend la meilleure de
 * celles qui ont répondu. `now` : une horloge qui ne recule pas.
 */
class AddressRace(private val graceMs: Long = 500) {
  private val answers = ArrayList<Boolean?>()
  private var firstYes: Long? = null
  private var closed = false

  /** Une adresse de plus à essayer ; renvoie son rang. */
  fun add(): Int {
    answers += null
    return answers.size - 1
  }

  /** Plus aucune adresse ne s'ajoutera (la liste de plex.tv est arrivée, ou n'arrivera pas). */
  fun close() {
    closed = true
  }

  fun answer(index: Int, ok: Boolean, now: Long) {
    answers[index] = ok
    if (ok && firstYes == null) firstYes = now
  }

  /** Rang de l'adresse à retenir, ou rien : il faut encore attendre. */
  fun pick(now: Long): Int? {
    val best = answers.indexOf(true)
    if (best < 0) return null
    val betterPending = (0 until best).any { answers[it] == null }
    return if (!betterPending || now - firstYes!! >= graceMs) best else null
  }

  /** Toutes ont répondu non, et aucune autre ne viendra. */
  val lost get() = closed && answers.all { it == false }

  /** Attente avant de redemander `pick` sans nouvelle réponse : le reste du délai de grâce, sinon une seconde. */
  fun waitMs(now: Long): Long = firstYes?.let { (graceMs - (now - it)).coerceAtLeast(1) } ?: 1_000
}

/**
 * La réponse à `/identity` est-elle celle du serveur `machineId` ? La question part sans jeton : sur un autre réseau,
 * la même adresse locale peut être celle d'une autre machine, qui ne doit ni recevoir le jeton ni être prise pour le
 * serveur (même règle que l'application, `answers_as` dans plex.rs).
 */
fun isPlexServer(identity: String, machineId: String): Boolean = machineId.isNotEmpty() && runCatching {
  org.json.JSONObject(identity).getJSONObject("MediaContainer").optString("machineIdentifier") == machineId
}.getOrDefault(false)

/**
 * Listes déjà lues, gardées quelques minutes : la voiture redemande les mêmes onglets à chaque connexion (elle, puis
 * l'assistant vocal), et à chaque retour sur un dossier. `now` : une horloge qui ne recule pas.
 */
class ListCache<T>(private val ttlMs: Long = 5 * 60_000L) {
  private val entries = HashMap<String, Pair<Long, T>>()

  @Synchronized fun get(key: String, now: Long): T? = entries[key]?.takeIf { now - it.first < ttlMs }?.second

  @Synchronized fun put(key: String, now: Long, value: T) {
    entries[key] = now to value
  }

  @Synchronized fun clear() = entries.clear()
}

/**
 * Hauteur des sous-titres dans l'image, d'après le réglage de Maku : la ligne (0 : en haut, 1 : en bas) et le bord du
 * texte qui s'y pose (0 : le haut, 1 : le milieu). `null` : en bas, là où le sous-titre se place de lui-même.
 */
fun subtitleLine(position: String): Pair<Float, Int>? = when (position) {
  "top" -> 0.06f to 0
  "center" -> 0.5f to 1
  else -> null
}

/** Taille de sous-titre demandée (en pour cent), ramenée à ce que Maku propose. */
fun subtitleScale(percent: Int): Float = percent.coerceIn(50, 200) / 100f

/** Accueil de la voiture : une rangée de playlists, puis les albums ajoutés récemment. */
const val AUTO_HOME_PLAYLISTS = 3

/**
 * Les playlists de l'accueil de la voiture : les dernières écoutées d'abord (`lastPlayed`, plus grand = plus
 * récent), celles jamais écoutées ensuite, dans l'ordre du serveur.
 */
fun <T, K : Comparable<K>> homePlaylists(all: List<T>, count: Int, lastPlayed: (T) -> K): List<T> =
  all.sortedByDescending(lastPlayed).take(count)

/**
 * Bouton « aléatoire » de la voiture, avec la même règle que celui de la page (`toggleShuffle`) : seuls les morceaux à
 * venir changent de place ; celui en cours et ceux déjà écoutés restent où ils sont. Chaque fonction rend le nouvel
 * ordre de la file : `ordre[k]` est le rang actuel du morceau qui passe en `k`.
 */
object ShuffleOrder {
  fun on(size: Int, current: Int, random: kotlin.random.Random = kotlin.random.Random): List<Int> {
    val order = (0 until size).toList()
    return order.take(current + 1) + order.drop(current + 1).shuffled(random)
  }

  /** `origin[k]` : rang d'origine du morceau maintenant en `k`. Les morceaux à venir reprennent cet ordre-là. */
  fun off(origin: List<Int>, current: Int): List<Int> {
    val order = origin.indices.toList()
    return order.take(current + 1) + order.drop(current + 1).sortedBy { origin[it] }
  }
}

/**
 * Dernière file de lecture de la voiture, gardée sur le téléphone : à la connexion suivante, le dernier morceau est
 * proposé en pause (la mini-barre de lecture d'Android Auto s'affiche) et « lecture » reprend là où il s'était
 * arrêté. Elle ne vaut que pour le serveur et le compte qui l'ont produite.
 */
object AutoResume {
  fun encode(server: String, tracks: List<MusicTrack>): String = org.json.JSONObject()
    .put("server", server)
    .put("tracks", org.json.JSONArray(tracks.map {
      org.json.JSONObject().put("id", it.id).put("title", it.title).put("artist", it.artist).put("album", it.album)
        .put("durationMs", it.durationMs).put("thumb", it.thumb ?: org.json.JSONObject.NULL).put("source", it.source)
    }))
    .toString()

  /** La file gardée, ou rien : fichier absent ou illisible, autre serveur, file vide. */
  fun decode(json: String?, server: String): List<MusicTrack>? = runCatching {
    val o = org.json.JSONObject(json ?: return null)
    if (server.isEmpty() || o.getString("server") != server) return null
    val list = o.getJSONArray("tracks")
    (0 until list.length()).map { list.getJSONObject(it) }.map {
      MusicTrack(
        it.getString("id"), it.getString("title"), it.getString("artist"), it.getString("album"), it.getLong("durationMs"),
        if (it.isNull("thumb")) null else it.getString("thumb"), it.getString("source"),
      )
    }.takeIf { it.isNotEmpty() }
  }.getOrNull()

  /** Morceau par lequel reprendre : le rang gardé, ramené dans la file si elle a raccourci. */
  fun index(saved: Int, size: Int): Int = saved.coerceIn(0, size - 1)
}
