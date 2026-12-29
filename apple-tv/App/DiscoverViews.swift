import SwiftUI

/// Découvrir : les rangées de Seerr, dans son ordre.
struct DiscoverView: View {
    private struct Row: Identifiable {
        enum Kind { case titles, genres, companies }
        let id: String
        var kind = Kind.titles
        var media = "movie"
        /// Ce qu'ouvre « Tout voir ».
        var all: SeerrList?
        var title: String { L.t("discover.rows.\(id)") }
    }
    private static let rows = [
        Row(id: "requests"), Row(id: "watchlist"), Row(id: "trending"),
        Row(id: "popularMovies", all: SeerrList(media: "movie", title: "discover.rows.popularMovies")), Row(id: "upcomingMovies"),
        Row(id: "movieGenres", kind: .genres), Row(id: "studios", kind: .companies),
        Row(id: "popularTv", all: SeerrList(media: "tv", title: "discover.rows.popularTv")), Row(id: "upcomingTv"),
        Row(id: "tvGenres", kind: .genres, media: "tv"), Row(id: "networks", kind: .companies, media: "tv"),
    ]

    @EnvironmentObject private var app: AppModel
    @State private var titles: [String: [SeerrMedia]] = [:]
    @State private var tiles: [String: [DiscoverTile]] = [:]
    @State private var error: String?
    @State private var ready: Bool?
    /// Demandes envoyées depuis cet écran : les rangées se relisent au retour.
    @State private var stale = false

    var body: some View {
        if app.services.seerr {
            Loaded(value: ready, error: error, retry: load) { _ in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 30) {
                        ForEach(Self.rows) { row in
                            if let list = titles[row.id], !list.isEmpty { SeerrShelf(title: row.title, items: list, all: row.all, requested: { stale = true }) }
                            if let list = tiles[row.id], !list.isEmpty { shelf(row, list) }
                        }
                    }
                }
                .scrollClipDisabled()
            }
            .task { if ready == nil || stale { await load() } }
        } else {
            SeerrSetup()
        }
    }

    private func shelf(_ row: Row, _ list: [DiscoverTile]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(row.title).font(.headline)
            ScrollView(.horizontal) {
                LazyHStack(spacing: 40) {
                    ForEach(list) { tile in
                        NavigationLink { SeerrGrid(list: SeerrList(media: row.media, name: tile.name, filter: [row.kind == .genres ? "genre" : "company": tile.id])) } label: {
                            if row.kind == .genres { Tile(title: tile.name, image: tile.backdrop) } else {
                                Picture(address: tile.logo, fill: false).padding(36).frame(width: 330, height: 170).background(Color.makuCard).accessibilityLabel(tile.name)
                            }
                        }
                        .buttonStyle(.card)
                    }
                }
                .padding(.vertical, 24)
            }
            .scrollClipDisabled()
        }
        .focusSection()
    }

    private func load() async {
        (error, stale) = (nil, false)
        await withTaskGroup(of: (String, Result<[SeerrMedia], Error>).self) { group in
            for row in Self.rows where row.kind == .titles {
                group.addTask {
                    do { return (row.id, .success(try await Core.call("seerrRow", ["key": row.id]))) } catch { return (row.id, .failure(error)) }
                }
            }
            for await (id, answer) in group {
                switch answer {
                case .success(let list): titles[id] = list
                // Seerr injoignable : un seul message suffit.
                case .failure(let failure): if id == "trending", titles.isEmpty { error = failure.localizedDescription }
                }
            }
        }
        guard !Task.isCancelled, error == nil else { return }
        ready = true
        // Genres et studios après les titres : Seerr n'est pas assailli à l'ouverture de la page.
        for row in Self.rows where row.kind != .titles && tiles[row.id] == nil {
            tiles[row.id] = try? await Core.call(row.kind == .genres ? "seerrGenres" : "seerrCompanies", ["kind": row.media])
        }
    }
}

/// Rangée d'affiches de Seerr.
struct SeerrShelf: View {
    let title: String
    let items: [SeerrMedia]
    var all: SeerrList?
    var requested: () -> Void = {}
    @State private var opened: SeerrMedia?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(.headline)
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: 44) {
                    ForEach(items) { item in SeerrCard(item: item) { opened = item } }
                    if let all {
                        NavigationLink { SeerrGrid(list: all) } label: {
                            Label(L.t("discover.seeAll"), systemImage: "chevron.right").font(.callout).frame(width: 220, height: 330).background(Color.makuCard)
                        }
                        .buttonStyle(.card)
                    }
                }
                .padding(.vertical, 24)
            }
            .scrollClipDisabled()
        }
        .focusSection()
        .navigationDestination(item: $opened) { SeerrDetailView(item: $0, requested: requested) }
    }
}

