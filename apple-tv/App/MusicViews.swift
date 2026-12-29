import SwiftUI

/// Une bibliothèque musicale.
struct MusicSectionView: View {
    private enum Tab: String, CaseIterable { case recommended, artists, albums, playlists, styles }
    let section: Section
    @State private var tab = Tab.recommended

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 30) {
                HStack(spacing: 30) {
                    Text(section.title).font(.title2.bold())
                    Spacer()
                    Picker(section.title, selection: $tab) {
                        ForEach(Tab.allCases, id: \.self) { Text(title($0)).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .frame(maxWidth: 1200)
                }
                .focusSection()
                switch tab {
                case .recommended: MusicHomeView(section: section)
                case .artists: MusicGrid(section: section, type: 8).id(tab)
                case .albums: MusicGrid(section: section, type: 9).id(tab)
                case .playlists: PlaylistsGrid(section: section)
                case .styles: StylesGrid(section: section)
                }
            }
        }
        .scrollClipDisabled()
    }

    private func title(_ tab: Tab) -> String {
        switch tab {
        case .recommended: L.t("music.library.tabs.recommended")
        case .artists: L.t("music.library.tabs.artists")
        case .albums: L.t("music.library.tabs.albums")
        case .playlists: L.t("music.library.tabs.playlists")
        case .styles: L.t("music.library.tabs.styles")
        }
    }
}

/// Derniers albums, playlists, puis les rangées que propose le serveur.
private struct MusicHomeView: View {
    let section: Section
    @EnvironmentObject private var app: AppModel
    @State private var home: MusicHome?
    @State private var error: String?

    var body: some View {
        Loaded(value: home, error: error, retry: load) { home in
            VStack(alignment: .leading, spacing: 30) {
                if !home.albums.isEmpty { Shelf(title: L.t("music.library.newReleases"), items: home.albums) }
                if !home.playlists.isEmpty { Shelf(title: L.t("music.library.tabs.playlists"), items: home.playlists) }
                ForEach(home.hubs) { Shelf(title: $0.title ?? "", items: $0.items) }
                if home.albums.isEmpty, home.playlists.isEmpty, home.hubs.isEmpty { Text(L.t("music.library.nothingToRecommend")).foregroundStyle(.secondary) }
            }
        }
        .task(id: app.played) { await load() }
    }

    private func load() async {
        error = nil
        do { home = try await Core.call("musicHome", ["key": section.key]) } catch is CancellationError {
        } catch { if home == nil { self.error = error.localizedDescription } }
    }
}

/// Artistes (8) ou albums (9) d'une bibliothèque, ou d'un style, page par page.
struct MusicGrid: View {
    let section: Section
    let type: Int
    var genre: String?
    @State private var items: [Item]?
    @State private var total = 0
    @State private var loading = false
    @State private var error: String?

    var body: some View {
        Loaded(value: items, error: error, retry: load) { Posters(items: $0, more: more) }.task { if items == nil { await load() } }
    }

    private func page(from start: Int) async throws -> Page {
        var args: [String: Any] = ["key": section.key, "start": start, "size": 60, "sort": "titleSort", "itemType": type]
        if let genre { args["genre"] = genre }
        return try await Core.call("items", args)
    }

    private func load() async {
        error = nil
        do {
            let page = try await page(from: 0)
            (items, total) = (page.items, page.total)
        } catch is CancellationError {
        } catch { self.error = error.localizedDescription }
    }

    private func more() async {
        guard !loading, let known = items, known.count < total else { return }
        loading = true
        defer { loading = false }
        guard let page = try? await page(from: known.count) else { return }
        let ids = Set(known.map(\.id))
        items = known + page.items.filter { !ids.contains($0.id) }
        if page.items.isEmpty { total = known.count }
    }
}

private struct PlaylistsGrid: View {
    let section: Section
    @State private var items: [Item]?
    @State private var error: String?

