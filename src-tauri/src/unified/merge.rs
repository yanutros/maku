//! Mode unifié : reconnaître le même titre d'un serveur à l'autre, réunir ses copies et ranger la liste commune. Rien
//! ici ne parle au réseau.

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, LazyLock};

use crate::book_art::{fold, simplify};
use crate::plex::Item;

/// De quoi reconnaître un titre : des repères sûrs (identifiants externes) et, faute de mieux, son nom.
struct Marks {
    sure: Vec<String>,
    name: Option<String>,
}

/// Un nom ramené à l'essentiel ; le nom lui-même s'il n'est fait que de signes (« ??? »).
fn plain(name: &str) -> String {
    let s = simplify(name);
    if s.is_empty() { name.trim().to_lowercase() } else { s }
}

fn marks(i: &Item) -> Marks {
    let own = || i.link.ids.iter().map(|id| format!("{} {id}", i.kind)).collect::<Vec<_>>();
    let show = plain(i.show_title.as_deref().unwrap_or_default());
    let title = plain(&i.title);
    let number = |n: Option<u32>| n.map(|n| n.to_string());
    match i.kind.as_str() {
        "movie" | "show" => Marks { sure: own(), name: Some(format!("{} {title}|{}", i.kind, i.year.map(|y| y.to_string()).unwrap_or_default())) },
        "season" => Marks {
            sure: number(i.index).map(|n| i.link.show_ids.iter().map(|id| format!("season {id} {n}")).collect()).unwrap_or_default(),
            name: number(i.index).filter(|_| !show.is_empty()).map(|n| format!("season {show}|{n}")),
        },
        "episode" => {
            let place = i.parent_index.zip(i.index).map(|(s, e)| format!("{s}x{e}"));
            let mut sure = own();
            if let Some(p) = &place {
                sure.extend(i.link.show_ids.iter().map(|id| format!("episode {id} {p}")));
            }
            Marks { sure, name: place.filter(|_| !show.is_empty()).map(|p| format!("episode {show}|{p}")) }
        }
        "artist" => Marks { sure: own(), name: Some(format!("artist {title}")) },
        "album" => Marks { sure: own(), name: Some(format!("album {show}|{title}")) },
        "track" => Marks { sure: Vec::new(), name: Some(format!("track {show}|{}|{title}", plain(i.album_title.as_deref().unwrap_or_default()))) },
        "collection" => Marks { sure: Vec::new(), name: Some(format!("collection {title}")) },
        // Les playlists sont personnelles à chaque serveur : deux « Favoris » n'ont pas les mêmes titres.
        _ => Marks { sure: Vec::new(), name: None },
    }
}

/// Deux titres de même nom, mais que leurs serveurs ont identifiés autrement ? Alors ils sont différents (deux films
/// du même nom la même année, la série d'origine et sa nouvelle version).
fn contradict(a: &Item, b: &Item) -> bool {
    let differ = |x: &[String], y: &[String]| {
        x.iter().any(|i| {
            let scheme = i.split("://").next();
            let mut same_kind = y.iter().filter(|j| j.split("://").next() == scheme).peekable();
            same_kind.peek().is_some() && !same_kind.any(|j| j == i)
        })
    };
    match a.kind.as_str() {
        "movie" | "show" => differ(&a.link.ids, &b.link.ids),
        "season" | "episode" => differ(&a.link.show_ids, &b.link.show_ids),
        // Des albums homonymes du même artiste (il y en a) se distinguent par l'année ; un an d'écart peut venir d'une
        // simple différence entre deux bases.
        "album" => a.year.zip(b.year).is_some_and(|(x, y)| x.abs_diff(y) > 1),
        _ => false,
    }
}

/// Une copie d'un titre : le rang de son serveur (0 : le préféré) et sa fiche.
#[derive(Clone)]
pub struct Twin {
    pub rank: usize,
    pub item: Arc<Item>,
}

