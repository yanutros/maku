import SwiftUI

/// Accueil : la fiche du titre sélectionné en haut, les rangées en dessous.
struct HomeView: View {
    @EnvironmentObject private var app: AppModel
    @State private var rows: [HomeRow]?
    @State private var error: String?
    @State private var shown: Item?
    @FocusState private var focused: String?

    var body: some View {
        Loaded(value: rows, error: error, retry: load) { rows in
            ScrollView {
                VStack(alignment: .leading, spacing: 40) {
                    Hero(item: shown ?? rows.first?.items.first)
                    ForEach(rows) { row in
                        Shelf(title: title(row), items: row.items, wide: row.id == "continue", focus: $focused, prefix: row.id)
                    }
                    if rows.isEmpty { Text(L.t("search.nothingElse")).foregroundStyle(.secondary) }
                }
            }
            .scrollClipDisabled()
            .background(Backdrop(address: (shown ?? rows.first?.items.first)?.backdrop))
        }
        .task(id: app.played) { await load() }
        .task(id: focused) {
            // Un léger délai : le fond ne change pas pour chaque jaquette survolée.
            guard let focused, let item = rows?.lazy.flatMap({ row in row.items.map { ("\(row.id)/\($0.id)", $0) } }).first(where: { $0.0 == focused })?.1 else { return }
            guard (try? await Task.sleep(for: .milliseconds(250))) != nil else { return }
            withAnimation(.easeOut(duration: 0.2)) { shown = item }
        }
    }

    private func title(_ row: HomeRow) -> String {
        row.title.map { L.t("home.recentIn", ["library": $0]) } ?? L.t("home.continueWatching")
    }

    private func load() async {
        error = nil
        do { rows = try await Core.call("home") } catch is CancellationError {
        } catch { if rows == nil { self.error = error.localizedDescription } }
    }
}

/// Fiche courte du titre sélectionné.
struct Hero: View {
    let item: Item?
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(item?.showTitle ?? item?.title ?? " ").font(.system(size: 64, weight: .bold)).lineLimit(1)
            if let item { Facts(item: item) }
            Text(item?.summary ?? " ").font(.callout).foregroundStyle(.secondary).lineLimit(3, reservesSpace: true)
        }
        .frame(maxWidth: 1050, minHeight: 330, alignment: .bottomLeading)
    }
}

/// « S1 · E2 — Titre · 2026 · 42 min ».
struct Facts: View {
    let item: Item
    var body: some View {
        let facts = [
            item.kind == "episode" ? item.episodeLine : nil,
            item.year.map(String.init),
            item.durationMs.map(Rules.duration(ms:)),
            item.contentRating,
            item.rating.map { String(format: "★ %.1f", $0) },
            item.genres.prefix(3).joined(separator: ", "),
        ]
        Text(facts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "  ·  ")).font(.callout.weight(.medium)).lineLimit(1)
    }
}

/// La fiche d'un titre, selon ce qu'il est.
struct ItemPage: View {
    let item: Item
    var body: some View {
        switch item.kind {
        case "collection": CollectionView(item: item)
        case "artist": ArtistView(item: item)
        case "album", "playlist": AlbumView(item: item)
        default: DetailView(item: item)
        }
    }
}

/// Rangée de jaquettes.
struct Shelf: View {
    let title: String
    let items: [Item]
    var wide = false
    var focus: FocusState<String?>.Binding?
    var prefix = ""
    @EnvironmentObject private var app: AppModel
    @State private var opened: Item?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title).font(.headline)
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: 44) {
                    ForEach(items) { item in
                        let card = Card(item: item, wide: wide) { if item.kind == "track" { app.playTrack(item) } else { opened = item } }
                        if let focus { card.focused(focus, equals: "\(prefix)/\(item.id)") } else { card }
                    }
                }
                .padding(.vertical, 24)
            }
            .scrollClipDisabled()
        }
        .focusSection()
        .navigationDestination(item: $opened) { ItemPage(item: $0) }
    }
}

/// Bibliothèques de films, de séries et de musique.
struct LibrariesView: View {
    @EnvironmentObject private var app: AppModel
    @State private var sections: [Section]?
    @State private var error: String?

    var body: some View {
        Loaded(value: sections, error: error, retry: load) { sections in
            ScrollView {
                LazyVGrid(columns: Array(repeating: GridItem(.fixed(400), spacing: 50), count: 4), spacing: 50) {
                    ForEach(sections) { section in
                        NavigationLink(value: section) {
                            VStack(spacing: 16) {
                                Image(systemName: ["movie": "film", "artist": "music.note"][section.kind] ?? "tv").font(.system(size: 60)).foregroundStyle(Color.maku)
                                Text(section.title).font(.headline).lineLimit(1)
                            }
                            .frame(width: 400, height: 225)
                            .background(Color.makuCard)
                        }
                        .buttonStyle(.card)
                    }
                }
                // Une grille courte reste atteignable depuis un bouton placé plus à droite.
                .focusSection()
                .padding(40)
            }
            .scrollClipDisabled()
        }
        .task(id: app.played) { await load() }
    }

