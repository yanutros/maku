import Foundation

/// Règles du lecteur Apple, sans écran ni moteur (voir PlayerRulesTests).

/// Piste demandée par la page : « no », « auto » ou un numéro à partir de 1, comme dans mpv.
enum TrackChoice: Equatable {
    case off
    case auto
    /// Rang de la piste, à partir de 0.
    case at(Int)

    static func parse(_ value: Any?) -> TrackChoice {
        if let number = value as? Int { return number > 0 ? .at(number - 1) : .auto }
        guard let text = value as? String else { return .auto }
        if text == "no" { return .off }
        if let number = Int(text), number > 0 { return .at(number - 1) }
        return .auto
    }
}

/// Fichier à ouvrir, tel que la page l'envoie (player.svelte.ts).
struct OpenRequest {
    struct Subtitle: Equatable {
        let url: URL
        let codec: String
        let language: String?
        let title: String?
    }

    let url: URL
    let offset: Double
    let audio: TrackChoice
    let subtitle: TrackChoice
    let subtitles: [Subtitle]
    let paused: Bool

    init?(json: String) {
        guard let data = json.data(using: .utf8),
              let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let address = o["url"] as? String, let url = URL(string: address), url.scheme != nil
        else { return nil }
        self.url = url
        offset = max(0, ((o["offsetMs"] as? NSNumber)?.doubleValue ?? 0) / 1000)
        audio = TrackChoice.parse(o["aid"])
        subtitle = TrackChoice.parse(o["sid"])
        paused = o["paused"] as? Bool ?? false
        subtitles = (o["subFiles"] as? [[String: Any]] ?? []).compactMap { s in
            guard let address = s["url"] as? String, let url = URL(string: address) else { return nil }
            return Subtitle(url: url, codec: s["codec"] as? String ?? "srt", language: s["language"] as? String, title: s["title"] as? String)
        }
    }
}

/// Apparence des sous-titres choisie dans Maku : JSON { color (« #rrggbb »), size (pour cent), position (bottom, center,
/// top) }, comme sur Android (NativeVideo.kt).
struct SubtitleStyle: Equatable {
    enum Position: String { case bottom, center, top }

    /// Rouge, vert, bleu, de 0 à 1.
    var color: [Double] = [1, 1, 1]
    /// 1 : taille normale.
    var scale = 1.0
    var position = Position.bottom

    init() {}

    init?(json: String) {
        guard let data = json.data(using: .utf8), let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return nil }
        if let hex = o["color"] as? String, hex.count == 7, hex.hasPrefix("#"), let rgb = Int(hex.dropFirst(), radix: 16) {
            color = [16, 8, 0].map { Double(rgb >> $0 & 255) / 255 }
        }
        if let size = (o["size"] as? NSNumber)?.doubleValue { scale = min(200, max(50, size)) / 100 }
        position = (o["position"] as? String).flatMap(Position.init) ?? .bottom
    }

    /// Haut du texte sur le film. `top` : le sous-titre demande lui-même le haut de l'image.
    func y(height: CGFloat, on film: CGRect, top: Bool) -> CGFloat {
        let margin = film.height * 0.05
        switch position {
        case .top: return film.minY + margin
        case .center: return film.midY - height / 2
        case .bottom: return top ? film.minY + margin : film.maxY - margin - height
        }
    }
}

enum PlayerRules {
    /// Rectangle de l'image dans l'écran : la plus grande taille qui tient, centrée (bandes noires autour).
    static func fit(_ picture: CGSize, in bounds: CGRect) -> CGRect {
        guard picture.width > 0, picture.height > 0, bounds.width > 0, bounds.height > 0 else { return bounds }
        let scale = min(bounds.width / picture.width, bounds.height / picture.height)
        let size = CGSize(width: picture.width * scale, height: picture.height * scale)
        return CGRect(x: bounds.midX - size.width / 2, y: bounds.midY - size.height / 2, width: size.width, height: size.height)
    }

    /// Toile des sous-titres en images, posée sur le film : même largeur, centrée. Elle dépasse en hauteur quand les
    /// bandes noires du disque ont été coupées au montage du fichier.
    static func canvas(_ size: CGSize, on film: CGRect) -> CGRect {
        guard size.width > 0, size.height > 0 else { return film }
        let height = film.width * size.height / size.width
        return CGRect(x: film.minX, y: film.midY - height / 2, width: film.width, height: height)
    }

    /// Le serveur ne donne pas le fichier (réseau, refus passager) : la page le rouvre au lieu de l'arrêter.
    static func isNetwork(kind: String) -> Bool {
        ["sourceOpenFailed", "sourceRefused", "sourceRateLimited", "vodSourceFailed"].contains(kind)
    }

    /// Message pour la page, sans adresse : celle du serveur porte le jeton du compte.
    static func safe(_ message: String) -> String {
        message.replacingOccurrences(of: #"[a-z]+://\S+"#, with: "(adresse)", options: [.regularExpression, .caseInsensitive])
    }
}

extension Array {
    subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}