struct SeerrCard: View {
    let item: SeerrMedia
    let open: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 26) {
            Button(action: open) {
                ZStack {
                    Color.makuCard
                    Text(item.title).font(.callout).multilineTextAlignment(.center).padding(12).foregroundStyle(.secondary)
                    Picture(address: item.poster).frame(width: 220, height: 330)
                }
                .frame(width: 220, height: 330)
                .overlay(alignment: .topLeading) { if let label = item.label { SeerrBadge(label: label, ready: item.status == 5).padding(10) } }
                .clipped()
            }
            .buttonStyle(.card)
            .accessibilityLabel([item.title, item.label].compactMap { $0 }.joined(separator: ", "))
            VStack(alignment: .leading, spacing: 2) {
                Text(item.title).font(.caption).lineLimit(1)
                Text(item.year ?? " ").font(.caption2).foregroundStyle(.secondary)
            }
            .frame(width: 220, alignment: .leading)
        }
    }
}

struct SeerrBadge: View {
    let label: String
    let ready: Bool
    var body: some View {
        Text(label).font(.caption2.bold()).lineLimit(1).minimumScaleFactor(0.75).foregroundStyle(.black).padding(.horizontal, 12).padding(.vertical, 4).background(ready ? Color.green : Color.maku, in: .capsule)
    }
}

/// Une grille de Découvrir : les films ou les séries, d'un genre, d'un studio ou d'une chaîne.
struct SeerrList {
    let media: String
    /// Clé du titre de la grille, ou son nom tel quel (genre, studio…).
    var title = ""
    var name: String?
    var filter: [String: Int] = [:]
}

struct SeerrGrid: View {
    let list: SeerrList
    @State private var items: [SeerrMedia]?
    @State private var page = 1
    @State private var pages = 1
    @State private var loading = false
    @State private var error: String?
    @State private var opened: SeerrMedia?

    var body: some View {
        Loaded(value: items, error: error, retry: load) { items in
            ScrollView {
                Text(list.name ?? L.t(list.title)).font(.title2.bold()).frame(maxWidth: .infinity, alignment: .leading)
                LazyVGrid(columns: Array(repeating: GridItem(.fixed(220), spacing: 50), count: 6), spacing: 50) {
                    ForEach(items) { item in
                        SeerrCard(item: item) { opened = item }.onAppear { if item.id == items.last?.id { Task { await more() } } }
                    }
                }
                // Une grille courte reste atteignable depuis un bouton placé plus à droite.
                .focusSection()
                .padding(.vertical, 30)
            }
            .scrollClipDisabled()
        }
        .navigationDestination(item: $opened) { SeerrDetailView(item: $0) }
        .task { if items == nil { await load() } }
    }

    private func read(_ page: Int) async throws -> DiscoverPage { try await Core.call("seerrDiscover", ["kind": list.media, "page": page, "filter": list.filter]) }

    private func load() async {
        error = nil
        do {
            let first = try await read(1)
            (items, page, pages) = (first.results, 1, first.pages)
        } catch is CancellationError {
        } catch { self.error = error.localizedDescription }
    }

    private func more() async {
        guard !loading, let known = items, page < pages else { return }
        loading = true
        defer { loading = false }
        guard let next = try? await read(page + 1) else { return }
        let ids = Set(known.map(\.id))
        (items, page) = (known + next.results.filter { !ids.contains($0.id) }, page + 1)
    }
}

/// Fiche d'un titre de Seerr : le lire s'il est sur le serveur, sinon le demander.
struct SeerrDetailView: View {
    let item: SeerrMedia
    var requested: () -> Void = {}
    @State private var detail: SeerrDetail?
    @State private var others: [SeerrMedia] = []
    @State private var error: String?
    @State private var asking = false

    var body: some View {
        Loaded(value: detail, error: error, retry: load) { detail in
            let media = detail.media
            ScrollView {
                VStack(alignment: .leading, spacing: 44) {
                    VStack(alignment: .leading, spacing: 20) {
                        if let label = media.label { SeerrBadge(label: label, ready: media.status == 5) }
                        Text(media.title).font(.system(size: 70, weight: .bold)).lineLimit(2)
                        let facts: [String?] = [media.year, detail.certification, detail.runtime.map { Rules.duration(ms: $0 * 60000) }, detail.seasons.map { L.n("seerr.detail.seasons", $0) }, detail.genres.prefix(3).map(\.name).joined(separator: ", ")]
                        Text(facts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "  ·  ")).font(.callout.weight(.medium))
                        Text(media.overview ?? L.t("seerr.detail.noOverview")).font(.callout).lineLimit(6).frame(maxWidth: 1100, alignment: .leading)
                        HStack(spacing: 30) {
                            if let key = detail.plexRatingKey, media.status >= 4 {
                                NavigationLink { DetailView(item: Item(ratingKey: key, kind: media.mediaType == "tv" ? "show" : "movie", title: media.title, backdrop: media.backdrop)) } label: {
                                    Label(L.t("seerr.detail.watchInPlexr"), systemImage: "play.fill")
                                }
                            }
                            // En cours, partiel ou disponible : rien de plus à demander.
                            if media.status < 2 { Button { asking = true } label: { Label(L.t("seerr.detail.request"), systemImage: "plus") } }
                        }
                        .padding(.top, 10)
                        if !detail.cast.isEmpty {
                            Text(L.t("seerr.detail.cast") + " : " + detail.cast.prefix(6).map(\.name).joined(separator: ", ")).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                    }
                    .padding(.top, 220)
                    .focusSection()
                    if !others.isEmpty { SeerrShelf(title: L.t("seerr.detail.recommendations"), items: others) }
                }
            }
            .scrollClipDisabled()
        }
        .background(Backdrop(address: detail?.media.backdrop ?? item.backdrop))
        .task { await load() }
        .fullScreenCover(isPresented: $asking) {
            RequestView(item: item) {
                asking = false
                requested()
                Task { await load() }
            }
            .background(Color.makuBack.ignoresSafeArea())
        }
    }

