import AetherEngine
import UIKit

/// Sous-titres, dessinés entre l'image et la page : AetherEngine les décode, l'application les affiche.
@MainActor
final class SubtitleOverlay: UIView {
    /// Taille de l'image du film, pour caler les sous-titres dessus et non sur les bandes noires.
    var picture = CGSize.zero { didSet { if picture != oldValue { setNeedsLayout() } } }

    /// Apparence choisie dans Maku : les répliques à l'écran la prennent aussitôt.
    var style = SubtitleStyle() { didSet { if style != oldValue { redraw() } } }
    /// Décalage choisi, en secondes ; positif : le sous-titre arrive plus tard.
    var delay = 0.0 { didSet { if delay != oldValue { redraw() } } }

    private var last: (cues: [SubtitleCue], time: Double) = ([], 0)
    private let label = UILabel()
    private var images: [(UIImageView, SubtitleImage)] = []
    private var shown: [Int] = []
    private var top = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        label.numberOfLines = 0
        label.textAlignment = .center
        label.layer.shadowColor = UIColor.black.cgColor
        label.layer.shadowOpacity = 1
        label.layer.shadowRadius = 3
        label.layer.shadowOffset = .init(width: 0, height: 1)
        addSubview(label)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("jamais chargé depuis un fichier") }

    /// Répliques à afficher à cet instant de la source.
    func show(_ cues: [SubtitleCue], at time: Double) {
        last = (cues, time)
        let due = time - delay
        let now = cues.filter { $0.startTime <= due && due < $0.endTime }
        guard now.map(\.id) != shown else { return }
        shown = now.map(\.id)
        images.forEach { $0.0.removeFromSuperview() }
        images = []
        let text = NSMutableAttributedString()
        top = false
        for cue in now {
            switch cue.body {
            case .image(let image):
                let view = UIImageView(image: UIImage(cgImage: image.cgImage))
                addSubview(view)
                images.append((view, image))
            case .text(let line):
                append(NSAttributedString(string: line, attributes: attributes(nil)), to: text)
            case .richText(let runs):
                let line = NSMutableAttributedString()
                for run in runs { line.append(NSAttributedString(string: run.text, attributes: attributes(run))) }
                append(line, to: text)
                if let alignment = cue.placement?.alignment, alignment >= 7 { top = true }
            }
        }
        label.attributedText = text
        setNeedsLayout()
    }

    func clear() {
        show([], at: 0)
    }

    private func redraw() {
        shown = [-1]
        show(last.cues, at: last.time)
    }

    private func append(_ line: NSAttributedString, to text: NSMutableAttributedString) {
        if text.length > 0 { text.append(NSAttributedString(string: "\n", attributes: attributes(nil))) }
        text.append(line)
    }

    private func attributes(_ run: SubtitleTextRun?) -> [NSAttributedString.Key: Any] {
        let size = max(17, min(bounds.width, bounds.height * 16 / 9) / 28) * style.scale
        var font = UIFont.systemFont(ofSize: size, weight: run?.isBold == true ? .bold : .semibold)
        if run?.isItalic == true, let italic = font.fontDescriptor.withSymbolicTraits(.traitItalic) { font = UIFont(descriptor: italic, size: size) }
        var out: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: UIColor(red: style.color[0], green: style.color[1], blue: style.color[2], alpha: 1)]
        if let c = run?.color {
            out[.foregroundColor] = UIColor(red: CGFloat(c.r) / 255, green: CGFloat(c.g) / 255, blue: CGFloat(c.b) / 255, alpha: 1)
        }
        if run?.isUnderlined == true { out[.underlineStyle] = NSUnderlineStyle.single.rawValue }
        if run?.isStruckThrough == true { out[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
        return out
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let film = PlayerRules.fit(picture, in: bounds)
        let width = film.width * 0.9
        let size = label.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        label.frame = CGRect(x: film.midX - width / 2, y: style.y(height: size.height, on: film, top: top), width: width, height: size.height)
        // `position` : fraction de l'image du film, de 0 à 1.
        for (view, image) in images {
            let canvas = PlayerRules.canvas(image.canvasSize, on: film)
            view.frame = CGRect(
                x: canvas.minX + image.position.minX * canvas.width,
                y: canvas.minY + image.position.minY * canvas.height,
                width: image.position.width * canvas.width,
                height: image.position.height * canvas.height
            )
        }
    }
}
