import Foundation

/// Réponses du cœur (types de src-tauri/src/plex.rs) : seulement ce que l'Apple TV affiche.

struct Session: Decodable {
    var plexAccount = false
    var server: String?
    var brand: String?
    var unified = false

    /// Compte Jellyfin ou Emby.
    var isJellyfin: Bool { brand != nil && brand != "plex" }
}

struct PlexPin: Decodable { let pinId: Int; let code: String }
struct QuickCode: Decodable { let code: String; let secret: String }
struct PlexServerChoice: Decodable, Identifiable { let id: String; let name: String; let owner: String? }

struct HomeUsers: Decodable {
    struct User: Decodable, Identifiable {
        let uuid: String
        let title: String
        let thumb: String?
        let protected: Bool
        var id: String { uuid }
    }
    let users: [User]
    let current: String?
}

struct Section: Decodable, Identifiable, Hashable {
    let key: String
    let title: String
    let kind: String
    var id: String { key }
}

struct Item: Decodable, Identifiable, Hashable {
    let ratingKey: String
    let kind: String
    let title: String
    var subtitle: String?
    var year: Int?
    var summary: String?
    var poster: String?
    var logo: String?
    var thumb: String?
    var backdrop: String?
    var index: Int?
    var parentIndex: Int?
    var showTitle: String?
    var showKey: String?
    var seasonKey: String?
    var durationMs: Int?
    var viewOffsetMs: Int?
    var watched = false
    var unwatchedCount: Int?
    var contentRating: String?
    var rating: Double?
    var genres: [String] = []
    var playable = false

    var albumTitle: String?
    var albumKey: String?

    var id: String { ratingKey }
    var isMusic: Bool { ["artist", "album", "track", "playlist"].contains(kind) }
    var isVideo: Bool { ["movie", "show", "season", "episode", "collection", "video", "clip"].contains(kind) }
    var progress: Double {
        guard let at = viewOffsetMs, let all = durationMs, at > 0, all > 0 else { return 0 }
        return min(1, Double(at) / Double(all))
    }
    /// « S2 · E5 — Titre » pour un épisode.
    var episodeLine: String {
        guard let index, let parentIndex else { return title }
        return L.t("tv.episodeLine", ["season": "\(parentIndex)", "episode": "\(index)", "title": title])
    }
}

struct ItemDetail: Decodable {
    struct Person: Decodable, Hashable { let id: String?; let name: String; let role: String?; let photo: String? }
    let item: Item
    let tagline: String?
    let backdrop1080: String?
    let directors: [String]
    let cast: [Person]
    let video: String?

    private enum Keys: String, CodingKey { case tagline, backdrop1080, directors, cast, video }
    init(from decoder: Decoder) throws {
        // La fiche et le titre sont au même niveau dans la réponse.
        item = try Item(from: decoder)
        let c = try decoder.container(keyedBy: Keys.self)
        tagline = try c.decodeIfPresent(String.self, forKey: .tagline)
        backdrop1080 = try c.decodeIfPresent(String.self, forKey: .backdrop1080)
        directors = try c.decodeIfPresent([String].self, forKey: .directors) ?? []
        cast = try c.decodeIfPresent([Person].self, forKey: .cast) ?? []
        video = try c.decodeIfPresent(String.self, forKey: .video)
    }
}

struct HomeRow: Decodable, Identifiable { let id: String; let title: String?; let items: [Item] }
struct Page: Decodable { let items: [Item]; let total: Int }
/// Épisode suivant, par son identifiant.
struct Neighbours: Decodable { let next: String? }
struct Marker: Decodable, Equatable { let kind: String; let startMs: Int; let endMs: Int }

struct Playback: Decodable {
    struct Subtitle: Decodable { let url: String; let codec: String; let language: String?; let title: String? }
    let session: String
    let url: String
    let title: String
    let subtitle: String?
    let offsetMs: Int
    let durationMs: Int
    let aid: Int?
    let sid: String
    let subFiles: [Subtitle]
    let markers: [Marker]
}

// MARK: Musique

struct QueueTrack: Decodable, Equatable {
    let ratingKey: String
    let title: String
    let artist: String?
    let album: String?
    let cover: String?
    let durationMs: Int
    let url: String
}
struct MusicQueue: Decodable { let session: String; let tracks: [QueueTrack]; let index: Int }
struct MusicHome: Decodable { let albums: [Item]; let playlists: [Item]; let hubs: [HomeRow] }
struct ArtistExtras: Decodable { let popular: [Item]; let similar: [Item]; let nearby: [Item] }
struct Genre: Decodable, Identifiable, Hashable { let id: String; let title: String; let posters: [String] }

// MARK: Services

