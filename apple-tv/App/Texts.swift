import Foundation

/// Textes de Maku, dans la langue de l'appareil : les fichiers mêmes de l'application (src/locales), copiés dans l'app.
enum L {
    static let language = Rules.language(Locale.preferredLanguages)

    private static let dictionary: [String: Any] = {
        guard let url = Bundle.main.url(forResource: language, withExtension: "json"), let data = try? Data(contentsOf: url) else { return [:] }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    }()

    /// `L.t("item.play")` ; la clé elle-même si le texte manque.
    static func t(_ key: String, _ values: [String: String] = [:]) -> String {
        let found = key.split(separator: ".").reduce(dictionary as Any?) { ($0 as? [String: Any])?[String($1)] }
        return Rules.fill(found as? String ?? key, values)
    }

    /// Texte au singulier ou au pluriel : `L.n("stats.top.plays", 3)`.
    static func n(_ key: String, _ count: Int, _ values: [String: String] = [:]) -> String {
        t(key + (Rules.one(count, in: language) ? "_one" : "_other"), values.merging(["count": "\(count)"]) { $1 })
    }
}
