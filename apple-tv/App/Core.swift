import Foundation
import Security

/// Message d'une commande refusée, déjà traduit et sans jeton (voir tv_core.rs).
struct CoreError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

/// Le cœur Rust de Maku, le même que celui des autres versions : une commande, ses paramètres, sa réponse en JSON.
enum Core {
    /// Mode unifié : un serveur est revenu, ou une bibliothèque est arrivée en retard.
    static let changed = Notification.Name("MakuListesChangees")

    static func start() {
        var config = Keychain.read()
        #if DEBUG
        // Essais dans le simulateur, où l'on ne peut pas saisir de texte par un programme : une connexion toute prête.
        if let given = ProcessInfo.processInfo.environment["MAKU_CONFIG"] {
            config = given
            Keychain.write(given)
        }
        #endif
        let started = maku_start(config ?? "", L.language, { json in
            if let json { Keychain.write(String(cString: json)) }
        }, {
            NotificationCenter.default.post(name: Core.changed, object: nil)
        })
        if !started { NSLog("Maku : le cœur n'a pas démarré") }
    }

    private struct Answer<T: Decodable>: Decodable {
        let ok: T?
        let error: String?
    }

    private final class Waiting {
        let resume: (Data) -> Void
        init(_ resume: @escaping (Data) -> Void) { self.resume = resume }
    }

    static func call<T: Decodable>(_ command: String, _ args: [String: Any] = [:], as type: T.Type = T.self) async throws -> T {
        let json = String(data: try JSONSerialization.data(withJSONObject: args), encoding: .utf8) ?? "{}"
        let data: Data = await withCheckedContinuation { continuation in
            let waiting = Unmanaged.passRetained(Waiting { continuation.resume(returning: $0) })
            maku_call(command, json, waiting.toOpaque()) { context, answer in
                guard let context else { return }
                // Le texte n'est valable que pendant cet appel : il est copié.
                let data = answer.map { Data(bytes: $0, count: strlen($0)) } ?? Data()
                Unmanaged<Waiting>.fromOpaque(context).takeRetainedValue().resume(data)
            }
        }
        let answer = try JSONDecoder().decode(Answer<T>.self, from: data)
        if let error = answer.error { throw CoreError(message: error) }
        if answer.ok == nil, let nothing = Optional<Any>.none as? T { return nothing }
        guard let ok = answer.ok else { throw CoreError(message: L.t("player.unreachableText")) }
        return ok
    }

    /// Commande dont la réponse n'importe pas.
    static func send(_ command: String, _ args: [String: Any] = [:]) async throws {
        _ = try await call(command, args, as: Anything?.self)
    }

    /// N'importe quelle réponse, ignorée.
    struct Anything: Decodable { init(from decoder: Decoder) throws {} }
}

/// Connexions gardées dans le trousseau : l'Apple TV n'a aucun dossier permanent, et ce texte contient des jetons.
enum Keychain {
    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "io.github.yanutros.maku.tv",
        kSecAttrAccount as String: "config",
    ]

    static func read() -> String? {
        var asked = query
        asked[kSecReturnData as String] = true
        var found: AnyObject?
        guard SecItemCopyMatching(asked as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func write(_ text: String) {
        let value: [String: Any] = [
            kSecValueData as String: Data(text.utf8),
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        var status = SecItemUpdate(query as CFDictionary, value as CFDictionary)
        if status == errSecItemNotFound { status = SecItemAdd(query.merging(value) { $1 } as CFDictionary, nil) }
        if status != errSecSuccess { NSLog("Maku : connexions non gardées (%d)", status) }
    }
}