    private var asked: [String: Any] { ["kind": item.mediaType, "tmdbId": item.tmdbId] }

    private func load() async {
        error = nil
        do {
            detail = try await Core.call("seerrDetails", asked)
            if others.isEmpty { others = (try? await Core.call("seerrRelated", asked)) ?? [] }
        } catch is CancellationError {
        } catch { if detail == nil { self.error = error.localizedDescription } }
    }
}

/// Demande d'un film, ou des saisons d'une série.
struct RequestView: View {
    let item: SeerrMedia
    let sent: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var seasons: [SeerrSeason]?
    @State private var picked: Set<Int> = []
    @State private var sending = false
    @State private var error: String?

    private var show: Bool { item.mediaType == "tv" }

    var body: some View {
        VStack(spacing: 36) {
            Text(L.t("request.title", ["title": item.title])).font(.title2.bold()).multilineTextAlignment(.center)
            if show {
                if let seasons {
                    ScrollView {
                        VStack(spacing: 14) {
                            ForEach(seasons) { season in
                                Toggle(isOn: .init(get: { picked.contains(season.id) }, set: { if $0 { picked.insert(season.id) } else { picked.remove(season.id) } })) {
                                    HStack {
                                        Text(season.name)
                                        Text(L.n("request.episodes", season.episodeCount)).font(.caption).opacity(0.7)
                                    }
                                }
                                .disabled(season.locked)
                            }
                        }
                        .padding(30)
                    }
                    .frame(width: 900)
                } else if error == nil { ProgressView(L.t("request.loadingSeasons")) }
            }
            if let error { Text(error).foregroundStyle(.red).multilineTextAlignment(.center) }
            HStack(spacing: 40) {
                Button(L.t(sending ? "request.sending" : "request.submit")) { Task { await send() } }.disabled(sending || (show && picked.isEmpty))
                Button(L.t("request.cancel")) { dismiss() }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .task {
            guard show else { return }
            do {
                let found: [SeerrSeason] = try await Core.call("seerrSeasons", ["tmdbId": item.tmdbId])
                picked = Set(found.filter { $0.seasonNumber > 0 && !$0.locked }.map(\.id))
                seasons = found
            } catch { self.error = error.localizedDescription }
        }
    }

    private func send() async {
        (sending, error) = (true, nil)
        defer { sending = false }
        var args: [String: Any] = ["kind": item.mediaType, "tmdbId": item.tmdbId]
        if show { args["seasons"] = picked.sorted() }
        do {
            try await Core.send("seerrRequest", args)
            sent()
        } catch { self.error = error.localizedDescription }
    }
}

/// Seerr n'est pas réglé, et le serveur ne le propose pas de lui-même : son adresse, et le compte s'il en faut un.
struct SeerrSetup: View {
    @EnvironmentObject private var app: AppModel
    @State private var url = ""
    @State private var username = ""
    @State private var password = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        let accounts = app.session?.isJellyfin == true
        VStack(spacing: 26) {
            Text(L.t("setup.seerr.title")).font(.title2.bold())
            Text(L.t("setup.seerr.text")).foregroundStyle(.secondary)
            TextField(L.t("settings.services.seerrAddress"), text: $url).textContentType(.URL).keyboardType(.URL)
            if accounts {
                Text(L.t(app.session?.brand == "emby" ? "settings.services.seerrIntroEmby" : "settings.services.seerrIntroJellyfin")).font(.caption).foregroundStyle(.secondary)
                TextField(L.t("login.username"), text: $username).textContentType(.username)
                SecureField(L.t("login.password"), text: $password).textContentType(.password)
            }
            Button(L.t(busy ? "settings.services.connecting" : "settings.services.connect")) { Task { await connect() } }.disabled(busy || url.isEmpty)
            if let error { Text(error).foregroundStyle(.red).multilineTextAlignment(.center) }
        }
        .autocorrectionDisabled()
        .textInputAutocapitalization(.never)
        .frame(maxWidth: 1000, maxHeight: .infinity)
    }

    private func connect() async {
        (busy, error) = (true, nil)
        defer { (busy, password) = (false, "") }
        do { app.services = try await Core.call("seerrConfigure", ["url": url, "username": username, "password": password]) } catch { self.error = error.localizedDescription }
    }
}
