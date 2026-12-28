import SwiftUI

/// Calendrier des sorties, semaine par semaine : films de Radarr, épisodes de Sonarr, lus par Maku Server.
struct CalendarView: View {
    /// « 2026-11-02 », dans le fuseau de l'appareil.
    static let day: DateFormatter = {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "yyyy-MM-dd"
        return format
    }()
    private static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.locale = Locale.current
        calendar.firstWeekday = Calendar.current.firstWeekday
        return calendar
    }()
    private enum Kind: String, CaseIterable { case all, movies, shows }

    @EnvironmentObject private var app: AppModel
    @State private var shift = 0
    @State private var kind = Kind.all
    @State private var data: CalendarData?
    @State private var error: String?
    @State private var opened: SeerrMedia?

    private var days: [Date] { Releases.week(shift, today: .now, calendar: Self.calendar) }
    private var locale: Locale { Locale(identifier: L.language) }

    var body: some View {
        VStack(alignment: .leading, spacing: 30) {
            HStack(spacing: 24) {
                Button { shift -= 1 } label: { Image(systemName: "chevron.left") }.accessibilityLabel(L.t("calendar.previousWeek"))
                Text(name).font(.title3.bold()).lineLimit(1).frame(width: 620)
                Button { shift += 1 } label: { Image(systemName: "chevron.right") }.accessibilityLabel(L.t("calendar.nextWeek"))
                Spacer()
                Picker(L.t("calendar.filter.label"), selection: $kind) {
                    Text(L.t("calendar.filter.all")).tag(Kind.all)
                    Text(L.t("calendar.filter.movies")).tag(Kind.movies)
                    Text(L.t("calendar.filter.shows")).tag(Kind.shows)
                }
                .pickerStyle(.segmented)
                .frame(width: 560)
            }
            .focusSection()
            Loaded(value: data, error: error, retry: load) { data in
                ScrollView {
                    if !data.missing.isEmpty { Text(L.t("calendar.missing", ["name": data.missing.map(\.capitalized).joined(separator: ", ")])).font(.caption).foregroundStyle(.orange) }
                    HStack(alignment: .top, spacing: 18) {
                        ForEach(days, id: \.self) { column($0, data.items) }
                    }
                    .padding(.vertical, 20)
                    .focusSection()
                    if !days.contains(where: { !entries(data.items, $0).isEmpty }) { Text(L.t("calendar.nothingWeek")).foregroundStyle(.secondary) }
                }
                .scrollClipDisabled()
            }
        }
        .task(id: shift) { await load() }
        .navigationDestination(item: $opened) { SeerrDetailView(item: $0) }
    }

    /// « Cette semaine », « Semaine prochaine »… ; ses dates plus loin.
    private var name: String {
        switch shift {
        case -2: return L.t("calendar.weeks.twoAgo")
        case -1: return L.t("calendar.weeks.last")
        case 0: return L.t("calendar.weeks.this")
        case 1: return L.t("calendar.weeks.next")
        case 2: return L.t("calendar.weeks.inTwo")
        default:
            guard let first = days.first, let last = days.last else { return "" }
            return (first..<last).formatted(Date.IntervalFormatStyle(date: .long, time: .omitted, locale: locale))
        }
    }

    private func entries(_ items: [CalendarItem], _ day: Date) -> [Releases.Entry] {
        Releases.entries(items, on: day, now: .now, calendar: Self.calendar).filter { kind == .all || $0.movie == (kind == .movies) }
    }

    private func column(_ day: Date, _ items: [CalendarItem]) -> some View {
        let today = Self.calendar.isDateInToday(day)
        return VStack(spacing: 24) {
            VStack(spacing: 2) {
                Text(day.formatted(Date.FormatStyle(locale: locale).weekday(.abbreviated))).font(.caption).foregroundStyle(.secondary)
                Text(day.formatted(Date.FormatStyle(locale: locale).day())).font(.title3.bold()).foregroundStyle(today ? Color.maku : .primary)
            }
            .frame(maxWidth: .infinity)
            ForEach(entries(items, day)) { card($0) }
        }
        .frame(width: 230)
        .focusSection()
    }

    private func card(_ entry: Releases.Entry) -> some View {
        Button { open(entry) } label: {
            VStack(alignment: .leading, spacing: 6) {
                ZStack {
                    Color.makuCard
                    Text(entry.title).font(.caption).multilineTextAlignment(.center).padding(8).foregroundStyle(.secondary)
                    Picture(address: entry.poster).frame(width: 230, height: 230)
                }
                .frame(width: 230, height: 230)
                .clipped()
                .overlay(alignment: .topLeading) { if let badge = entry.badge { SeerrBadge(label: label(badge), ready: false).padding(8) } }
                VStack(alignment: .leading, spacing: 2) {
                    Text(entry.title).font(.caption2.bold()).lineLimit(1)
                    Text(line(entry)).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                    if entry.available || entry.late {
                        Text(L.t(entry.available ? "calendar.available" : "calendar.late")).font(.system(size: 17)).foregroundStyle(entry.available ? .green : .orange).lineLimit(2)
                    }
                }
                .padding(.horizontal, 10)
                .padding(.bottom, 12)
            }
            .frame(width: 230)
            .background(Color.makuCard)
        }
        .buttonStyle(.card)
    }

    /// L'étiquette tient en un mot : les cartes sont étroites et lues de loin.
    private func label(_ badge: Releases.Entry.Badge) -> String {
        switch badge {
        case .movie: L.t("calendar.badge.movie")
        case .newSeries: L.t("calendar.badgeShort.newSeries")
        case .newSeason: L.t("calendar.badgeShort.newSeason")
        case .seasonFinale: L.t("calendar.badgeShort.seasonFinale")
        case .seriesFinale: L.t("calendar.badgeShort.seriesFinale")
        case .midseason: L.t("calendar.badgeShort.midseason")
        }
    }

    /// « S2 · E5 · 21:00 », ou « S2 · 3 épisodes » ; un film n'a que sa durée.
    private func line(_ entry: Releases.Entry) -> String {
        if entry.movie { return entry.runtime.map { Rules.duration(ms: $0 * 60000) } ?? " " }
        let season = "\(entry.season ?? 0)"
        guard let episode = entry.episode else { return L.t("calendar.seasonCount", ["season": season, "count": "\(entry.count)"]) }
        return L.t("calendar.episodeCode", ["season": season, "episode": "\(episode)"]) + " · " + entry.at.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: locale))
    }

    /// Seerr réglé : la carte ouvre la fiche du titre.
    private func open(_ entry: Releases.Entry) {
        guard app.services.seerr, let id = entry.tmdbId else { return }
        opened = SeerrMedia(tmdbId: id, mediaType: entry.movie ? "movie" : "tv", title: entry.title)
    }

    private func load() async {
        (error, data) = (nil, nil)
        guard let first = days.first, let last = days.last else { return }
        do {
            let found: CalendarData? = try await Core.call("calendar", ["from": Self.day.string(from: first), "to": Self.day.string(from: last)])
            guard !Task.isCancelled else { return }
            if let found { data = found } else { error = L.t("calendar.absent.body") }
        } catch is CancellationError {
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
}