    private func load() async {
        error = nil
        do { sections = try await Core.call("sections", as: [Section].self).filter { ["movie", "show", "artist"].contains($0.kind) } } catch is CancellationError {
        } catch { if sections == nil { self.error = error.localizedDescription } }
    }
}

/// Grille d'affiches.
struct Posters: View {
    let items: [Item]
    var more: (() async -> Void)?
    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.fixed(220), spacing: 50), count: 6), spacing: 50) {
            ForEach(items) { item in
                Link(item: item).onAppear { if item.id == items.last?.id, let more { Task { await more() } } }
            }
        }
        // Une grille courte reste atteignable depuis un bouton placé plus à droite.
        .focusSection()
        .padding(.vertical, 30)
    }

    private struct Link: View {
        let item: Item
        @State private var open = false
        var body: some View {
            Card(item: item) { open = true }.navigationDestination(isPresented: $open) { ItemPage(item: item) }
        }
    }
}

/// Une bibliothèque entière, page par page.
struct SectionView: View {
    let section: Section
    @State private var items: [Item]?
    @State private var total = 0
    @State private var sort = "titleSort"
    @State private var error: String?
    @State private var loading = false

    var body: some View {
        Loaded(value: items, error: error, retry: reload) { items in
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    HStack(spacing: 30) {
                        Text(section.title).font(.title2.bold())
                        Spacer()
                        Picker(L.t("library.filters.sortTitle"), selection: $sort) {
                            Text(L.t("library.sorts.titleSort")).tag("titleSort")
                            Text(L.t("library.sorts.addedAt")).tag("addedAt:desc")
                            Text(L.t("library.sorts.year")).tag("year:desc")
                        }
                        .pickerStyle(.segmented)
                        .frame(maxWidth: 1000)
                    }
                    Posters(items: items, more: more)
                }
            }
            .scrollClipDisabled()
        }
        .task(id: sort) { await reload() }
    }

    private func page(from start: Int) async throws -> Page {
        try await Core.call("items", ["key": section.key, "start": start, "size": 60, "sort": sort])
    }

    private func reload() async {
        error = nil
        do {
            let page = try await page(from: 0)
            guard !Task.isCancelled else { return }
            (items, total) = (page.items, page.total)
        } catch { self.error = error.localizedDescription }
    }

    private func more() async {
        guard !loading, let known = items, known.count < total else { return }
        loading = true
        defer { loading = false }
        let asked = sort
        guard let page = try? await page(from: known.count), asked == sort else { return }
        let ids = Set(known.map(\.id))
        items = known + page.items.filter { !ids.contains($0.id) }
        if page.items.isEmpty { total = known.count }
    }
}

struct CollectionView: View {
    let item: Item
    @State private var items: [Item]?
    @State private var error: String?
    var body: some View {
        Loaded(value: items, error: error, retry: load) { items in
            ScrollView {
                Text(item.title).font(.title2.bold()).frame(maxWidth: .infinity, alignment: .leading)
                Posters(items: items)
            }
            .scrollClipDisabled()
        }
        .task { await load() }
    }

    private func load() async {
        error = nil
        do { items = try await Core.call("collection", ["key": item.ratingKey]) } catch { self.error = error.localizedDescription }
    }
}

struct SearchView: View {
    @EnvironmentObject private var app: AppModel
    @State private var query = ""
    @State private var found: [Item] = []
    /// Ce que Seerr connaît et que le serveur n'a pas.
    @State private var others: [SeerrMedia] = []
    @State private var searching = false

    private var groups: [(title: String, items: [Item])] {
        let kinds = [("search.movies", ["movie"]), ("search.shows", ["show"]), ("search.artists", ["artist"]), ("search.albums", ["album"]), ("search.tracks", ["track"]), ("search.other", ["season", "episode", "collection", "video", "clip", "playlist"])]
        return kinds.map { key, kinds in (L.t(key), found.filter { kinds.contains($0.kind) }) }.filter { !$0.1.isEmpty }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 30) {
                ForEach(groups, id: \.title) { Shelf(title: $0.title, items: $0.items) }
                if !others.isEmpty { SeerrShelf(title: L.t("search.notInLibrary"), items: others) }
                if found.isEmpty, others.isEmpty {
                    Text(query.isEmpty ? L.t("search.hint") : searching ? L.t("search.searching") : L.t("search.noResults", ["query": query])).foregroundStyle(.secondary).padding(60).frame(maxWidth: .infinity)
                }
            }
        }
        .scrollClipDisabled()
        .searchable(text: $query)
        .task(id: query) {
            let text = query.trimmingCharacters(in: .whitespaces)
            guard !text.isEmpty else { return (found, others) = ([], []) }
            searching = true
            guard (try? await Task.sleep(for: .milliseconds(350))) != nil else { return }
            async let elsewhere: [SeerrMedia]? = app.services.seerr ? try? Core.call("seerrSearch", ["query": text]) : nil
            let answer = (try? await Core.call("search", ["query": text], as: [Item].self)) ?? []
            guard !Task.isCancelled else { return }
            (found, searching) = (answer.filter { $0.isVideo || $0.isMusic }, false)
            let more = await elsewhere ?? []
            guard !Task.isCancelled else { return }
            others = more.filter { $0.status < 4 }
        }
    }
}