/// Réunit les copies d'un même titre. `shelf` : la liste d'où vient chaque copie (une bibliothèque d'un serveur) ; deux
/// titres d'une même liste ne sont jamais réunis, le serveur a ses raisons de les séparer (deux montages d'un film).
#[derive(Default)]
pub struct Grouper {
    sure: HashMap<String, Vec<usize>>,
    names: HashMap<String, Vec<usize>>,
    pub groups: Vec<Vec<Twin>>,
    shelves: Vec<HashSet<String>>,
}

impl Grouper {
    /// Range une copie et rend le numéro de son groupe.
    pub fn add(&mut self, shelf: &str, rank: usize, item: Arc<Item>) -> usize {
        let marks = marks(&item);
        let free = |g: &&usize| !self.shelves[**g].contains(shelf);
        let by_id = marks.sure.iter().filter_map(|m| self.sure.get(m)).flatten().find(free).copied();
        let found = by_id.or_else(|| {
            let same_name = self.names.get(marks.name.as_ref()?)?;
            same_name.iter().filter(free).find(|g| !self.groups[**g].iter().any(|c| contradict(&c.item, &item))).copied()
        });
        let g = found.unwrap_or_else(|| {
            self.groups.push(Vec::new());
            self.shelves.push(HashSet::new());
            self.groups.len() - 1
        });
        for (map, mark) in marks.sure.into_iter().map(|m| (true, m)).chain(marks.name.map(|n| (false, n))) {
            let list = if map { &mut self.sure } else { &mut self.names }.entry(mark).or_default();
            if !list.contains(&g) {
                list.push(g);
            }
        }
        self.shelves[g].insert(shelf.to_owned());
        self.groups[g].push(Twin { rank, item });
        g
    }
}

/// État de lecture d'un titre d'après toutes ses copies : vu s'il l'a été quelque part, et la position de la copie lue
/// en dernier. Une série ou une saison n'est dite vue que par une copie au moins aussi complète.
pub fn carry_state(item: &mut Item, copies: &[Twin]) {
    let others = || copies.iter().map(|c| &c.item).filter(|c| c.rating_key != item.rating_key);
    match item.kind.as_str() {
        "movie" | "episode" => {
            let watched = item.watched || others().any(|c| c.watched);
            let last = others().filter(|c| c.last_played.is_some() && c.last_played > item.last_played).max_by_key(|c| c.last_played).cloned();
            if let Some(last) = last {
                item.view_offset_ms = last.view_offset_ms;
                item.last_played = last.last_played;
            }
            item.watched = watched;
        }
        "show" | "season" => {
            let whole = others().filter(|c| c.link.leaves.is_some() && c.link.leaves >= item.link.leaves);
            let fewest = whole.filter_map(|c| c.unwatched_count).min();
            if let (Some(n), Some(mine)) = (fewest, item.unwatched_count) {
                item.unwatched_count = Some(n.min(mine));
                item.watched |= n == 0;
            }
            let last = others().filter_map(|c| c.last_played).max();
            item.last_played = item.last_played.max(last);
        }
        _ => {}
    }
}

/// Réunit des listes déjà rangées par leurs serveurs (« À suivre », « Ajoutés récemment ») du plus récent au plus ancien,
/// sans changer l'ordre de chacune : un titre sans date (le prochain épisode, pas encore lu) prend celle du suivant.
/// Sans aucune date, un titre de chaque liste à tour de rôle.
///
/// Rend le rang du serveur, la date retenue et le titre.
pub fn weave(lists: Vec<(usize, Vec<Item>)>, at: impl Fn(&Item) -> Option<u64>) -> Vec<(usize, u64, Item)> {
    let mut all: Vec<(usize, usize, u64, Item)> = Vec::new();
    for (rank, list) in lists {
        let mut dates = vec![0; list.len()];
        let mut after = 0;
        for (n, item) in list.iter().enumerate().rev() {
            after = after.max(at(item).unwrap_or(0));
            dates[n] = after;
        }
        all.extend(list.into_iter().zip(dates).enumerate().map(|(n, (item, date))| (rank, n, date, item)));
    }
    all.sort_by(|a, b| b.2.cmp(&a.2).then(a.1.cmp(&b.1)).then(a.0.cmp(&b.0)));
    all.into_iter().map(|(rank, _, date, item)| (rank, date, item)).collect()
}

