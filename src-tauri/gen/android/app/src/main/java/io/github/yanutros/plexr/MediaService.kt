package io.github.yanutros.plexr

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.util.Log
import android.support.v4.media.MediaBrowserCompat
import android.support.v4.media.MediaDescriptionCompat
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import android.webkit.WebView
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.media.MediaBrowserServiceCompat
import androidx.media.MediaSessionManager
import androidx.media.app.NotificationCompat.MediaStyle
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import org.json.JSONObject
import java.net.URL
import kotlin.concurrent.thread

/**
 * Musique hors de la page. Deux sources :
 * - la page (élément <audio>) : ce service la garde en vie quand Maku est quitté et l'expose à
 *   Android par une session média — notification avec pochette et commandes, écran de verrouillage,
 *   casque Bluetooth, écran de la voiture. Les commandes repartent vers la page (`window.__plexrMedia`) ;
 * - Android Auto : la voiture parcourt la bibliothèque musicale (MusicLibrary : Plex, Jellyfin ou Emby) et ce qu'elle lance
 *   est lu ici, par ExoPlayer, même si Maku n'est pas ouvert. La page s'arrête alors, et
 *   inversement une musique lancée depuis la page reprend la main.
 */
class MediaService : MediaBrowserServiceCompat() {
  companion object {
    private const val CHANNEL = "playback"
    private const val NOTIFICATION_ID = 1

    /**
     * Icônes standard d'Android Auto pour l'aléatoire (media3 : MediaConstants.EXTRAS_KEY_COMMAND_BUTTON_ICON_COMPAT,
     * CommandButton.ICON_SHUFFLE_ON et ICON_SHUFFLE_OFF), sans embarquer media3-session pour trois constantes.
     */
    private const val ICON_KEY = "androidx.media3.session.EXTRAS_KEY_COMMAND_BUTTON_ICON_COMPAT"
    private const val ICON_SHUFFLE_ON = 57411
    private const val ICON_SHUFFLE_OFF = 1040452

    /** Applications autorisées à parcourir la bibliothèque : Android Auto, l'Assistant, le système. */
    private val BROWSERS = AutoItems.ART_READERS + listOf("com.google.android.googlequicksearchbox", "com.google.android.carassistant")

    var instance: MediaService? = null
      private set

    /** Page qui reçoit les commandes (posée par MainActivity). */
    var webView: WebView? = null

    /** La page joue une musique (et non en pause). */
    val playing: Boolean
      get() = instance?.let { it.player == null && it.state.optBoolean("playing") } == true

    /**
     * État de la page en attente du démarrage du service. Il ne voyage pas dans l'Intent : le service est visible
     * des autres applications, qui pourraient y glisser le leur.
     */
    @Volatile
    private var pending: String? = null

    /** État envoyé par la page (JSON : title, artist, album, art, playing, position, duration, shuffled). */
    fun update(context: Context, json: String) {
      val service = instance
      if (service == null) {
        pending = json
        ContextCompat.startForegroundService(context, Intent(context, MediaService::class.java))
      } else {
        service.handler.post { service.fromPage(JSONObject(json)) }
      }
    }

    /** La page n'a plus rien à jouer (sans effet si la voiture a lancé sa propre lecture). */
    fun stop() {
      instance?.let { it.handler.post { if (it.player == null) it.stopPlayback() } }
    }

    /** Commande vers la page : play, pause, next, previous, stop, shuffle, seek:<ms>. */
    fun dispatch(action: String) {
      val script = MediaActions.script(action) ?: return
      webView?.post { webView?.evaluateJavascript(script, null) }
    }
  }

  private val handler = Handler(Looper.getMainLooper())
  private val library: AutoLibrary by lazy { AutoLibrary.shared(this) }

  /** Dernière file de la voiture, proposée en pause à la connexion (AutoResume) : morceaux, rang, position. */
  private var resume: Triple<List<MusicTrack>, Int, Long>? = null
  private val resumeFile by lazy { java.io.File(filesDir, "auto-resume.json") }
  private val resumePrefs by lazy { getSharedPreferences("maku.auto", Context.MODE_PRIVATE) }
  private lateinit var session: MediaSessionCompat
  private var state = JSONObject()
  private var artUrl: String? = null
  private var art: Bitmap? = null

