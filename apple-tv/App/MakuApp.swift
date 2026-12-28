import SwiftUI

/// Maku pour Apple TV. tvOS n'a pas de vue web : l'interface est écrite ici, en SwiftUI, sur le cœur Rust de Maku.
@main
struct MakuApp: App {
    @StateObject private var app = AppModel()

    init() { Core.start() }

    var body: some Scene {
        WindowGroup {
            RootView().environmentObject(app).preferredColorScheme(.dark)
        }
    }
}

/// La connexion en cours : elle décide de l'écran affiché.
@MainActor
final class AppModel: ObservableObject {
    @Published var session: Session?
    /// Change après une lecture, un « vu » ou l'arrivée d'une bibliothèque : l'accueil et les fiches se relisent.
    @Published var played = 0
    @Published var services = Services()
    let music = MusicPlayer()

    func refresh() async {
        do { session = try await Core.call("session") } catch {
            NSLog("Maku : session illisible (%@)", "\(error)")
            session = Session()
        }
        await refreshServices("services")
    }

    /// `relayDiscover` cherche d'abord Maku Server, ou le plugin Maku de Jellyfin, sur la machine du serveur.
    func refreshServices(_ command: String, _ args: [String: Any] = [:]) async {
        if let found: Services = try? await Core.call(command, args) { services = found }
    }

    func run(_ command: String, _ args: [String: Any] = [:]) async throws {
        try await Core.send(command, args)
        let before = session?.server
        await refresh()
        if session?.server != before { music.stop() }
    }

    func play(_ key: String, fromStart: Bool = false) {
        music.stop()
        PlayerController.present(key: key, fromStart: fromStart) { [weak self] in self?.played += 1 }
    }

    /// Un titre seul : son album, ouvert à cet endroit.
    func playTrack(_ track: Item) { music.start(track.albumKey ?? track.ratingKey, first: track.ratingKey) }
}

struct RootView: View {
    @EnvironmentObject private var app: AppModel

    var body: some View {
        ZStack {
            Color.makuBack.ignoresSafeArea()
            if let session = app.session {
                if session.server != nil {
                    MainView(music: app.music).id(session.server)
                } else if session.plexAccount {
                    ServersView()
                } else {
                    LoginView()
                }
            } else {
                ProgressView()
            }
        }
        .toggleStyle(Check())
        .task {
            await app.refresh()
            // L'adresse d'un serveur Plex a pu changer depuis la dernière fois.
            if let changed: Bool = try? await Core.call("reconnect"), changed { app.played += 1 }
        }
        .onReceive(NotificationCenter.default.publisher(for: Core.changed).receive(on: RunLoop.main)) { _ in app.played += 1 }
    }
}

struct MainView: View {
    @EnvironmentObject private var app: AppModel
    @ObservedObject var music: MusicPlayer
    /// Ce serveur propose un calendrier des sorties.
    @State private var calendar = false

    var body: some View {
        TabView {
            Browser { HomeView() }.tabItem { Text(L.t("sidebar.home")) }
            Browser { LibrariesView() }.tabItem { Text(L.t("sidebar.libraries")) }
            Browser { DiscoverView() }.tabItem { Text(L.t("sidebar.discover")) }
            if calendar { Browser { CalendarView() }.tabItem { Text(L.t("sidebar.calendar")) } }
            Browser { StatsView() }.tabItem { Image(systemName: "chart.bar").accessibilityLabel(L.t("stats.title")) }
            Browser { SearchView() }.tabItem { Image(systemName: "magnifyingglass").accessibilityLabel(L.t("sidebar.search")) }
            if music.active { NowPlayingView(music: music).tabItem { Image(systemName: "music.note").accessibilityLabel(L.t("common.c1.nowPlaying")) } }
            Browser { SettingsView() }.tabItem { Image(systemName: "gearshape").accessibilityLabel(L.t("sidebar.settings")) }
        }
        .onPlayPauseCommand { music.toggle() }
        .fullScreenCover(isPresented: $music.shown) { NowPlayingView(music: music).background(Color.makuBack.ignoresSafeArea()) }
        .alert(L.t("player.unplayableTitle"), isPresented: .init(get: { music.error != nil }, set: { if !$0 { music.error = nil } })) {
            Button(L.t("player.closeEnd"), role: .cancel) {}
        } message: { Text(music.error ?? "") }
        .task {
            await app.refreshServices("relayDiscover")
            let today = CalendarView.day.string(from: .now)
            if let found = try? await Core.call("calendar", ["from": today, "to": today], as: CalendarData?.self) { calendar = found != nil }
        }
    }
}

/// Un onglet, d'où s'ouvrent les fiches.
struct Browser<Content: View>: View {
    @ViewBuilder let content: Content
    var body: some View {
        NavigationStack {
            content.navigationDestination(for: Section.self) { section in
                if section.kind == "artist" { MusicSectionView(section: section) } else { SectionView(section: section) }
            }
        }
    }
}
