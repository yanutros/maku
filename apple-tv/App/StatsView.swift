import CoreImage.CIFilterBuiltins
import SwiftUI

/// Statistiques de visionnage (Tracearr) : les 30 derniers jours, le top 10, et depuis toujours.
struct StatsView: View {
    @EnvironmentObject private var app: AppModel
    @State private var data: Dashboard?
    @State private var error: String?

    var body: some View {
        if app.services.tracearr, app.services.tracearrConnected {
            Loaded(value: data, error: error, retry: load) { StatsBoard(data: $0) }
                .background { Picture(address: data?.topTitles.first?.poster).blur(radius: 90).opacity(0.3).ignoresSafeArea() }
                .task(id: app.played) { await load() }
        } else {
            TracearrSetup()
        }
    }

    private func load() async {
        error = nil
        do {
            // Rien en réponse : la session a expiré, il faut se reconnecter.
            let found: Dashboard? = try await Core.call("stats", ["key": TimeZone.current.identifier])
            data = found
            if found == nil { await app.refreshServices("services") }
        } catch is CancellationError {
        } catch { if data == nil { self.error = error.localizedDescription } }
    }
}

private struct StatsBoard: View {
    let data: Dashboard
    @State private var opened: Item?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 50) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(L.t("stats.hero.hello", ["name": data.username ?? ""])).font(.system(size: 60, weight: .bold))
                    Text(L.t("stats.hero.last30Days")).foregroundStyle(Color.maku).font(.headline)
                }
                HStack(spacing: 40) {
                    let (now, before) = (data.month, data.previous)
                    figure("clock", length(now.watchMs), L.t("stats.kpi.screenTime"), now.listenMs > 0 ? L.t("stats.kpi.musicPart", ["time": length(now.listenMs)]) : nil, Rules.delta(now.watchMs, before.watchMs))
                    figure("play", now.plays.formatted(), L.t("stats.kpi.plays"), nil, Rules.delta(Double(now.plays), Double(before.plays)))
                    figure("film", now.titles.formatted(), L.t("stats.kpi.titles"), nil, Rules.delta(Double(now.titles), Double(before.titles)))
                }
                // Sans élément à sélectionner, la télécommande ne pourrait pas remonter jusqu'ici.
                .focusable()
                if !data.topTitles.isEmpty { top }
                if let all = data.allTime, all.totalWatchTimeMs ?? 0 > 0 { allTime(all) }
            }
        }
        .scrollClipDisabled()
        .navigationDestination(item: $opened) { ItemPage(item: $0) }
    }

    private func figure(_ image: String, _ value: String, _ label: String, _ hint: String?, _ delta: Int?) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Image(systemName: image).foregroundStyle(Color.maku)
                Spacer()
                if let delta { Text("\(delta >= 0 ? "▲" : "▼") \(L.t("stats.kpi.percent", ["value": "\(abs(delta))"]))").font(.caption).foregroundStyle(delta >= 0 ? .green : .orange) }
            }
            Text(value).font(.title2.bold()).lineLimit(1).minimumScaleFactor(0.6)
            Text([label, hint].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary).lineLimit(2, reservesSpace: true)
        }
        .padding(30)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.makuCard.opacity(0.8), in: .rect(cornerRadius: 20))
    }

    private var top: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(L.t("stats.top.title")).font(.headline)
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: 44) {
                    ForEach(data.topTitles) { title in
                        VStack(alignment: .leading, spacing: 26) {
                            Button { opened = title.ratingKey.map { Item(ratingKey: $0, kind: "", title: title.title) } } label: {
                                ZStack(alignment: .bottomLeading) {
                                    Color.makuCard
                                    Picture(address: title.poster).frame(width: 220, height: 330)
                                    Text("\(title.rank)").font(.system(size: 90, weight: .black)).foregroundStyle(Color.maku).shadow(color: .black, radius: 8).padding(.leading, 12)
                                }
                                .frame(width: 220, height: 330)
                                .clipped()
                            }
                            .buttonStyle(.card)
                            .accessibilityLabel("\(title.rank). \(title.title)")
                            VStack(alignment: .leading, spacing: 2) {
                                Text(title.title).font(.caption).lineLimit(1)
                                Text((title.episodes.map { L.n("stats.top.episodes", $0) } ?? L.n("stats.top.plays", title.plays)) + " · " + length(title.watchMs)).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                            }
                            .frame(width: 220, alignment: .leading)
                        }
                    }
                }
                .padding(.vertical, 24)
            }
            .scrollClipDisabled()
        }
        .focusSection()
    }

    private func allTime(_ all: Dashboard.AllTime) -> some View {
        VStack(alignment: .leading, spacing: 24) {
            Text(L.t("stats.allTime.title")).font(.headline)
            HStack(alignment: .top, spacing: 40) {
                if let total = all.totalWatchTimeMs, total > 0 {
                    card(L.t("stats.allTime.watchTime"), length(total), [L.t("stats.allTime.hours", ["hours": Int((total / 3_600_000).rounded()).formatted()]), all.daysWatched.map { L.n("stats.allTime.spreadOver", Int($0)) }].compactMap { $0 }.joined(separator: " · "))
                }
                if let streak = all.longestStreak, streak > 0 {
                    card(L.t("stats.allTime.longestStreak"), "\(Int(streak)) " + L.t("stats.allTime.daysInARow"), all.currentStreak.flatMap { $0 > 0 ? L.n("stats.allTime.currentStreak", Int($0)) : nil } ?? L.t("stats.allTime.noStreak"))
                }
                if let genres = all.topGenres?.prefix(5), let most = genres.map(\.plays).max(), most > 0 {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(L.t("stats.allTime.favoriteGenres")).font(.caption).foregroundStyle(.secondary)
                        ForEach(genres, id: \.genre) { genre in
                            HStack { Text(genre.genre); Spacer(); Text("\(Int(genre.plays))").foregroundStyle(.secondary) }.font(.caption)
                            ProgressView(value: genre.plays, total: most).tint(.maku)
                        }
                    }
                    .padding(30)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.makuCard.opacity(0.8), in: .rect(cornerRadius: 20))
                }
            }
            .focusable()
            HStack(alignment: .top, spacing: 40) {
                if let binge = all.biggestBinge, let episodes = binge.episodes {
                    memory(L.t("stats.allTime.biggestBinge"), "\(Int(episodes)) " + L.t("stats.allTime.episodesInADay"), binge.showTitle, day(binge.day), data.bingeArt)
                }
                if let first = all.firstPlay, let title = first.grandparentTitle ?? first.mediaTitle {
                    memory(L.t("stats.allTime.firstPlay"), title, nil, [day(first.startedAt), ago(first.startedAt)].compactMap { $0 }.joined(separator: " · "), data.firstPlayArt)
                }
            }
            .focusSection()
        }
    }

    private func card(_ label: String, _ value: String, _ foot: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Text(value).font(.title3.bold()).lineLimit(2)
            Text(foot).font(.caption).foregroundStyle(.secondary)
        }
        .padding(30)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.makuCard.opacity(0.8), in: .rect(cornerRadius: 20))
    }

    private func memory(_ label: String, _ value: String, _ title: String?, _ foot: String?, _ art: Dashboard.Art?) -> some View {
        Button { opened = art.map { Item(ratingKey: $0.ratingKey, kind: "", title: title ?? value, backdrop: $0.backdrop) } } label: {
            VStack(alignment: .leading, spacing: 8) {
                Text(label).font(.caption).foregroundStyle(.secondary)
                Text(value).font(.title3.bold()).lineLimit(1)
                if let title { Text(title).lineLimit(1) }
                Text(foot ?? " ").font(.caption).foregroundStyle(.secondary)
            }
            .padding(30)
            .frame(maxWidth: .infinity, minHeight: 240, alignment: .bottomLeading)
            .background { Picture(address: art?.backdrop).overlay(.black.opacity(0.55)) }
            .background(Color.makuCard)
            .clipped()
        }
        .buttonStyle(.card)
    }

    /// « 3 j 4 h », « 2 h 05 » ou « 12 min ».
    private func length(_ ms: Double) -> String {
        let minutes = Int((ms / 60000).rounded())
        let (days, hours) = (minutes / 1440, minutes % 1440 / 60)
        if days > 0 { return L.t("format.daysHours", ["days": "\(days)", "hours": "\(hours)"]) }
        if hours > 0 { return L.t("format.hoursMinutes", ["hours": "\(hours)", "minutes": String(format: "%02d", minutes % 60)]) }
        return L.t("format.minutes", ["minutes": "\(minutes)"])
    }

    private func date(_ text: String?) -> Date? {
        guard let text else { return nil }
        if let date = try? Date(text, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) { return date }
        return (try? Date(text, strategy: .iso8601)) ?? (try? Date(String(text.prefix(10)), strategy: Date.ISO8601FormatStyle().year().month().day()))
    }

    private func day(_ text: String?) -> String? {
        date(text)?.formatted(Date.FormatStyle(date: .long, time: .omitted, locale: Locale(identifier: L.language)))
    }

    private func ago(_ text: String?) -> String? {
        guard let date = date(text) else { return nil }
        let (years, months) = Rules.since(date, now: .now)
        let parts = (years > 0 ? L.n("stats.since.years", years) : nil, months > 0 ? L.n("stats.since.months", months) : nil)
        if let y = parts.0, let m = parts.1 { return L.t("stats.since.ago", ["time": L.t("stats.since.yearsAndMonths", ["years": y, "months": m])]) }
        return (parts.0 ?? parts.1).map { L.t("stats.since.ago", ["time": $0]) } ?? L.t("stats.since.thisMonth")
    }
}