/// Ce qui est réglé pour le serveur en cours.
struct Services: Decodable, Equatable {
    var seerr = false
    var tracearr = false
    var tracearrConnected = false
}

/// Film ou série vu par Seerr.
struct SeerrMedia: Decodable, Identifiable, Hashable {
    let tmdbId: Int
    let mediaType: String
    let title: String
    var year: String?
    var overview: String?
    var poster: String?
    var backdrop: String?
    var rating: Double?
    var status = 0
    var id: String { "\(mediaType)/\(tmdbId)" }
    /// « Demandé », « En cours », « Partiellement disponible », « Disponible ».
    var label: String? {
        switch status {
        case 2: L.t("common.c2.seerrStatus.requested")
        case 3: L.t("common.c2.seerrStatus.processing")
        case 4: L.t("common.c2.seerrStatus.partial")
        case 5: L.t("common.c2.seerrStatus.available")
        default: nil
        }
    }
}

struct SeerrDetail: Decodable {
    struct Named: Decodable { let name: String }
    let media: SeerrMedia
    let tagline: String?
    let runtime: Int?
    let certification: String?
    let genres: [Named]
    let seasons: Int?
    let cast: [Named]
    /// Le titre sur le serveur, quand il y est.
    let plexRatingKey: String?

    private enum Keys: String, CodingKey { case tagline, runtime, certification, genres, seasons, cast, plexRatingKey }
    init(from decoder: Decoder) throws {
        media = try SeerrMedia(from: decoder)
        let c = try decoder.container(keyedBy: Keys.self)
        tagline = try c.decodeIfPresent(String.self, forKey: .tagline)
        runtime = try c.decodeIfPresent(Int.self, forKey: .runtime)
        certification = try c.decodeIfPresent(String.self, forKey: .certification)
        genres = try c.decodeIfPresent([Named].self, forKey: .genres) ?? []
        seasons = try c.decodeIfPresent(Int.self, forKey: .seasons)
        cast = try c.decodeIfPresent([Named].self, forKey: .cast) ?? []
        plexRatingKey = try c.decodeIfPresent(String.self, forKey: .plexRatingKey)
    }
}

struct SeerrSeason: Decodable, Identifiable {
    let seasonNumber: Int
    let name: String
    let episodeCount: Int
    let status: Int
    var id: Int { seasonNumber }
    /// Déjà demandée, en cours ou disponible.
    var locked: Bool { status >= 2 && status != 4 }
}

/// Genre, studio ou chaîne de Découvrir.
struct DiscoverTile: Decodable, Identifiable, Hashable { let id: Int; let name: String; var backdrop: String?; var logo: String? }
struct DiscoverPage: Decodable { let results: [SeerrMedia]; let pages: Int }

struct CalendarItem: Decodable {
    let kind: String
    let title: String
    let date: String
    var poster: String?
    var tmdbId: Int?
    var tvdbId: Int?
    var runtime: Int?
    var available = false
    var season: Int?
    var episode: Int?
    var episodeTitle: String?
    var finale: String?
}
struct CalendarData: Decodable { let items: [CalendarItem]; let missing: [String] }

struct Dashboard: Decodable {
    struct Totals: Decodable { let watchMs: Double; let listenMs: Double; let plays: Int; let titles: Int }
    struct Top: Decodable, Identifiable {
        let rank: Int
        let title: String
        let poster: String?
        let ratingKey: String?
        let plays: Int
        let watchMs: Double
        let episodes: Int?
        var id: String { "\(rank)\(title)" }
    }
    struct Art: Decodable { let ratingKey: String; let backdrop: String? }
    /// Transmis tel quel par Tracearr : tout y est facultatif.
    struct AllTime: Decodable {
        struct Taste: Decodable { let genre: String; let plays: Double }
        struct Binge: Decodable { let showTitle: String?; let day: String?; let episodes: Double? }
        struct First: Decodable { let grandparentTitle: String?; let mediaTitle: String?; let startedAt: String? }
        let totalWatchTimeMs: Double?
        let daysWatched: Double?
        let longestStreak: Double?
        let currentStreak: Double?
        let topGenres: [Taste]?
        let biggestBinge: Binge?
        let firstPlay: First?
    }
    let username: String?
    let month: Totals
    let previous: Totals
    let topTitles: [Top]
    let allTime: AllTime?
    let bingeArt: Art?
    let firstPlayArt: Art?
}

struct TracearrLogin: Decodable { let handle: String; let authUrl: String }

struct UnifiedStatus: Decodable {
    struct Server: Decodable, Identifiable {
        let key: String
        let name: String
        let brand: String
        let owned: Bool
        let owner: String?
        let main: Bool
        let on: Bool
        let up: Bool
        let refused: Bool
        var id: String { key }
    }
    let enabled: Bool
    let servers: [Server]
}
