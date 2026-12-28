package io.github.yanutros.plexr

import android.app.Activity
import android.content.Context
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Gravity
import android.view.SurfaceView
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.view.accessibility.CaptioningManager
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.text.Cue
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.DecoderReuseEvaluation
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.ForwardingRenderer
import androidx.media3.exoplayer.Renderer
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.exoplayer.source.LoadEventInfo
import androidx.media3.exoplayer.source.MediaLoadData
import androidx.media3.exoplayer.audio.AudioCapabilities
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.text.TextOutput
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.SubtitleView
import org.json.JSONArray
import org.json.JSONObject

/**
 * Lecteur vidéo natif (ExoPlayer), comme Plex et Wholphin : le fichier d'origine est décodé par la
 * puce de l'appareil et affiché dans sa propre couche (SurfaceView), sous la page devenue
 * transparente — l'interface de lecture de Maku reste dessinée par-dessus. La page ne redessine
 * donc plus chaque image de la vidéo (c'était la cause des saccades sur téléviseur).
 *
 * La page pilote le lecteur (`PlexrDevice.video*`) et reçoit son état par `window.__plexrVideo`.
 * Les pistes sont numérotées comme dans mpv : à partir de 1, dans l'ordre, pour chaque type.
 */
class NativeVideo(private val activity: Activity, private val webView: WebView) {
  private val handler = Handler(Looper.getMainLooper())
  private var player: ExoPlayer? = null
  private var surface: SurfaceView? = null
  /** Noir profond derrière l'image, visible dans les bandes (format plus large que l'écran). */
  private var black: View? = null
  private var subtitles: SubtitleView? = null
  /** Apparence des sous-titres choisie dans Maku ; `null` : le blanc d'origine, donc le style réglé dans Android. */
  private var subColor: Int? = null
  private var subSize = 100
  private var subPosition = "bottom"
  /** Sous-titres affichés, tels que le lecteur les donne : replacés quand la position change. */
  private var cues: List<Cue> = emptyList()
  /** Décalage des sous-titres (positif : plus tard), lu par le fil du lecteur à chaque image. */
  @Volatile private var subDelayUs = 0L
  /** Le décalage a changé : les sous-titres déjà passés sont relus. */
  private val rereadSubtitles = Runnable { player?.let { it.seekTo(it.currentPosition) } }
  /** Pistes demandées par la page, appliquées dès que le fichier est analysé. */
  private var wantedAudio: Int? = null
  private var wantedSub: String = "auto"
  private var tracksApplied = false
  /** Les pistes du fichier ne sont pas lisibles ici : la page bascule sur la conversion du serveur. */
  private var unsupportedSent = false
  /** Demande d'ouverture en cours, pour relancer au même endroit avec le son décodé ici. */
  private var lastOpen: JSONObject? = null
  private var passthroughOn = false
  private var audioMime: String? = null
  /** Le son passe par un décodeur ici : sinon, avec le réglage automatique, il part tel quel vers la sortie audio. */
  private var audioDecoded = false
  /** Volume gardé d'une vidéo à la suivante (PlaybackRules.kt). */
  private val sound = Sound()
  /** Vidéo figée (PlaybackRules.kt). */
  private val stall = StallWatch()
  /** Mémoire de l'appareil qui s'effondre (PlaybackRules.kt), relevée toutes les 5 s (un relevé de l'état sur 10). */
  private val memoryGuard = MemoryGuard()
  private var ticks = 0
  /** Relevé de l'état, toutes les 500 ms pendant une lecture. */
  private val ticker = Runnable { if (player != null) tick() }
  /** L'écran change de taille (rotation, fenêtre partagée, appareil pliable) : l'image est recadrée. */
  private val refit = View.OnLayoutChangeListener { _, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom ->
    if (right - left != oldRight - oldLeft || bottom - top != oldBottom - oldTop) player?.let { fit(it.videoSize) }
  }
  private var keepingScreenOn = false
  /** Maku en arrière-plan pendant un film : la demande qui le rouvrira au même endroit (voir `suspend`). */
  private var suspended: JSONObject? = null

  /** Une vidéo est ouverte, ou attend d'être rouverte au retour dans Maku. */
  val active get() = player != null || suspended != null
  /** Fermeture en cours : une erreur levée en libérant le lecteur est notée, pas envoyée à la page. */
  private var closing = false

