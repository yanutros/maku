import SwiftUI

/// Compte : serveur en cours, profils du Plex Home, mode unifié, services, changement de serveur et déconnexion.
struct SettingsView: View {
    @EnvironmentObject private var app: AppModel
    @State private var people: HomeUsers?
    @State private var asked: HomeUsers.User?
    @State private var pin = ""
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 36) {
                Text(L.t("settings.menu.server", ["name": app.session?.server ?? ""])).font(.title2.bold())
                if let people, people.users.count > 1 {
                    Text(L.t("profiles.title")).font(.headline)
                    ScrollView(.horizontal) {
                        HStack(spacing: 40) { ForEach(people.users) { profile($0, current: $0.uuid == people.current) } }.padding(30)
                    }
                    .scrollClipDisabled()
                }
                UnifiedSettings()
                if app.services.seerr || app.services.tracearrConnected {
                    VStack(alignment: .leading, spacing: 20) {
                        Text(L.t("settings.menu.services")).font(.headline)
                        if app.services.seerr { service("Seerr", "seerrConfigure") }
                        if app.services.tracearrConnected { service("Tracearr", "tracearrLogout") }
                    }
                    .focusSection()
                }
                if let error { Text(error).foregroundStyle(.red) }
                HStack(spacing: 40) {
                    if app.session?.plexAccount == true { Button(L.t("settings.account.changeServer")) { run("leaveServer") } }
                    Button(L.t("settings.account.logout")) { run("logout") }.foregroundStyle(.red)
                }
                Text(L.t("settings.account.version", ["version": Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""])).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .task { if app.session?.brand == "plex" { people = try? await Core.call("plexUsers") } }
        .alert(L.t("profiles.enterPin", ["name": asked?.title ?? ""]), isPresented: .init(get: { asked != nil }, set: { if !$0 { asked = nil } }), presenting: asked) { user in
            SecureField(L.t("profiles.pin"), text: $pin).keyboardType(.numberPad)
            Button(L.t("login.connect")) { change(user, pin: pin) }
            Button(L.t("profiles.cancel"), role: .cancel) {}
        }
    }

    private func service(_ name: String, _ leave: String) -> some View {
        HStack(spacing: 40) {
            Text("\(name) — \(L.t("settings.services.connected"))").frame(width: 520, alignment: .leading)
            Button(L.t("settings.services.logout")) { Task { await app.refreshServices(leave) } }
        }
    }

    private func profile(_ user: HomeUsers.User, current: Bool) -> some View {
        Button {
            pin = ""
            if user.protected { asked = user } else { change(user, pin: nil) }
        } label: {
            VStack(spacing: 12) {
                Picture(address: user.thumb).frame(width: 150, height: 150).background(Color.makuCard).clipShape(.circle).overlay(Circle().stroke(Color.maku, lineWidth: current ? 6 : 0))
                Text(user.title).font(.caption)
            }
        }
        .buttonStyle(.borderless)
        .disabled(current)
    }

    private func change(_ user: HomeUsers.User, pin: String?) {
        run("plexSwitchUser", pin.map { ["key": user.uuid, "pin": $0] } ?? ["key": user.uuid])
    }

    private func run(_ command: String, _ args: [String: Any] = [:]) {
        error = nil
        Task {
            do {
                try await app.run(command, args)
                app.played += 1
                if app.session?.brand == "plex" { people = try? await Core.call("plexUsers") }
            } catch { self.error = error.localizedDescription }
        }
    }
}

/// Le mode qui réunit plusieurs serveurs, sans doublon.
private struct UnifiedSettings: View {
    private enum Adding: String, Identifiable { case jellyfin, emby, plex; var id: String { rawValue } }
    @EnvironmentObject private var app: AppModel
    @State private var status: UnifiedStatus?
    @State private var adding: Adding?
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            Toggle(isOn: .init(get: { status?.enabled ?? false }, set: { on in run("unifiedSet", ["on": on]) })) {
                VStack(alignment: .leading) {
                    Text(L.t("settings.unified.title"))
                    Text(L.t("settings.unified.hint")).font(.caption).opacity(0.7)
                }
            }
            .frame(width: 1100)
            .disabled(busy || status == nil)
            if let status, status.enabled {
                Text(L.t("settings.unified.orderHint")).font(.caption).foregroundStyle(.secondary)
                ForEach(Array(status.servers.enumerated()), id: \.element.id) { place, server in
                    HStack(spacing: 30) {
                        Toggle(isOn: .init(get: { server.on }, set: { on in run("unifiedInclude", ["key": server.key, "on": on]) })) {
                            VStack(alignment: .leading) {
                                Text(server.name)
                                Text(facts(server, first: place == 0)).font(.caption).opacity(0.7)
                            }
                        }
                        .frame(width: 1100)
                        .accessibilityLabel(L.t("settings.unified.include", ["name": server.name]))
                        if place > 0 {
                            Button { run("unifiedUp", ["key": server.key]) } label: { Image(systemName: "chevron.up") }.accessibilityLabel(L.t("settings.unified.upOf", ["name": server.name]))
                        }
                    }
                    .disabled(busy)
                }
                HStack(spacing: 30) {
                    Button(L.t(busy ? "settings.unified.checking" : "settings.unified.check")) { run("unified", ["check": true]) }.disabled(busy)
                    Button("+ Jellyfin") { adding = .jellyfin }
                    Button("+ Emby") { adding = .emby }
                    if app.session?.plexAccount != true { Button("+ Plex") { adding = .plex } }
                }
            }
            if let error { Text(error).foregroundStyle(.red) }
        }
        .focusSection()
        .task { status = try? await Core.call("unified") }
        .fullScreenCover(item: $adding) { kind in
            ZStack {
                Color.makuBack.ignoresSafeArea()
                if kind == .plex { PlexCodeView(done: added) } else { ServerLoginView(emby: kind == .emby, done: added) }
            }
        }
    }

    private func facts(_ server: UnifiedStatus.Server, first: Bool) -> String {
        let state = !server.on ? "off" : server.refused ? "refused" : server.up ? "up" : "down"
        let states = ["off": L.t("settings.unified.state.off"), "refused": L.t("settings.unified.state.refused"), "up": L.t("settings.unified.state.up"), "down": L.t("settings.unified.state.down")]
        let owner = server.owned ? L.t("settings.unified.yours") : server.owner.map { L.t("settings.unified.sharedBy", ["name": $0]) }
        return [server.brand.capitalized, owner, states[state], first ? L.t("settings.unified.preferred") : nil].compactMap { $0 }.joined(separator: " · ")
    }

    private func added() {
        adding = nil
        run("unified")
    }

    private func run(_ command: String, _ args: [String: Any] = [:]) {
        (busy, error) = (true, nil)
        Task {
            defer { busy = false }
            do {
                status = try await Core.call(command, args)
                await app.refresh()
                app.played += 1
            } catch { self.error = error.localizedDescription }
        }
    }
}
