import AetherEngine
import Combine
import SwiftUI
import UIKit

/// Lecteur de l'Apple TV (AetherEngine) : le fichier d'origine, lu par l'appareil. Rien n'est jamais converti par le serveur.
///
/// Télécommande : centre ou lecture/pause, gauche et droite pour reculer ou avancer de 10 s (maintenir pour aller plus
/// loin), haut ou bas pour le son et les sous-titres, retour pour masquer les commandes puis quitter.
@MainActor
final class PlayerController: UIViewController {
    private let engine: AetherEngine
    private var key: String
    private var fromStart: Bool
    private let closed: () -> Void

    private let picture = AetherPlayerView(frame: .zero)
    private let subtitles = SubtitleOverlay(frame: .zero)
    private let status = PlayerStatus()
    private var playback: Playback?
    private var watching: Set<AnyCancellable> = []
    private var opening: Task<Void, Never>?
    private var hiding: Task<Void, Never>?
    private var holding: Timer?
    private var jumps = Jumps()
    private let sending = InOrder()
    private var reporting: Timer?
    private var failed = false

    static func present(key: String, fromStart: Bool, closed: @escaping () -> Void) {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        guard var top = scene?.keyWindow?.rootViewController else { return }
        while let next = top.presentedViewController { top = next }
        guard !(top is PlayerController) else { return }
        do {
            let player = try PlayerController(key: key, fromStart: fromStart, closed: closed)
            player.modalPresentationStyle = .fullScreen
            top.present(player, animated: true)
        } catch { NSLog("Maku : lecteur indisponible (%@)", PlayerRules.safe("\(error)")) }
    }

    private init(key: String, fromStart: Bool, closed: @escaping () -> Void) throws {
        engine = try AetherEngine()
        // Sans AVPlayerViewController, personne d'autre n'active ni ne rend la sortie audio.
        engine.nativeAudioSessionActivationEnabled = true
        engine.deactivatesAudioSessionOnStop = true
        (self.key, self.fromStart, self.closed) = (key, fromStart, closed)
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("jamais chargé depuis un fichier") }

    // MARK: Écran

    /// Reçoit la télécommande : sans élément actif, tvOS n'envoie les touches à personne.
    private final class RemoteView: UIView { override var canBecomeFocused: Bool { true } }

    override func loadView() { view = RemoteView() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        let controls = UIHostingController(rootView: PlayerOverlay(status: status))
        controls.view.backgroundColor = .clear
        controls.view.isUserInteractionEnabled = false
        addChild(controls)
        for layer in [picture, subtitles, controls.view!] {
            layer.frame = view.bounds
            layer.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.addSubview(layer)
        }
        controls.didMove(toParent: self)
        engine.bind(view: picture)
        watch()
        open()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        guard isBeingDismissed else { return }
        opening?.cancel()
        holding?.invalidate()
        watching = []
        UIApplication.shared.isIdleTimerDisabled = false
        let closed = closed
        let last = finish()
        engine.stop()
        engine.unbind(view: picture)
        // L'accueil se relit une fois la position reçue par le serveur, pas avant.
        Task { await last?.value; closed() }
    }

    // MARK: Lecture