  // ---------- Commandes de la page (appelées depuis le fil du WebView) ----------

  /**
   * JSON : url, offsetMs, aid, sid (« no », « auto » ou numéro), subFiles [{url, codec, language, title}], et
   * `paused` pour l'ouvrir en pause (retour dans Maku, voir `resume`).
   */
  fun open(json: String) = handler.post {
    val o = JSONObject(json)
    close()
    suspended = null
    val paused = o.optBoolean("paused")
    // La pause ne vaut que pour cette ouverture : une relance (son décodé ici) repart en lecture.
    o.remove("paused")
    wantedAudio = if (o.isNull("aid")) null else o.optInt("aid")
    wantedSub = o.optString("sid", "auto")
    tracksApplied = false
    unsupportedSent = false
    lastOpen = o
    audioMime = null
    audioDecoded = false
    stall.reset()
    memoryGuard.reset(SystemClock.elapsedRealtime())

    val root = webView.parent as ViewGroup
    val sv = SurfaceView(activity)
    val st = SubtitleView(activity)
    val bg = View(activity).apply { setBackgroundColor(Color.BLACK) }
    // Sous la page : un fond noir, la vidéo, puis ses sous-titres.
    root.addView(bg, 0, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    root.addView(sv, 1, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    root.addView(st, 2, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    black = bg
    surface = sv
    subtitles = st
    cues = emptyList()
    styleSubtitles()
    webView.setBackgroundColor(Color.TRANSPARENT)
    root.addOnLayoutChangeListener(refit)

    val subs = o.optJSONArray("subFiles") ?: JSONArray()
    val item = MediaItem.Builder()
      .setUri(o.getString("url"))
      .setSubtitleConfigurations(
        (0 until subs.length()).map { i ->
          val s = subs.getJSONObject(i)
          MediaItem.SubtitleConfiguration.Builder(Uri.parse(s.getString("url")))
            .setMimeType(subtitleMime(s.optString("codec")))
            .setLanguage(s.optString("language").ifEmpty { null })
            .setLabel(s.optString("title").ifEmpty { null })
            .build()
        },
      )
      .build()

    // Les bandes-annonces de plex.tv sont servies par le serveur en http puis redirigées en https :
    // ExoPlayer refuse ce changement de protocole par défaut.
    val http = DefaultHttpDataSource.Factory().setAllowCrossProtocolRedirects(true)
    // Décodeurs de l'appareil d'abord (et son transmis tel quel à l'ampli quand il le prend) ; FFmpeg ensuite,
    // pour les sons que l'appareil ne décode pas : sans lui, une piste DTS ou TrueHD faisait tout convertir.
    // « passthrough » : « auto » (Dolby, DTS… envoyés tels quels à l'ampli ou à la barre de son qui les
    // annonce, comme Kodi et Moonfin) ou « off » (tout décodé ici, pour un appareil qui annonce à tort des
    // formats qu'il ne sait pas lire : film muet).
    val passthrough = o.optString("passthrough", "auto") != "off"
    passthroughOn = passthrough
    DiagLog.hide(Uri.parse(o.getString("url")).host)
    DiagLog.log(
      "▶ Lecture : ${o.getString("url")} · début à ${o.optLong("offsetMs") / 1000} s · piste son ${o.opt("aid")} · sous-titres ${o.optString("sid")}" +
        " (${subs.length()} externes) · son vers l'ampli : ${if (passthrough) "automatique" else "décodé ici"}",
    )
    DiagLog.playbackStarted()
    val renderers = object : DefaultRenderersFactory(activity) {
      override fun buildAudioSink(context: Context, enableFloatOutput: Boolean, enableAudioOutputPlaybackParams: Boolean): AudioSink {
        // Formats imposés : son décodé ici (PCM seulement), ou ceux retenus juste après le démarrage. Le
        // constructeur avec contexte les ignorerait (media3 lit alors lui-même ceux de la sortie audio, et
        // « décodé ici » envoyait quand même le Dolby tel quel) : sans contexte, ils sont bien appliqués.
        @Suppress("DEPRECATION")
        val forced = if (!passthrough) AudioCapabilities.DEFAULT_AUDIO_CAPABILITIES else rememberedCapabilities(context)
        @Suppress("DEPRECATION")
        val builder = (if (forced != null) DefaultAudioSink.Builder().setAudioCapabilities(forced) else DefaultAudioSink.Builder(context))
          .setEnableFloatOutput(enableFloatOutput)
          .setEnableAudioTrackPlaybackParams(enableAudioOutputPlaybackParams)
        return builder.build()
      }

      override fun buildTextRenderers(context: Context, output: TextOutput, outputLooper: Looper, extensionRendererMode: Int, out: ArrayList<Renderer>) {
        val own = ArrayList<Renderer>()
        super.buildTextRenderers(context, output, outputLooper, extensionRendererMode, own)
        own.mapTo(out) { DelayedSubtitles(it) }
      }
    }
      .setEnableDecoderFallback(true)
      .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
      // MPEG-4 Part 2 (DivX, Xvid) : décodeur logiciel d'Android avant celui de la puce (règle dans softwareFirst).
      .setMediaCodecSelector { mime, secure, tunneling ->
        softwareFirst(mime, MediaCodecSelector.DEFAULT.getDecoderInfos(mime, secure, tunneling)) { it.softwareOnly }
      }
    // Mémoire tampon à la mesure de la mémoire accordée à Maku (voir `videoBufferBytes`).
    val memoryClass = (activity.getSystemService(Context.ACTIVITY_SERVICE) as android.app.ActivityManager).memoryClass
    val buffer = videoBufferBytes(memoryClass)
    DiagLog.log("Mémoire tampon du lecteur : ${buffer / 1_048_576} Mo au plus (Maku peut utiliser $memoryClass Mo)")
    val p = ExoPlayer.Builder(activity, renderers)
      .setMediaSourceFactory(DefaultMediaSourceFactory(DefaultDataSource.Factory(activity, http)))
      .setLoadControl(DefaultLoadControl.Builder().setTargetBufferBytes(buffer).build())
      // Casque débranché ou enceinte Bluetooth coupée : la vidéo se met en pause, au lieu de continuer sur le haut-parleur.
      .setHandleAudioBecomingNoisy(true)
      .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
      .setVideoChangeFrameRateStrategy(C.VIDEO_CHANGE_FRAME_RATE_STRATEGY_ONLY_IF_SEAMLESS)
      .build()
    p.volume = sound.level
    p.setVideoSurfaceView(sv)
    p.addListener(object : Player.Listener {
      override fun onTracksChanged(tracks: Tracks) {
        applyWantedTracks(p, tracks)
        checkSupport(tracks)
        send()
      }
      override fun onCues(cueGroup: androidx.media3.common.text.CueGroup) {
        cues = cueGroup.cues
        subtitles?.setCues(placed(cues))
      }
      override fun onVideoSizeChanged(videoSize: VideoSize) = fit(videoSize)
      override fun onIsPlayingChanged(isPlaying: Boolean) = send()
      override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) = screenOn(keepsScreenOn(playWhenReady, p.playbackState))
      override fun onPlaybackStateChanged(state: Int) {
        screenOn(keepsScreenOn(p.playWhenReady, state))
        val name = when (state) {
          Player.STATE_BUFFERING -> "chargement"
          Player.STATE_READY -> "prêt"
          Player.STATE_ENDED -> "fin du fichier"
          else -> "à l'arrêt"
        }
        DiagLog.log("État : $name à ${p.currentPosition / 1000} s (mémoire tampon jusqu'à ${p.bufferedPosition / 1000} s)")
        if (state == Player.STATE_ENDED) emit(JSONObject().put("ended", true)) else send()
      }
      override fun onPlayerError(error: PlaybackException) {
        // Format ou codec que l'appareil ne sait pas lire : la page demande alors la conversion.
        // Pendant la fermeture (libération trop longue, par exemple) : rien à convertir, la page ne demande plus rien.
        if (closing) {
          DiagLog.log("✖ Erreur du lecteur pendant sa fermeture ${error.errorCodeName} : ${error.message}")
          return
        }
        val decoding = isDecodingError(error.errorCode)
        DiagLog.log("✖ Erreur du lecteur ${error.errorCodeName} à ${p.currentPosition / 1000} s : ${error.message} · cause : ${error.cause}")
        emit(
          JSONObject()
            .put(if (decoding) "unsupported" else "error", error.message ?: error.errorCodeName)
            .put("network", isNetworkError(error.errorCode)),
        )
      }
    })
    p.addAnalyticsListener(diagnostics)
    p.setMediaItem(item, o.optLong("offsetMs"))
    p.prepare()
    if (paused) p.playWhenReady = false else p.play()
    player = p
    tick()
  }

  /**
   * Maku passe en arrière-plan pendant un film (économiseur d'écran, bouton Accueil, téléviseur mis en veille) : le
   * lecteur est fermé et le décodeur rendu, la position et les pistes gardées. Laissé ouvert, le décodeur restait en
   * pause pendant que la couche de l'image disparaissait puis revenait ; sur un téléviseur à puce MediaTek, Maku s'est
   * ensuite figé à la fermeture du lecteur, jusqu'au redémarrage de la TV. Au retour, `resume` rouvre le film en pause.
   */
  fun suspend() = handler.post {
    val p = player ?: return@post
    val o = JSONObject((lastOpen ?: return@post).toString())
    val audio = groups(p.currentTracks, C.TRACK_TYPE_AUDIO).indexOfFirst { it.isSelected }
    val text = groups(p.currentTracks, C.TRACK_TYPE_TEXT).indexOfFirst { it.isSelected }
    o.put("offsetMs", p.currentPosition).put("paused", true).put("sid", if (text >= 0) "${text + 1}" else "no")
    if (audio >= 0) o.put("aid", audio + 1)
    DiagLog.log("Maku en arrière-plan pendant la vidéo : lecteur fermé à ${p.currentPosition / 1000} s, rouvert au retour")
    close()
    suspended = o
  }

  /** Retour dans Maku : le film fermé par `suspend` est rouvert au même endroit, en pause. */
  fun resume() = handler.post {
    val o = suspended ?: return@post
    suspended = null
    DiagLog.log("Retour dans Maku : vidéo rouverte à ${o.optLong("offsetMs") / 1000} s, en pause")
    open(o.toString())
  }

  /** Commandes au format mpv : pause, play, toggle, seek (ms, absolu), seekBy (ms), volume (0-100), mute, aid / sid (numéro ou « no »). */
  fun command(name: String, value: String) = handler.post {
    val p = player ?: return@post
    // Pendant un blocage, chaque geste est noté : le journal dira ce qui a débloqué (ou non) la lecture.
    if (stall.stalled && name != "retry" && name != "decodeAudio") DiagLog.log("Pendant le blocage : $name $value")
    when (name) {
      // Réessayer : la lecture repart du même endroit, décodeurs vidés.
      "retry" -> {
        DiagLog.log("Relance au même endroit (${p.currentPosition / 1000} s)")
        clearStall()
        p.seekTo(p.currentPosition)
      }
      // Son décodé ici plutôt qu'envoyé tel quel à l'ampli, pour cette lecture : le lecteur est recréé au
      // même endroit, avec la même piste son.
      "decodeAudio" -> {
        val o = JSONObject((lastOpen ?: return@post).toString())
        DiagLog.log("Son décodé par l'appareil, relance à ${p.currentPosition / 1000} s")
        val audio = groups(p.currentTracks, C.TRACK_TYPE_AUDIO).indexOfFirst { it.isSelected }
        o.put("passthrough", "off").put("offsetMs", p.currentPosition)
        if (audio >= 0) o.put("aid", audio + 1)
        emit(JSONObject().put("stalled", false))
        open(o.toString())
        return@post
      }
      "toggle" -> p.playWhenReady = !p.playWhenReady
      "pause" -> p.playWhenReady = false
      "play" -> p.playWhenReady = true
      "seek" -> p.seekTo(value.toLong().coerceAtLeast(0))
      "seekBy" -> p.seekTo((p.currentPosition + value.toLong()).coerceAtLeast(0))
      "volume", "mute" -> {
        sound.command(name, value)
        p.volume = sound.level
      }
      // Apparence des sous-titres : JSON { color (« #rrggbb »), size (pour cent), position (bottom, center, top) }.
      "subStyle" -> {
        val o = JSONObject(value)
        val color = o.optString("color", "#ffffff")
        subColor = if (color == "#ffffff") null else Color.parseColor(color)
        subSize = o.optInt("size", 100)
        subPosition = o.optString("position", "bottom")
        styleSubtitles()
      }
      // Décalage des sous-titres, en ms. Le lecteur ne relit pas ceux qu'il a passés : une fois le réglage fini, un saut
      // sur place les lui fait reprendre.
      "subDelay" -> {
        val delay = value.toLong() * 1000
        if (delay != subDelayUs) {
          subDelayUs = delay
          handler.removeCallbacks(rereadSubtitles)
          handler.postDelayed(rereadSubtitles, 400)
        }
      }
      "aid" -> select(p, C.TRACK_TYPE_AUDIO, value)
      "sid" -> select(p, C.TRACK_TYPE_TEXT, value)
    }
    send()
  }

  /** Couleur et taille choisies dans Maku. Sans couleur choisie, le style de sous-titres réglé dans Android. */
  private fun styleSubtitles() {
    val st = subtitles ?: return
    val color = subColor
    if (color == null) st.setUserDefaultStyle()
    else st.setStyle(CaptionStyleCompat(color, Color.TRANSPARENT, Color.TRANSPARENT, CaptionStyleCompat.EDGE_TYPE_OUTLINE, Color.BLACK, null))
    val captions = activity.getSystemService(Context.CAPTIONING_SERVICE) as? CaptioningManager
    val own = if (captions?.isEnabled == true) captions.fontScale else 1f
    st.setFractionalTextSize(SubtitleView.DEFAULT_TEXT_SIZE_FRACTION * own * subtitleScale(subSize))
    // Un sous-titre qui a sa propre taille (ASS) la garde, sauf si l'on en demande une autre.
    st.setApplyEmbeddedFontSizes(subSize == 100)
    st.setCues(placed(cues))
  }

  /** Les sous-titres à la hauteur choisie. Une image (Blu-ray, DVD) reste où elle est dessinée. */
  private fun placed(cues: List<Cue>): List<Cue> {
    val (line, anchor) = subtitleLine(subPosition) ?: return cues
    return cues.map { if (it.bitmap != null) it else it.buildUpon().setLine(line, Cue.LINE_TYPE_FRACTION).setLineAnchor(anchor).build() }
  }

  /** Les sous-titres, en retard ou en avance sur l'image de `subDelayUs`. */
  private inner class DelayedSubtitles(renderer: Renderer) : ForwardingRenderer(renderer) {
    override fun render(positionUs: Long, elapsedRealtimeUs: Long) = super.render(positionUs - subDelayUs, elapsedRealtimeUs)
    override fun resetPosition(positionUs: Long) = super.resetPosition(positionUs - subDelayUs)
  }

  /**
   * Garde le format de l'image (bandes noires en haut et en bas pour un film en 2.39:1, comme dans
   * Plex) : la couche vidéo prend la plus grande taille qui tient dans l'écran, centrée.
   */
  private fun fit(size: VideoSize) {
    val sv = surface ?: return
    val root = sv.parent as? ViewGroup ?: return
    val (w, h) = fitVideo(size.width, size.height, size.pixelWidthHeightRatio, root.width, root.height) ?: return
    sv.layoutParams = FrameLayout.LayoutParams(w, h, Gravity.CENTER)
  }

  /** L'écran reste allumé pendant la lecture seulement (voir `keepsScreenOn`). */
  private fun screenOn(on: Boolean) {
    if (on == keepingScreenOn) return
    keepingScreenOn = on
    if (on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
  }

  fun close() {
    // Seul le relevé de l'état s'arrête : les commandes déjà en attente (une fermeture demandée juste après
    // l'ouverture, par exemple) doivent encore passer. Les effacer laissait la vidéo jouer sous la page.
    handler.removeCallbacks(ticker)
    handler.removeCallbacks(rereadSubtitles)
    player?.let {
      DiagLog.log("■ Lecture arrêtée à ${it.currentPosition / 1000} s sur ${it.duration.coerceAtLeast(0) / 1000} s")
      DiagLog.playbackStopped()
    }
    val started = SystemClock.elapsedRealtime()
    val released = player != null
    closing = true
    try {
      player?.release()
    } finally {
      closing = false
    }
    player = null
    val root = webView.parent as? ViewGroup
    root?.removeOnLayoutChangeListener(refit)
    surface?.let { root?.removeView(it) }
    subtitles?.let { root?.removeView(it) }
    black?.let { root?.removeView(it) }
    black = null
    surface = null
    subtitles = null
    screenOn(false)
    // Durée de la libération du décodeur et du retrait de l'image : un blocage à cet endroit se verra au journal.
    if (released) DiagLog.log("Lecteur libéré en ${SystemClock.elapsedRealtime() - started} ms")
  }

  /** La page ferme la vidéo : rien à rouvrir au retour dans Maku. */
  fun closeAsync() = handler.post {
    suspended = null
    close()
  }

  /** Journal de diagnostic : décodeurs choisis, format de l'image et du son, images perdues, erreurs. */
  private val diagnostics = object : AnalyticsListener {
    override fun onVideoDecoderInitialized(t: AnalyticsListener.EventTime, decoderName: String, initializedTimestampMs: Long, initializationDurationMs: Long) =
      DiagLog.log("Décodeur vidéo : $decoderName (${initializationDurationMs} ms)")
    override fun onAudioDecoderInitialized(t: AnalyticsListener.EventTime, decoderName: String, initializedTimestampMs: Long, initializationDurationMs: Long) {
      audioDecoded = true
      DiagLog.log("Décodeur son : $decoderName (${initializationDurationMs} ms)")
    }
    override fun onVideoInputFormatChanged(t: AnalyticsListener.EventTime, format: Format, decoderReuseEvaluation: DecoderReuseEvaluation?) =
      DiagLog.log("Image : ${Format.toLogString(format)}")
    override fun onAudioInputFormatChanged(t: AnalyticsListener.EventTime, format: Format, decoderReuseEvaluation: DecoderReuseEvaluation?) {
      audioMime = format.sampleMimeType
      DiagLog.log("Son : ${Format.toLogString(format)}")
    }
    override fun onDroppedVideoFrames(t: AnalyticsListener.EventTime, droppedFrames: Int, elapsedMs: Long) =
      DiagLog.log("Images perdues : $droppedFrames en ${elapsedMs} ms (à ${t.currentPlaybackPositionMs / 1000} s)")
    override fun onAudioUnderrun(t: AnalyticsListener.EventTime, bufferSize: Int, bufferSizeMs: Long, elapsedSinceLastFeedMs: Long) =
      DiagLog.log("Son interrompu : le décodage ne suit pas (${elapsedSinceLastFeedMs} ms sans données)")
    override fun onVideoCodecError(t: AnalyticsListener.EventTime, videoCodecError: Exception) =
      DiagLog.log("✖ Erreur du décodeur vidéo : $videoCodecError")
    override fun onAudioCodecError(t: AnalyticsListener.EventTime, audioCodecError: Exception) =
      DiagLog.log("✖ Erreur du décodeur son : $audioCodecError")
    override fun onAudioSinkError(t: AnalyticsListener.EventTime, audioSinkError: Exception) =
      DiagLog.log("✖ Erreur de la sortie audio : $audioSinkError")
    override fun onLoadError(t: AnalyticsListener.EventTime, loadEventInfo: LoadEventInfo, mediaLoadData: MediaLoadData, error: java.io.IOException, wasCanceled: Boolean) =
      DiagLog.log("Erreur de chargement${if (wasCanceled) " (annulé)" else ""} : ${loadEventInfo.uri} · $error")
  }

  // ---------- Pistes ----------

  /** Groupes d'un type, dans l'ordre du fichier (sous-titres externes à la fin). */
  private fun groups(tracks: Tracks, type: Int) = tracks.groups.filter { it.type == type }

  private fun applyWantedTracks(p: ExoPlayer, tracks: Tracks) {
    if (tracksApplied || tracks.groups.isEmpty()) return
    tracksApplied = true
    wantedAudio?.let { select(p, C.TRACK_TYPE_AUDIO, it.toString()) }
    when (wantedSub) {
      "auto" -> Unit
      else -> select(p, C.TRACK_TYPE_TEXT, wantedSub)
    }
  }

  private fun select(p: ExoPlayer, type: Int, value: String) {
    val params = p.trackSelectionParameters.buildUpon()
    when (val choice = TrackChoice.parse(value) ?: return) {
      TrackChoice.Off -> params.setTrackTypeDisabled(type, true)
      is TrackChoice.At -> {
        val group = groups(p.currentTracks, type).getOrNull(choice.index) ?: return
        params.setTrackTypeDisabled(type, false).setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, 0))
      }
    }
    p.trackSelectionParameters = params.build()
  }

  /** Aucune piste vidéo (ou audio) décodable : on prévient la page une fois. */
  private fun checkSupport(tracks: Tracks) {
    if (unsupportedSent) return
    for (type in listOf(C.TRACK_TYPE_VIDEO, C.TRACK_TYPE_AUDIO)) {
      val gs = groups(tracks, type)
      if (gs.isNotEmpty() && gs.none { it.isSupported }) {
        unsupportedSent = true
        emit(JSONObject().put("unsupported", if (type == C.TRACK_TYPE_VIDEO) "video" else "audio"))
        return
      }
    }
  }

  // ---------- État vers la page ----------

  private fun tick() {
    player?.let { watch(it) }
    if (++ticks % 10 == 0) watchMemory()
    send()
    handler.postDelayed(ticker, 500)
  }

  /**
   * La mémoire de l'appareil s'effondre alors que Maku reste stable (règles dans MemoryGuard) : noté au journal et
   * signalé à la page, qui passe à la conversion du serveur (un autre décodeur) avant que l'appareil ne se fige.
   */
  private fun watchMemory() {
    val am = activity.getSystemService(Context.ACTIVITY_SERVICE) as android.app.ActivityManager
    val info = android.app.ActivityManager.MemoryInfo().also { am.getMemoryInfo(it) }
    val runtime = Runtime.getRuntime()
    val own = (runtime.totalMemory() - runtime.freeMemory() + android.os.Debug.getNativeHeapAllocatedSize()) / 1_048_576
    val c = memoryGuard.update(SystemClock.elapsedRealtime(), info.availMem / 1_048_576, own) ?: return
    DiagLog.log(
      "⚠ Mémoire de l'appareil en chute pendant la vidéo : ${c.freeMb} Mo libres (${c.droppedMb} Mo de moins en ${c.overMs / 1000} s)," +
        " Maku stable (${if (c.ownGrowthMb >= 0) "+" else ""}${c.ownGrowthMb} Mo) : le décodeur de l'appareil est en cause",
    )
    DiagLog.memory("chute")
    emit(JSONObject().put("memory", JSONObject().put("free", c.freeMb).put("dropped", c.droppedMb)))
  }

  /**
   * Vidéo figée (toutes les 500 ms, règles dans StallWatch) : le blocage est noté au journal et signalé à la page,
   * qui propose de réessayer, d'avancer ou de décoder le son ici ; la reprise de la lecture aussi.
   */
  private fun watch(p: ExoPlayer) {
    val playing = p.playbackState == Player.STATE_READY && p.playWhenReady
    when (val e = stall.update(SystemClock.elapsedRealtime(), p.currentPosition, playing, p.bufferedPosition)) {
      is StallWatch.Resumed -> {
        DiagLog.log("Lecture repartie à ${e.at / 1000} s (figée ${e.frozenMs / 1000} s)")
        emit(JSONObject().put("stalled", false))
      }
      is StallWatch.Jumped -> {
        DiagLog.log("Saut à ${e.at / 1000} s pendant le blocage")
        emit(JSONObject().put("stalled", false))
      }
      is StallWatch.Stalled -> {
        val bitstream = soundSentAsIs(passthroughOn, audioDecoded, audioMime)
        DiagLog.log(
          "⚠ Lecture figée à ${e.at / 1000} s : prête, en lecture, mémoire tampon jusqu'à ${p.bufferedPosition / 1000} s, mais l'image" +
            " n'avance plus depuis ${e.frozenMs / 1000} s · son ${audioMime ?: "?"} · son vers l'ampli : ${if (passthroughOn) "automatique" else "décodé ici"}${if (bitstream) ", envoyé tel quel" else ""}",
        )
        emit(JSONObject().put("stalled", JSONObject().put("at", e.at).put("passthrough", passthroughOn).put("bitstream", bitstream)))
      }
      null -> Unit
    }
  }

  private fun clearStall() {
    stall.reset()
    emit(JSONObject().put("stalled", false))
  }

  private fun send() {
    val p = player ?: return
    val tracks = JSONArray()
    var aid: Int? = null
    var sid: Int? = null
    for ((type, name) in listOf(C.TRACK_TYPE_AUDIO to "audio", C.TRACK_TYPE_TEXT to "sub")) {
      groups(p.currentTracks, type).forEachIndexed { i, g ->
        val f = g.getTrackFormat(0)
        val t = JSONObject().put("id", i + 1).put("type", name)
        f.label?.let { t.put("title", it) }
        f.language?.takeIf { it != C.LANGUAGE_UNDETERMINED }?.let { t.put("lang", it) }
        f.codecs?.let { t.put("codec", it) }
        if (f.channelCount > 0) t.put("demux-channel-count", f.channelCount)
        if (f.selectionFlags and C.SELECTION_FLAG_FORCED != 0) t.put("forced", true)
        if (!g.isSupported) t.put("unsupported", true)
        tracks.put(t)
        if (g.isSelected) if (type == C.TRACK_TYPE_AUDIO) aid = i + 1 else sid = i + 1
      }
    }
    emit(
      JSONObject()
        .put("position", p.currentPosition)
        .put("duration", if (p.duration > 0) p.duration else 0)
        .put("buffered", p.bufferedPosition)
        .put("paused", !p.playWhenReady)
        .put("buffering", p.playbackState == Player.STATE_BUFFERING || p.playbackState == Player.STATE_IDLE)
        .put("volume", Math.round(sound.volume * 100))
        .put("tracks", tracks)
        .put("aid", aid ?: JSONObject.NULL)
        .put("sid", sid ?: JSONObject.NULL),
    )
  }

  private fun emit(o: JSONObject) {
    webView.evaluateJavascript("window.__plexrVideo && window.__plexrVideo($o)", null)
  }

  companion object {
    private val PASSTHROUGH = listOf(
      "AC3" to C.ENCODING_AC3,
      "E-AC3" to C.ENCODING_E_AC3,
      "Dolby Atmos (E-AC3 JOC)" to C.ENCODING_E_AC3_JOC,
      "DTS" to C.ENCODING_DTS,
      "DTS-HD" to C.ENCODING_DTS_HD,
      "TrueHD" to C.ENCODING_DOLBY_TRUEHD,
    )
    private const val PREFS = "maku.audio"

    /** Formats imposés à la sortie audio, d'après la dernière réponse valable (règles dans AudioMemory). */
    @Suppress("DEPRECATION")
    fun rememberedCapabilities(context: Context): AudioCapabilities? {
      val live = AudioCapabilities.getCapabilities(context)
      val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      val build = Build.FINGERPRINT
      val choice = AudioMemory.choose(
        liveEncodings = PASSTHROUGH.map { it.second }.filter { live.supportsEncoding(it) },
        liveChannels = live.maxChannelCount,
        sinceBootMs = SystemClock.elapsedRealtime(),
        build = build,
        savedBuild = prefs.getString("build", null),
        savedEncodings = prefs.getString("encodings", null),
        savedChannels = prefs.getInt("channels", 2),
      )
      return when (choice) {
        is AudioMemory.Remember -> {
          prefs.edit()
            .putString("build", build)
            .putString("encodings", choice.encodings.joinToString(","))
            .putInt("channels", choice.channels)
            .apply()
          null
        }
        AudioMemory.Live -> null
        is AudioMemory.Saved -> AudioCapabilities(choice.encodings, choice.channels)
      }
    }

    /** Formats que la sortie audio accepte tels quels (JSON), et son nombre de canaux. */
    fun passthroughFormats(context: Context): String {
      @Suppress("DEPRECATION")
      val caps = rememberedCapabilities(context) ?: AudioCapabilities.getCapabilities(context)
      val formats = JSONArray()
      for ((name, encoding) in PASSTHROUGH) {
        if (caps.supportsEncoding(encoding)) formats.put(name)
      }
      return JSONObject().put("formats", formats).put("channels", caps.maxChannelCount).toString()
    }
  }
}