    var body: some View {
        Loaded(value: items, error: error, retry: load) { Posters(items: $0) }.task { await load() }
    }

    private func load() async {
        error = nil
        do { items = try await Core.call("playlists", ["key": section.key]) } catch is CancellationError {
        } catch { if items == nil { self.error = error.localizedDescription } }
    }
}

/// Styles des albums.
private struct StylesGrid: View {
    let section: Section
    @State private var styles: [Genre]?
    @State private var error: String?

    var body: some View {
        Loaded(value: styles, error: error, retry: load) { styles in
            if styles.isEmpty { Text(L.t("music.library.noStyles")).foregroundStyle(.secondary) }
            LazyVGrid(columns: Array(repeating: GridItem(.fixed(400), spacing: 50), count: 4), spacing: 50) {
                ForEach(styles) { style in
                    NavigationLink {
                        ScrollView {
                            Text(style.title).font(.title2.bold()).frame(maxWidth: .infinity, alignment: .leading)
                            MusicGrid(section: section, type: 9, genre: style.id)
                        }
                        .scrollClipDisabled()
                    } label: { Tile(title: style.title, image: style.posters.first) }
                    .buttonStyle(.card)
                }
            }
            // Une grille courte reste atteignable depuis un bouton placé plus à droite.
            .focusSection()
            .padding(.vertical, 30)
        }
        .task { await load() }
    }

    private func load() async {
        error = nil
        do { styles = try await Core.call("genres", ["key": section.key, "itemType": 9]) } catch is CancellationError {
        } catch { if styles == nil { self.error = error.localizedDescription } }
    }
}

/// Tuile large : un genre, son nom sur une image assombrie.
struct Tile: View {
    let title: String
    let image: String?
    var body: some View {
        ZStack {
            Color.makuCard
            Picture(address: image).frame(width: 400, height: 180).clipped().overlay(.black.opacity(0.55))
            Text(title).font(.headline).multilineTextAlignment(.center).lineLimit(2).padding(20)
        }
        .frame(width: 400, height: 180)
    }
}

/// En-tête d'un artiste, d'un album ou d'une playlist : pochette, titre, « Lire » et « Aléatoire ».
private struct MusicHeader: View {
    let item: Item
    let facts: [String?]
    @EnvironmentObject private var app: AppModel

    var body: some View {
        HStack(alignment: .bottom, spacing: 50) {
            Picture(address: item.poster ?? item.thumb).frame(width: 340, height: 340).background(Color.makuCard)
                .clipShape(item.kind == "artist" ? AnyShape(.circle) : AnyShape(.rect(cornerRadius: 12)))
            VStack(alignment: .leading, spacing: 16) {
                Text(item.title).font(.system(size: 64, weight: .bold)).lineLimit(2)
                Text(facts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "  ·  ")).foregroundStyle(.secondary)
                if let summary = item.summary { Text(summary).font(.callout).foregroundStyle(.secondary).lineLimit(3).frame(maxWidth: 1000, alignment: .leading) }
                HStack(spacing: 30) {
                    Button { app.music.start(item.ratingKey) } label: { Label(L.t("music.detail.play"), systemImage: "play.fill") }
                    Button { app.music.start(item.ratingKey, shuffle: true) } label: { Label(L.t("music.detail.shuffle"), systemImage: "shuffle") }
                    if item.kind != "playlist" {
                        Button { app.music.start(item.ratingKey, radio: true) } label: { Label(L.t("music.detail.radio"), systemImage: "dot.radiowaves.left.and.right") }
                    }
                }
                .padding(.top, 10)
            }
            Spacer(minLength: 0)
        }
        .focusSection()
    }
}

struct ArtistView: View {
    let item: Item
    @EnvironmentObject private var app: AppModel
    @State private var detail: ItemDetail?
    @State private var albums: [Item] = []
    @State private var extras: ArtistExtras?
    @State private var error: String?

