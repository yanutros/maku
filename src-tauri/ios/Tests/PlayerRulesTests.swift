import XCTest

final class PlayerRulesTests: XCTestCase {
    func testPistesNumeroteesCommeDansMpv() {
        XCTAssertEqual(TrackChoice.parse("no"), .off)
        XCTAssertEqual(TrackChoice.parse("auto"), .auto)
        XCTAssertEqual(TrackChoice.parse("1"), .at(0))
        XCTAssertEqual(TrackChoice.parse(3), .at(2))
        // Ni piste zéro ni valeur inconnue : le choix du moteur.
        for value: Any? in [nil, NSNull(), "0", 0, "-1", "x"] { XCTAssertEqual(TrackChoice.parse(value), .auto) }
    }

    func testDemandeDeLaPage() throws {
        let request = try XCTUnwrap(OpenRequest(json: """
        {"url":"http://127.0.0.1:1/film.mkv?t=a","offsetMs":30500,"aid":2,"sid":"no","paused":true,"passthrough":"auto",
         "subFiles":[{"url":"http://127.0.0.1:1/s.srt","codec":"srt","language":"fr","title":"Français"},{"codec":"srt"}]}
        """))
        XCTAssertEqual(request.offset, 30.5)
        XCTAssertEqual(request.audio, .at(1))
        XCTAssertEqual(request.subtitle, .off)
        XCTAssertTrue(request.paused)
        XCTAssertEqual(request.subtitles.map(\.title), ["Français"], "un sous-titre sans adresse est laissé de côté")
        let bare = try XCTUnwrap(OpenRequest(json: #"{"url":"http://127.0.0.1:1/f","aid":null}"#))
        XCTAssertEqual([bare.audio, bare.subtitle], [.auto, .auto])
        XCTAssertEqual(bare.offset, 0)
        XCTAssertFalse(bare.paused)
        XCTAssertNil(OpenRequest(json: #"{"offsetMs":1}"#))
        XCTAssertNil(OpenRequest(json: "pas du json"))
    }

    func testFichierTelechargeDansUnDossierAvecEspace() throws {
        let request = try XCTUnwrap(OpenRequest(json: #"{"url":"file:///dossier/Application Support/film.mkv"}"#))
        XCTAssertTrue(request.url.isFileURL)
        XCTAssertEqual(request.url.path, "/dossier/Application Support/film.mkv")
    }

    func testImageEntiereEtCentree() {
        let screen = CGRect(x: 0, y: 0, width: 1000, height: 1000)
        XCTAssertEqual(PlayerRules.fit(CGSize(width: 1600, height: 800), in: screen), CGRect(x: 0, y: 250, width: 1000, height: 500))
        XCTAssertEqual(PlayerRules.fit(CGSize(width: 800, height: 1600), in: screen), CGRect(x: 250, y: 0, width: 500, height: 1000))
        XCTAssertEqual(PlayerRules.fit(.zero, in: screen), screen)
    }

    func testToileDesSousTitresEnImages() {
        // Film recadré en 2:1, toile du disque en 16:9 : même largeur, elle déborde autant en haut qu'en bas.
        let film = CGRect(x: 0, y: 100, width: 1600, height: 800)
        XCTAssertEqual(PlayerRules.canvas(CGSize(width: 1920, height: 1080), on: film), CGRect(x: 0, y: 50, width: 1600, height: 900))
        XCTAssertEqual(PlayerRules.canvas(.zero, on: film), film)
    }

    func testApparenceDesSousTitres() throws {
        let style = try XCTUnwrap(SubtitleStyle(json: ##"{"color":"#ff8000","size":150,"position":"top"}"##))
        XCTAssertEqual(style.color, [1, 128.0 / 255, 0])
        XCTAssertEqual(style.scale, 1.5)
        XCTAssertEqual(style.position, .top)
        // Valeurs inconnues : l'apparence normale, et une taille ramenée à ce que Maku propose.
        XCTAssertEqual(SubtitleStyle(json: ##"{"color":"rouge","position":"ailleurs"}"##), SubtitleStyle())
        XCTAssertEqual(SubtitleStyle(json: ##"{"size":9000}"##)?.scale, 2)
        XCTAssertNil(SubtitleStyle(json: "pas du json"))
    }

    func testHauteurDesSousTitres() {
        let film = CGRect(x: 0, y: 100, width: 1600, height: 800)
        var style = SubtitleStyle()
        XCTAssertEqual(style.y(height: 60, on: film, top: false), 800, "en bas de l'image, pas dans la bande noire")
        XCTAssertEqual(style.y(height: 60, on: film, top: true), 140, "le sous-titre demande le haut")
        style.position = .center
        XCTAssertEqual(style.y(height: 60, on: film, top: false), 470)
        style.position = .top
        XCTAssertEqual(style.y(height: 60, on: film, top: false), 140)
    }

    func testErreurs() {
        XCTAssertTrue(PlayerRules.isNetwork(kind: "vodSourceFailed"))
        XCTAssertFalse(PlayerRules.isNetwork(kind: "softwarePipelineFailed"))
        let message = PlayerRules.safe("échec de http://127.0.0.1:1/film?api_key=secret (404)")
        XCTAssertEqual(message, "échec de (adresse) (404)")
    }
}