/// Écart de date en dessous duquel deux serveurs en sont au même point (l'un a appris de l'autre que l'épisode est vu).
const SAME_TIME: u64 = 10 * 60 * 1000;

/// Une seule ligne par série (ou par film) dans « À suivre » : la plus récente ; à peu près au même moment, l'épisode le
/// plus avancé, puis le serveur préféré. Rend aussi les doublons cachés derrière chaque titre gardé.
pub fn one_per_series(list: Vec<(usize, u64, Item)>) -> (Vec<Item>, HashMap<String, Vec<String>>) {
    struct Row {
        rank: usize,
        date: u64,
        item: Item,
        hidden: Vec<String>,
    }
    let mut grouper = Grouper::default();
    let mut rows: Vec<Row> = Vec::new();
    for (n, (rank, date, item)) in list.into_iter().enumerate() {
        // Un épisode compte pour sa série.
        let mut title = item.clone();
        if let Some(show) = item.show_title.clone().filter(|_| item.kind == "episode" || item.kind == "season") {
            title.kind = "show".into();
            title.title = show;
            title.year = None;
            title.link.ids = item.link.show_ids.clone();
        }
        let g = grouper.add(&n.to_string(), rank, Arc::new(title));
        let Some(row) = rows.get_mut(g) else {
            rows.push(Row { rank, date, item, hidden: Vec::new() });
            continue;
        };
        let place = |i: &Item| (i.parent_index, i.index);
        let ahead = place(&item).cmp(&place(&row.item)).then(row.rank.cmp(&rank)).is_gt();
        if ahead && row.date.saturating_sub(date) <= SAME_TIME {
            row.hidden.push(std::mem::replace(&mut row.item, item).rating_key);
            row.rank = rank;
        } else {
            row.hidden.push(item.rating_key);
        }
    }
    let hidden = rows.iter().filter(|r| !r.hidden.is_empty()).map(|r| (r.item.rating_key.clone(), r.hidden.clone())).collect();
    (rows.into_iter().map(|r| r.item).collect(), hidden)
}

/// Lettre du bandeau pour une initiale : sans accent, et « # » pour un chiffre, un signe ou un autre alphabet.
pub fn letter(initial: &str) -> String {
    match initial.to_lowercase().chars().next().map(fold) {
        Some(c) if c.is_ascii_lowercase() => c.to_ascii_uppercase().to_string(),
        _ => "#".into(),
    }
}

/// Titre de tri : celui du serveur, sinon le titre sans son article (dans la langue de l'interface, et « the »), sans
/// accents ni ponctuation.
pub fn sort_key(item: &Item) -> String {
    let name = match &item.link.sort_title {
        Some(s) => s.to_lowercase(),
        None => without_article(&item.title.to_lowercase()),
    };
    words(&name)
}

/// Un texte réduit à ses mots : minuscules, sans accents ni ponctuation. Rien que des signes : le texte tel quel.
pub fn words(text: &str) -> String {
    let text = text.to_lowercase();
    let mut key = String::with_capacity(text.len());
    for c in text.chars().map(fold) {
        if c.is_alphanumeric() {
            key.push(c);
        } else if !key.is_empty() && !key.ends_with(' ') {
            key.push(' ');
        }
    }
    let key = key.trim_end();
    if key.is_empty() { text } else { key.to_owned() }
}

fn without_article(title: &str) -> String {
    let articles: &[&str] = match crate::i18n::language() {
        "fr" => &["the ", "le ", "la ", "les ", "l'", "l’", "un ", "une "],
        "de" => &["the ", "der ", "die ", "das ", "ein ", "eine "],
        "es" => &["the ", "el ", "la ", "los ", "las ", "un ", "una "],
        "nl" => &["the ", "de ", "het ", "een "],
        _ => &["the ", "a ", "an "],
    };
    let rest = articles.iter().find_map(|a| title.strip_prefix(a)).map(str::trim).filter(|r| !r.is_empty());
    rest.unwrap_or(title).to_owned()
}