    var body: some View {
        Loaded(value: detail, error: error, retry: load) { detail in
            ScrollView {
                VStack(alignment: .leading, spacing: 44) {
                    MusicHeader(item: detail.item, facts: [detail.item.genres.prefix(3).joined(separator: ", "), albums.isEmpty ? nil : L.n("music.detail.albumCount", albums.count)])
                    if let popular = extras?.popular.prefix(5), !popular.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            Text(L.t("music.detail.popular")).font(.headline)
                            let keys = extras?.popular.map(\.ratingKey)
                            ForEach(Array(popular.enumerated()), id: \.element.id) { place, track in
                                TrackRow(number: place + 1, track: track, note: track.albumTitle, music: app.music) { app.music.start(item.ratingKey, keys: keys, first: track.ratingKey) }
                            }
                        }
                        .focusSection()
                    }
                    if !albums.isEmpty { Shelf(title: L.t("music.detail.albums"), items: albums) }
                    if let similar = extras?.similar, !similar.isEmpty { Shelf(title: L.t("music.detail.similar"), items: similar) }
                    if let nearby = extras?.nearby, !nearby.isEmpty { Shelf(title: L.t("music.detail.nearby"), items: nearby) }
                }
            }
            .scrollClipDisabled()
        }
        .background(Backdrop(address: detail?.item.backdrop ?? item.backdrop))
        .task { await load() }
    }

    private func load() async {
        error = nil
        do {
            async let more: ArtistExtras? = try? Core.call("artistExtras", ["key": item.ratingKey])
            async let discs: [Item]? = try? Core.call("children", ["key": item.ratingKey])
            let found: ItemDetail = try await Core.call("detail", ["key": item.ratingKey])
            albums = await discs ?? []
            detail = found
            extras = await more
        } catch is CancellationError {
        } catch { if detail == nil { self.error = error.localizedDescription } }
    }
}

/// Un album ou une playlist, et ses titres.
struct AlbumView: View {
    let item: Item
    @EnvironmentObject private var app: AppModel
    @State private var tracks: [Item]?
    @State private var error: String?

    var body: some View {
        Loaded(value: tracks, error: error, retry: load) { tracks in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 10) {
                    let length = tracks.compactMap(\.durationMs).reduce(0, +)
                    MusicHeader(item: item, facts: [item.kind == "playlist" ? nil : item.showTitle ?? item.subtitle, item.year.map(String.init), L.n("music.detail.trackCount", tracks.count), length > 0 ? Rules.duration(ms: length) : nil])
                        .padding(.bottom, 30)
                    ForEach(Array(tracks.enumerated()), id: \.offset) { place, track in
                        // Une playlist ou une compilation mélange les artistes : on les affiche sur chaque ligne.
                        TrackRow(number: item.kind == "playlist" ? place + 1 : track.index ?? place + 1, track: track, note: track.subtitle == item.subtitle ? nil : track.subtitle, music: app.music) {
                            app.music.start(item.ratingKey, first: track.ratingKey)
                        }
                    }
                }
            }
            .scrollClipDisabled()
        }
        .task { await load() }
    }

    private func load() async {
        error = nil
        do { tracks = try await Core.call("tracks", ["key": item.ratingKey]) } catch is CancellationError {
        } catch { if tracks == nil { self.error = error.localizedDescription } }
    }
}

struct TrackRow: View {
    let number: Int
    let track: Item
    let note: String?
    @ObservedObject var music: MusicPlayer
    let play: () -> Void

    var body: some View {
        Button(action: play) {
            HStack(spacing: 30) {
                Group {
                    if music.queue.current?.ratingKey == track.ratingKey { Image(systemName: "speaker.wave.2.fill") } else { Text("\(number)").monospacedDigit() }
                }
                .frame(width: 60)
                .opacity(0.7)
                Text(track.title).lineLimit(1)
                Spacer()
                if let note { Text(note).font(.caption).opacity(0.7).lineLimit(1).frame(maxWidth: 560, alignment: .trailing) }
                if let length = track.durationMs { Text(Rules.clock(Double(length) / 1000)).font(.caption).monospacedDigit().opacity(0.7).frame(width: 110, alignment: .trailing) }
            }
            .frame(maxWidth: .infinity)
        }
    }
}

