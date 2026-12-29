import Foundation

/// Règles de l'interface Apple TV, sans écran ni serveur (voir Tests/RulesTests.swift).
enum Rules {
    /// Langue de l'interface : la première langue de l'appareil que Maku parle, sinon l'anglais.
    static func language(_ preferred: [String]) -> String {
        let spoken = ["fr", "en", "es", "de", "nl"]
        return preferred.lazy.map { String($0.prefix(2)).lowercased() }.first(where: spoken.contains) ?? "en"
    }

    /// Texte à trous des fichiers de traduction : « {{nom}} ».
    static func fill(_ text: String, _ values: [String: String]) -> String {
        values.reduce(text) { $0.replacingOccurrences(of: "{{\($1.key)}}", with: $1.value) }
    }

    /// « 1:02:03 » ou « 2:03 ».
    static func clock(_ seconds: Double) -> String {
        let s = seconds.isFinite ? max(0, Int(seconds)) : 0
        return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
    }

    /// « 1 h 42 » ou « 42 min ».
    static func duration(ms: Int) -> String {
        let minutes = max(1, Int((Double(ms) / 60000).rounded()))
        return minutes >= 60 ? "\(minutes / 60) h" + (minutes % 60 > 0 ? String(format: " %02d", minutes % 60) : "") : "\(minutes) min"
    }

    /// Singulier ? En français, zéro l'est aussi.
    static func one(_ count: Int, in language: String) -> Bool { language == "fr" ? abs(count) < 2 : count == 1 }

    /// Écart avec la période d'avant, en pour cent ; rien si elle est vide.
    static func delta(_ now: Double, _ before: Double) -> Int? {
        before > 0 ? Int(((now - before) / before * 100).rounded()) : nil
    }

    /// Années et mois entiers écoulés entre deux dates.
    static func since(_ date: Date, now: Date) -> (years: Int, months: Int) {
        let months = max(0, Int((now.timeIntervalSince(date) / (30.44 * 86400)).rounded()))
        return (months / 12, months % 12)
    }

    /// Intro ou générique en cours à cet instant (secondes). Pas dans la dernière seconde : le bouton ne ferait que clignoter.
    static func marker(_ markers: [Marker], at time: Double) -> Marker? {
        let ms = time * 1000
        return markers.first { Double($0.startMs) <= ms && ms < Double($0.endMs) - 1000 }
    }

    /// Le générique de fin est commencé : l'épisode compte comme vu (même règle que src/lib/player.svelte.ts).
    static func over(_ markers: [Marker], at time: Double, duration: Double) -> Bool {
        guard duration > 0, let credits = markers.last(where: { $0.kind == "credits" }) else { return false }
        return Double(credits.startMs) >= duration * 1000 * 0.7 && time * 1000 >= Double(credits.startMs)
    }

    /// Épisode à proposer : celui qui est commencé, sinon le premier non vu, sinon le premier.
    static func upNext(_ episodes: [Item]) -> Item? {
        episodes.first { ($0.viewOffsetMs ?? 0) > 0 } ?? episodes.first { !$0.watched } ?? episodes.first
    }

    /// Saison ouverte d'abord : celle demandée, sinon la première qui n'est pas finie (hors épisodes spéciaux), sinon la première.
    static func season(_ seasons: [Item], asked: String?) -> Item? {
        let regular = seasons.filter { $0.index != 0 }
        return seasons.first { $0.ratingKey == asked } ?? regular.first { !$0.watched } ?? regular.first ?? seasons.first
    }
}

/// Avance et recul à la télécommande : des appuis rapprochés s'additionnent, même si le lecteur n'a pas encore atteint
/// (ni publié) la cible du premier.
struct Jumps {
    private(set) var target: Double?
    private var turn = 0

    /// Nouvelle cible, et le numéro à rendre à `landed` une fois le lecteur arrivé.
    mutating func jump(by step: Double, from position: Double, end: Double) -> (to: Double, turn: Int) {
        go(to: (target ?? position) + step, end: end)
    }

    mutating func go(to seconds: Double, end: Double) -> (to: Double, turn: Int) {
        let to = min(max(0, seconds), end)
        target = to
        turn += 1
        return (to, turn)
    }

    /// L'arrivée d'un saut dépassé par un autre ne compte pas.
    mutating func landed(_ turn: Int) {
        if turn == self.turn { target = nil }
    }
}

/// Envois au serveur, l'un après l'autre : deux envois simultanés annonceraient deux fois la lecture, et une position en
/// retard pourrait arriver après l'arrêt et la rouvrir.
@MainActor
final class InOrder {
    private var last: Task<Void, Never>?

    @discardableResult
    func run(_ work: @escaping @MainActor () async -> Void) -> Task<Void, Never> {
        let previous = last
        let task = Task { await previous?.value; await work() }
        last = task
        return task
    }
}

/// File musicale : quel titre vient après, avec la répétition et l'ordre aléatoire.
struct Playlist {
    enum Repeat: CaseIterable { case off, all, one }
    private(set) var tracks: [QueueTrack] = []
    private(set) var index = 0
    var repeating = Repeat.off
    /// L'ordre d'origine, tant que la file est mélangée.
    private var ordered: [QueueTrack]?