/// Valeur d'un titre pour un ordre de tri (noms de Plex). `None` : inconnue, rangée à la fin.
enum SortValue {
    Number(f64),
    Text(String),
}

fn sort_value(item: &Item, field: &str) -> Option<SortValue> {
    use SortValue::{Number, Text};
    match field {
        "year" => item.year.map(|y| Number(y.into())),
        "originallyAvailableAt" => item.link.released.clone().or_else(|| item.year.map(|y| y.to_string())).map(Text),
        "rating" | "audienceRating" => item.rating.map(|r| Number(r.into())),
        "userRating" => item.user_rating.map(|r| Number(r.into())),
        "contentRating" => item.content_rating.clone().map(Text),
        "duration" => item.duration_ms.map(|d| Number(d as f64)),
        "viewCount" => Some(Number(item.link.view_count.into())),
        "addedAt" => item.link.added_at.map(|t| Number(t as f64)),
        "lastViewedAt" => item.last_played.map(|t| Number(t as f64)),
        _ => None,
    }
}

/// Ordre d'une liste : « champ » ou « champ:desc », comme Plex. À égalité, l'ordre alphabétique.
pub fn order<T: std::ops::Deref<Target = Item>>(items: &[T], sort: Option<&str>) -> Vec<usize> {
    let (field, desc) = match sort.unwrap_or("titleSort").split_once(':') {
        Some((field, way)) => (field, way == "desc"),
        None => (sort.unwrap_or("titleSort"), false),
    };
    let mut rows: Vec<(usize, String, Option<SortValue>)> = items.iter().enumerate().map(|(n, i)| (n, sort_key(i), sort_value(i, field))).collect();
    if field == "random" {
        rows.sort_by_cached_key(|_| uuid::Uuid::new_v4());
        return rows.into_iter().map(|(n, ..)| n).collect();
    }
    let by_title = field == "titleSort";
    // Les chiffres et les signes d'abord, puis les lettres : la place de chaque initiale dans la liste en dépend.
    let title = |a: &str, b: &str| {
        let letter = |s: &str| s.chars().next().is_some_and(char::is_alphabetic);
        letter(a).cmp(&letter(b)).then_with(|| a.cmp(b))
    };
    rows.sort_by(|a, b| {
        let way = |o: Ordering, flip: bool| if flip { o.reverse() } else { o };
        let first = match (&a.2, &b.2) {
            (Some(SortValue::Number(x)), Some(SortValue::Number(y))) => way(x.total_cmp(y), desc),
            (Some(SortValue::Text(x)), Some(SortValue::Text(y))) => way(x.cmp(y), desc),
            (Some(_), None) => Ordering::Less,
            (None, Some(_)) => Ordering::Greater,
            _ => Ordering::Equal,
        };
        first.then_with(|| way(title(&a.1, &b.1), desc && by_title))
    });
    rows.into_iter().map(|(n, ..)| n).collect()
}

/// Nom d'un genre commun à toutes les langues (« Comédie », « Comedy » et « Komödie » sont le même), d'après les
/// traductions de l'interface.
pub fn genre_id(title: &str) -> String {
    static KNOWN: LazyLock<HashMap<String, String>> = LazyLock::new(|| {
        let files = [
            include_str!("../../../src/locales/en.json"),
            include_str!("../../../src/locales/fr.json"),
            include_str!("../../../src/locales/de.json"),
            include_str!("../../../src/locales/es.json"),
            include_str!("../../../src/locales/nl.json"),
        ];
        let mut known = HashMap::new();
        for text in files {
            let v: serde_json::Value = serde_json::from_str(text).unwrap_or_default();
            for (key, name) in v["genres"].as_object().into_iter().flatten() {
                if let Some(name) = name.as_str() {
                    // Deux clés pour un même nom (« scienceFiction » et « scienceFictionAlt ») : la première vaut.
                    let key = key.strip_suffix("Alt").unwrap_or(key).to_lowercase();
                    known.entry(simplify(name)).or_insert(key);
                }
            }
        }
        known
    });
    let name = simplify(title);
    KNOWN.get(&name).cloned().unwrap_or(name)
}