/// « En cours de lecture » : pochette, progression, commandes, et la suite de la file.
struct NowPlayingView: View {
    @ObservedObject var music: MusicPlayer
    @FocusState private var onPlay: Bool

    var body: some View {
        let track = music.queue.current
        HStack(alignment: .top, spacing: 100) {
            VStack(spacing: 26) {
                Picture(address: track?.cover).frame(width: 460, height: 460).background(Color.makuCard).clipShape(.rect(cornerRadius: 16)).shadow(radius: 30)
                VStack(spacing: 6) {
                    Text(track?.title ?? " ").font(.title3.bold()).lineLimit(1)
                    Text([track?.artist, track?.album].compactMap { $0 }.joined(separator: " — ")).font(.callout).foregroundStyle(.secondary).lineLimit(1)
                }
                VStack(spacing: 8) {
                    ProgressView(value: min(music.position, music.duration), total: max(music.duration, 1)).tint(.maku)
                    HStack {
                        Text(Rules.clock(music.position))
                        Spacer()
                        Text(Rules.clock(music.duration))
                    }
                    .font(.caption).monospacedDigit().foregroundStyle(.secondary)
                }
                HStack(spacing: 24) {
                    control("shuffle", L.t("musicBar.shuffle"), on: music.queue.shuffled) { music.toggleShuffle() }
                    control("backward.fill", L.t("common.c1.previous")) { music.previous() }
                    control(music.playing ? "pause.fill" : "play.fill", L.t(music.playing ? "player.pause" : "player.play")) { music.toggle() }.focused($onPlay)
                    control("forward.fill", L.t("common.c1.next")) { music.next() }
                    control(music.queue.repeating == .one ? "repeat.1" : "repeat", repeatLabel, on: music.queue.repeating != .off) { music.cycleRepeat() }
                }
                .focusSection()
            }
            .frame(width: 760)
            VStack(alignment: .leading, spacing: 16) {
                Text(L.t("nowPlaying.upNext")).font(.headline)
                ScrollView {
                    LazyVStack(spacing: 10) {
                        ForEach(Array(music.queue.tracks.enumerated().dropFirst(music.queue.index + 1)), id: \.offset) { place, next in
                            Button { music.go(place) } label: {
                                HStack(spacing: 20) {
                                    Picture(address: next.cover).frame(width: 70, height: 70).background(Color.makuCard).clipShape(.rect(cornerRadius: 6))
                                    VStack(alignment: .leading) {
                                        Text(next.title).font(.callout).lineLimit(1)
                                        if let artist = next.artist { Text(artist).font(.caption2).opacity(0.7).lineLimit(1) }
                                    }
                                    Spacer()
                                }
                                .frame(maxWidth: .infinity)
                            }
                        }
                    }
                    .padding(30)
                }
            }
            .focusSection()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background { Picture(address: track?.cover).blur(radius: 90).opacity(0.35).ignoresSafeArea() }
        .onPlayPauseCommand { music.toggle() }
        .defaultFocus($onPlay, true)
    }

    private var repeatLabel: String {
        switch music.queue.repeating {
        case .off: L.t("musicBar.repeat")
        case .all: L.t("musicBar.repeatQueue")
        case .one: L.t("musicBar.repeatOne")
        }
    }

    private func control(_ image: String, _ label: String, on: Bool = false, _ act: @escaping () -> Void) -> some View {
        Button(action: act) { Image(systemName: image).frame(width: 50, height: 50).foregroundStyle(on ? AnyShapeStyle(Color.maku) : AnyShapeStyle(.primary)) }.accessibilityLabel(label)
    }
}
