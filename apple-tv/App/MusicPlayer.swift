import AetherEngine
import Combine
import MediaPlayer
import SwiftUI

/// Musique : la file et le lecteur (AetherEngine, son seul). Elle continue pendant qu'on parcourt Maku, et quand on
/// revient à l'écran d'accueil de l'Apple TV. Le titre suivant est préparé d'avance : un album s'enchaîne sans blanc.
@MainActor
final class MusicPlayer: ObservableObject {
    @Published private(set) var queue = Playlist()
    @Published private(set) var playing = false
    @Published private(set) var position = 0.0
    @Published private(set) var duration = 0.0
    @Published var error: String?
    /// L'écran « En cours de lecture » est ouvert.
    @Published var shown = false

    private var engine: AetherEngine?
    private var session = ""
    private var watching: Set<AnyCancellable> = []
    private var loading: Task<Void, Never>?
    private var reporting: Timer?
    private let sending = InOrder()
    private var art: (address: String, image: MPMediaItemArtwork)?

    var active: Bool { queue.current != nil }

    // MARK: Commandes

    /// Joue un artiste, un album, une playlist ou un titre ; ou `keys`, dans cet ordre. `first` : titre par lequel commencer.
    func start(_ key: String, keys: [String]? = nil, first: String? = nil, shuffle: Bool = false, radio: Bool = false) {
        loading?.cancel()
        loading = Task {
            do {
                var args: [String: Any] = ["key": key, "shuffle": shuffle, "radio": radio]
                if let keys { args["keys"] = keys }
                if let first { args["first"] = first }
                let found: MusicQueue = try await Core.call("queue", args)
                guard !Task.isCancelled else { return }
                leave(ended: false)
                let repeating = queue.repeating
                queue = Playlist(found.tracks, index: found.index, shuffled: shuffle)
                queue.repeating = repeating
                (session, shown) = (found.session, true)
                await load()
            } catch is CancellationError {
            } catch { self.error = error.localizedDescription }
        }
    }

    func toggle() { if active { engine?.togglePlayPause() } }

    func next() { queue.following(ended: false).map(go) }

    /// Au début du titre : le précédent ; ensuite, le début du titre en cours.
    func previous() {
        if position > 4 || queue.index == 0 { seek(to: 0) } else { go(queue.index - 1) }
    }

    func go(_ index: Int) {
        leave(ended: false)
        queue.go(to: index)
        loading?.cancel()
        loading = Task { await load() }
    }

    func seek(to seconds: Double) {
        guard let engine else { return }
        let to = min(max(0, seconds), duration)
        position = to
        Task { await engine.seek(to: to) }
    }

    func toggleShuffle() {
        queue.toggleShuffle()
        prepareNext()
    }

    func cycleRepeat() {
        let all = Playlist.Repeat.allCases
        queue.repeating = all[(all.firstIndex(of: queue.repeating)! + 1) % all.count]
        prepareNext()
    }

    /// Une vidéo commence, ou l'on se déconnecte : la musique s'arrête et sa file est oubliée.
    func stop() {
        loading?.cancel()
        leave(ended: false)
        reporting?.invalidate()
        engine?.stop()
        (queue, playing, position, duration, shown) = (Playlist(), false, 0, 0, false)
    }

    // MARK: Lecteur

    private func ready() throws -> AetherEngine {
        if let engine { return engine }
        let engine = try AetherEngine()
        engine.nativeAudioSessionActivationEnabled = true
        engine.deactivatesAudioSessionOnStop = true
        // Le moteur tient lui-même la fiche « À l'écoute » du système et répond à la télécommande.
        engine.ownsAudioNowPlaying = true
        engine.$state.dropFirst().receive(on: RunLoop.main).sink { [weak self] state in self?.changed(state) }.store(in: &watching)
        engine.clock.$currentTime.receive(on: RunLoop.main).sink { [weak self] time in
            guard let self, let engine = self.engine, engine.state != .loading, engine.seekTarget == nil else { return }
            position = time
            if engine.duration > 0 { duration = engine.duration }
        }.store(in: &watching)
        engine.didAdvanceToPreloaded.receive(on: RunLoop.main).sink { [weak self] token in self?.advanced(token) }.store(in: &watching)
        self.engine = engine
        return engine
    }

