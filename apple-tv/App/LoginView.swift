import SwiftUI

/// Choix du service, puis connexion : code pour Plex, Quick Connect ou mot de passe pour Jellyfin, mot de passe pour Emby.
struct LoginView: View {
    private enum Kind: String, Identifiable { case plex, jellyfin, emby; var id: String { rawValue } }
    @State private var kind: Kind?

    var body: some View {
        VStack(spacing: 30) {
            Text("MAKU").font(.system(size: 110, weight: .black)).foregroundStyle(Color.maku)
            Text(L.t("login.welcome")).font(.title2)
            Text(L.t("login.tagline")).foregroundStyle(.secondary)
            HStack(spacing: 40) {
                choice("Plex", L.t("login.plexHint"), .plex)
                choice("Jellyfin", L.t("login.jellyfinHint"), .jellyfin)
                choice("Emby", L.t("login.embyHint"), .emby)
            }
            .padding(.top, 40)
        }
        .fullScreenCover(item: $kind) { kind in
            ZStack {
                Color.makuBack.ignoresSafeArea()
                if kind == .plex { PlexCodeView() } else { ServerLoginView(emby: kind == .emby) }
            }
        }
    }

    private func choice(_ name: String, _ hint: String, _ value: Kind) -> some View {
        Button { kind = value } label: {
            VStack(spacing: 10) {
                Text(name).font(.title3.bold())
                Text(hint).font(.caption).foregroundStyle(.secondary)
            }
            .frame(width: 340, height: 170)
            .background(Color.makuCard)
        }
        .buttonStyle(.card)
    }
}

/// Plex : un code à saisir sur plex.tv/link, depuis un téléphone.
struct PlexCodeView: View {
    /// Compte ajouté au mode unifié, depuis les réglages.
    var done: () -> Void = {}
    @EnvironmentObject private var app: AppModel
    @State private var pin: PlexPin?
    @State private var error: String?
    @State private var turn = 0

    var body: some View {
        VStack(spacing: 30) {
            Text(L.t("login.goTo")).foregroundStyle(.secondary)
            Text("plex.tv/link").font(.title.bold()).foregroundStyle(Color.maku)
            Text(L.t("login.enterCode")).foregroundStyle(.secondary)
            Text(pin?.code.uppercased() ?? "····").font(.system(size: 130, weight: .bold, design: .monospaced)).kerning(20)
            Text(error ?? L.t("login.autoConnect")).foregroundStyle(error == nil ? AnyShapeStyle(.secondary) : AnyShapeStyle(.red))
            Button(L.t("login.newCode")) { turn += 1 }
        }
        .task(id: turn) { await wait() }
    }

    private func wait() async {
        (pin, error) = (nil, nil)
        do {
            let pin: PlexPin = try await Core.call("plexPin")
            self.pin = pin
            // Un code vit quinze minutes.
            for _ in 0..<450 {
                try await Task.sleep(for: .seconds(2))
                if (try? await Core.call("plexPoll", ["pinId": pin.pinId], as: Bool.self)) == true { await app.refresh(); return done() }
            }
            error = L.t("errors.loginTimeout")
        } catch is CancellationError {
        } catch { self.error = error.localizedDescription }
    }
}

/// Jellyfin ou Emby.
struct ServerLoginView: View {
    let emby: Bool
    /// Serveur ajouté au mode unifié, depuis les réglages.
    var done: () -> Void = {}
    @EnvironmentObject private var app: AppModel
    @State private var url = ""
    @State private var username = ""
    @State private var password = ""
    @State private var busy = false
    @State private var error: String?
    @State private var quick: QuickCode?

    var body: some View {
        VStack(spacing: 26) {
            Text(emby ? "Emby" : "Jellyfin").font(.title.bold())
            if let quick {
                Text(L.t("login.quickConnectHint")).foregroundStyle(.secondary)
                Text(quick.code).font(.system(size: 130, weight: .bold, design: .monospaced)).kerning(16)
                Button(L.t("login.back")) { self.quick = nil }
            } else {
                TextField(L.t(emby ? "login.embyUrl" : "login.jellyfinUrl"), text: $url).textContentType(.URL).keyboardType(.URL)
                TextField(L.t("login.username"), text: $username).textContentType(.username)
                SecureField(L.t("login.password"), text: $password).textContentType(.password)
                HStack(spacing: 40) {
                    Button(L.t(busy ? "login.connecting" : "login.connect")) { Task { await signIn() } }.disabled(busy || url.isEmpty || username.isEmpty)
                    if !emby { Button(L.t("login.quickConnect")) { Task { await askCode() } }.disabled(busy || url.isEmpty) }
                }
            }
            if let error { Text(error).foregroundStyle(.red).multilineTextAlignment(.center) }
        }
        .autocorrectionDisabled()
        .textInputAutocapitalization(.never)
        .frame(maxWidth: 900)
        .task(id: quick?.secret) { await waitCode() }
    }

    private func signIn() async {
        (busy, error) = (true, nil)
        defer { busy = false }
        do { try await app.run("login", ["url": url, "username": username, "password": password, "emby": emby]); done() } catch { self.error = error.localizedDescription }
    }

    private func askCode() async {
        (busy, error) = (true, nil)
        defer { busy = false }
        do { quick = try await Core.call("quickStart", ["url": url]) } catch { self.error = error.localizedDescription }
    }

    private func waitCode() async {
        guard let quick else { return }
        while !Task.isCancelled {
            guard (try? await Task.sleep(for: .seconds(2))) != nil else { return }
            if (try? await Core.call("quickPoll", ["url": url, "secret": quick.secret], as: Bool.self)) == true { await app.refresh(); return done() }
        }
    }
}

/// Serveurs du compte Plex.
struct ServersView: View {
    @EnvironmentObject private var app: AppModel
    @State private var servers: [PlexServerChoice]?
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        VStack(spacing: 40) {
            Text(L.t("servers.title")).font(.title.bold())
            Loaded(value: servers, error: error, retry: load) { servers in
                ScrollView {
                    VStack(spacing: 20) {
                        if servers.isEmpty { Text(L.t("servers.none")) }
                        ForEach(servers) { server in
                            Button { Task { await choose(server) } } label: {
                                HStack {
                                    Text(server.name)
                                    Spacer()
                                    Text(server.owner.map { L.t("servers.sharedBy", ["owner": $0]) } ?? L.t("servers.mine")).foregroundStyle(.secondary)
                                }
                                .frame(width: 900)
                            }
                            .disabled(busy)
                        }
                    }
                    .padding(40)
                }
            }
            if busy { ProgressView(L.t("servers.connecting")) }
            Button(L.t("servers.switchAccount")) { Task { try? await app.run("logout") } }
        }
        .task { await load() }
    }

    private func load() async {
        error = nil
        do { servers = try await Core.call("plexServers") } catch { self.error = error.localizedDescription }
    }

    private func choose(_ server: PlexServerChoice) async {
        busy = true
        defer { busy = false }
        do { try await app.run("plexSelect", ["key": server.id]) } catch {
            servers = nil
            self.error = error.localizedDescription
        }
    }
}