/// Filtres faits par Maku sur la liste commune. `None` : filtre inconnu, qui ne retire rien.
pub fn passes(item: &Item, copies: &[Twin], name: &str, value: &str) -> bool {
    match name {
        "unwatched" => !item.watched,
        "inProgress" => match item.kind.as_str() {
            "show" => item.unwatched_count.zip(item.link.leaves).is_some_and(|(left, all)| left > 0 && left < all),
            _ => item.view_offset_ms.is_some_and(|o| o > 0),
        },
        "year" => item.year.is_some_and(|y| y.to_string() == value),
        "decade" => item.year.is_some_and(|y| (y / 10 * 10).to_string() == value),
        "contentRating" => item.content_rating.as_deref() == Some(value),
        "resolution" => copies.iter().any(|c| c.item.resolution.as_deref().is_some_and(|r| r.eq_ignore_ascii_case(value))),
        "server" => copies.iter().any(|c| c.item.origin.as_ref().is_some_and(|o| o.id == value)),
        _ => true,
    }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;
    use crate::plex::{Link, Origin};

    /// Un titre inventé, d'un serveur inventé (`tag`).
    pub fn item(tag: &str, key: &str, kind: &str, title: &str, year: Option<i32>, ids: &[&str]) -> Item {
        Item {
            rating_key: format!("{tag}~{key}"),
            kind: kind.into(),
            title: title.into(),
            subtitle: None,
            year,
            summary: None,
            poster: None,
            logo: None,
            logo_guid: None,
            thumb: None,
            backdrop: None,
            index: None,
            parent_index: None,
            show_title: None,
            show_key: None,
            season_key: None,
            album_title: None,
            album_key: None,
            duration_ms: None,
            view_offset_ms: None,
            watched: false,
            unwatched_count: None,
            content_rating: None,
            rating: None,
            user_rating: None,
            genres: vec![],
            resolution: None,
            playable: kind == "movie",
            smart: false,
            last_played: None,
            playlist_item_id: None,
            release: None,
            origin: Some(Origin { id: tag.into(), name: tag.into(), kind: "plex", manage: false }),
            link: Link { ids: ids.iter().map(|s| s.to_string()).collect(), ..Default::default() },
        }
    }

    fn groups(list: Vec<(&str, usize, Item)>) -> Vec<Vec<String>> {
        let mut g = Grouper::default();
        for (shelf, rank, i) in list {
            g.add(shelf, rank, Arc::new(i));
        }
        g.groups.iter().map(|c| c.iter().map(|c| c.item.rating_key.clone()).collect()).collect()
    }

    #[test]
    fn le_meme_film_sur_plusieurs_serveurs_n_apparait_qu_une_fois() {
        let out = groups(vec![
            ("a1", 0, item("a", "1", "movie", "Le Phare des Brumes", Some(2023), &["imdb://tt1", "plex://movie/x"])),
            // Autre langue, même identifiant.
            ("b1", 1, item("b", "7", "movie", "The Lighthouse in the Mist", Some(2023), &["tmdb://9", "imdb://tt1"])),
            // Pas identifié par son serveur : même nom (accents et ponctuation à part) et même année.
            ("c1", 2, item("c", "3", "movie", "Le phare des brumes !", Some(2023), &[])),
            // Retrouvé par un identifiant qu'avait seulement la deuxième copie.
            ("d1", 3, item("d", "4", "movie", "Phare", None, &["tmdb://9"])),
            ("c1", 2, item("c", "5", "movie", "Cendres d'Été", Some(2024), &[])),
        ]);
        assert_eq!(out, [vec!["a~1", "b~7", "c~3", "d~4"], vec!["c~5"]]);
    }

    #[test]
    fn deux_films_du_meme_nom_restent_separes() {
        // Même nom, autre année ; puis même nom et même année, mais identifiés autrement.
        let out = groups(vec![
            ("a1", 0, item("a", "1", "movie", "Brume", Some(1998), &["imdb://tt1"])),
            ("b1", 1, item("b", "1", "movie", "Brume", Some(2018), &["imdb://tt2"])),
            ("c1", 2, item("c", "1", "movie", "Brume", Some(2018), &["imdb://tt3"])),
            // Un film et une série du même nom non plus.
            ("a2", 0, item("a", "9", "show", "Brume", Some(2018), &["imdb://tt2"])),
        ]);
        assert_eq!(out.len(), 4, "{out:?}");
    }

    #[test]
    fn deux_montages_d_une_meme_bibliotheque_restent_separes() {
        let film = |tag: &str, key: &str| item(tag, key, "movie", "Sable Rouge", Some(2026), &["imdb://tt8"]);
        let out = groups(vec![("a1", 0, film("a", "1")), ("a1", 0, film("a", "2")), ("a4k", 0, film("a", "3")), ("b1", 1, film("b", "1"))]);
        // Une autre bibliothèque du même serveur (« Films 4K ») rejoint la première.
        assert_eq!(out, [vec!["a~1", "a~3", "b~1"], vec!["a~2"]]);
    }

    fn episode(tag: &str, key: &str, show: &str, show_ids: &[&str], s: u32, e: u32) -> Item {
        let mut i = item(tag, key, "episode", "Aurore", None, &[]);
        i.show_title = Some(show.into());
        i.link.show_ids = show_ids.iter().map(|s| s.to_string()).collect();
        (i.parent_index, i.index) = (Some(s), Some(e));
        i
    }

    #[test]
    fn episodes_reconnus_par_leur_serie_et_leur_numero() {
        let out = groups(vec![
            ("a", 0, episode("a", "1", "Station Polaris", &["plex://show/p"], 2, 3)),
            ("b", 1, episode("b", "1", "Station Polaris", &[], 2, 3)),
            ("c", 2, episode("c", "1", "Polaris Station", &["plex://show/p"], 2, 3)),
            ("b", 1, episode("b", "2", "Station Polaris", &[], 2, 4)),
            // Série du même nom, mais une autre.
            ("d", 3, episode("d", "1", "Station Polaris", &["plex://show/autre"], 2, 3)),
        ]);
        assert_eq!(out, [vec!["a~1", "b~1", "c~1"], vec!["b~2"], vec!["d~1"]]);
    }

    #[test]
    fn albums_du_meme_nom_distingues_par_l_annee() {
        let album = |tag: &str, year| Item { show_title: Some("Les Lueurs".into()), ..item(tag, "1", "album", "Les Lueurs", year, &[]) };
        let out = groups(vec![("a", 0, album("a", Some(1994))), ("b", 1, album("b", Some(1995))), ("c", 2, album("c", Some(2001)))]);
        assert_eq!(out, [vec!["a~1", "b~1"], vec!["c~1"]]);
    }

    fn copies(items: Vec<Item>) -> Vec<Twin> {
        items.into_iter().enumerate().map(|(rank, i)| Twin { rank, item: Arc::new(i) }).collect()
    }

    #[test]
    fn la_lecture_reprend_ou_elle_s_est_arretee_sur_l_autre_serveur() {
        let film = |tag: &str, offset, at, watched| Item { view_offset_ms: offset, last_played: at, watched, ..item(tag, "1", "movie", "Horizon 9", Some(2024), &[]) };
        let state = |mut mine: Item, others: Vec<Item>| {
            carry_state(&mut mine, &copies(others));
            (mine.view_offset_ms, mine.watched)
        };
        assert_eq!(state(film("a", Some(5), Some(10), false), vec![film("b", Some(90), Some(20), false)]), (Some(90), false));
        // La copie de ce serveur est la dernière lue : sa position reste.
        assert_eq!(state(film("a", Some(5), Some(30), false), vec![film("b", Some(90), Some(20), false)]), (Some(5), false));
        // Finie ailleurs depuis : plus rien à reprendre, et vue ici aussi.
        assert_eq!(state(film("a", Some(5), Some(10), false), vec![film("b", None, Some(20), true)]), (None, true));
    }

    #[test]
    fn une_serie_n_est_vue_que_par_une_copie_aussi_complete() {
        let show = |tag: &str, left, all| {
            let mut i = Item { unwatched_count: Some(left), watched: left == 0, ..item(tag, "1", "show", "Code Azur", Some(2025), &[]) };
            i.link.leaves = Some(all);
            i
        };
        // L'ami n'a que la première saison, vue en entier.
        let mut mine = show("a", 12, 20);
        carry_state(&mut mine, &copies(vec![show("b", 0, 8)]));
        assert_eq!((mine.unwatched_count, mine.watched), (Some(12), false));
        // Il a tout, et tout est vu chez lui.
        carry_state(&mut mine, &copies(vec![show("b", 0, 20)]));
        assert_eq!((mine.unwatched_count, mine.watched), (Some(0), true));
    }

    #[test]
    fn listes_reunies_sans_changer_l_ordre_de_chacune() {
        let deck = |tag: &str, key: &str, at| Item { last_played: at, ..item(tag, key, "episode", key, None, &[]) };
        // Le premier de la liste a : l'épisode suivant, pas encore lu ; il suit la date de celui d'après.
        let out = weave(vec![(0, vec![deck("a", "1", None), deck("a", "2", Some(50)), deck("a", "3", Some(10))]), (2, vec![deck("b", "1", Some(60)), deck("b", "2", Some(20))])], |i| i.last_played);
        let keys: Vec<_> = out.iter().map(|(rank, date, i)| (*rank, *date, i.rating_key.as_str())).collect();
        assert_eq!(keys, [(2, 60, "b~1"), (0, 50, "a~1"), (0, 50, "a~2"), (2, 20, "b~2"), (0, 10, "a~3")]);
        // Sans dates : à tour de rôle.
        let out = weave(vec![(0, vec![deck("a", "1", None), deck("a", "2", None)]), (1, vec![deck("b", "1", None)])], |i| i.last_played);
        assert_eq!(out.iter().map(|(_, _, i)| i.rating_key.as_str()).collect::<Vec<_>>(), ["a~1", "b~1", "a~2"]);
    }

    #[test]
    fn une_seule_ligne_par_serie_dans_a_suivre() {
        let deck = |tag: &str, show: &str, e| episode(tag, &format!("{show}{e}"), show, &[], 1, e);
        let keys = |list: Vec<(usize, u64, Item)>| one_per_series(list).0.into_iter().map(|i| i.rating_key).collect::<Vec<_>>();
        const MIN: u64 = 60_000;
        // Regardée chez l'ami hier, sur le sien il y a un an : celle d'hier.
        assert_eq!(keys(vec![(1, 900 * MIN, deck("b", "Brume", 7)), (0, 800 * MIN, deck("a", "Code", 1)), (0, 5 * MIN, deck("a", "Brume", 2))]), ["b~Brume7", "a~Code1"]);
        // À la même heure (« vu » envoyé partout) : le serveur préféré, sauf si l'autre a un épisode plus loin.
        assert_eq!(keys(vec![(1, 900 * MIN, deck("b", "Brume", 7)), (0, 899 * MIN, deck("a", "Brume", 7))]), ["a~Brume7"]);
        assert_eq!(keys(vec![(0, 900 * MIN, deck("a", "Brume", 6)), (1, 899 * MIN, deck("b", "Brume", 7))]), ["b~Brume7"]);
        assert_eq!(keys(vec![(1, 900 * MIN, deck("b", "Brume", 7)), (0, 899 * MIN, deck("a", "Brume", 6))]), ["b~Brume7"]);
        // Les doublons cachés sont retenus : retirer le titre de la rangée les retire aussi.
        let (_, hidden) = one_per_series(vec![(1, 900 * MIN, deck("b", "Brume", 7)), (0, 899 * MIN, deck("a", "Brume", 7))]);
        assert_eq!(hidden["a~Brume7"], ["b~Brume7"]);
    }

    fn sorted(items: &[Item], sort: Option<&str>) -> Vec<String> {
        order(&items.iter().collect::<Vec<_>>(), sort).into_iter().map(|n| items[n].title.clone()).collect()
    }

    #[test]
    fn ordre_alphabetique_commun() {
        let mut rose = item("a", "1", "movie", "Sans importance", None, &[]);
        rose.link.sort_title = Some("Rose, La".into());
        let items = [
            item("a", "2", "movie", "The Zone", None, &[]),
            item("a", "3", "movie", "Écume", None, &[]),
            item("b", "4", "movie", "« Dune »", None, &[]),
            item("b", "5", "movie", "Épave", None, &[]),
            item("b", "6", "movie", "9 Mondes", None, &[]),
            rose,
        ];
        assert_eq!(sorted(&items, None), ["9 Mondes", "« Dune »", "Écume", "Épave", "Sans importance", "The Zone"]);
        assert_eq!(sorted(&items, Some("titleSort:desc"))[0], "The Zone");
    }

    #[test]
    fn autres_ordres_sans_valeur_a_la_fin() {
        let with = |title: &str, year, added| {
            let mut i = item("a", title, "movie", title, year, &[]);
            i.link.added_at = added;
            i
        };
        let items = [with("B", Some(2001), Some(5)), with("A", None, None), with("C", Some(2010), Some(9)), with("D", Some(2001), None)];
        assert_eq!(sorted(&items, Some("year")), ["B", "D", "C", "A"]);
        // À année égale, l'ordre alphabétique, même du plus récent au plus ancien.
        assert_eq!(sorted(&items, Some("year:desc")), ["C", "B", "D", "A"]);
        assert_eq!(sorted(&items, Some("addedAt:desc")), ["C", "B", "A", "D"]);
        let mut random = sorted(&items, Some("random"));
        random.sort();
        assert_eq!(random, ["A", "B", "C", "D"]);
    }

    #[test]
    fn un_genre_est_le_meme_dans_toutes_les_langues() {
        assert_eq!(genre_id("Comédie"), genre_id("Comedy"));
        assert_eq!(genre_id("Science Fiction"), genre_id("Science-Fiction"));
        assert_ne!(genre_id("Comédie"), genre_id("Drame"));
        // Inconnu de l'interface : son propre nom.
        assert_eq!(genre_id("Cape et épée"), "capeetepee");
    }

    #[test]
    fn filtres_de_la_liste_commune() {
        let mut film = Item { year: Some(1994), resolution: Some("1080".into()), view_offset_ms: Some(9), ..item("a", "1", "movie", "Brume", None, &[]) };
        let other = Item { resolution: Some("4k".into()), ..item("b", "1", "movie", "Brume", None, &[]) };
        let all = copies(vec![film.clone(), other]);
        let ok = |i: &Item, name: &str, value: &str| passes(i, &all, name, value);
        assert!(ok(&film, "unwatched", "1") && ok(&film, "inProgress", "1"));
        assert!(ok(&film, "year", "1994") && !ok(&film, "year", "1995"));
        assert!(ok(&film, "decade", "1990") && !ok(&film, "decade", "2000"));
        // Disponible en 4K sur l'autre serveur ; présent sur les deux, pas sur un troisième.
        assert!(ok(&film, "resolution", "4K") && !ok(&film, "resolution", "sd"));
        assert!(ok(&film, "server", "a") && ok(&film, "server", "b") && !ok(&film, "server", "c"));
        film.watched = true;
        film.view_offset_ms = None;
        assert!(!ok(&film, "unwatched", "1") && !ok(&film, "inProgress", "1"));
        // Série commencée : des épisodes vus, et d'autres pas.
        let show = |left, all| {
            let mut i = Item { unwatched_count: Some(left), ..item("a", "2", "show", "Brume", None, &[]) };
            i.link.leaves = Some(all);
            i
        };
        assert!(ok(&show(3, 8), "inProgress", "1") && !ok(&show(8, 8), "inProgress", "1") && !ok(&show(0, 8), "inProgress", "1"));
    }
}