    private func load() async {
        guard let track = queue.current else { return }
        (position, duration, error) = (0, Double(track.durationMs) / 1000, nil)
        do {
            let engine = try ready()
            guard let url = URL(string: track.url) else { throw CoreError(message: L.t("player.unreachableText")) }
            engine.setAudioNowPlayingInfo(card(track))
            var options = LoadOptions()
            options.audioOnly = true
            _ = try await engine.load(url: url, options: options)
            guard !Task.isCancelled else { return }
            began()
        } catch is CancellationError {
        } catch {
            guard !Task.isCancelled else { return }
            NSLog("Maku : musique illisible (%@)", PlayerRules.safe("\(error)"))
            self.error = L.t(PlayerRules.isNetwork(kind: engine?.errorInfo?.kind.rawValue ?? "") ? "player.unreachableText" : "player.unplayableText")
        }
    }

    /// Le titre est en lecture : annoncé au serveur, sa pochette sur la fiche du système, et le suivant préparé.
    private func began() {
        report()
        reporting?.invalidate()
        reporting = Timer.scheduledTimer(withTimeInterval: 10, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.report() } }
        if queue.following(ended: false) == nil {
            engine?.setNowPlayingTrackCommands(next: nil) { [weak self] in self?.previous() }
        } else {
            engine?.setNowPlayingTrackCommands { [weak self] in self?.next() } previous: { [weak self] in self?.previous() }
        }
        prepareNext()
        guard let track = queue.current, let cover = track.cover, art?.address != cover, let url = URL(string: cover) else { return }
        Task {
            guard let (data, _) = try? await URLSession.shared.data(from: url), let image = await UIImage(data: data)?.byPreparingForDisplay() else { return }
            // Le système la demande hors du fil principal : elle est déjà décodée.
            art = (cover, MPMediaItemArtwork(boundsSize: image.size) { @Sendable _ in image })
            if queue.current == track { engine?.setAudioNowPlayingInfo(card(track)) }
        }
    }

    /// Ce que le moteur enchaînera de lui-même. Son jeton est la place du titre dans la file.
    private func prepareNext() {
        guard let engine, active else { return }
        guard let index = queue.following(ended: true), let url = URL(string: queue.tracks[index].url) else {
            engine.cancelPreloadedNext()
            return
        }
        engine.preloadNext(PreloadItem(url: url, token: "\(index)/\(queue.tracks[index].ratingKey)", nowPlayingInfo: card(queue.tracks[index])))
    }

    private func advanced(_ token: String) {
        leave(ended: true)
        let parts = token.split(separator: "/", maxSplits: 1)
        // La file a pu être mélangée juste avant : le titre compte plus que sa place.
        if let index = Int(parts[0]), queue.tracks[safe: index].map({ $0.ratingKey == String(parts[1]) }) == true {
            queue.go(to: index)
        } else if let index = queue.tracks.firstIndex(where: { $0.ratingKey == String(parts.last ?? "") }) {
            queue.go(to: index)
        }
        (position, duration) = (0, Double(queue.current?.durationMs ?? 0) / 1000)
        began()
    }

    private func changed(_ state: PlaybackState) {
        playing = state == .playing || state == .loading || state == .seeking
        switch state {
        case .paused, .playing: report()
        case .ended:
            // Rien n'était prêt : la file avance elle-même, ou s'arrête là.
            leave(ended: true)
            if let index = queue.following(ended: true) {
                queue.go(to: index)
                loading = Task { await load() }
            } else {
                reporting?.invalidate()
                (queue, playing, shown) = (Playlist(), false, false)
            }
        default: break
        }
    }

    private func card(_ track: QueueTrack) -> [String: Any] {
        var card: [String: Any] = [MPMediaItemPropertyTitle: track.title]
        card[MPMediaItemPropertyArtist] = track.artist
        card[MPMediaItemPropertyAlbumTitle] = track.album
        if let art, art.address == track.cover { card[MPMediaItemPropertyArtwork] = art.image }
        return card
    }

    // MARK: Progression

    private func send(_ state: String, at seconds: Double) {
        guard let track = queue.current else { return }
        let args: [String: Any] = ["key": track.ratingKey, "state": state, "timeMs": Int(max(0, seconds) * 1000), "durationMs": track.durationMs, "session": session]
        sending.run { try? await Core.send("timeline", args) }
    }

    private func report() {
        guard let engine, engine.state == .playing || engine.state == .paused else { return }
        send(engine.state == .paused ? "paused" : "playing", at: position)
    }

    /// Fin d'un titre : compté comme écouté s'il est allé au bout.
    private func leave(ended: Bool) {
        guard let track = queue.current else { return }
        send("stopped", at: ended ? Double(track.durationMs) / 1000 : position)
    }
}