/// Connexion à Tracearr : l'adresse si le serveur ne la donne pas, puis le compte du serveur.
struct TracearrSetup: View {
    @EnvironmentObject private var app: AppModel
    @State private var url = ""
    @State private var username = ""
    @State private var password = ""
    @State private var login: TracearrLogin?
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(spacing: 26) {
            Text(L.t("setup.tracearr.title")).font(.title2.bold())
            Text(L.t("setup.tracearr.text")).foregroundStyle(.secondary)
            if !app.services.tracearr {
                TextField(L.t("settings.services.tracearrAddress"), text: $url).textContentType(.URL).keyboardType(.URL)
                Button(L.t("settings.services.connect")) { Task { await run { app.services = try await Core.call("tracearrConfigure", ["url": url]) } } }.disabled(busy || url.isEmpty)
            } else if let login {
                Text(L.t("app.authScan"))
                if let code = Self.code(login.authUrl) { Image(uiImage: code).interpolation(.none).resizable().frame(width: 380, height: 380).padding(24).background(.white, in: .rect(cornerRadius: 16)) }
                Button(L.t("login.back")) { self.login = nil }
            } else {
                switch app.session?.brand {
                case "plex":
                    Button(L.t("stats.loginWithPlex")) { Task { await run { login = try await Core.call("tracearrStart") } } }.disabled(busy)
                case "emby":
                    Text(L.t("settings.services.tracearrIntroEmby")).font(.caption).foregroundStyle(.secondary)
                    TextField(L.t("login.username"), text: $username).textContentType(.username)
                    SecureField(L.t("login.password"), text: $password).textContentType(.password)
                    Button(L.t(busy ? "login.connecting" : "login.connect")) { Task { await signIn() } }.disabled(busy || username.isEmpty)
                default:
                    Text(L.t("stats.loginPromptJellyfin")).font(.caption).foregroundStyle(.secondary)
                    Button(L.t(busy ? "stats.connecting" : "stats.loginWithJellyfin")) { Task { await signIn() } }.disabled(busy)
                }
            }
            if let error { Text(error).foregroundStyle(.red).multilineTextAlignment(.center) }
        }
        .autocorrectionDisabled()
        .textInputAutocapitalization(.never)
        .frame(maxWidth: 1000, maxHeight: .infinity)
        .task(id: login?.handle) { await wait() }
    }

    private func run(_ work: () async throws -> Void) async {
        (busy, error) = (true, nil)
        defer { (busy, password) = (false, "") }
        do { try await work() } catch { self.error = error.localizedDescription }
    }

    private func signIn() async {
        await run { app.services = try await Core.call("tracearrLogin", ["username": username, "password": password]) }
    }

    /// Le compte Plex se valide sur le téléphone : Maku demande toutes les deux secondes si c'est fait.
    private func wait() async {
        guard let handle = login?.handle else { return }
        for _ in 0..<150 {
            guard (try? await Task.sleep(for: .seconds(2))) != nil else { return }
            switch try? await Core.call("tracearrPoll", ["key": handle], as: String.self) {
            case "done": return await app.refreshServices("services")
            case "expired": (login, error) = (nil, L.t("errors.loginTimeout")); return
            default: continue
            }
        }
        (login, error) = (nil, L.t("errors.loginTimeout"))
    }

    private static func code(_ text: String) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        return filter.outputImage.flatMap { CIContext().createCGImage($0, from: $0.extent) }.map { UIImage(cgImage: $0) }
    }
}