  // Lecture lancée depuis la voiture.
  private var player: ExoPlayer? = null
  private var queue: List<MusicTrack> = emptyList()
  private var queueArt: List<String> = emptyList()
  /** Rang d'origine de chaque morceau de la file, pour retrouver l'ordre en coupant l'aléatoire. */
  private var queueOrigin: List<Int> = emptyList()
  private var shuffled = false
  private var lastTimeline = 0L
  private var activeItem = MediaSessionCompat.QueueItem.UNKNOWN_ID.toLong()

  override fun onCreate() {
    super.onCreate()
    // La voiture peut démarrer Maku sans l'application : le journal s'ouvre ici aussi.
    DiagLog.init(this)
    DiagLog.log("Android Auto : service de musique démarré (${network()})")
    instance = this
    session = MediaSessionCompat(this, "Maku").apply {
      setCallback(object : MediaSessionCompat.Callback() {
        override fun onPlay() = command("play")
        override fun onPause() = command("pause")
        override fun onSkipToNext() = command("next")
        override fun onSkipToPrevious() = command("previous")
        override fun onStop() = command("stop")
        override fun onSeekTo(pos: Long) = command("seek:$pos")
        // Bouton de la voiture (et des commandes d'Android) : l'aléatoire, seule action ajoutée aux boutons ordinaires.
        override fun onCustomAction(action: String?, extras: Bundle?) {
          if (action == "shuffle") command(action)
        }
        override fun onSkipToQueueItem(id: Long) {
          player?.seekTo(id.toInt(), 0)
        }
        override fun onPlayFromMediaId(mediaId: String, extras: Bundle?) {
          if (fromTrustedController()) playNative { library.queue(mediaId) }
        }
        override fun onPlayFromSearch(query: String?, extras: Bundle?) {
          if (fromTrustedController()) playNative { library.search(query.orEmpty()) }
        }
      })
      setSessionActivity(
        PendingIntent.getActivity(
          this@MediaService, 0,
          Intent(this@MediaService, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
          PendingIntent.FLAG_IMMUTABLE,
        ),
      )
      isActive = true
    }
    sessionToken = session.sessionToken
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      getSystemService(NotificationManager::class.java).createNotificationChannel(
        NotificationChannel(CHANNEL, getString(R.string.app_name), NotificationManager.IMPORTANCE_LOW),
      )
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // Boutons de la notification : les commandes de lecture, rien d'autre (une autre application peut aussi
    // envoyer un Intent à ce service).
    MediaActions.valid(intent?.action)?.let { command(it) }
    pending?.let { json ->
      pending = null
      runCatching { fromPage(JSONObject(json)) }
    }
    return START_NOT_STICKY
  }

  /** Commande de la notification, de la voiture ou d'un casque : vers la lecture en cours. */
  private fun command(action: String) {
    // Rien ne joue et le dernier morceau de la voiture est proposé : « lecture » le reprend où il s'était arrêté,
    // « suivant » et « précédent » lancent son voisin.
    val offered = resume?.takeIf { player == null && state.optBoolean("restored") && fromTrustedController() }
    if (offered != null && action in listOf("play", "next", "previous")) {
      val (tracks, index, position) = offered
      val step = if (action == "next") 1 else if (action == "previous") -1 else 0
      val start = AutoResume.index(index + step, tracks.size)
      DiagLog.log("Android Auto : reprise du dernier morceau")
      return playNative(if (start == index && step == 0) position else 0) { tracks to start }
    }
    val p = player ?: return dispatch(action)
    when {
      action == "play" -> p.play()
      action == "pause" -> p.pause()
      action == "next" -> p.seekToNextMediaItem()
      action == "previous" -> if (p.currentPosition > 3000) p.seekTo(0) else p.seekToPreviousMediaItem()
      action == "stop" -> stopPlayback()
      action == "shuffle" -> shuffleNative(p)
      action.startsWith("seek:") -> p.seekTo(action.removePrefix("seek:").toLong())
    }
  }

  private fun fromPage(next: JSONObject) {
    if (player != null) {
      // Une musique lancée depuis la page remplace celle de la voiture.
      if (!next.optBoolean("playing")) return
      stopNative()
    }
    applyState(next)
  }

  // ---------- Android Auto : bibliothèque ----------

  /**
   * La commande reçue par la session vient-elle d'une application reconnue ? Un client quelconque peut se relier au
   * service (il y trouve une bibliothèque vide) et garde les commandes de la lecture en cours, mais ne fait rien
   * jouer. Avant Android 9, l'appelant n'est pas connu : la commande passe, comme avant.
   */
  private fun fromTrustedController(): Boolean {
    val info = runCatching { session.currentControllerInfo }.getOrNull() ?: return true
    if (info.packageName == MediaSessionManager.RemoteUserInfo.LEGACY_CONTROLLER) return true
    return MediaActions.trusted(info.packageName, packageName, BROWSERS, info.uid, Process.SYSTEM_UID)
  }

  /** Wi-Fi, réseau mobile… : en voiture, les adresses de la maison ne répondent pas. */
  private fun network(): String = runCatching {
    val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as android.net.ConnectivityManager
    val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return "sans réseau"
    listOfNotNull(
      "Wi-Fi".takeIf { caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) },
      "réseau mobile".takeIf { caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_CELLULAR) },
      "VPN".takeIf { caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_VPN) },
    ).joinToString(" + ").ifEmpty { "autre réseau" }
  }.getOrDefault("réseau inconnu")

  override fun onGetRoot(clientPackageName: String, clientUid: Int, rootHints: Bundle?): BrowserRoot {
    val trusted = MediaActions.trusted(clientPackageName, packageName, BROWSERS, clientUid, Process.SYSTEM_UID)
    DiagLog.log("Android Auto : ${if (trusted) "connexion" else "connexion refusée"} de $clientPackageName (${network()})")
    return BrowserRoot(
      if (trusted) "root" else "empty",
      Bundle().apply {
        putInt("android.media.browse.CONTENT_STYLE_BROWSABLE_HINT", 1)
        putInt("android.media.browse.CONTENT_STYLE_PLAYABLE_HINT", 1)
      },
    )
  }

  override fun onLoadChildren(parentId: String, result: Result<MutableList<MediaBrowserCompat.MediaItem>>) {
    if (parentId == "empty") return result.sendResult(mutableListOf())
    result.detach()
    thread {
      val started = SystemClock.elapsedRealtime()
      val cached = library.cached(parentId)
      val items = runCatching { library.children(parentId) }.getOrElse {
        DiagLog.log(AutoTrace.failed("liste « ${AutoTrace.kind(parentId)} »", it, SystemClock.elapsedRealtime() - started))
        handler.post { showError(it) }
        emptyList()
      }
      AutoTrace.list(parentId, items.size, SystemClock.elapsedRealtime() - started, cached)?.let(DiagLog::log)
      result.sendResult(items.toMutableList())
      // Le serveur répond : le dernier morceau écouté en voiture peut être proposé (pochette comprise).
      if (parentId == "root" && items.isNotEmpty()) offerResume()
    }
  }

  // ---------- Android Auto : lecture ----------

  /** Depuis un fil à part : propose en pause le dernier morceau de la voiture, si rien d'autre n'est à l'affiche. */
  private fun offerResume() {
    if (player != null || state.has("title")) return
    val tracks = AutoResume.decode(runCatching { resumeFile.readText() }.getOrNull(), library.serverKey().orEmpty()) ?: return
    val index = AutoResume.index(resumePrefs.getInt("index", 0), tracks.size)
    val position = resumePrefs.getLong("position", 0)
    val track = tracks[index]
    val art = track.thumb?.let { runCatching { library.artUrl(it) }.getOrNull() }.orEmpty()
    handler.post {
      if (player != null || state.has("title")) return@post
      resume = Triple(tracks, index, position)
      applyState(
        JSONObject().put("title", track.title).put("artist", track.artist).put("album", track.album).put("art", art)
          .put("playing", false).put("position", position).put("duration", track.durationMs).put("restored", true),
      )
      DiagLog.log("Android Auto : dernier morceau proposé à la reprise (file de ${tracks.size})")
    }
  }

  private fun playNative(startMs: Long = 0, load: () -> Pair<List<MusicTrack>, Int>) {
    thread {
      val started = SystemClock.elapsedRealtime()
      val result = runCatching {
        val (tracks, start) = load()
        Triple(tracks, start, tracks.map { library.streamUrl(it) to (it.thumb?.let { th -> library.artUrl(th) } ?: "") })
      }
      val ms = SystemClock.elapsedRealtime() - started
      result.onSuccess { DiagLog.log("Android Auto : file de lecture de ${it.first.size} morceaux prête en $ms ms") }
        .onFailure { DiagLog.log(AutoTrace.failed("file de lecture", it, ms)) }
      handler.post {
        result.onSuccess { (tracks, start, urls) ->
          if (tracks.isEmpty()) showError(null) else startNative(tracks, start, urls.map { it.first }, urls.map { it.second }, startMs)
        }.onFailure(::showError)
      }
    }
  }

  private fun startNative(tracks: List<MusicTrack>, start: Int, urls: List<String>, arts: List<String>, startMs: Long = 0) {
    dispatch("stop")
    val p = player ?: ExoPlayer.Builder(this)
      .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
      .setHandleAudioBecomingNoisy(true)
      .build()
      .also {
        it.addListener(object : Player.Listener {
          override fun onEvents(player: Player, events: Player.Events) = nativeChanged()
          override fun onMediaItemTransition(item: androidx.media3.common.MediaItem?, reason: Int) {
            lastTimeline = 0
          }
          override fun onPlayerError(error: PlaybackException) {
            showError(error)
            stopNative()
            // Plus rien ne joue : sans cela, la notification restait « en lecture », impossible à balayer, et le
            // service au premier plan. Le message d'erreur, lui, reste affiché sur l'écran de la voiture.
            state = JSONObject()
            ServiceCompat.stopForeground(this@MediaService, ServiceCompat.STOP_FOREGROUND_REMOVE)
          }
          override fun onPlaybackStateChanged(playbackState: Int) {
            if (playbackState != Player.STATE_ENDED) return
            // File écoutée jusqu'au bout : plus rien à reprendre à la prochaine connexion.
            resumeFile.delete()
            stopPlayback()
          }
        })
        player = it
      }
    queue = tracks
    queueArt = arts
    queueOrigin = tracks.indices.toList()
    shuffled = false
    p.setMediaItems(urls.map { androidx.media3.common.MediaItem.fromUri(it) }, start, startMs)
    // La file est gardée pour la prochaine connexion de la voiture (son rang et sa position suivent dans nativeChanged).
    resume = null
    keepQueue()
    p.prepare()
    p.play()
    // Lancée depuis la voiture, la lecture doit survivre à la fin de sa connexion au service.
    runCatching { ContextCompat.startForegroundService(this, Intent(this, MediaService::class.java)) }
    showQueue()
    handler.removeCallbacks(tick)
    handler.post(tick)
  }

  /** Garde la file en cours pour la prochaine connexion de la voiture. */
  private fun keepQueue() {
    val server = library.serverKey().orEmpty()
    val tracks = queue
    thread { runCatching { resumeFile.writeText(AutoResume.encode(server, tracks)) } }
  }

  /** La file en cours, telle que la voiture l'affiche. */
  private fun showQueue() = session.setQueue(
    queue.mapIndexed { i, t ->
      MediaSessionCompat.QueueItem(MediaDescriptionCompat.Builder().setMediaId("q$i").setTitle(t.title).setSubtitle(t.artist).build(), i.toLong())
    },
  )

  /** Mélange les morceaux à venir, ou les remet dans l'ordre d'origine. Celui en cours continue sans coupure. */
  private fun shuffleNative(p: ExoPlayer) {
    val current = p.currentMediaItemIndex
    val order = if (shuffled) ShuffleOrder.off(queueOrigin, current) else ShuffleOrder.on(queue.size, current)
    shuffled = !shuffled
    val next = order.drop(current + 1).map(p::getMediaItemAt)
    queue = order.map { queue[it] }
    queueArt = order.map { queueArt[it] }
    queueOrigin = order.map { queueOrigin[it] }
    if (next.isNotEmpty()) p.replaceMediaItems(current + 1, p.mediaItemCount, next)
    showQueue()
    keepQueue()
    DiagLog.log("Android Auto : lecture aléatoire ${if (shuffled) "activée" else "coupée"}")
    nativeChanged()
  }

  /** Position à jour toutes les 10 s, et progression envoyée au serveur. */
  private val tick: Runnable = object : Runnable {
    override fun run() {
      if (player == null) return
      nativeChanged()
      handler.postDelayed(this, 10_000)
    }
  }

  private fun nativeChanged() {
    val p = player ?: return
    val track = queue.getOrNull(p.currentMediaItemIndex) ?: return
    val playing = p.playWhenReady && p.playbackState != Player.STATE_ENDED
    activeItem = p.currentMediaItemIndex.toLong()
    resumePrefs.edit().putInt("index", p.currentMediaItemIndex).putLong("position", p.currentPosition).apply()
    applyState(
      JSONObject()
        .put("title", track.title)
        .put("artist", track.artist)
        .put("album", track.album)
        .put("art", queueArt.getOrElse(p.currentMediaItemIndex) { "" })
        .put("playing", playing)
        .put("position", p.currentPosition)
        .put("duration", if (p.duration > 0) p.duration else track.durationMs)
        .put("shuffled", shuffled),
    )
    val now = System.currentTimeMillis()
    if (now - lastTimeline > 9_000) {
      lastTimeline = now
      val position = p.currentPosition
      thread { library.timeline(track, if (playing) "playing" else "paused", position) }
    }
  }

  private fun stopNative() {
    val p = player ?: return
    queue.getOrNull(p.currentMediaItemIndex)?.let { t ->
      val position = p.currentPosition
      thread { library.timeline(t, "stopped", position) }
    }
    player = null
    p.release()
    queue = emptyList()
    shuffled = false
    handler.removeCallbacks(tick)
    session.setQueue(null)
    activeItem = MediaSessionCompat.QueueItem.UNKNOWN_ID.toLong()
  }

  /** Plus rien à jouer : la notification disparaît (le service reste lié à la voiture si besoin). */
  private fun stopPlayback() {
    stopNative()
    state = JSONObject()
    session.setPlaybackState(PlaybackStateCompat.Builder().setActions(ACTIONS).setState(PlaybackStateCompat.STATE_STOPPED, 0, 0f).build())
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  /** Erreur affichée sur l'écran de la voiture. */
  private fun showError(error: Throwable?) {
    Log.w("Maku", "Android Auto", error)
    DiagLog.log("Android Auto : message d'erreur affiché à la voiture (${error?.javaClass?.simpleName ?: "rien à lire"})")
    val (code, message) = when (error) {
      null -> PlaybackStateCompat.ERROR_CODE_NOT_SUPPORTED to R.string.auto_nothing
      // Selon la cause : serveur à choisir, téléphone jamais déverrouillé depuis l'allumage, ou compte.
      is NotSignedIn -> PlaybackStateCompat.ERROR_CODE_AUTHENTICATION_EXPIRED to when (error.reason) {
        "server" -> R.string.auto_no_server
        "config" -> R.string.auto_locked
        else -> R.string.auto_sign_in
      }
      else -> {
        library.forgetServer()
        PlaybackStateCompat.ERROR_CODE_APP_ERROR to R.string.auto_unreachable
      }
    }
    session.setPlaybackState(
      PlaybackStateCompat.Builder().setActions(ACTIONS).setState(PlaybackStateCompat.STATE_ERROR, 0, 0f).setErrorMessage(code, getString(message)).build(),
    )
  }

  // ---------- Session et notification ----------

  private val ACTIONS = PlaybackStateCompat.ACTION_PLAY or PlaybackStateCompat.ACTION_PAUSE or PlaybackStateCompat.ACTION_PLAY_PAUSE or
    PlaybackStateCompat.ACTION_SKIP_TO_NEXT or PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or
    PlaybackStateCompat.ACTION_SEEK_TO or PlaybackStateCompat.ACTION_STOP or PlaybackStateCompat.ACTION_PLAY_FROM_MEDIA_ID or
    PlaybackStateCompat.ACTION_PLAY_FROM_SEARCH or PlaybackStateCompat.ACTION_SKIP_TO_QUEUE_ITEM

  private fun applyState(next: JSONObject) {
    state = next
    val url = state.optString("art").takeIf { it.isNotEmpty() }
    if (url != artUrl) {
      artUrl = url
      art = null
      // La pochette se charge à part, puis la notification est redessinée avec.
      if (url != null) thread {
        val bitmap = runCatching { URL(url).openStream().use(BitmapFactory::decodeStream) }.getOrNull()
        handler.post {
          if (url == artUrl) {
            art = bitmap
            publish()
          }
        }
      }
    }
    publish()
  }

  /** Bouton « aléatoire », dont l'icône dit s'il est en marche. */
  private fun shuffleAction(on: Boolean) = PlaybackStateCompat.CustomAction.Builder(
    "shuffle", getString(R.string.auto_shuffle), if (on) R.drawable.ic_shuffle_on else R.drawable.ic_shuffle_off,
  ).setExtras(Bundle().apply { putInt(ICON_KEY, if (on) ICON_SHUFFLE_ON else ICON_SHUFFLE_OFF) }).build()

  private fun publish() {
    if (!state.has("title")) return
    val playing = state.optBoolean("playing")
    // Morceau seulement proposé à la reprise : la voiture l'affiche, mais le téléphone ne reçoit pas de notification.
    val offered = state.optBoolean("restored")
    session.setMetadata(
      MediaMetadataCompat.Builder()
        .putString(MediaMetadataCompat.METADATA_KEY_TITLE, state.optString("title"))
        .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, state.optString("artist"))
        .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, state.optString("album"))
        .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, state.optLong("duration"))
        .putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, art)
        .build(),
    )
    session.setPlaybackState(
      PlaybackStateCompat.Builder()
        .setActions(ACTIONS)
        .setActiveQueueItemId(activeItem)
        .setState(
          if (playing) PlaybackStateCompat.STATE_PLAYING else PlaybackStateCompat.STATE_PAUSED,
          state.optLong("position"),
          if (playing) 1f else 0f,
        )
        // Morceau seulement proposé : il n'y a pas encore de file à mélanger.
        .apply { if (!offered) addCustomAction(shuffleAction(state.optBoolean("shuffled"))) }
        .build(),
    )

    if (offered) return

    fun action(icon: Int, title: String, command: String) = NotificationCompat.Action(
      icon, title,
      PendingIntent.getService(
        this, command.hashCode(),
        Intent(this, MediaService::class.java).setAction(command),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
      ),
    )

    val notification: Notification = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(R.drawable.ic_stat_plexr)
      .setContentTitle(state.optString("title"))
      .setContentText(state.optString("artist"))
      .setSubText(state.optString("album"))
      .setLargeIcon(art)
      .setContentIntent(session.controller.sessionActivity)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOnlyAlertOnce(true)
      .setOngoing(playing)
      .addAction(action(android.R.drawable.ic_media_previous, "Previous", "previous"))
      .addAction(
        if (playing) action(android.R.drawable.ic_media_pause, "Pause", "pause")
        else action(android.R.drawable.ic_media_play, "Play", "play"),
      )
      .addAction(action(android.R.drawable.ic_media_next, "Next", "next"))
      .setStyle(MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0, 1, 2))
      .build()

    runCatching {
      ServiceCompat.startForeground(
        this, NOTIFICATION_ID, notification,
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0,
      )
    }
  }

  /** Maku fermé depuis les applications récentes : la musique de la page s'arrête avec lui (pas celle de la voiture). */
  override fun onTaskRemoved(rootIntent: Intent?) {
    if (player != null) return
    dispatch("stop")
    stopPlayback()
  }

  override fun onDestroy() {
    stopNative()
    instance = null
    session.isActive = false
    session.release()
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    super.onDestroy()
  }
}
