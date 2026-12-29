import AetherEngine
import SwiftUI

/// Ce que montrent les commandes du lecteur.
@MainActor
final class PlayerStatus: ObservableObject {
    @Published var title = ""
    @Published var subtitle: String?
    @Published var position = 0.0
    @Published var duration = 0.0
    @Published var paused = false
    @Published var waiting = true
    @Published var visible = true
    @Published var skip: Marker?

    func reset() {
        (title, subtitle, position, duration) = ("", nil, 0, 0)
        (paused, waiting, skip) = (false, true, nil)
    }
}

/// Commandes, dessinées par-dessus le film ; la télécommande est lue par PlayerController.
struct PlayerOverlay: View {
    @ObservedObject var status: PlayerStatus

    var body: some View {
        ZStack {
            if status.waiting { ProgressView().scaleEffect(1.6) }
            VStack(alignment: .leading, spacing: 18) {
                Spacer()
                if let skip = status.skip {
                    Label(L.t(skip.kind == "credits" ? "player.skipCredits" : "player.skipIntro"), systemImage: "forward.end.fill")
                        .font(.headline).foregroundStyle(.black).padding(.horizontal, 34).padding(.vertical, 18)
                        .background(Color.maku, in: .capsule).frame(maxWidth: .infinity, alignment: .trailing)
                }
                if status.visible { bar }
            }
            .padding(.horizontal, 90)
            .padding(.bottom, 70)
        }
        .animation(.easeOut(duration: 0.2), value: status.visible)
        .ignoresSafeArea()
    }

    private var bar: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(status.title).font(.title3.bold())
            if let subtitle = status.subtitle { Text(subtitle).foregroundStyle(.secondary) }
            HStack(spacing: 26) {
                Image(systemName: status.paused ? "pause.fill" : "play.fill")
                Text(Rules.clock(status.position)).monospacedDigit()
                GeometryReader { line in
                    ZStack(alignment: .leading) {
                        Capsule().fill(.white.opacity(0.25))
                        Capsule().fill(Color.maku).frame(width: line.size.width * (status.duration > 0 ? min(1, max(0, status.position / status.duration)) : 0))
                    }
                }
                .frame(height: 10)
                Text("−" + Rules.clock(status.duration - status.position)).monospacedDigit()
                Image(systemName: "captions.bubble")
                Image(systemName: "chevron.up.chevron.down").foregroundStyle(.secondary)
            }
        }
        .padding(40)
        .background(LinearGradient(colors: [.clear, .black.opacity(0.85)], startPoint: .top, endPoint: .bottom).padding(.horizontal, -90).padding(.bottom, -70))
    }
}

/// Choix du son et des sous-titres.
struct TracksPanel: View {
    struct Track: Identifiable {
        let id: Int
        let label: String
        let language: String?

        init(_ track: TrackInfo) {
            id = track.id
            language = track.language
            let spoken = track.language.flatMap { Locale(identifier: L.language).localizedString(forLanguageCode: $0) }?.capitalized
            var parts = [spoken, track.name.isEmpty || track.name == spoken ? nil : track.name, track.codec.uppercased()].compactMap { $0 }.filter { !$0.isEmpty }
            if track.channels > 0 { parts.append(L.t("player.channels", ["channels": "\(track.channels)"])) }
            if track.isForced { parts.append(L.t("player.forced")) }
            label = parts.isEmpty ? L.t("player.trackNumber", ["id": "\(track.id)"]) : parts.joined(separator: " · ")
        }
    }

    let audio: [Track]
    let subtitles: [Track]
    let playingAudio: Int?
    let playingSubtitle: Int?
    let pickAudio: (Track) -> Void
    let pickSubtitle: (Track?) -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 60) {
            column(L.t("player.audio")) {
                ForEach(audio) { track in row(track.label, on: track.id == playingAudio) { pickAudio(track) } }
            }
            column(L.t("player.subtitles")) {
                row(L.t("player.none"), on: playingSubtitle == nil) { pickSubtitle(nil) }
                ForEach(subtitles) { track in row(track.label, on: track.id == playingSubtitle) { pickSubtitle(track) } }
            }
        }
        .padding(60)
        .background(Color.makuBack.opacity(0.94), in: .rect(cornerRadius: 40))
        .padding(60)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
        .preferredColorScheme(.dark)
    }

    private func column(_ title: String, @ViewBuilder _ rows: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 20) {
            Text(title).font(.headline).foregroundStyle(Color.maku)
            ScrollView { VStack(spacing: 14) { rows() }.padding(20) }
        }
        .frame(width: 760, height: 520)
        .focusSection()
    }

    private func row(_ label: String, on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Text(label).lineLimit(1)
                Spacer()
                if on { Image(systemName: "checkmark") }
            }
            .frame(maxWidth: .infinity)
        }
    }
}
