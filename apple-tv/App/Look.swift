import SwiftUI
import UIKit

/// Couleurs de Maku (src/app.css).
extension Color {
    static let maku = Color(red: 0xE5 / 255, green: 0xA0 / 255, blue: 0x0D / 255)
    static let makuBack = Color(red: 0x14 / 255, green: 0x15 / 255, blue: 0x18 / 255)
    static let makuCard = Color(red: 0x1D / 255, green: 0x1F / 255, blue: 0x23 / 255)
}

/// Image du serveur, gardée en mémoire : une rangée qui revient à l'écran ne la redemande pas.
struct Picture: View {
    let address: String?
    var fill = true
    @State private var image: UIImage?

    private static let kept: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.totalCostLimit = 200 << 20
        return cache
    }()

    var body: some View {
        ZStack {
            if let image {
                Image(uiImage: image).resizable().aspectRatio(contentMode: fill ? .fill : .fit).transition(.opacity)
            }
        }
        .task(id: address) { await load() }
    }

    private func load() async {
        guard let address, let url = URL(string: address) else { return image = nil }
        if let known = Self.kept.object(forKey: address as NSString) { return image = known }
        image = nil
        guard let (data, _) = try? await URLSession.shared.data(from: url), let found = await UIImage(data: data)?.byPreparingForDisplay() else { return }
        Self.kept.setObject(found, forKey: address as NSString, cost: Int(found.size.width * found.size.height * 4))
        guard !Task.isCancelled else { return }
        withAnimation(.easeOut(duration: 0.25)) { image = found }
    }
}

/// Fond d'un écran : l'image du titre, assombrie à gauche et en bas pour que le texte se lise.
struct Backdrop: View {
    let address: String?
    var body: some View {
        ZStack {
            Color.makuBack
            GeometryReader { screen in
                Picture(address: address).frame(width: screen.size.width, height: screen.size.height).clipped()
            }
            LinearGradient(colors: [.makuBack.opacity(0.95), .makuBack.opacity(0.2)], startPoint: .leading, endPoint: .trailing)
            LinearGradient(colors: [.clear, .makuBack], startPoint: .center, endPoint: .bottom)
        }
        .ignoresSafeArea()
    }
}

/// Jaquette d'une rangée ou d'une grille.
struct Card: View {
    let item: Item
    /// Large (épisode, reprise), carrée (musique) ou verticale (affiche).
    var wide = false
    let open: () -> Void

    var size: CGSize { wide ? CGSize(width: 410, height: 231) : item.isMusic ? CGSize(width: 220, height: 220) : CGSize(width: 220, height: 330) }

    var body: some View {
        VStack(alignment: .leading, spacing: 26) {
            Button(action: open) {
                ZStack(alignment: .bottomLeading) {
                    Color.makuCard
                    Text(item.title).font(.callout).multilineTextAlignment(.center).padding(12).frame(maxWidth: .infinity, maxHeight: .infinity).foregroundStyle(.secondary)
                    Picture(address: wide ? item.thumb ?? item.backdrop ?? item.poster : item.poster ?? item.thumb).frame(width: size.width, height: size.height)
                    if item.progress > 0 {
                        ZStack(alignment: .leading) {
                            Rectangle().fill(.black.opacity(0.6))
                            Rectangle().fill(Color.maku).frame(width: size.width * item.progress)
                        }
                        .frame(height: 8)
                    }
                }
                .frame(width: size.width, height: size.height)
                .overlay(alignment: .topTrailing) { badge.padding(10) }
                .clipped()
            }
            .buttonStyle(.card)
            .accessibilityLabel(item.showTitle.map { "\($0), \(item.title)" } ?? item.title)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.kind == "episode" ? item.showTitle ?? item.title : item.title).font(.caption).lineLimit(1)
                Text(item.kind == "episode" ? item.episodeLine : item.isMusic ? item.subtitle ?? " " : item.year.map(String.init) ?? " ").font(.caption2).foregroundStyle(.secondary).lineLimit(1)
            }
            .frame(width: size.width, alignment: .leading)
        }
    }

    @ViewBuilder private var badge: some View {
        if let left = item.unwatchedCount, left > 0, !item.isMusic {
            Text("\(left)").font(.caption2.bold()).foregroundStyle(.black).padding(.horizontal, 12).padding(.vertical, 4).background(Color.maku, in: .capsule)
        } else if item.watched, !item.isMusic {
            Image(systemName: "checkmark.circle.fill").symbolRenderingMode(.palette).foregroundStyle(.black, Color.maku)
        }
    }
}

/// Chargement, erreur avec « Réessayer », ou contenu.
struct Loaded<Value, Content: View>: View {
    let value: Value?
    let error: String?
    let retry: () async -> Void
    @ViewBuilder let content: (Value) -> Content

    var body: some View {
        if let value {
            content(value)
        } else if let error {
            VStack(spacing: 40) {
                Text(error).font(.title3).multilineTextAlignment(.center).frame(maxWidth: 1100)
                Button(L.t("player.stalledRetry")) { Task { await retry() } }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

/// Case à cocher : le système écrit « On » et « Off », sans les traduire.
struct Check: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        Button { configuration.isOn.toggle() } label: {
            HStack {
                configuration.label
                Spacer()
                Image(systemName: configuration.isOn ? "checkmark.circle.fill" : "circle").font(.title3)
            }
        }
        .accessibilityAddTraits(configuration.isOn ? [.isToggle, .isSelected] : .isToggle)
    }
}
