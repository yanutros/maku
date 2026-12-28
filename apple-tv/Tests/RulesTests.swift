import XCTest
@testable import Maku

final class RulesTests: XCTestCase {
    private func item(_ key: String, index: Int? = nil, watched: Bool = false, offset: Int? = nil) -> Item {
        Item(ratingKey: key, kind: "episode", title: key, index: index, viewOffsetMs: offset, watched: watched)
    }

    func testLangue() {
        XCTAssertEqual(Rules.language(["ja-JP", "nl-BE", "fr-FR"]), "nl")
        XCTAssertEqual(Rules.language(["ja-JP"]), "en")
        XCTAssertEqual(Rules.fill("S{{a}} · E{{b}}", ["a": "1", "b": "2"]), "S1 · E2")
    }

    /// Les textes viennent des fichiers de l'application : une clé renommée là-bas se verrait à l'écran.
    func testChaqueTexteEmployeExiste() throws {
        let app = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("App")
        let pattern = try NSRegularExpression(pattern: #""([a-z][A-Za-z]*(?:\.[A-Za-z0-9]+)+)""#)
        var seen = 0
        for file in try FileManager.default.contentsOfDirectory(at: app, includingPropertiesForKeys: nil) where file.pathExtension == "swift" {
            let code = try String(contentsOf: file, encoding: .utf8)
            for line in code.split(separator: "\n") where line.contains("L.t(") || line.contains("L.n(") {
                // Les noms de symboles s'écrivent aussi avec des points.
                let line = String(line).replacingOccurrences(of: #"system(Image|Name): "[^"]*""#, with: "", options: .regularExpression)
                for match in pattern.matches(in: line, range: NSRange(line.startIndex..., in: line)) {
                    let key = String(line[Range(match.range(at: 1), in: line)!])
                    if key.hasSuffix(".fill") || key.hasPrefix("checkmark") { continue }
                    if line.contains("L.n(\"\(key)\"") {
                        for form in ["_one", "_other"] { XCTAssertNotEqual(L.t(key + form), key + form, "texte absent : \(key + form) (\(file.lastPathComponent))") }
                        continue
                    }
                    XCTAssertNotEqual(L.t(key), key, "texte absent : \(key) (\(file.lastPathComponent))")
                    seen += 1
                }
            }
        }
        XCTAssertGreaterThan(seen, 40)
    }

    func testDurees() {
        XCTAssertEqual([Rules.clock(63), Rules.clock(3723), Rules.clock(-4), Rules.clock(.nan)], ["1:03", "1:02:03", "0:00", "0:00"])
        XCTAssertEqual([Rules.duration(ms: 6_120_000), Rules.duration(ms: 7_200_000), Rules.duration(ms: 2_520_000)], ["1 h 42", "2 h", "42 min"])
    }

    func testReperes() {
        let markers = [Marker(kind: "intro", startMs: 10_000, endMs: 40_000), Marker(kind: "credits", startMs: 80_000, endMs: 100_000)]
        XCTAssertNil(Rules.marker(markers, at: 9))
        XCTAssertEqual(Rules.marker(markers, at: 10)?.kind, "intro")
        XCTAssertNil(Rules.marker(markers, at: 39.5))
        XCTAssertFalse(Rules.over(markers, at: 79, duration: 100))
        XCTAssertTrue(Rules.over(markers, at: 80, duration: 100))
        // Un générique au milieu du fichier n'est pas celui de fin.
        XCTAssertFalse(Rules.over(markers, at: 90, duration: 1000))
    }

    func testEpisodeEtSaisonAProposer() {
        XCTAssertEqual(Rules.upNext([item("a", watched: true), item("b"), item("c", offset: 5)])?.id, "c")
        XCTAssertEqual(Rules.upNext([item("a", watched: true), item("b")])?.id, "b")
        XCTAssertEqual(Rules.upNext([item("a", watched: true)])?.id, "a")
        let seasons = [item("speciaux", index: 0), item("s1", index: 1, watched: true), item("s2", index: 2)]
        XCTAssertEqual(Rules.season(seasons, asked: nil)?.id, "s2")
        XCTAssertEqual(Rules.season(seasons, asked: "s1")?.id, "s1")
        XCTAssertEqual(Rules.season([seasons[0]], asked: nil)?.id, "speciaux")
    }

    func testAppuisRapprochesSAdditionnent() {
        var jumps = Jumps()
        let first = jumps.jump(by: 10, from: 20, end: 90)
        // Le lecteur publie encore 20 : le deuxième appui part de la cible du premier.
        let second = jumps.jump(by: 10, from: 20, end: 90)
        XCTAssertEqual([first.to, second.to], [30, 40])
        jumps.landed(first.turn)
        XCTAssertEqual(jumps.target, 40)
        jumps.landed(second.turn)
        XCTAssertNil(jumps.target)
        XCTAssertEqual(jumps.jump(by: 10, from: 85, end: 90).to, 90)
        XCTAssertEqual(jumps.go(to: -5, end: 90).to, 0)
    }

    @MainActor
    func testEnvoisDansLOrdre() async {
        let sending = InOrder()
        var seen: [String] = []
        sending.run { try? await Task.sleep(for: .milliseconds(80)); seen.append("position") }
        await sending.run { seen.append("arrêt") }.value
        XCTAssertEqual(seen, ["position", "arrêt"])
    }

    func testPlurielsEtEcarts() {
        XCTAssertEqual([0, 1, 2].map { Rules.one($0, in: "fr") }, [true, true, false])
        XCTAssertEqual([0, 1, 2].map { Rules.one($0, in: "en") }, [false, true, false])
        XCTAssertEqual(Rules.delta(150, 100), 50)
        XCTAssertEqual(Rules.delta(50, 100), -50)
        XCTAssertNil(Rules.delta(50, 0))
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let since = Rules.since(now.addingTimeInterval(-86400 * 430), now: now)
        XCTAssertEqual([since.years, since.months], [1, 2])
    }

    // MARK: Musique

    private func tracks(_ count: Int) -> [QueueTrack] {
        (0..<count).map { QueueTrack(ratingKey: "t\($0)", title: "Piste \($0)", artist: nil, album: nil, cover: nil, durationMs: 1000, url: "http://essai/\($0)") }
    }

    func testFileMusicaleEtRepetition() {
        var queue = Playlist(tracks(3), index: 1)
        XCTAssertEqual(queue.current?.ratingKey, "t1")
        XCTAssertEqual(queue.following(ended: true), 2)
        queue.go(to: 2)
        XCTAssertNil(queue.following(ended: true))
        queue.repeating = .all
        XCTAssertEqual(queue.following(ended: true), 0)
        queue.repeating = .one
        XCTAssertEqual(queue.following(ended: true), 2)
        // « Suivant » quitte le titre répété.
        XCTAssertEqual(queue.following(ended: false), 0)
        queue.go(to: 9)
        XCTAssertEqual(queue.index, 2)
        XCTAssertNil(Playlist().following(ended: true))
    }

    func testMelangerGardeLeTitreEnCours() {
        var queue = Playlist(tracks(12), index: 5)
        queue.toggleShuffle()
        XCTAssertTrue(queue.shuffled)
        XCTAssertEqual(queue.current?.ratingKey, "t5")
        XCTAssertEqual(queue.index, 0)
        XCTAssertEqual(Set(queue.tracks.map(\.ratingKey)).count, 12)
        queue.toggleShuffle()
        XCTAssertEqual(queue.tracks, tracks(12))
        XCTAssertEqual(queue.index, 5)
    }

    // MARK: Calendrier

    private var utc: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        calendar.firstWeekday = 2
        return calendar
    }

    func testCalendrierRegroupeUneSaison() throws {
        func episode(_ number: Int, _ date: String, available: Bool = true, finale: String? = nil) -> CalendarItem {
            CalendarItem(kind: "episode", title: "Hautes Terres", date: date, tvdbId: 7, available: available, season: 2, episode: number, finale: finale)
        }
        let day = try Date("2026-11-04T00:00:00Z", strategy: .iso8601)
        let items = [episode(5, "2026-11-04T20:30:00Z", available: false), episode(4, "2026-11-04T20:00:00Z"), episode(6, "2026-11-05T20:00:00Z", finale: "season"),
                     CalendarItem(kind: "movie", title: "Verre Noir", date: "2026-11-04", tmdbId: 9)]
        let entries = Releases.entries(items, on: day, now: day.addingTimeInterval(86400 * 3), calendar: utc)
        XCTAssertEqual(entries.map(\.title), ["Verre Noir", "Hautes Terres"])
        XCTAssertEqual(entries[0].badge, .movie)
        XCTAssertEqual([entries[1].count, entries[1].season], [2, 2])
        XCTAssertNil(entries[1].episode)
        // Un épisode manque encore : la saison n'est pas disponible, et il est déjà sorti.
        XCTAssertFalse(entries[1].available)
        XCTAssertTrue(entries[1].late)
        let next = Releases.entries(items, on: day.addingTimeInterval(86400), now: day, calendar: utc)
        XCTAssertEqual(next.map(\.badge), [.seasonFinale])
        XCTAssertEqual(next[0].episode, 6)
        XCTAssertFalse(next[0].late)
    }

    func testSemaineDuCalendrier() throws {
        let wednesday = try Date("2026-11-04T10:00:00Z", strategy: .iso8601)
        let format = Date.ISO8601FormatStyle().year().month().day()
        let week = Releases.week(0, today: wednesday, calendar: utc)
        XCTAssertEqual(week.count, 7)
        XCTAssertEqual(week.first?.formatted(format), "2026-11-02")
        XCTAssertEqual(Releases.week(-1, today: wednesday, calendar: utc).last?.formatted(format), "2026-11-01")
    }

    func testFicheSeerrLueAPlat() throws {
        let json = #"{"tmdbId":900003,"mediaType":"tv","title":"Hautes Terres","status":4,"genres":[{"id":18,"name":"Drame"}],"seasons":3,"cast":[],"plexRatingKey":"k"}"#
        let detail = try JSONDecoder().decode(SeerrDetail.self, from: Data(json.utf8))
        XCTAssertEqual([detail.media.title, detail.plexRatingKey, detail.genres.first?.name], ["Hautes Terres", "k", "Drame"])
        XCTAssertEqual([2, 3, 4, 5].map { SeerrSeason(seasonNumber: 1, name: "", episodeCount: 1, status: $0).locked }, [true, true, false, true])
    }
}