    init(_ tracks: [QueueTrack] = [], index: Int = 0, shuffled: Bool = false) {
        (self.tracks, self.index) = (tracks, tracks.indices.contains(index) ? index : 0)
        ordered = shuffled ? tracks : nil
    }

    var current: QueueTrack? { tracks.indices.contains(index) ? tracks[index] : nil }
    var shuffled: Bool { ordered != nil }

    /// Titre suivant. `ended` : le précédent est allé au bout ; seul ce cas rejoue un titre répété.
    func following(ended: Bool) -> Int? {
        if ended, repeating == .one { return index }
        if index + 1 < tracks.count { return index + 1 }
        return repeating == .off || tracks.isEmpty ? nil : 0
    }

    mutating func go(to index: Int) { if tracks.indices.contains(index) { self.index = index } }

    /// Le titre en cours ne change pas : il passe en tête d'une file mélangée, et retrouve sa place dans l'ordre d'origine.
    mutating func toggleShuffle() {
        guard let current else { return }
        if let ordered {
            tracks = ordered
            index = ordered.firstIndex(of: current) ?? 0
            self.ordered = nil
        } else {
            ordered = tracks
            var others = tracks
            others.remove(at: index)
            (tracks, index) = ([current] + others.shuffled(), 0)
        }
    }
}

/// Calendrier des sorties, rangé par jour : mêmes règles que src/lib/calendar.ts.
enum Releases {
    struct Entry: Identifiable {
        enum Badge: String { case movie, newSeries, newSeason, seasonFinale, seriesFinale, midseason }
        let id: String
        let movie: Bool
        let title: String
        let poster: String?
        let tmdbId: Int?
        /// Tout est sur le serveur ; ou déjà sorti, mais pas (ou pas en entier) sur le serveur.
        let available: Bool
        let late: Bool
        let badge: Badge?
        let season: Int?
        /// Numéro de l'épisode, quand il n'y en a qu'un.
        let episode: Int?
        let count: Int
        let runtime: Int?
        let at: Date
    }

    /// Heure d'un épisode (temps universel), ou midi du jour d'un film, dans le fuseau de l'appareil.
    static func moment(_ item: CalendarItem, calendar: Calendar) -> Date? {
        if item.kind != "movie" {
            return (try? Date(item.date, strategy: .iso8601)) ?? (try? Date(item.date, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
        }
        let parts = item.date.prefix(10).split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
    }

    /// Les sorties d'un jour. Les épisodes d'une même saison sortis le même jour ne font qu'une carte ; les films d'abord.
    static func entries(_ items: [CalendarItem], on day: Date, now: Date, calendar: Calendar) -> [Entry] {
        let today = items.compactMap { item in moment(item, calendar: calendar).map { (item, $0) } }.filter { calendar.isDate($0.1, inSameDayAs: day) }
        let movies = today.filter { $0.0.kind == "movie" }.map { item, at in
            Entry(id: "movie/\(item.tmdbId.map(String.init) ?? item.title)", movie: true, title: item.title, poster: item.poster, tmdbId: item.tmdbId, available: item.available,
                  late: !item.available && calendar.startOfDay(for: at) <= now, badge: .movie, season: nil, episode: nil, count: 1, runtime: item.runtime, at: at)
        }
        let shows = Dictionary(grouping: today.filter { $0.0.kind != "movie" }) { "show/\($0.0.tvdbId.map(String.init) ?? $0.0.title)/\($0.0.season ?? 0)" }.map { key, list in
            let list = list.sorted { ($0.0.episode ?? 0) < ($1.0.episode ?? 0) }
            let (first, at) = list[0]
            return Entry(id: key, movie: false, title: first.title, poster: first.poster, tmdbId: first.tmdbId, available: list.allSatisfy(\.0.available),
                         late: list.contains { !$0.0.available && $0.1 <= now }, badge: badge(list.map(\.0)), season: first.season, episode: list.count == 1 ? first.episode : nil,
                         count: list.count, runtime: nil, at: at)
        }
        return movies.sorted { $0.title < $1.title } + shows.sorted { ($0.at, $0.title) < ($1.at, $1.title) }
    }

    /// Le début compte plus que la fin : une saison entière sortie d'un coup reste une nouvelle saison.
    private static func badge(_ list: [CalendarItem]) -> Entry.Badge? {
        if list.contains(where: { $0.episode == 1 }) { return list[0].season == 1 ? .newSeries : .newSeason }
        let finales = Set(list.compactMap(\.finale))
        return finales.contains("series") ? .seriesFinale : finales.contains("season") ? .seasonFinale : finales.contains("midseason") ? .midseason : nil
    }

    /// Les sept jours de la semaine d'aujourd'hui, décalée de `shift` semaines (le premier jour dépend de `calendar`).
    static func week(_ shift: Int, today: Date, calendar: Calendar) -> [Date] {
        let start = calendar.dateInterval(of: .weekOfYear, for: today)?.start ?? today
        return (0..<7).compactMap { calendar.date(byAdding: .day, value: shift * 7 + $0, to: start) }
    }
}
