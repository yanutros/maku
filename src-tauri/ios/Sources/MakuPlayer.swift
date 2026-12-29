import AetherEngine
import Combine
import UIKit
import WebKit

/// Lecteur vidéo d'iOS et d'iPadOS (AetherEngine) : le fichier d'origine est lu tel quel par l'appareil, sans jamais
/// demander de conversion au serveur. L'image est affichée sous la page devenue transparente, dont l'interface de
/// lecture reste dessinée par-dessus, comme avec NativeVideo.kt sur Android.
///
/// La page pilote le lecteur (`window.PlexrDevice.video*`, voir iosBridge.ts) et reçoit son état par
/// `window.__plexrVideo`. Les pistes sont numérotées comme dans mpv : à partir de 1, dans l'ordre, pour chaque type.
///
/// Rust trouve cette classe par son nom Objective-C (ios_player.rs) : ne pas la renommer d'un seul côté.
@MainActor
@objc(MakuPlayer)
final class MakuPlayer: NSObject, WKScriptMessageHandler {
    private static var shared: MakuPlayer?

    private weak var webView: WKWebView?
    private let engine: AetherEngine
    private var film: UIView?
    private var picture: AetherPlayerView?
    private var subtitles: SubtitleOverlay?
    private var watching: Set<AnyCancellable> = []
    private var ticker: Timer?
    private var opening: Task<Void, Never>?
    /// Ouverture en cours : la réponse d'une ouverture remplacée est ignorée.
    private var turn = 0
    private var failed = false
    private var volume: Float = 1
    private var muted = false
    /// Réglages des sous-titres : la page ne renvoie que ce qui change pendant une vidéo, et tout à la suivante.
    private var style = SubtitleStyle()
    private var delay = 0.0

    /// Appelée par Rust, sur le fil principal, avec la WKWebView de Maku.
    @objc static func attach(_ webView: WKWebView) {
        guard shared == nil else { return }
        do {
            let player = try MakuPlayer(webView)
            shared = player
            // La page va d'un bord à l'autre et tient compte elle-même des zones réservées (`viewport-fit=cover`) : sans
            // cela, iOS laisse une bande vide en bas.
            webView.scrollView.contentInsetAdjustmentBehavior = .never
            webView.configuration.userContentController.add(player, name: "makuPlayer")
        } catch {
            NSLog("Maku : lecteur vidéo indisponible (%@)", PlayerRules.safe("\(error)"))
        }
    }

    private init(_ webView: WKWebView) throws {
        engine = try AetherEngine()
        // Sans AVPlayerViewController, personne d'autre n'active la sortie audio.
        engine.nativeAudioSessionActivationEnabled = true
        self.webView = webView
        super.init()
    }

