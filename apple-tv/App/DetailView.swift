import SwiftUI

/// Fiche d'un film, d'une série, d'une saison ou d'un épisode.
struct DetailView: View {
    let item: Item
    @EnvironmentObject private var app: AppModel
    @State private var detail: ItemDetail?
    @State private var seasons: [Item] = []
    @State private var season: Item?
    @State private var episodes: [Item] = []
    @State private var related: [Item] = []
    @State private var error: String?

    /// Une saison s'ouvre sur la fiche de sa série.
    private var key: String { item.kind == "season" ? item.showKey ?? item.ratingKey : item.ratingKey }
    private var current: Item { detail?.item ?? item }
    /// Ce que lit le bouton : le titre, ou l'épisode à suivre d'une série.
    private var target: Item? { current.kind == "show" ? Rules.upNext(episodes) : current }

    var body: some View {
        Loaded(value: detail, error: error, retry: load) { detail in
            ScrollView {
                VStack(alignment: .leading, spacing: 44) {
                    header(detail)
                    if seasons.count > 1 { seasonPicker }
                    if !episodes.isEmpty { episodeRow }
                    if !related.isEmpty { Shelf(title: L.t("item.related"), items: related) }
                }
            }
            .scrollClipDisabled()
        }
        .background(Backdrop(address: detail?.backdrop1080 ?? item.backdrop))
        .task(id: app.played) { await load() }
    }

    private func header(_ detail: ItemDetail) -> some View {
        VStack(alignment: .leading, spacing: 20) {
            if let logo = current.logo {
                Picture(address: logo, fill: false).frame(width: 620, height: 190, alignment: .leading).accessibilityLabel(current.title)
            } else {
                Text(current.showTitle ?? current.title).font(.system(size: 70, weight: .bold)).lineLimit(2)
            }
            Facts(item: current)
            if let video = detail.video { Text(video).font(.caption).foregroundStyle(.secondary) }
            Text(current.summary ?? "").font(.callout).lineLimit(5).frame(maxWidth: 1100, alignment: .leading)
            HStack(spacing: 30) {
                if let target {
                    let started = (target.viewOffsetMs ?? 0) > 0
                    Button { app.play(target.ratingKey) } label: { Label(playLabel(target, started: started), systemImage: "play.fill") }
                    if started {
                        Button { app.play(target.ratingKey, fromStart: true) } label: { Label(L.t("item.playFromStart"), systemImage: "arrow.counterclockwise") }
                    }
                }
                Button { Task { await toggleWatched() } } label: {
                    Label(L.t(current.watched ? "item.markUnwatched" : "item.markWatched"), systemImage: current.watched ? "checkmark.circle.fill" : "checkmark.circle")
                }
            }
            .padding(.top, 10)
            if !detail.cast.isEmpty {
                Text(L.t("item.cast") + " : " + detail.cast.prefix(6).map(\.name).joined(separator: ", ")).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, minHeight: 640, alignment: .bottomLeading)
        .focusSection()
    }

    private func playLabel(_ target: Item, started: Bool) -> String {
        guard current.kind == "show", let s = target.parentIndex, let e = target.index else { return L.t(started ? "item.resume" : "item.play") }
        return L.t(started ? "item.resumeEpisode" : "item.playEpisode", ["season": "\(s)", "episode": "\(e)"])
    }

    private var seasonPicker: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 24) {
                ForEach(seasons) { s in
                    Button { Task { await open(s) } } label: { Text(s.title).foregroundStyle(s.id == season?.id ? Color.maku : .primary) }
                }
            }
            .padding(.vertical, 20)
        }
        .scrollClipDisabled()
        .focusSection()
    }

    private var episodeRow: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(L.t("item.episodes")).font(.headline)
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: 44) {
                    ForEach(episodes) { episode in Card(item: episode, wide: true) { app.play(episode.ratingKey) } }
                }
                .padding(.vertical, 24)
            }
            .scrollClipDisabled()
        }
        .focusSection()
    }

    private func load() async {
        error = nil
        do {
            let found: ItemDetail = try await Core.call("detail", ["key": key])
            if found.item.kind == "show" {
                seasons = (try? await Core.call("children", ["key": key])) ?? []
                if let first = Rules.season(seasons, asked: season?.id ?? (item.kind == "season" ? item.ratingKey : nil)) { await open(first) }
            }
            detail = found
            related = ((try? await Core.call("related", ["key": key], as: [Item].self)) ?? []).filter(\.isVideo)
        } catch is CancellationError {
        } catch { if detail == nil { self.error = error.localizedDescription } }
    }

    private func open(_ s: Item) async {
        season = s
        let found: [Item] = (try? await Core.call("children", ["key": s.ratingKey])) ?? []
        if season?.id == s.id { episodes = found }
    }

    private func toggleWatched() async {
        try? await Core.send("setWatched", ["key": current.ratingKey, "watched": !current.watched])
        app.played += 1
    }
}