    private func open() {
        opening?.cancel()
        (failed, playback, jumps) = (false, nil, Jumps())
        subtitles.clear()
        status.reset()
        show()
        opening = Task { [weak self] in
            guard let self else { return }
            do {
                let playback: Playback = try await Core.call("play", ["key": key, "fromStart": fromStart])
                guard !Task.isCancelled else { return }
                guard let url = URL(string: playback.url) else { throw CoreError(message: L.t("player.unreachableText")) }
                self.playback = playback
                (status.title, status.subtitle) = (playback.title, playback.subtitle)
                status.duration = Double(playback.durationMs) / 1000
                status.position = Double(playback.offsetMs) / 1000
                var options = LoadOptions()
                options.externalSubtitles = playback.subFiles.compactMap { file in
                    URL(string: file.url).map { ExternalSubtitleTrack(url: $0, name: file.title, language: file.language, formatHint: file.codec) }
                }
                _ = try await engine.load(url: url, startPosition: Double(playback.offsetMs) / 1000, options: options)
                guard !Task.isCancelled else { return }
                if case .at(let index) = TrackChoice.parse(playback.aid), let track = engine.audioTracks[safe: index], track.id != engine.activeAudioTrackIndex {
                    engine.selectAudioTrack(index: track.id)
                }
                switch TrackChoice.parse(playback.sid) {
                case .off: engine.clearSubtitle()
                case .auto: break
                case .at(let index): if let track = engine.subtitleTracks[safe: index] { engine.selectSubtitleTrack(index: track.id) }
                }
                report()
                reporting = Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.report() } }
            } catch is CancellationError {
            } catch {
                guard !Task.isCancelled else { return }
                fail(error is CoreError ? error.localizedDescription : "\(error)", core: error is CoreError)
            }
        }
    }

    private func watch() {
        engine.$state.dropFirst().receive(on: RunLoop.main).sink { [weak self] state in
            guard let self else { return }
            status.paused = state == .paused
            UIApplication.shared.isIdleTimerDisabled = state == .playing || state == .loading || state == .seeking
            switch state {
            case .ended: ended()
            case .error(let message): fail(message, core: false)
            case .paused: show(); report()
            case .playing: show(); report()
            default: break
            }
        }.store(in: &watching)
        engine.clock.$sourceTime.combineLatest(engine.$subtitleCues).receive(on: RunLoop.main).sink { [weak self] time, cues in
            guard let self, let playback else { return }
            subtitles.picture = engine.softwareDisplaySize ?? engine.currentAVPlayer?.currentItem?.presentationSize ?? .zero
            subtitles.show(engine.isSubtitleActive ? cues : [], at: time)
            switch engine.playbackPhase {
            case .loading, .rebuffering, .stalled, .seeking: status.waiting = true
            default: status.waiting = false
            }
            guard engine.state != .loading else { return }
            status.position = jumps.target ?? engine.seekTarget ?? engine.currentTime
            if engine.duration > 0 { status.duration = engine.duration }
            status.skip = Rules.marker(playback.markers, at: status.position)
        }.store(in: &watching)
    }

    /// Une seule erreur par ouverture : le moteur la publie et la lève à la fois.
    private func fail(_ message: String, core: Bool) {
        guard !failed else { return }
        failed = true
        let kind = engine.errorInfo?.kind.rawValue ?? ""
        NSLog("Maku : erreur de lecture %@ (%@)", kind, PlayerRules.safe(message))
        let text = core ? message : L.t(PlayerRules.isNetwork(kind: kind) ? "player.unreachableText" : "player.unplayableText")
        tell(L.t("player.unplayableTitle"), text, retry: true)
    }

    private func tell(_ title: String, _ text: String, retry: Bool) {
        let alert = UIAlertController(title: title, message: text, preferredStyle: .alert)
        if retry {
            alert.addAction(UIAlertAction(title: L.t("player.stalledRetry"), style: .default) { [weak self] _ in
                self?.fromStart = false
                self?.open()
            })
        }
        alert.addAction(UIAlertAction(title: L.t("player.closeEnd"), style: .cancel) { [weak self] _ in self?.dismiss(animated: true) })
        // Un panneau de pistes ouvert laisse sa place.
        if presentedViewController != nil { dismiss(animated: false) { self.present(alert, animated: true) } } else { present(alert, animated: true) }
    }

    /// Fin du fichier : l'épisode suivant s'il y en a un, sinon retour à la fiche.
    private func ended() {
        let done = key
        finish()
        Task {
            let next = try? await Core.call("next", ["key": done], as: Neighbours.self).next
            guard let next, !isBeingDismissed else { return dismiss(animated: true) }
            (key, fromStart) = (next, false)
            open()
        }
    }

    // MARK: Progression

    private func arguments(_ state: String) -> [String: Any]? {
        guard let playback else { return nil }
        let over = Rules.over(playback.markers, at: status.position, duration: status.duration)
        return ["key": key, "state": state, "timeMs": Int(max(0, status.position) * 1000), "durationMs": Int(max(0, status.duration) * 1000), "session": playback.session, "watched": over]
    }

    private func report() {
        guard !failed, let args = arguments(status.paused ? "paused" : "playing") else { return }
        sending.run { [weak self] in
            // Un texte en réponse : l'administrateur du serveur a arrêté cette lecture.
            guard let ended = try? await Core.call("timeline", args, as: String?.self), let self, !failed else { return }
            failed = true
            engine.pause()
            tell(L.t("player.terminatedTitle"), ended.isEmpty ? L.t("player.terminatedText") : ended, retry: false)
        }
    }

    /// Dernière position du titre, envoyée une seule fois.
    @discardableResult
    private func finish() -> Task<Void, Never>? {
        reporting?.invalidate()
        reporting = nil
        guard let args = arguments("stopped") else { return nil }
        playback = nil
        return sending.run { try? await Core.send("timeline", args) }
    }

    // MARK: Télécommande

    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        for press in presses {
            switch press.type {
            case .select:
                if let skip = status.skip, !status.paused { seek(to: Double(skip.endMs) / 1000) } else { engine.togglePlayPause() }
            case .playPause: engine.togglePlayPause()
            case .leftArrow: hold(-10)
            case .rightArrow: hold(10)
            case .upArrow, .downArrow: chooseTracks()
            case .menu: if status.visible, !status.paused, playback != nil { hide() } else { dismiss(animated: true) }
            default: super.pressesBegan([press], with: event)
            }
        }
    }

    override func pressesEnded(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        stopHolding()
        let mine: Set<UIPress.PressType> = [.select, .playPause, .leftArrow, .rightArrow, .upArrow, .downArrow, .menu]
        let others = presses.filter { !mine.contains($0.type) }
        if !others.isEmpty { super.pressesEnded(others, with: event) }
    }

    override func pressesCancelled(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        stopHolding()
        super.pressesCancelled(presses, with: event)
    }

    private func hold(_ step: Double) {
        stopHolding()
        jump(by: step)
        holding = Timer.scheduledTimer(withTimeInterval: 0.35, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.jump(by: step * 2) }
        }
    }

    private func stopHolding() {
        holding?.invalidate()
        holding = nil
    }

    private var end: Double { engine.duration > 0 ? engine.duration : .greatestFiniteMagnitude }

    private func jump(by step: Double) { reach(jumps.jump(by: step, from: status.position, end: end)) }

    private func seek(to seconds: Double) { reach(jumps.go(to: seconds, end: end)) }

    private func reach(_ jump: (to: Double, turn: Int)) {
        guard playback != nil else { return jumps.landed(jump.turn) }
        status.position = jump.to
        show()
        Task {
            await engine.seek(to: jump.to)
            jumps.landed(jump.turn)
        }
    }

    /// Commandes visibles, puis masquées d'elles-mêmes pendant la lecture.
    private func show() {
        status.visible = true
        lift(true)
        hiding?.cancel()
        hiding = Task { [weak self] in
            guard (try? await Task.sleep(for: .seconds(4))) != nil, let self, !status.paused, playback != nil else { return }
            hide()
        }
    }

    private func hide() {
        hiding?.cancel()
        status.visible = false
        lift(false)
    }

    /// Les sous-titres passent au-dessus des commandes tant qu'elles sont affichées.
    private func lift(_ up: Bool) {
        UIView.animate(withDuration: 0.2) { [subtitles] in subtitles.transform = up ? CGAffineTransform(translationX: 0, y: -230) : .identity }
    }

    // MARK: Pistes

    private func chooseTracks() {
        guard playback != nil, presentedViewController == nil else { return }
        let panel = TracksPanel(
            audio: engine.audioTracks.map { .init($0) },
            subtitles: engine.subtitleTracks.map { .init($0) },
            playingAudio: engine.activeAudioTrackIndex,
            playingSubtitle: engine.isSubtitleActive ? engine.activeSubtitleTrackIndex : nil,
            pickAudio: { [weak self] track in self?.pick(audio: track) },
            pickSubtitle: { [weak self] track in self?.pick(subtitle: track) }
        )
        let host = UIHostingController(rootView: panel)
        host.view.backgroundColor = .clear
        host.modalPresentationStyle = .overFullScreen
        present(host, animated: true)
    }

    private func pick(audio track: TracksPanel.Track) {
        dismiss(animated: true)
        engine.selectAudioTrack(index: track.id)
        remember("audio", track.language)
    }

    private func pick(subtitle track: TracksPanel.Track?) {
        dismiss(animated: true)
        if let track { engine.selectSubtitleTrack(index: track.id) } else {
            engine.clearSubtitle()
            subtitles.clear()
        }
        remember("subtitle", track == nil ? "off" : track?.language)
    }

    /// Repris au prochain épisode de la série.
    private func remember(_ kind: String, _ language: String?) {
        guard let language else { return }
        Task { [key] in try? await Core.send("rememberTrack", ["key": key, "kind": kind, "lang": language]) }
    }
}