    // MARK: Commandes de la page

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        // Seulement la page de Maku : le cadre d'une bande-annonce, venu d'un autre site, voit aussi ce pont.
        guard message.frameInfo.isMainFrame, let body = message.body as? [String: Any], let name = body["name"] as? String else { return }
        let value = body["value"] as? String ?? ""
        switch name {
        case "open": open(value)
        case "close": close()
        case "landscape": landscape(value == "1")
        default: command(name, value)
        }
    }

    private func open(_ json: String) {
        close()
        guard let request = OpenRequest(json: json), let webView, let root = webView.superview else {
            return emit(["error": "demande de lecture illisible"])
        }
        turn += 1
        let current = turn
        failed = false

        // Sous la page : un fond noir, l'image, puis les sous-titres.
        let film = UIView(frame: webView.frame)
        film.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        film.backgroundColor = .black
        let picture = AetherPlayerView(frame: film.bounds)
        picture.autoresizingMask = film.autoresizingMask
        let subtitles = SubtitleOverlay(frame: film.bounds)
        subtitles.autoresizingMask = film.autoresizingMask
        (subtitles.style, subtitles.delay) = (style, delay)
        film.addSubview(picture)
        film.addSubview(subtitles)
        root.insertSubview(film, belowSubview: webView)
        (self.film, self.picture, self.subtitles) = (film, picture, subtitles)
        seeThrough(true)
        engine.bind(view: picture)
        engine.volume = muted ? 0 : volume
        watch()

        var options = LoadOptions()
        options.autoplay = !request.paused
        options.externalSubtitles = request.subtitles.map {
            ExternalSubtitleTrack(url: $0.url, name: $0.title, language: $0.language, formatHint: $0.codec)
        }
        opening = Task { [weak self] in
            guard let self else { return }
            do {
                _ = try await engine.load(url: request.url, startPosition: request.offset, options: options)
                guard current == turn else { return }
                choose(request)
                send()
            } catch is CancellationError {
                // Remplacée par une autre ouverture, ou fermée.
            } catch {
                guard current == turn else { return }
                fail("\(error)")
            }
        }
        let ticker = Timer(timeInterval: 0.5, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.send() }
        }
        RunLoop.main.add(ticker, forMode: .common)
        self.ticker = ticker
    }

    /// Pistes demandées par la page, une fois le fichier analysé.
    private func choose(_ request: OpenRequest) {
        if case .at(let index) = request.audio, let track = engine.audioTracks[safe: index], track.id != engine.activeAudioTrackIndex {
            engine.selectAudioTrack(index: track.id)
        }
        select(request.subtitle)
    }

    private func select(_ choice: TrackChoice) {
        switch choice {
        case .off:
            engine.clearSubtitle()
            subtitles?.clear()
        case .auto: break
        case .at(let index):
            if let track = engine.subtitleTracks[safe: index] { engine.selectSubtitleTrack(index: track.id) }
        }
    }

    /// Commandes au format mpv, les mêmes que sur Android.
    private func command(_ name: String, _ value: String) {
        guard film != nil else { return }
        switch name {
        case "toggle": engine.togglePlayPause()
        case "pause": engine.pause()
        case "play": engine.play()
        case "seek": seek((Double(value) ?? 0) / 1000)
        case "seekBy": seek((engine.seekTarget ?? engine.currentTime) + (Double(value) ?? 0) / 1000)
        case "retry": seek(engine.currentTime)
        case "volume":
            volume = min(1, max(0, (Float(value) ?? 100) / 100))
            engine.volume = muted ? 0 : volume
        case "mute":
            muted = value == "1"
            engine.volume = muted ? 0 : volume
        case "aid":
            if case .at(let index) = TrackChoice.parse(value), let track = engine.audioTracks[safe: index] { engine.selectAudioTrack(index: track.id) }
        case "sid": select(TrackChoice.parse(value))
        case "subStyle":
            style = SubtitleStyle(json: value) ?? style
            subtitles?.style = style
        case "subDelay":
            delay = (Double(value) ?? 0) / 1000
            subtitles?.delay = delay
        default: return
        }
        send()
    }

    private func seek(_ seconds: Double) {
        let end = engine.duration > 0 ? engine.duration : .greatestFiniteMagnitude
        Task { await engine.seek(to: min(max(0, seconds), end)) }
    }

    private func close() {
        turn += 1
        opening?.cancel()
        opening = nil
        ticker?.invalidate()
        ticker = nil
        watching = []
        guard let film else { return }
        engine.stop()
        if let picture { engine.unbind(view: picture) }
        film.removeFromSuperview()
        self.film = nil
        picture = nil
        subtitles = nil
        seeThrough(false)
        UIApplication.shared.isIdleTimerDisabled = false
    }

    /// Téléphone : l'écran passe en paysage pour le film, et revient debout ensuite (`setVideoMode` d'Android).
    private func landscape(_ on: Bool) {
        guard UIDevice.current.userInterfaceIdiom == .phone, let scene = webView?.window?.windowScene else { return }
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: on ? .landscapeRight : .portrait)) { error in
            NSLog("Maku : l'écran ne tourne pas (%@)", "\(error)")
        }
    }

    /// La page laisse voir le film derrière elle, le temps de la lecture.
    private func seeThrough(_ on: Bool) {
        guard let webView else { return }
        webView.isOpaque = !on
        webView.backgroundColor = on ? .clear : .black
        webView.scrollView.backgroundColor = on ? .clear : .black
    }

    // MARK: État vers la page

    private func watch() {
        engine.$state.dropFirst().receive(on: RunLoop.main).sink { [weak self] state in
            guard let self else { return }
            switch state {
            case .ended: emit(["ended": true])
            case .error(let message): fail(message)
            default: send()
            }
            // L'écran reste allumé pendant la lecture seulement.
            UIApplication.shared.isIdleTimerDisabled = state == .playing || state == .loading || state == .seeking
        }.store(in: &watching)
        engine.clock.$sourceTime.combineLatest(engine.$subtitleCues).receive(on: RunLoop.main).sink { [weak self] time, cues in
            guard let self, let subtitles else { return }
            subtitles.picture = engine.softwareDisplaySize ?? engine.currentAVPlayer?.currentItem?.presentationSize ?? .zero
            subtitles.show(engine.isSubtitleActive ? cues : [], at: time)
        }.store(in: &watching)
    }

    /// Une seule erreur par ouverture : le moteur la publie et la lève à la fois.
    private func fail(_ message: String) {
        guard !failed else { return }
        failed = true
        let kind = engine.errorInfo?.kind.rawValue ?? ""
        let safe = PlayerRules.safe(message)
        NSLog("Maku : erreur de lecture %@ (%@)", kind, safe)
        emit(["error": kind.isEmpty ? safe : "\(kind) : \(safe)", "network": PlayerRules.isNetwork(kind: kind)])
    }

    private func send() {
        guard film != nil, !failed else { return }
        var tracks: [[String: Any]] = []
        for (type, list) in [("audio", engine.audioTracks), ("sub", engine.subtitleTracks)] {
            for (index, track) in list.enumerated() {
                var out: [String: Any] = ["id": index + 1, "type": type, "codec": track.codec]
                if !track.name.isEmpty { out["title"] = track.name }
                if let language = track.language { out["lang"] = language }
                if track.channels > 0 { out["demux-channel-count"] = track.channels }
                if track.isForced { out["forced"] = true }
                tracks.append(out)
            }
        }
        let waiting: Bool
        switch engine.playbackPhase {
        case .loading, .rebuffering, .stalled, .seeking: waiting = true
        default: waiting = false
        }
        var state: [String: Any] = [
            "duration": Int(engine.duration * 1000),
            "buffered": Int(engine.clock.bufferedPosition * 1000),
            "paused": engine.state == .paused,
            "buffering": waiting,
            "volume": Int(volume * 100),
            "aid": number(engine.activeAudioTrackIndex, in: engine.audioTracks),
            "sid": number(engine.isSubtitleActive ? engine.activeSubtitleTrackIndex : nil, in: engine.subtitleTracks),
        ]
        // Pendant l'ouverture, la position est encore à zéro : la page garde celle de la reprise.
        if engine.state != .loading { state["position"] = Int((engine.seekTarget ?? engine.currentTime) * 1000) }
        if !tracks.isEmpty { state["tracks"] = tracks }
        emit(state)
    }

    private func number(_ id: Int?, in tracks: [TrackInfo]) -> Any {
        guard let id, let index = tracks.firstIndex(where: { $0.id == id }) else { return NSNull() }
        return index + 1
    }

    private func emit(_ state: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: state), let json = String(data: data, encoding: .utf8) else { return }
        webView?.evaluateJavaScript("window.__plexrVideo && window.__plexrVideo(\(json))")
    }
}
