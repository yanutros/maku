// Mode démo : Maku tourne dans un navigateur, sans serveur Plex, avec une bibliothèque fictive.
// Sert à produire les captures d'écran du README. Ouvrir http://localhost:1420/?demo=accueil
// (vues : accueil, films, categories, fiche, seerr, decouvrir, grille, stats, musique, lecteur).
import { browse } from "./browse";
import { unifiedDemo } from "./demoUnified";
import { emit } from "@tauri-apps/api/event";
import { mockConvertFileSrc, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import type {
  Genre,
  Hub,
  Item,
  ItemDetail,
  QueueTrack,
  SeerrDetail, SeerrDownload, SeerrIssue, NewIssue,
  SeerrMedia,
  SeerrRequest,
  Section,
  TracearrDashboard,
} from "./api";
import { avatar, cover, logo, poster, scene } from "./demo-art";

const MIN = 60_000;

let next = 1000;
let maximized = false;
function item(p: Partial<Item> & Pick<Item, "kind" | "title">): Item {
  return {
    ratingKey: String(next++),
    subtitle: null,
    year: 2025,
    summary: null,
    poster: null,
    logo: null,
    logoGuid: null,
    thumb: null,
    backdrop: null,
    index: null,
    parentIndex: null,
    showTitle: null,
    showKey: null,
    seasonKey: null,
    albumTitle: null,
    albumKey: null,
    durationMs: null,
    viewOffsetMs: null,
    watched: false,
    unwatchedCount: null,
    contentRating: null,
    rating: null,
    genres: [],
    resolution: "1080",
    playable: false,
    ...p,
  };
}

// ---------- Films ----------

const MOVIE_DATA: [string, number, string[], number, string, string][] = [
  ["Les Échos du Nord", 2025, ["Drame", "Aventure"], 8.1, "Au-delà du cercle polaire", "Une cartographe part sur les traces de son père disparu dans les fjords, où chaque écho semble répondre à une question qu'elle n'a pas encore posée."],
  ["Minuit à Lisbonne", 2024, ["Romance", "Comédie"], 7.4, "Une nuit, deux inconnus", "Coincés dans Lisbonne après le dernier tramway, deux voyageurs que tout oppose ont jusqu'à l'aube pour retrouver une lettre égarée."],
  ["La Dernière Orbite", 2026, ["Science-fiction"], 8.6, "Le retour est un aller simple", "Seule à bord d'une station en perdition, une ingénieure doit choisir entre sauver l'équipage endormi et rentrer sur une Terre qui l'a oubliée."],
  ["Le Phare des Brumes", 2023, ["Thriller", "Mystère"], 7.8, "La lumière ment", "Sur une île coupée du monde par la tempête, le gardien d'un phare découvre que les signaux qu'il reçoit viennent d'un navire disparu depuis trente ans."],
  ["Cendres d'Été", 2024, ["Drame"], 7.1, "Le dernier été", "Trois amis d'enfance se retrouvent dans le village de leur jeunesse, le temps d'un été brûlant qui va tout remettre en question."],
  ["Opération Cobalt", 2025, ["Action", "Thriller"], 7.6, "Zéro marge d'erreur", "Une équipe d'élite dispose de quatre heures pour neutraliser un satellite détourné avant qu'il ne plonge l'Europe dans le noir."],
  ["Le Jardin Suspendu", 2022, ["Animation", "Famille"], 8.3, "Il pousse dans les nuages", "Une jeune botaniste découvre un jardin flottant au-dessus de sa ville et l'étrange peuple qui en prend soin."],
  ["Néon Tokyo", 2026, ["Science-fiction", "Action"], 7.9, "La ville ne dort jamais", "Dans un Tokyo saturé de lumière, un livreur de nuit se retrouve en possession d'une mémoire qui ne lui appartient pas."],
  ["Les Marées Hautes", 2023, ["Drame", "Famille"], 7.3, "Ce que la mer rapporte", "Chaque grande marée ramène sur la plage un objet du passé d'une famille de pêcheurs bretons."],
  ["Le Bal des Lucioles", 2025, ["Fantastique", "Romance"], 8.0, "Une nuit par siècle", "Une fois tous les cent ans, la forêt s'illumine et ouvre un passage que seuls les cœurs sincères peuvent franchir."],
  ["Horizon 9", 2024, ["Science-fiction", "Aventure"], 7.7, "Neuf mondes, un seul retour", "Les survivants d'une expédition interstellaire doivent traverser neuf planètes pour retrouver le signal de la Terre."],
  ["Sable Rouge", 2026, ["Western", "Action"], 7.5, "La justice a soif", "Dans un désert sans loi, une shérif solitaire escorte un témoin que tout le monde veut faire taire."],
];

const movies: Item[] = MOVIE_DATA.map(([title, year, genres, rating, tagline, summary], i) =>
  item({
    kind: "movie",
    title,
    year,
    genres,
    rating,
    summary,
    contentRating: i % 3 === 0 ? "Tous publics" : "-12",
    poster: poster(title, tagline),
    backdrop: scene(title),
    thumb: scene(title, 480, 270),
    durationMs: (95 + ((i * 17) % 50)) * MIN,
    playable: true,
    watched: i % 5 === 4,
  }),
);
movies[2].viewOffsetMs = 41 * MIN;
movies[7].viewOffsetMs = 72 * MIN;

// Collections de la bibliothèque de films : une intelligente (remplie par Plex), une ordinaire.
const collections: Item[] = [
  item({ kind: "collection", title: "Science-fiction", subtitle: "4 éléments", poster: movies[1].poster, backdrop: movies[1].backdrop, smart: true }),
  item({ kind: "collection", title: "Soirées d'été", subtitle: "3 éléments", poster: movies[4].poster, backdrop: movies[4].backdrop }),
];

// ---------- Séries ----------

const SHOW_DATA: [string, number, string[], number, string, string][] = [
  ["Station Polaris", 2025, ["Science-fiction", "Drame"], 8.7, "Saison 2", "Sur une base de recherche en Antarctique, une équipe isolée capte un signal venu des glaces."],
  ["Les Gardiens du Rail", 2024, ["Policier", "Drame"], 8.2, "Saison 3", "La brigade ferroviaire enquête sur les crimes qui se jouent à bord des trains de nuit européens."],
  ["Atelier 21", 2026, ["Comédie"], 7.6, "Nouvelle série", "Le quotidien déjanté d'un atelier de design au bord de la faillite."],
  ["Brume", 2023, ["Thriller", "Mystère"], 8.4, "Mini-série", "Un village de montagne disparaît chaque matin dans la brume. Un matin, un habitant ne revient pas."],
  ["Code Azur", 2025, ["Action", "Thriller"], 7.9, "Saison 1", "Une hackeuse repentie infiltre le plus grand casino de la Côte d'Azur."],
  ["Les Héritiers", 2024, ["Drame"], 8.0, "Saison 2", "Une famille d'industriels se déchire autour d'un empire bâti sur un secret."],
  ["Mondes Parallèles", 2026, ["SF & Fantastique"], 8.5, "Saison 1", "Un physicien découvre qu'il peut glisser vers d'autres versions de sa propre vie."],
  ["Les Cuisines de Lyon", 2023, ["Documentaire"], 7.8, "Saison 4", "Dans les coulisses des bouchons lyonnais et de leurs chefs."],
];

const shows: Item[] = SHOW_DATA.map(([title, year, genres, rating, tagline, summary], i) =>
  item({
    kind: "show",
    title,
    year,
    genres,
    rating,
    summary,
    poster: poster(title, tagline),
    backdrop: scene(title),
    unwatchedCount: [6, 0, 10, 3, 8, 0, 10, 12][i] || null,
    watched: i === 1 || i === 5,
  }),
);

const EPISODE_TITLES = ["Le Signal", "Sous la glace", "Point de non-retour", "Aurore", "Le Dernier Convoi", "Interférences", "Nuit blanche", "Le Message", "Dérive", "Équinoxe"];

function episodes(show: Item, season: number): Item[] {
  return EPISODE_TITLES.map((title, i) =>
    item({
      kind: "episode",
      title,
      index: i + 1,
      parentIndex: season,
      showTitle: show.title,
      showKey: show.ratingKey,
      subtitle: `${show.title} · S${season}E${i + 1}`,
      poster: show.poster,
      thumb: scene(`${show.title} ${season} ${i}`, 480, 270),
      backdrop: show.backdrop,
      summary: show.summary,
      durationMs: 52 * MIN,
      playable: true,
      watched: i < 3,
      viewOffsetMs: i === 3 ? 21 * MIN : null,
    }),
  );
}

// Saisons et épisodes stables (mêmes identifiants à chaque appel) : une série s'ouvre sur ses saisons, une saison
// sur ses épisodes, et chaque épisode connaît sa saison (bouton « Saison N », tests de l'interface).
const showSeasons = new Map(
  shows.map((s) => [
    s.ratingKey,
    [1, 2].map((n) =>
      item({ kind: "season", title: `Saison ${n}`, index: n, showTitle: s.title, showKey: s.ratingKey, poster: poster(s.title, `Saison ${n}`), backdrop: s.backdrop, summary: s.summary, unwatchedCount: n === 2 ? 7 : null, watched: n === 1 }),
    ),
  ]),
);
const seasonEpisodes = new Map(
  [...showSeasons.values()].flat().map((season) => [
    season.ratingKey,
    episodes(shows.find((s) => s.ratingKey === season.showKey)!, season.index!).map((e) => ({ ...e, seasonKey: season.ratingKey })),
  ]),
);
const showEpisodes = new Map(shows.map((s) => [s.ratingKey, seasonEpisodes.get(showSeasons.get(s.ratingKey)![1].ratingKey)!]));
const onDeck: Item[] = shows.slice(0, 5).map((s, i) => {
  const ep = showEpisodes.get(s.ratingKey)![3 + (i % 4)];
  return { ...ep, viewOffsetMs: (10 + i * 7) * MIN };
});

// ---------- Musique ----------

const ARTISTS = ["Les Nuits Pastel", "Orbital Café", "Mira Solène", "Kintsugi Club", "Aube Électrique", "Les Voyageurs du Soir"];
const ALBUMS: [string, number][] = [
  ["Lumières de Juin", 0], ["Horizon Bleu", 1], ["Petites Heures", 2], ["Kaléidoscope", 3], ["Rivage", 4], ["Nocturnes", 5], ["Satellites", 1], ["Sous les Pins", 2],
];
const TRACK_NAMES = ["Ouverture", "Rivages", "Sur la route", "Lueur", "Minuit pile", "Comète", "Les Quais", "Retour"];

const artists: Item[] = ARTISTS.map((name) =>
  item({ kind: "artist", title: name, poster: avatar(name), backdrop: scene(name), genres: ["Électro", "Pop"], summary: `${name} est un groupe fictif imaginé pour la démo de Maku.` }),
);
const albums: Item[] = ALBUMS.map(([title, a], i) =>
  item({
    kind: "album",
    title,
    year: 2018 + i,
    subtitle: ARTISTS[a],
    showTitle: ARTISTS[a],
    showKey: artists[a].ratingKey,
    poster: cover(title, ARTISTS[a]),
    genres: [["Électro", "Jazz", "Folk", "Ambient"][i % 4], ...(i % 3 ? [] : ["Pop"])],
  }),
);
/** Les titres donnés à l'interface, retrouvés par leur numéro : le menu du titre en cours demande le sien. */
const givenTracks = new Map<string, Item>();
function tracksOf(album: Item): Item[] {
  const list = TRACK_NAMES.map((name, i) =>
    item({
      kind: "track",
      title: name,
      index: i + 1,
      subtitle: album.subtitle,
      showTitle: album.subtitle,
      showKey: album.showKey,
      albumTitle: album.title,
      albumKey: album.ratingKey,
      poster: album.poster,
      durationMs: (170 + ((i * 37) % 90)) * 1000,
      playable: true,
    }),
  );
  for (const track of list) givenTracks.set(track.ratingKey, track);
  return list;
}
/** Le reste de la discographie, seulement sur la page des artistes ; le deuxième n'a que des singles. */
const releases: Item[] = ([
  ["Feux de Paille", 0, 2026, "single"], ["Marée Haute", 0, 2024, "single"], ["Vents Contraires", 0, 2021, "single"], ["En public au Phare", 0, 2023, "live"], ["Dix ans déjà", 0, 2025, "compilation"],
  ["Coton", 5, 2025, "single"], ["Lanternes", 5, 2026, "single"],
] as [string, number, number, Item["release"]][]).map(([title, a, year, release], i) => ({ ...albums[a], ratingKey: `sortie-${i}`, title, year, release, poster: cover(title, ARTISTS[a]) }));
const playlists: Item[] = ["Chill du dimanche", "Route des vacances", "Concentration", "Soirée entre amis"].map((title) =>
  item({ kind: "playlist", title, subtitle: "24 titres", poster: cover(title, "Playlist") }),
);

// ---------- Bibliothèques ----------

const SECTIONS: (Section & { items: Item[] })[] = [
  { key: "1", title: "Films", kind: "movie", items: movies },
  { key: "2", title: "Séries TV", kind: "show", items: shows },
  { key: "3", title: "Musique", kind: "artist", items: artists },
];

function hubs(key: string): Hub[] {
  if (key === "1") {
    return [
      { title: "Continuer à regarder", identifier: "movie.inprogress.1", items: movies.filter((m) => m.viewOffsetMs) },
      { title: "Films sortis récemment", identifier: "movie.recentlyreleased.1", items: [...movies].sort((a, b) => (b.year ?? 0) - (a.year ?? 0)) },
      { title: "Récemment ajoutés dans Films", identifier: "movie.recentlyadded.1", items: [...movies].reverse() },
      { title: "Meilleurs films non vus", identifier: "movie.topunwatched.1", items: [...movies].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)) },
    ];
  }
  if (key === "2") {
    return [
      { title: "Continuer à regarder", identifier: "tv.inprogress.2", items: onDeck },
      { title: "Récemment ajoutés dans Séries TV", identifier: "tv.recentlyadded.2", items: [...shows].reverse() },
      { title: "Démarrer le visionnage", identifier: "tv.startwatching.2", items: shows.filter((s) => s.unwatchedCount) },
    ];
  }
  return [
    { title: "Musique écoutée récemment", identifier: "music.recent.played.3", items: artists },
    { title: "Récemment ajoutés dans Musique", identifier: "music.recent.added.3", items: albums },
    { title: "Playlists", identifier: "plexr.playlists", items: playlists },
  ];
}

function genres(key: string, kind?: number | null): Genre[] {
  const pool = kind === 9 ? albums : key === "2" ? shows : movies;
  const names = [...new Set(pool.flatMap((m) => m.genres))];
  // Musique : les styles les plus fournis d'abord, puis par nom, comme le fait Maku.
  const size = (title: string) => pool.filter((m) => m.genres.includes(title)).length;
  if (kind === 9) names.sort((x, y) => size(y) - size(x) || x.localeCompare(y));
  return names.map((title) => {
    const list = pool.filter((m) => m.genres.includes(title));
    const filler = pool.filter((m) => !list.includes(m));
    const shown = [...list, ...filler].slice(0, 3);
    return {
      id: title,
      title,
      // Musique : le vrai nombre d'albums de la liste (chacun y est deux fois, voir `sectionList`).
      count: kind === 9 ? list.length * 2 : list.length * 23 + 7,
      posters: shown.map((m) => m.poster!),
      backdrop: shown[0].backdrop,
    };
  });
}

/** Logo de démo (texte sur fond transparent), et celui qu'on a choisi dans « Modifier ». */
const demoLogo = (color: string, text = "LOGO CHOISI") =>
  `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='600' height='120'><text x='10' y='95' font-size='90' font-weight='800' textLength='580' fill='${color}'>${text}</text></svg>`)}`;
let chosenLogo: string | null = null;

function findItem(key: string): Item | undefined {
  return [...movies, ...shows, ...collections, ...artists, ...albums, ...releases, ...playlists, ...[...showSeasons.values()].flat(), ...[...seasonEpisodes.values()].flat()].find(
    (i) => i.ratingKey === key,
  );
}

const CAST = ["Camille Roussel", "Hugo Marchand", "Inès Benali", "Théo Lambert", "Léa Fontaine", "Malik Diallo", "Sarah Meunier", "Jules Garnier"];
const ROLES = ["Elsa", "Capitaine Moreau", "Nora", "Le gardien", "Iris", "Samuel", "Docteure Vidal", "Antoine"];

/** Sous-titres ajoutés pendant la démo (« Rechercher des sous-titres »). */
const addedSubtitles: { id: number; label: string; selected: boolean }[] = [];

/** Résultats fictifs du fournisseur de sous-titres : des noms de fichiers inventés, dans la langue demandée. */
function demoSubtitleResults(language: string) {
  const names = ["La.Derniere.Orbite.2026.1080p.WEB-DL", "La Dernière Orbite (2026)", "La.Derniere.Orbite.2026.720p.BluRay"];
  return names.map((name, i) => ({ id: `/demo/sous-titres/${language}/${i}`, name: `${name}.${language}`, language, format: "srt", provider: "OpenSubtitles", downloads: [2496, 392, 0][i] }));
}

// `&longue` : une fiche fournie (trente acteurs, trente titres similaires), pour les rangées dont seul le début est
// construit à l'arrivée ; et une bibliothèque de films plus longue (64 cases, la liste étant montrée deux fois : trois blocs, le dernier
// incomplet), pour la grille par blocs du téléviseur.
const LONG = new URLSearchParams(location.search).has("longue");
const LONG_MOVIES = [0, 1, 2].flatMap((n) => movies.map((m) => (n ? { ...m, ratingKey: `${m.ratingKey}-${n}`, title: `${m.title} ${n + 1}` } : m))).slice(0, 32);
const LONG_CAST = Array.from({ length: 30 }, (_, i) => `${CAST[i % CAST.length]} ${Math.floor(i / CAST.length) + 1}`);

function detail(key: string): ItemDetail {
  const base = findItem(key) ?? givenTracks.get(key) ?? movies[0];
  return {
    ...base,
    tagline: base.kind === "movie" ? MOVIE_DATA.find((m) => m[0] === base.title)?.[4] ?? null : null,
    originalTitle: null,
    backdropHd: base.backdrop,
    // Même image, marquée d'un fragment : les tests voient laquelle des deux tailles la fiche a choisie.
    backdrop1080: base.backdrop ? base.backdrop + "#1080" : null,
    studio: "Studio Fictif",
    releaseDate: `${base.year}-03-14`,
    directors: base.kind === "movie" || base.kind === "episode" ? ["Claire Vasseur"] : [],
    writers: base.kind === "movie" || base.kind === "episode" ? ["Antoine Rey", "Claire Vasseur"] : [],
    cast: base.kind === "movie" || base.kind === "show" ? (LONG ? LONG_CAST : CAST).map((name, i) => ({ id: String(i + 1), name, role: ROLES[i % ROLES.length], photo: avatar(name) })) : [],
    video: base.playable ? "4K (HEVC)" : null,
    audioTracks: base.playable
      ? [
          { id: 1, label: "Français (EAC3 5.1)", selected: true },
          { id: 2, label: "Anglais (EAC3 5.1)", selected: false },
        ]
      : [],
    subtitleTracks: base.playable ? [{ id: 3, label: "Français (SRT)", selected: false }, ...addedSubtitles] : [],
    versions: [],
    // Notes fictives pour les captures (pas d'Allociné : aucun appel en ligne en mode démo).
    siteRatings:
      base.kind === "movie" || base.kind === "show"
        ? [
            { source: "imdb", value: 7.8, good: true },
            { source: "rtCritic", value: 9.1, good: true },
            { source: "rtAudience", value: 8.6, good: true },
            { source: "tmdb", value: 7.6, good: true },
          ]
        : [],
    imdbId: null,
  };
}

function children(key: string): Item[] {
  const seasons = showSeasons.get(key);
  if (seasons) return seasons;
  const eps = seasonEpisodes.get(key);
  if (eps) return eps;
  const artist = artists.find((a) => a.ratingKey === key);
  if (artist) {
    // « Les Voyageurs du Soir » n'a que des singles : rien parmi les « albums » d'un serveur.
    const own = key === artists[5].ratingKey ? [] : albums.filter((a) => a.showKey === key);
    return [...own, ...releases.filter((a) => a.showKey === key)];
  }
  return [];
}

/** Titres retirés de leur playlist pendant la démo (leur entrée). */
const removedEntries = new Set<string>();
/** Morceaux supprimés pendant la démo : album et numéro, car la démo leur donne une autre clé à chaque lecture. */
const spotOf = (tr?: Item) => `${tr?.albumKey}/${tr?.index}`;
const deletedTracks = new Set<string>();
/** Amis et membres de Plex Home, pour partager une playlist. */
const people = [
  { userId: 101, name: "Camille", username: "camille.demo", thumb: null, home: false, shareId: 501 as number | null, pending: false },
  { userId: 102, name: "Noé", username: "noe.demo", thumb: null, home: true, shareId: null, pending: false },
  { userId: 103, name: "Sacha", username: "sacha.demo", thumb: null, home: false, shareId: null, pending: false },
] as { userId: number | null; name: string; username: string; thumb: string | null; home: boolean; shareId: number | null; pending: boolean }[];
/** Ordre des playlists changé pendant la démo : leurs entrées, dans l'ordre. */
const movedEntries: Record<string, string[]> = {};
/** `&doublons` : des morceaux rangés dans des playlists, et d'autres fichiers des mêmes morceaux dans la bibliothèque. */
const doubles = (() => {
  if (!new URLSearchParams(location.search).has("doublons")) return null;
  const albumTracks = new Map(albums.map((a) => [a.ratingKey, tracksOf(a)]));
  const own = albumTracks.get(albums[0].ratingKey)!;
  const [one, two, three, four] = own;
  // `index` décide aussi de la qualité donnée par « audio_formats ».
  const copy = (tr: Item, more: Partial<Item>) => {
    const made = item({ ...tr, albumTitle: "Édition 2026", albumKey: "edition-2026", ...more, ratingKey: `copie-${tr.index}-${more.index}` });
    givenTracks.set(made.ratingKey, made);
    return made;
  };
  const copies = [
    copy(one, { title: `${one.title} (Remastered)`, index: 1, durationMs: one.durationMs! + 1000 }),
    copy(one, { index: 3, albumTitle: "Les plus belles", durationMs: one.durationMs! + 12_000 }),
    copy(two, { index: 5 }),
    copy(three, { index: 2 }),
    copy(three, { title: `${three.title} (Live)`, index: 4 }),
  ];
  const other = albumTracks.get(albums[1].ratingKey)!;
  let entry = 5000;
  const put = (tr: Item) => ({ ...tr, playlistItemId: String(entry++) });
  const lists = new Map([[playlists[0].ratingKey, [other[0], one, two, other[1]].map(put)], [playlists[1].ratingKey, [three, one, four].map(put)], [playlists[3].ratingKey, [other[2]].map(put)]]);
  return { albumTracks, copies, lists, put };
})();

function tracks(key: string): Item[] {
  const album = [...albums, ...releases].find((a) => a.ratingKey === key) ?? albums[0];
  return tracksOf(album);
}

const queue = (key: string) => queueOf(tracks(key));

/** Des titres déjà donnés, par identifiant. */
const queueOfKeys = (keys: string[]) => queueOf(keys.map((k) => givenTracks.get(k)).filter((t): t is Item => !!t));

function queueOf(list: Item[]): QueueTrack[] {
  return list.map((t) => ({
    ratingKey: t.ratingKey,
    title: t.title,
    artist: t.subtitle,
    artistKey: artists.find((a) => a.title === t.subtitle)?.ratingKey ?? null,
    album: t.albumTitle,
    albumKey: t.albumKey,
    cover: t.poster,
    durationMs: t.durationMs ?? 200_000,
    url: "",
  }));
}

// ---------- Musique entre appareils ----------

interface RemoteDemo {
  on: boolean;
  version: number;
  devices: Record<string, unknown>[];
  commands: unknown[];
  sent: unknown[];
  states: unknown[];
}

function remoteDemo(): RemoteDemo {
  const w = window as unknown as { __remote?: RemoteDemo };
  if (w.__remote) return w.__remote;
  const mode = new URLSearchParams(location.search).get("appareils");
  const list = queue(albums[0].ratingKey);
  const playing = { keys: list.map((q) => q.ratingKey), offset: 0, index: 1, total: list.length, title: list[1].title, artist: list[1].artist, position: 62, duration: list[1].durationMs / 1000, paused: false, volume: 70, muted: false, repeat: 0, shuffled: false };
  const phone = mode === "tel";
  const device = { id: phone ? "demo-telephone" : "demo-ordinateur", name: phone ? "Modèle A" : "Windows", kind: phone ? "phone" : "pc", playing: mode === "libre" ? null : playing, age: 0 };
  return (w.__remote = { on: mode !== null, version: 1, devices: [device], commands: [], sent: [], states: [] });
}

// ---------- Seerr ----------

const SEERR_DATA: [string, "movie" | "tv", number, string][] = [
  ["Les Vents d'Ardoise", "movie", 0, "Deux sœurs reprennent la carrière d'ardoise familiale, menacée de fermeture."],
  ["Archipel", "tv", 2, "Une série d'aventure sur une chaîne d'îles où chaque île obéit à ses propres lois."],
  ["Le Cercle de Craie", "movie", 5, "Un professeur de mathématiques découvre un code caché dans les murs de son lycée."],
  ["Eclipse Totale", "movie", 0, "Pendant les quatre minutes d'une éclipse, le monde entier s'arrête. Presque."],
  ["Les Funambules", "tv", 4, "Une troupe de cirque itinérante traverse l'Europe en quête de son dernier spectacle."],
  ["Mécanique Céleste", "movie", 3, "Un horloger construit une machine capable de prédire les éclipses du cœur."],
  ["Terminus Sud", "tv", 0, "Les destins croisés des voyageurs du dernier train de nuit vers le sud."],
  ["La Cité d'Ambre", "movie", 0, "Une archéologue met au jour une ville figée dans l'ambre depuis dix mille ans."],
  ["Ondes Courtes", "movie", 2, "Un radioamateur capte chaque nuit la voix d'une femme qui annonce les nouvelles du lendemain."],
  ["Les Saisons de Marie", "tv", 5, "Quatre saisons dans la vie d'une vigneronne, de la taille aux vendanges."],
];

const seerr: SeerrMedia[] = SEERR_DATA.map(([title, mediaType, status, overview], i) => ({
  tmdbId: 500 + i,
  mediaType,
  title,
  year: String(2024 + (i % 3)),
  overview,
  poster: poster(title, mediaType === "tv" ? "Série" : "Film"),
  backdrop: scene(title),
  rating: 6.5 + (i % 4) * 0.6,
  status,
  downloads: arriving(title),
}));

// Grilles de Découvrir : les mêmes titres, et assez d'autres pour plusieurs pages.
const SEERR_GENRES = ["Action", "Animation", "Aventure", "Comédie", "Crime", "Documentaire", "Drame", "Familial", "Fantastique", "Histoire", "Mystère", "Romance"];
const COMPANIES = ["Studio Fictif", "Production Imaginaire", "Films du Phare", "Atelier Nord", "Lune Rousse", "Grand Large", "Pellicule 9", "Maison Verte"];

/** Logo carré, bien plus haut que sa carte, comme certains de TMDB. */
const emblem = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="500" height="500" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="none" stroke="#fff" stroke-width="8"/><path d="M50 22 74 74H26Z" fill="#fff"/></svg>`)}`;

/** Logo blanc inventé, au format de ceux de TMDB. */
const wordmark = (name: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 100"><text x="160" y="64" text-anchor="middle" textLength="300" lengthAdjust="spacingAndGlyphs" font-family="Segoe UI, Arial, sans-serif" font-weight="900" font-size="40" fill="#fff">${name.toUpperCase()}</text></svg>`)}`;

type Browsed = SeerrMedia & { genre: number; company: number };
let browsed: Browsed[] | null = null;
function browseList(): Browsed[] {
  if (browsed) return browsed;
  const nouns = ["Le Phare", "La Vallée", "Le Dernier Train", "La Maison", "L'Hiver", "Le Jardin", "La Traversée", "Le Silence"];
  const ends = ["des Brumes", "sans Retour", "de Verre", "aux Corbeaux", "du Nord", "des Marées", "oublié", "sous la Neige", "d'Encre", "à Minuit"];
  const extra = nouns.flatMap((n, i) =>
    ends.map((e, j): SeerrMedia => {
      const title = `${n} ${e}`;
      const k = i * ends.length + j;
      const mediaType = k % 2 ? "tv" : "movie";
      return { ...seerr[k % seerr.length], tmdbId: 700 + k, mediaType, title, year: String(1965 + ((k * 7) % 63)), overview: "Un titre inventé pour la démonstration.", poster: poster(title, mediaType === "tv" ? "Série" : "Film"), backdrop: scene(title), rating: 4 + ((k * 3) % 50) / 10, status: k % 5 === 0 ? 5 : 0, downloads: [] };
    }),
  );
  browsed = [...seerr, ...extra].map((m, i) => ({ ...m, genre: (i % SEERR_GENRES.length) + 1, company: (i % COMPANIES.length) + 1 }));
  return browsed;
}

function discoverPage(mediaType: string, q: import("./api").DiscoverQuery, page: number): import("./api").DiscoverPage {
  const year = (d: string | null, none: number) => (d ? Number(d.slice(0, 4)) : none);
  const by: Record<string, (a: Browsed, b: Browsed) => number> = {
    popularity: () => 0,
    newest: (a, b) => Number(b.year) - Number(a.year),
    oldest: (a, b) => Number(a.year) - Number(b.year),
    rating: (a, b) => (b.rating ?? 0) - (a.rating ?? 0),
    title: (a, b) => a.title.localeCompare(b.title),
  };
  const list = browseList()
    .filter((m) => m.mediaType === mediaType && (!q.genre || m.genre === q.genre) && (!q.company || m.company === q.company))
    .filter((m) => Number(m.year) >= year(q.from, 0) && Number(m.year) <= year(q.to, 9999) && (m.rating ?? 0) >= (q.rating ?? 0))
    .sort(by[q.sort]);
  // Pages de 20, comme TMDB ; le dernier titre d'une page revient en tête de la suivante, comme il arrive chez lui.
  const start = Math.max(0, (page - 1) * 20 - (page > 1 ? 1 : 0));
  return { results: list.slice(start, page * 20), total: list.length, pages: Math.ceil(list.length / 20) };
}

/** Sorties fictives du calendrier, autour de la semaine en cours (lundi = 0) : films à leur date de sortie numérique,
 *  épisodes à leur heure. Ce qui est passé est déjà sur le serveur, sauf un épisode qui se fait attendre. */
function demoCalendar(): import("./calendar").CalendarItem[] {
  const now = new Date();
  const monday = now.getDate() - ((now.getDay() + 6) % 7);
  const at = (days: number, hour: number) => new Date(now.getFullYear(), now.getMonth(), monday + days, hour);
  const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const tmdb = (title: string) => SEERR_DATA.findIndex(([t]) => t === title);
  const movie = (title: string, days: number, runtime: number) => ({
    kind: "movie" as const, title, year: now.getFullYear(), date: day(at(days, 12)), poster: poster(title, "Film"), tmdbId: tmdb(title) < 0 ? null : 500 + tmdb(title), runtime,
    available: day(at(days, 12)) < day(now),
  });
  const episode = (title: string, days: number, hour: number, season: number, n: number, name: string | null, more: { late?: boolean; finale?: "season" | "series" | "midseason" } = {}) => ({
    kind: "episode" as const, title, year: 2024, date: at(days, hour).toISOString(), poster: poster(title, `Saison ${season}`), tmdbId: tmdb(title) < 0 ? null : 500 + tmdb(title), tvdbId: 7000 + title.length * 7 + title.charCodeAt(0),
    runtime: 52, available: !more.late && at(days, hour) < now, season, episode: n, episodeTitle: name, finale: more.finale ?? null,
  });
  return [
    episode("Station Polaris", -3, 20, 2, 4, "Dérive"),
    episode("Station Polaris", 0, 9, 2, 5, "Aurore"),
    movie("Les Vents d'Ardoise", 1, 118),
    // Une saison entière le même jour : une seule carte.
    ...Array.from({ length: 10 }, (_, i) => episode("Archipel", 2, 9, 2, i + 1, `Île ${i + 1}`)),
    episode("Les Funambules", 2, 18, 3, 4, "Le Fil", { late: true }),
    episode("Horizon 9", 2, 20, 1, 12, null, { finale: "season" }),
    movie("Eclipse Totale", 3, 95),
    episode("Terminus Sud", 4, 20, 1, 1, "Le Départ"),
    episode("Le Gardien des Marées", 5, 21, 1, 8, "La Digue"),
    movie("Le Cercle de Craie", 6, 104),
    episode("Station Polaris", 6, 21, 2, 6, "Banquise"),
    episode("Station Polaris", 7, 20, 2, 7, "Le Phare"),
    episode("Le Gardien des Marées", 9, 21, 1, 9, "Ressac"),
    episode("Le Gardien des Marées", 12, 21, 1, 10, "Dernière Marée", { finale: "series" }),
    movie("Mécanique Céleste", 15, 110),
  ];
}

/** `&avancement` : un film qui se télécharge, et une série dont un épisode attend encore. */
function arriving(title: string): SeerrDownload[] {
  if (!new URLSearchParams(location.search).has("avancement")) return [];
  const eta = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
  const go = 1_000_000_000;
  const one = { season: null, episode: null, is4k: false, status: "downloading" };
  if (title === "Mécanique Céleste") return [{ ...one, id: "film", size: 8.2 * go, sizeLeft: 3.1 * go, eta: eta(12) }];
  if (title === "Archipel")
    return [
      { ...one, id: "e5", season: 2, episode: 5, size: 2 * go, sizeLeft: 1.5 * go, eta: eta(40) },
      { ...one, id: "e4", season: 2, episode: 4, size: 2 * go, sizeLeft: 0.4 * go, eta: eta(6) },
      { ...one, id: "e6", season: 2, episode: 6, size: 2 * go, sizeLeft: 2 * go, status: "queued", eta: null },
    ];
  return [];
}

// Signalements (`&signalements` : deux ouverts, un clos) ; ceux que l'on fait s'y ajoutent.
let demoIssues: SeerrIssue[] | null = null;

/** Ce que Camille, le compte de la démo, peut modifier ou supprimer (mêmes règles que Seerr). */
function issueRights(i: SeerrIssue): SeerrIssue {
  const admin = new URLSearchParams(location.search).has("admin");
  const mine = (u: SeerrIssue["createdBy"]) => u?.name === "Camille";
  return {
    ...structuredClone(i),
    deletable: admin || (mine(i.createdBy) && i.comments.length <= 1),
    comments: i.comments.map((c, n) => ({ ...c, editable: mine(c.user), deletable: n > 0 && (admin || mine(c.user)) })),
  };
}

function issueList(): SeerrIssue[] {
  if (demoIssues) return demoIssues;
  if (!new URLSearchParams(location.search).has("signalements")) return (demoIssues = []);
  const who = (id: number, name: string) => ({ id, name, avatar: avatar(name) });
  const at = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const issue = (id: number, title: string, kind: number, by: string, hours: number, message: string, more: Partial<SeerrIssue> = {}): SeerrIssue => ({
    id,
    kind,
    resolved: false,
    media: seerr.find((m) => m.title === title)!,
    season: null,
    episode: null,
    createdBy: who(id, by),
    createdAt: at(hours),
    comments: [{ id: id * 10, user: who(id, by), message, createdAt: at(hours), editable: false, deletable: false }],
    deletable: false,
    ...more,
  });
  return (demoIssues = [
    issue(3, "Les Funambules", 3, "Léa", 5, "Les sous-titres ont trois secondes de retard.", { season: 1, episode: 4 }),
    issue(2, "Le Cercle de Craie", 2, "Hugo", 30, "Le son se coupe au milieu du film."),
    issue(1, "Les Saisons de Marie", 1, "Léa", 200, "Image très sombre.", { season: 2, resolved: true }),
  ]);
}

// Demandes vues par l'administrateur de Seerr (`?demo=…&admin` : Admin › Demandes). Hugo s'est trompé de dossier
// pour « Ondes Courtes » : de quoi montrer « Modifier ».
const ARR_PROFILES = [
  { id: 1, name: "HD 1080p" },
  { id: 2, name: "Ultra HD" },
  { id: 3, name: "Tout" },
];
const ARR_FOLDERS = {
  movie: [
    { path: "/data/films", freeSpace: 8_400_000_000_000 },
    { path: "/data/films-animation", freeSpace: 8_400_000_000_000 },
  ],
  tv: [
    { path: "/data/series", freeSpace: 3_100_000_000_000 },
    { path: "/data/series-animation", freeSpace: 3_100_000_000_000 },
  ],
};
let demoRequests: SeerrRequest[] | null = null;

function requestList(): SeerrRequest[] {
  // `__demandeArrivee` : une demande de plus, faite par quelqu'un d'autre pendant que Maku est ouvert.
  const w = window as unknown as { __demandeArrivee?: boolean };
  if (demoRequests && w.__demandeArrivee) {
    w.__demandeArrivee = false;
    const first = demoRequests.find((r) => r.status === 1)!;
    demoRequests = [{ ...first, id: 900, media: { ...first.media, tmdbId: 900, title: "La Digue" } }, ...demoRequests];
  }
  if (demoRequests) return demoRequests;
  const who = (id: number, name: string) => ({ id, name, avatar: avatar(name) });
  const hugo = who(2, "Hugo");
  const lea = who(3, "Léa");
  const admin = who(1, "Camille");
  const at = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  // [titre (index de SEERR_DATA), état de la demande, état du titre, demandeur, il y a (heures), dossier]
  const rows: [number, number, number, typeof hugo, number, string][] = [
    [8, 1, 2, hugo, 3, "/data/films-animation"],
    [6, 1, 2, lea, 26, "/data/series"],
    [5, 2, 3, hugo, 50, "/data/films"],
    [4, 2, 4, lea, 120, "/data/series"],
    [2, 5, 5, hugo, 216, "/data/films"],
    [7, 4, 2, lea, 290, "/data/films"],
    [3, 3, 0, hugo, 480, "/data/films"],
  ];
  demoRequests = rows.map(([i, status, mediaStatus, by, hours, folder]) => {
    const m = seerr[i];
    return {
      id: 40 + i,
      status,
      media: { ...m, status: mediaStatus },
      seasons: m.mediaType === "tv" ? (status === 1 ? [1] : [1, 2]) : [],
      requestedBy: by,
      modifiedBy: status === 1 ? null : admin,
      createdAt: at(hours),
      updatedAt: at(status === 1 ? hours : hours - 2),
      is4k: false,
      serverId: 0,
      profileId: 1,
      profileName: "HD 1080p",
      rootFolder: folder,
      languageProfileId: null,
      tags: [],
    };
  });
  return demoRequests;
}

function requestMatches(r: SeerrRequest, filter: string) {
  switch (filter) {
    case "pending":
      return r.status === 1;
    case "processing":
      return r.status === 2 && r.media.status !== 5;
    case "available":
      return r.status === 5 || r.media.status === 5;
    case "failed":
      return r.status === 4;
    default:
      return true;
  }
}

function seerrDetail(tmdbId: number): SeerrDetail {
  const m = seerr.find((s) => s.tmdbId === tmdbId) ?? browseList().find((s) => s.tmdbId === tmdbId) ?? seerr[0];
  // `&doublons` : la fiche cite deux fois le même studio, le même mot-clé et la même plateforme, comme le font
  // certaines fiches de TMDB.
  const twice = <T,>(list: T[]) => (new URLSearchParams(location.search).has("doublons") ? [...list, list[0]] : list);
  return {
    ...m,
    tagline: "Certaines histoires ne s'écrivent qu'une fois.",
    runtime: m.mediaType === "movie" ? 118 : 48,
    certification: "12",
    genres: ["Drame", "Aventure"].map((name) => ({ id: SEERR_GENRES.indexOf(name) + 1, name })),
    releaseDate: `${m.year}-10-16`,
    originalTitle: m.title,
    productionStatus: m.mediaType === "movie" ? "Released" : "Returning Series",
    originalLanguage: "fr",
    countries: ["France", "Belgique"],
    studios: twice([{ id: 1, name: COMPANIES[0] }, { id: 90, name: "Coproduction du Lac" }]),
    budget: m.mediaType === "movie" ? 18_000_000 : null,
    revenue: m.mediaType === "movie" ? 54_300_000 : null,
    seasons: m.mediaType === "tv" ? 4 : null,
    // Les épisodes spéciaux et une saison annoncée sans épisode ne sont pas montrés. `&saisons` : une longue série.
    seasonList: m.mediaType === "tv" ? [0, 5, 4, 2, 0, 0, ...(new URLSearchParams(location.search).has("saisons") ? Array<number>(21).fill(0) : [])].map((status, n) => ({ seasonNumber: n, name: n ? `Saison ${n}` : "Épisodes spéciaux", episodeCount: n === 5 ? 0 : 8, status })) : [],
    episodes: m.mediaType === "tv" ? 32 : null,
    crew: [
      { id: null, name: "Claire Vasseur", role: "Réalisation", photo: null },
      { id: null, name: "Antoine Rey", role: "Scénario", photo: null },
      { id: null, name: "Nadia Ferrand", role: "Production", photo: null },
    ],
    cast: CAST.map((name, i) => ({ id: i + 1, name, role: ROLES[i], photo: avatar(name) })),
    trailer: "https://example.org",
    ratings: { rtCritics: 87, rtAudience: 91, rtUrl: null, imdb: 7.8, imdbUrl: null, tmdb: 7.6 },
    collection: null,
    providers: twice([
      { name: "Plateforme A", logo: logo("A", 0) },
      { name: "Plateforme B", logo: logo("B", 210) },
      { name: "Plateforme C", logo: logo("C", 280) },
    ]),
    keywords: twice(["amitié", "voyage", "secret de famille", "nature", "mystère", "road trip"]),
    plexRatingKey: null,
    tmdbUrl: "https://example.org",
  };
}

// ---------- Tracearr ----------

const dashboard: TracearrDashboard = {
  username: "Camille",
  month: { watchMs: 59 * 60 * MIN, listenMs: 26 * 60 * MIN, plays: 312, titles: 148 },
  previous: { watchMs: 48 * 60 * MIN, listenMs: 20 * 60 * MIN, plays: 280, titles: 151 },
  topTitles: [...shows.slice(0, 4), ...movies.slice(0, 6)].map((t, i) => ({
    rank: i + 1,
    title: t.title,
    year: t.year,
    kind: t.kind,
    poster: t.poster,
    ratingKey: t.ratingKey,
    plays: 3 - (i % 3),
    watchMs: (300 - i * 24) * MIN,
    episodes: t.kind === "show" ? 8 - i : null,
  })),
  allTime: {
    daysWatched: 287,
    currentStreak: 6,
    longestStreak: 18,
    totalWatchTimeMs: 41 * 24 * 60 * MIN + 7 * 60 * MIN,
    firstPlay: { mediaTitle: movies[3].title, grandparentTitle: null, startedAt: "2025-01-03T20:12:00Z" },
    biggestBinge: { showTitle: shows[3].title, episodes: 14, day: "2026-02-01" },
    topGenres: [
      { genre: "Drama", plays: 412 },
      { genre: "Sci-Fi & Fantasy", plays: 318 },
      { genre: "Action", plays: 240 },
      { genre: "Science Fiction", plays: 175 },
      { genre: "Adventure", plays: 122 },
    ],
  },
  bingeArt: { ratingKey: shows[3].ratingKey, poster: shows[3].poster, backdrop: shows[3].backdrop },
  firstPlayArt: { ratingKey: movies[3].ratingKey, poster: movies[3].poster, backdrop: movies[3].backdrop },
};

/** Une année de lectures pour la rétrospective, toujours la même. `&sansmusique` : films et séries seulement ;
 *  `&annevide` : rien du tout. Les six épisodes du 14 mars font le marathon. */
function demoYear(months: number[]) {
  const q = new URLSearchParams(location.search);
  if (q.has("annevide")) return { plays: [], images: [] };
  const images = albums.map((a) => ({ poster: a.poster, ratingKey: a.ratingKey }));
  const plays: unknown[] = [];
  const year = new Date(months[0]).getFullYear();
  const until = Math.min(months[12], Date.now());
  const add = (at: Date, p: object) => at.getTime() < until && plays.push({ show: null, artist: null, image: null, at: at.toISOString(), ...p });
  for (let day = 0; day < 365; day++) {
    const at = (hour: number) => new Date(year, 0, 1 + day, hour, 10);
    const sunday = at(0).getDay() === 0;
    if (!q.has("sansmusique"))
      for (let n = 0; n < (sunday ? 9 : 3) + (at(0).getMonth() === 10 ? 5 : 0); n++) {
        const i = (day * n) % 7 % albums.length;
        add(at(sunday ? 21 : 18), { kind: "track", title: `Piste ${1 + (((day % 6) * (n + 1)) % 11)}`, artist: albums[i].subtitle ?? ARTISTS[i % ARTISTS.length], ms: 4 * MIN, image: i });
      }
    if (day % 3 === 0) add(at(20), { kind: "episode", title: `Épisode ${1 + day / 3}`, show: shows[day % 4].title, ms: 45 * MIN });
    if (day % 9 === 4) add(at(21), { kind: "movie", title: movies[day % 6].title, ms: 110 * MIN });
  }
  for (let n = 0; n < 6; n++) add(new Date(year, 2, 14, 14 + n), { kind: "episode", title: `Marathon ${n + 1}`, show: shows[1].title, ms: 50 * MIN });
  return { plays, images };
}

// Comptes du serveur dans les statistiques de la démo.
const demoAccounts = [
  { id: 1, name: "Camille", thumb: avatar("Camille") },
  { id: 2, name: "Hugo", thumb: avatar("Hugo") },
];

/** Lectures de la démo : récentes, et des morceaux étalés sur plus d'un an. */
function demoPlays() {
  const end = Math.floor(Date.now() / 1000);
  const play = (m: Item, owner: Item | null, kind: string, section: string, title: string, episode: number | null, accountId: number, ago: number) => ({
    ratingKey: kind === "movie" ? m.ratingKey : `${m.ratingKey}-${episode}`,
    owner: owner?.ratingKey ?? null,
    section,
    kind,
    title,
    parentTitle: kind === "track" ? "Premier album" : null,
    grandparentTitle: owner?.title ?? null,
    season: kind === "episode" ? 1 : null,
    episode,
    accountId,
    deviceId: accountId === 1 ? 8 : 7,
    viewedAt: end - ago,
  });
  return [
    ...movies.slice(0, 5).flatMap((m, i) => Array.from({ length: 5 - i }, (_, j) => play(m, null, "movie", "1", m.title, null, 1 + (j % 2), 3600 + j * 4000 + i))),
    ...shows.slice(0, 4).flatMap((s, i) => Array.from({ length: 8 - i * 2 }, (_, j) => play(s, s, "episode", "2", `Épisode ${j + 1}`, j + 1, 2, 7200 + j * 7200 + i))),
    ...artists.slice(0, 3).flatMap((r, i) => Array.from({ length: 90 - i * 20 }, (_, j) => play(r, r, "track", "3", `Titre ${j + 1}`, j + 1, 1, 600 + j * 5 * 86400 + i))),
  ];
}

// ---------- Commandes simulées ----------

type Args = Record<string, any>;

/** Contenu d'une bibliothèque de la démo : genre, filtres et tri de l'onglet Bibliothèque. */
function sectionList(a: Args): Item[] {
  const s = SECTIONS.find((x) => x.key === a.key)!;
  let list = a.kind === 9 ? albums : a.kind === 10 ? albums.flatMap(tracksOf).slice(0, 16) : LONG && s.key === "1" ? LONG_MOVIES : s.items;
  if (a.genre !== null && a.genre !== undefined) {
    const g = genres(a.key, a.kind).find((x) => x.id === a.genre);
    list = list.filter((m) => g && m.genres.includes(g.title));
  }
  // Filtres et tri de l'onglet Bibliothèque (une partie de ceux de Plex, pour les captures et les tests).
  for (const [name, value] of (a.filters ?? []) as [string, string][]) {
    if (name === "unwatched") list = list.filter((m) => !m.watched);
    else if (name === "inProgress") list = list.filter((m) => m.viewOffsetMs);
    else if (name === "genre") list = list.filter((m) => m.genres.includes(value));
    else if (name === "year") list = list.filter((m) => String(m.year) === value);
    else if (name === "title") list = list.filter((m) => m.title.toLowerCase().includes(value.toLowerCase()));
    else if (name === "year>>") list = list.filter((m) => (m.year ?? 0) > Number(value));
  }
  // Sans ordre choisi, celui de Plex : par titre.
  const [by, dir] = String(a.sort || "titleSort").split(":");
  const sortValue = (m: Item) => (by === "year" ? (m.year ?? 0) : by === "audienceRating" ? (m.rating ?? 0) : m.title);
  const compare = (x: Item, y: Item) => {
    const p = sortValue(x);
    const q = sortValue(y);
    const c = typeof p === "number" && typeof q === "number" ? p - q : String(p).localeCompare(String(q));
    return dir === "desc" ? -c : c;
  };
  if (["titleSort", "year", "audienceRating"].includes(by)) list = [...list].sort(compare);
  // La liste deux fois, pour une grille plus remplie ; par titre, les doubles se suivent (les lettres restent groupées,
  // comme sur un vrai serveur).
  const all = [...list, ...list.map((m) => ({ ...m, ratingKey: m.ratingKey + "b" }))];
  return by === "titleSort" ? all.sort(compare) : all;
}

/** Connexion à Tracearr faite pendant la démo (voir `?tracearrlogin`). */
let tracearrLoggedIn = false;

/** Téléchargements fictifs : 24 titres d'une playlist, deux saisons d'une série (l'une en cours) et un film. */
const offlineItem = <T extends Record<string, unknown>>(o: T) => ({
  server: "plex:demo",
  subtitle: null,
  showTitle: null,
  groupKey: null,
  groupTitle: null,
  index: null,
  parentIndex: null,
  quality: "original",
  file: "",
  poster: null,
  cover: null,
  size: 12_000_000,
  done: 12_000_000,
  status: "done",
  error: null,
  durationMs: 240_000,
  positionMs: 0,
  watched: false,
  pending: false,
  added: 0,
  ...o,
});
let offlineItems = [
  ...Array.from({ length: 24 }, (_, i) => offlineItem({ id: `pl-${i}`, ratingKey: `pl-${i}`, kind: "track", title: `Titre ${i + 1}`, showTitle: "Artiste", groupKey: "playlist-1", groupTitle: "Sur la route", index: i + 1 })),
  ...[1, 2].flatMap((season) =>
    Array.from({ length: 6 }, (_, i) =>
      offlineItem({
        id: `ep-${season}-${i}`,
        ratingKey: `ep-${season}-${i}`,
        kind: "episode",
        title: `Épisode ${i + 1}`,
        showTitle: "Les Marées",
        groupKey: "show-1",
        groupTitle: "Les Marées",
        index: i + 1,
        parentIndex: season,
        quality: "720",
        size: 400_000_000,
        // Deuxième saison : encore en cours de téléchargement.
        ...(season === 2 && i > 1 ? { status: "queued", done: 0 } : { done: 400_000_000 }),
        // `&affiches` : l'image de chaque épisode, et la jaquette de la série (fichiers absents de la démo).
        ...(new URLSearchParams(location.search).has("affiches") ? { poster: `ep-${season}-${i}.jpg`, cover: "cover-show-1.jpg" } : {}),
      }),
    ),
  ),
  offlineItem({ id: "film-1", ratingKey: "film-1", kind: "movie", title: "Le Phare", size: 2_100_000_000, done: 2_100_000_000, durationMs: 6_000_000 }),
];

/** Lectures et ajouts de téléchargements demandés (les tests les relisent). */
const offlinePlays: Record<string, unknown>[] = [];
(window as unknown as { __offlinePlays: unknown }).__offlinePlays = offlinePlays;

/** Titres de la liste de visionnage (identifiants plex://). */
const watchlist = new Set<string>();

// --- Kavita (`?demo=…&kavita`) : une bibliothèque de mangas, une de livres et une de BD (assez longue pour la barre
// des lettres : plusieurs pages de séries) ---

const kavitaLibraries = [
  { id: 1, name: "Mangas", kind: "manga" },
  { id: 2, name: "Romans", kind: "book" },
  { id: 3, name: "BD", kind: "comic" },
];
/** Page d'un chapitre de démonstration : une grande image (plus haute que l'écran), son numéro au milieu. */
const kavitaPage = (chapterId: number) =>
  `data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='1200' height='1800' viewBox='0 0 600 900'><rect width='600' height='900' fill='ivory'/><text x='300' y='470' font-size='90' text-anchor='middle' fill='black'>${chapterId} · {page}</text></svg>`;
const kavitaSeries = [
  { id: 11, name: "La Lune de Papier", libraryId: 1, pages: 120, pagesRead: 45, format: "images" },
  { id: 12, name: "Le Gardien des Marées", libraryId: 1, pages: 80, pagesRead: 45, format: "images" },
  { id: 13, name: "Neige sur Kyoto", libraryId: 1, pages: 60, pagesRead: 60, format: "images" },
  // Roman EPUB : pour Kavita, ses « pages » sont les 4 sections du fichier. `&entame` : une section déjà lue.
  { id: 21, name: "Le Phare de l'Ouest", libraryId: 2, pages: 4, pagesRead: new URLSearchParams(location.search).has("entame") ? 1 : 0, hours: 6.4, format: "epub" },
  // BD : six albums par lettre (ni Q, ni X, ni Y), un titre qui commence par un chiffre et un par une lettre accentuée,
  // classés comme Kavita (nom en capitales ; les accents après Z).
  ...[
    ..."Aube Brume Cendre Dune Escale Falaise Givre Horizon Isthme Jade Kraken Lagune Mirage Nuage Orage Prairie Rivage Sable Tempête Ultime Vortex Wapiti Zénith"
      .split(" ")
      .flatMap((word, i) => [1, 2, 3, 4, 5, 6].map((n) => ({ id: 300 + i * 10 + n, name: `${word} ${n}`, libraryId: 3, pages: 48, pagesRead: 0, format: "images" }))),
    { id: 299, name: "2 Mondes", libraryId: 3, pages: 48, pagesRead: 0, format: "images" },
    { id: 298, name: "Étoile filante", libraryId: 3, pages: 48, pagesRead: 0, format: "images" },
  ].sort((a, b) => (a.name.toUpperCase() < b.name.toUpperCase() ? -1 : 1)),
].map((x) => ({ hours: 0, ...x, cover: poster(x.name, x.libraryId === 1 ? "Manga" : x.libraryId === 2 ? "Roman" : "BD") }));
/** Auteur des séries d'une bibliothèque de démonstration. */
const kavitaWriter = (libraryId: number) => (libraryId === 1 ? "Aiko Tanaka" : libraryId === 2 ? "Jeanne Marin" : "Paul Moreau");
/** Chapitres marqués comme lus (true) ou non lus (false) depuis un menu « ⋮ ». */
const kavitaRead = new Map<number, boolean>();
/** Ce qu'on a demandé de marquer (les tests le relisent). */
const kavitaMarks: Record<string, unknown>[] = [];
(window as unknown as { __kavitaMarks: unknown }).__kavitaMarks = kavitaMarks;
/** Les chapitres de démonstration d'une série : 11 et 12 (volume 1), 13 et 14 (volume 2), 15 (hors volume). */
const kavitaChapterIds = (seriesId: number, volumeId?: number) =>
  [11, 12, 13, 14, 15].map((n) => seriesId * 100 + n).filter((c) => volumeId === undefined || (c % 100 <= 12 ? 1 : c % 100 <= 14 ? 2 : 3) === volumeId % 100);
const kavitaChapter = (id: number, volumeId: number, number: string, pages: number, pagesRead: number, title = "") => ({
  // Temps de lecture de Kavita : vingt « pages » font 0,4 h.
  id, volumeId, number, title, pages, hours: pages / 50, pagesRead: kavitaRead.has(id) ? (kavitaRead.get(id) ? pages : 0) : pagesRead, cover: poster(`Chapitre ${number}`, ""), special: false,
});
/** Volume de démonstration : ses pages lues sont celles de ses chapitres. */
const kavitaVolume = (id: number, name: string, cover: string, chapters: ReturnType<typeof kavitaChapter>[]) => ({
  id, name, cover, chapters, pages: chapters.reduce((n, c) => n + c.pages, 0), hours: chapters.reduce((n, c) => n + c.hours, 0), pagesRead: chapters.reduce((n, c) => n + c.pagesRead, 0),
});
/** Livre EPUB de démonstration : 4 sections de texte ; la première contient de quoi vérifier le nettoyage (script,
 *  attribut « onerror ») et un lien interne vers la note de la section 3. */
const epubText = (n: number, count: number) =>
  Array.from({ length: count }, (_, i) =>
    `<p>Paragraphe ${n}.${i + 1}. Le gardien montait chaque soir les cent marches de la tour, une lampe à la main, en comptant les vagues qui frappaient la digue. Le vent de l'ouest apportait l'odeur du sel et des algues, et la lumière tournait au-dessus de la mer grise.</p>`,
  ).join("");
/** Comme Kavita : les styles du « body » de l'EPUB reportés sur `.book-content` (marges, taille du texte en pixels). */
const epubBody = "<style>.book-content { margin: 0 9%; padding-left: 40px; font-size: 18px; line-height: 1.1; font-family: monospace; }</style>";
/** Kavita de la démonstration : d'où viennent les images d'un livre (aucune n'y est, le nom ne mène nulle part). */
const KAVITA_DEMO = "https://kavita-demo.invalid";
function epubSection(page: number): string {
  return epubBody + epubSectionHtml(page);
}
function epubSectionHtml(page: number): string {
  if (page === 0)
    return `<div class="ouverture"><style>.book-content h1 { letter-spacing: 2px; }</style><h1 id="debut">Le Phare de l'Ouest</h1><script>window.__epubPwned = 1</script><img src="data:image/png;base64,AAAA" alt="" onerror="window.__epubPwned = 2"><img src="${KAVITA_DEMO}/api/book/1/book-resources?file=a.png" alt=""><img src="https://ailleurs.invalid/a.png" alt=""><p><a kavita-page="2" kavita-part="note-1" href="javascript:void(0)">Voir la note</a> · <a href="https://exemple.org/phare">Le site du phare</a></p>${epubText(1, 40)}</div>`;
  if (page === 2) return `<div><h2>La nuit</h2>${epubText(3, 14)}<h2 id="note-1">Note</h2><p>La note du gardien.</p>${epubText(3, 6)}</div>`;
  return `<div><h2>${page === 1 ? "La tempête" : "Épilogue"}</h2>${epubText(page + 1, page === 3 ? 3 : 40)}</div>`;
}
/** Accès Kavita accordés par l'administrateur (Kavita par Maku Server, `&kavitarelay`) ; les tests les relisent. */
const kavitaGrants: { id: string; name: string; username: string; libraries: number[] }[] = [
  { id: "plex:900", name: "Ancien ami", username: "Ancien-ami.900", libraries: [1] },
];
(window as unknown as { __kavitaGrants: unknown }).__kavitaGrants = kavitaGrants;
/** Jellyfin et Emby : le relais donne leurs utilisateurs, sauf l'administrateur ; Maku a déjà ceux de Plex. */
const relayMembers = () => {
  const q = new URLSearchParams(location.search);
  return q.has("plugin") || q.has("emby") ? jellyfinUsers.filter((u) => !u.admin).map((u) => ({ id: `jellyfin:${u.id.toUpperCase()}`, name: u.name })) : null;
};
/** `&kavitamain&kavitarelay` : un Kavita saisi à la main, puis le relais du serveur qui en propose un (il le remplace). */
let relayTaken = false;
/** Kavita connecté depuis Réglages › Services pendant la démo. */
let kavitaUrl: string | null = null;
/** Progression envoyée par le lecteur (les tests la relisent). */
const kavitaSaved: Record<string, unknown>[] = [];
(window as unknown as { __kavitaSaved: unknown }).__kavitaSaved = kavitaSaved;
/** Images demandées à Maku à la place de la page (lues par les tests). */
(window as unknown as { __serverImages: string[] }).__serverImages = [];
/** Serveur de la démo `&imagesbloquees`, que la page n'arrive pas à joindre. */
const DEMO_BLOCKED = "https://serveur-demo.invalid:32400";
/** Connexions Tracearr d'un compte Emby reçues par la démo (lues par les tests). */
(window as unknown as { __tracearrEmby: unknown[] }).__tracearrEmby = [];

/** Comptes d'un serveur Jellyfin de démonstration, et les droits de télécharger changés (les tests les relisent). */
const jellyfinUsers = [
  { id: "u1", name: "Camille", thumb: null, admin: true, disabled: false, canDownload: true, allLibraries: true, libraries: [] as string[] },
  { id: "u2", name: "Léo", thumb: null, admin: false, disabled: false, canDownload: false, allLibraries: false, libraries: ["f1", "f2"] },
  { id: "u3", name: "Inès", thumb: null, admin: false, disabled: true, canDownload: false, allLibraries: false, libraries: [] },
];
const jellyfinDownloadChanges: Record<string, unknown>[] = [];
(window as unknown as { __jellyfinDownloads: unknown }).__jellyfinDownloads = jellyfinDownloadChanges;
// Admin d'un serveur Jellyfin ou Emby (`&plugin&admin`, `&emby&admin`) : les actions demandées, relues par les tests.
const jellyfinAdminCalls: Record<string, unknown>[] = [];
(window as unknown as { __jellyfinAdmin: unknown }).__jellyfinAdmin = jellyfinAdminCalls;
/** Tâches planifiées fictives ; « Analyser la médiathèque » passe en cours quand on la lance. */
const demoTasks = [
  { id: "t-scan", name: "Analyser la médiathèque", category: "Médiathèque", description: "Cherche les nouveaux fichiers et met à jour les métadonnées.", running: false, progress: null as number | null, lastEndMs: Date.now() - 3 * 3600_000, lastStatus: "Completed" },
  { id: "t-subs", name: "Télécharger les sous-titres manquants", category: "Médiathèque", description: null, running: false, progress: null as number | null, lastEndMs: Date.now() - 26 * 3600_000, lastStatus: "Failed" },
  { id: "t-cache", name: "Nettoyer le cache", category: "Maintenance", description: "Supprime les fichiers de cache devenus inutiles.", running: true, progress: 42 as number | null, lastEndMs: null, lastStatus: null },
];

/** Notes de version de démonstration (`?demo=notes`) : l'historique publié, dont la version installée (1.4.0). */
const PACKAGES = "\n\n## Paquets\n- **Windows** : `Maku_x64-setup.exe`";
const demoReleases = [
  { version: "1.5.0", date: "2026-11-20T10:00:00Z", notes: "## Nouveautés\n- Plus récente que la version installée." },
  {
    version: "1.4.0",
    date: "2026-11-08T10:00:00Z",
    notes:
      "## Nouveautés\n- 🎬 **Bandes-annonces** : lecture depuis la fiche.\n\n## Corrections\n- La recherche garde le texte tapé." +
      "\n\n## 🌍 What's new (English)\n\nNew:\n- 🎬 **Trailers**: play them from the page.\n\nFixes:\n- Search keeps what you typed." +
      PACKAGES,
  },
  {
    version: "1.3.1",
    date: "2026-10-30T10:00:00Z",
    notes:
      "## Corrections\n- Les sous-titres reviennent après une pause.\n- Le volume est gardé d'un épisode à l'autre." +
      "\n\n## 🌍 What's new (English)\n\nFixes:\n- Subtitles come back after a pause.\n- Volume is kept from one episode to the next." +
      PACKAGES,
  },
  {
    version: "1.3.0",
    date: "2026-10-21T10:00:00Z",
    notes: "## Nouveautés\n- 🎵 **Paroles** synchronisées.\n\n## Améliorations\n- Accueil plus rapide.\n\n## Sécurité\n- Jetons chiffrés sur le disque." + PACKAGES,
  },
];

/** Adresses de Seerr et de Tracearr données pendant la démo (invitation, Réglages › Services). */
let invitedSeerr: { url: string | null; pending: string | null } = { url: null, pending: null };
let invitedTracearr: string | null = null;
/** `&sansservices` : ni Seerr ni Tracearr. `&premier` : la connexion aboutit, comme la première fois. */
const demoHas = (name: string) => new URLSearchParams(location.search).has(name);
let demoEntered: "plex" | "jellyfin" | "emby" | null = null;
const demoOut = () => demoHas("deconnecte") && !demoEntered;
/** `&souvenir` : un compte Jellyfin et un Emby gardés ; `&comptes` : quatre comptes Jellyfin, dont un à reconnecter et un
 * dont le nom n'est pas encore connu (`&quatre` : « Anna » en plus). */
const demoKept = (key: string, user: string | null, server: string, emby = false, expired = false) =>
  ({ key, user, thumb: null, server, url: `http://${server.toLowerCase()}.lan:8096`, emby, expired });
let keptCurrent = "jellyfin:maison#1";
let keptAccounts = demoHas("comptes")
  ? [demoKept("jellyfin:maison#1", "Camille", "Maison"), demoKept("jellyfin:chalet#4", null, "Chalet"), demoKept("jellyfin:maison#2", "Léo", "Maison"), demoKept("jellyfin:bureau#3", "Zoé", "Bureau", false, true), demoKept("emby:salon#5", "Léo", "Emby", true), ...(demoHas("quatre") ? [demoKept("jellyfin:maison#6", "Anna", "Maison")] : [])]
  : demoHas("souvenir")
    ? [demoKept("jellyfin:maison#1", "Camille", "Jellyfin"), demoKept("emby:salon#5", "Léo", "Emby", true)]
    : [];
/** `&serveurs` : le compte Plex a deux serveurs, à choisir après la connexion. */
let demoServer: string | null = null;
const demoPicking = () => demoHas("serveurs") && demoEntered === "plex" && !demoServer;
const demoIds = (): { serverId?: string | null; mainServerId?: string } =>
  demoOut() || demoPicking() ? { serverId: null } : demoServer ? { serverId: demoServer, mainServerId: demoServer } : {};

function demoSeerr() {
  const plugin = new URLSearchParams(location.search).has("plugin");
  if (demoHas("sansservices")) return { seerrUrl: invitedSeerr.url, seerrPending: invitedSeerr.pending };
  return { seerrUrl: invitedSeerr.url ?? (plugin ? "http://jellyfin.local:8096/Maku/seerr" : "https://seerr.exemple.fr"), seerrPending: invitedSeerr.pending };
}

const demoPhotoMode = new URLSearchParams(location.search).get("photo");
let demoPhoto: string | null = null;
const demoAccount = () => ({
  username: "Camille", email: null, thumb: demoPhoto && `data:image/jpeg;base64,${demoPhoto}`, plexPass: false, admin: null, canChangePhoto: demoPhotoMode !== "non",
});

function handle(cmd: string, a: Args): unknown {
  switch (cmd) {
    // `?demo=…&plugin` : un serveur Jellyfin avec le plugin Maku, par lequel passe Seerr. `&jellyfin` : sans le plugin.
    // `&emby` : un serveur Emby.
    // Image chargée par Maku à la place de la page (`&imagesbloquees`) : seulement celles du serveur.
    case "server_image": {
      (window as unknown as { __serverImages: string[] }).__serverImages.push(String(a.url));
      if (!String(a.url).startsWith(`${DEMO_BLOCKED}/`)) throw new Error("Cette image n'est pas sur le serveur en cours : Maku ne la charge pas.");
      return new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer;
    }
    case "plex_start_login":
      return { pinId: 1, code: "K7PD" };
    case "jellyfin_quick_start":
      return { code: "482913", secret: "demo", device: "demo" };
    case "plex_poll_login":
    case "jellyfin_quick_poll":
      return false;
    // `&photo` : un compte avec son nom, qui peut changer sa photo ; `&photo=non` : son serveur ne le permet pas ;
    // `&photo=refus` : le serveur dit non à l'envoi. Les tests relisent l'image envoyée.
    case "plex_account":
      return demoPhotoMode === null ? null : demoAccount();
    case "set_profile_photo":
      if (demoPhotoMode === "refus") throw new Error("Plex a refusé cette image. Essaie avec une autre.");
      demoPhoto = a.data as string | null;
      (window as unknown as { __photos: unknown[] }).__photos = [...((window as unknown as { __photos?: unknown[] }).__photos ?? []), demoPhoto];
      return demoAccount();
    case "get_session": {
      const plugin = new URLSearchParams(location.search).has("plugin");
      const emby = new URLSearchParams(location.search).has("emby");
      // `?demo=…&deconnecte` : l'écran de connexion ; `&souvenir` : avec des comptes gardés ; `&dernier=emby` : le
      // dernier serveur quitté.
      return {
        lastKind: new URLSearchParams(location.search).get("dernier"),
        loggedIn: !demoOut(),
        accounts: keptAccounts,
        accountKey: demoOut() || !keptAccounts.length ? null : keptCurrent,
        autoSignIn: demoHas("auto"),
        ...(keptAccounts.length ? { plexRemembered: true } : {}),
        // Personne n'est connecté : pas de serveur non plus, comme en vrai.
        serverName: demoOut() || demoPicking() ? null : "Maison",
        serverRoute: "https · plex.direct, IP publique, port 32400",
        serverId: plugin ? "jellyfin:demo" : "plex:demo",
        serverKind: plugin ? "jellyfin" : "plex",
        serverBrand: plugin ? "Jellyfin" : "Plex",
        ...(new URLSearchParams(location.search).has("jellyfin") ? { serverKind: "jellyfin", serverBrand: "Jellyfin", serverId: "jellyfin:demo" } : {}),
        ...(emby ? { serverKind: "jellyfin", serverBrand: "Emby", serverId: "emby:demo" } : {}),
        ...demoSeerr(),
        ...demoIds(),
        mpvPath: null,
        ...(demoEntered === "jellyfin" ? { serverKind: "jellyfin", serverBrand: "Jellyfin", serverId: "jellyfin:demo" } : {}),
        ...(demoEntered === "emby" ? { serverKind: "jellyfin", serverBrand: "Emby", serverId: "emby:demo" } : {}),
        tracearrUrl: invitedTracearr ?? (demoHas("sansservices") ? null : "https://tracearr.exemple.fr"),
        tracearrConnected: !demoHas("sansservices") && !new URLSearchParams(location.search).has("tracearrlogin") || tracearrLoggedIn,
        kavitaUrl:
          kavitaUrl ??
          (new URLSearchParams(location.search).has("kavitarelay") && (relayTaken || !new URLSearchParams(location.search).has("kavitamain"))
            ? "https://relais.exemple.fr/kavita"
            : new URLSearchParams(location.search).has("kavita") || new URLSearchParams(location.search).has("kavitamain")
              ? "http://kavita.lan:5000"
              : null),
        kavitaRelay: new URLSearchParams(location.search).has("kavitarelay") && kavitaUrl === null && (relayTaken || !new URLSearchParams(location.search).has("kavitamain")),
      };
    }
    // `?demo=…&tracearrlogin` : Tracearr pas encore connecté ; la connexion Plex aboutit au premier relevé.
    // Préférences de l'interface gardées par Maku (config.json) : ici dans le stockage de session, qui survit au
    // rechargement de la page quand les tests vident le stockage du navigateur.
    case "ui_prefs":
      try {
        return JSON.parse(sessionStorage.getItem("demo.uiPrefs") ?? "null");
      } catch {
        return null;
      }
    case "ui_pref_set": {
      const prefs = JSON.parse(sessionStorage.getItem("demo.uiPrefs") ?? "{}");
      if (a.value == null) delete prefs[a.key];
      else prefs[a.key] = a.value;
      sessionStorage.setItem("demo.uiPrefs", JSON.stringify(prefs));
      return null;
    }
    case "tracearr_start_login":
      // Un compte Jellyfin ne passe jamais par Plex.
      if (new URLSearchParams(location.search).has("plugin")) throw new Error("Tracearr : pas de connexion Plex pour un compte Jellyfin");
      return { handle: "demo", authUrl: "https://app.plex.tv/auth" };
    case "tracearr_poll_login":
      tracearrLoggedIn = true;
      return "done";
    // Compte Jellyfin (`?demo=…&plugin`) : Quick Connect validé par Maku, sans navigateur.
    case "tracearr_jellyfin_login":
      tracearrLoggedIn = true;
      return null;
    // Compte Emby (`&emby`) : identifiant et mot de passe, vérifiés par Tracearr (« secret » est le bon).
    case "tracearr_emby_login":
      (window as unknown as { __tracearrEmby: unknown[] }).__tracearrEmby.push({ username: a.username, password: a.password });
      if (a.password !== "secret") throw new Error("Tracearr : Invalid username or password");
      tracearrLoggedIn = true;
      return null;
    case "tracearr_configure":
      invitedTracearr = String(a.url);
      return null;
    // Invitation : connecté tout de suite avec Plex ou le plugin ; sinon (`&emby`, `&jellyfin`) l'adresse attend un compte.
    case "seerr_invited": {
      const params = new URLSearchParams(location.search);
      const account = params.has("emby") || params.has("jellyfin");
      if (account) invitedSeerr.pending = String(a.url);
      else invitedSeerr = { url: String(a.url), pending: null };
      return !account;
    }
    case "seerr_configure":
      invitedSeerr = { url: String(a.url), pending: null };
      return null;
    case "seerr_configure_jellyfin":
      if (a.password !== "secret") throw new Error("Seerr a refusé la connexion (401 Unauthorized).");
      invitedSeerr = { url: String(a.url), pending: null };
      return null;
    // Téléchargements de l'appareil (`?demo=telechargements`) : une playlist, deux saisons d'une série et un film.
    case "offline_list":
      // `&aucun-telechargement` : rien sur l'appareil.
      return { dir: "/demo", items: new URLSearchParams(location.search).has("aucun-telechargement") ? [] : offlineItems };
    case "offline_remove":
      offlineItems = offlineItems.filter((d) => d.id !== a.id);
      return null;
    case "offline_allowed":
      // `&sans-droit` : l'administrateur n'a pas donné le droit de télécharger.
      return !new URLSearchParams(location.search).has("sans-droit");
    // Ordinateur : un téléchargement lu par mpv (les tests relisent les demandes).
    case "offline_play":
      offlinePlays.push({ id: a.id });
      return { session: "demo-offline", title: offlineItems.find((d) => d.id === a.id)?.title ?? "", subtitle: null, embedded: true, under: false };
    case "offline_play_music":
      offlinePlays.push({ ids: a.ids, index: a.index });
      return "offline-music";
    case "offline_add":
    {
      const requests = a.requests as ({ ratingKey: string; quality: string } & Record<string, unknown>)[];
      offlinePlays.push({ add: requests.map((r) => `${r.ratingKey}:${r.quality}`), images: requests.map((r) => [r.poster, r.cover]) });
      // En file d'attente, comme sur l'appareil : la fiche montre aussitôt l'avancement.
      const added = requests.map((r) => offlineItem({ ...r, id: `dl-${r.ratingKey}`, status: "queued", done: 0 }));
      offlineItems = [...offlineItems.filter((d) => !added.some((n) => n.id === d.id)), ...(added as unknown as typeof offlineItems)];
      return added;
    }
    // Liste de visionnage du compte Plex (menu d'un film ou d'une série).
    case "plex_watchlisted":
      return watchlist.has(a.guid);
    case "plex_set_watchlist":
      if (a.on) watchlist.add(a.guid);
      else watchlist.delete(a.guid);
      return null;
    // `?demo=…&relay` : un relais Maku Server trouvé à côté du serveur (Réglages › Services).
    // « Changer de serveur », avec `&deconnecte&premier` : retour à l'écran de connexion.
    case "plex_forget_server":
      demoEntered = demoServer = null;
      return null;
    case "plex_servers":
      return [
        { name: "Maison", machineId: "maison", owned: true, owner: null, ownerThumb: null },
        { name: "Chalet", machineId: "chalet", owned: false, owner: "Camille", ownerThumb: null },
      ];
    case "plex_select_server":
      demoServer = `plex:${a.machineId}`;
      return "Maison";
    case "resume_plex":
      if (demoHas("premier")) demoEntered = "plex";
      return null;
    case "resume_jellyfin": {
      const account = keptAccounts.find((x) => x.key === a.account);
      (window as unknown as { __resumed: unknown }).__resumed = a.account;
      // « Léo » : sa session a été fermée par le serveur.
      if (demoHas("comptes") && a.account === "jellyfin:maison#2") {
        keptAccounts = keptAccounts.map((x) => (x.key === a.account ? { ...x, expired: true } : x));
        throw new Error("Ta session Jellyfin a expiré : reconnecte-toi.");
      }
      if (a.account === "jellyfin:chalet#4") throw new Error("Le serveur ne répond pas.");
      if (demoHas("premier")) demoEntered = account?.emby ? "emby" : "jellyfin";
      keptCurrent = String(a.account);
      return null;
    }
    case "jellyfin_accounts":
      keptAccounts = keptAccounts.map((x) => ({ ...x, user: x.user ?? "Noé" }));
      return keptAccounts;
    case "jellyfin_forget_account":
      keptAccounts = keptAccounts.filter((x) => x.key !== a.account);
      return keptAccounts;
    // « Maku Server est déjà installé » : `maku.exemple.fr` est le bon, `autre.exemple.fr` celui d'un autre serveur.
    case "relay_use": {
      const url = String(a.url);
      if (url.includes("autre")) throw new Error("Un Maku Server répond à cette adresse, mais il est relié à un autre serveur que Maison.");
      if (!url.includes("maku.exemple.fr")) throw new Error("Aucun Maku Server ne répond à cette adresse. Vérifie-la, et qu'il est bien démarré.");
      const base = "https://maku.exemple.fr";
      const plex = demoEntered ? demoEntered === "plex" : !demoHas("jellyfin") && !demoHas("emby");
      if (plex) invitedSeerr.url = `${base}/seerr`;
      else invitedSeerr.pending = `${base}/seerr`;
      invitedTracearr = `${base}/tracearr`;
      return { url: base, seerr: true, tracearr: true, plugin: false, applied: true };
    }
    case "relay_discover":
      // `&relaisvide` : Maku Server est là, sans Seerr ni Tracearr.
      if (demoHas("relaisvide")) return { url: "http://serveur.local:32700", seerr: false, tracearr: false, applied: false };
      if (new URLSearchParams(location.search).has("plugin")) return { url: "http://jellyfin.local:8096/Maku", seerr: true, tracearr: true, plugin: true, applied: false };
      return new URLSearchParams(location.search).has("relay")
        ? { url: "http://serveur.local:32700", seerr: true, tracearr: true, applied: false }
        : null;
    case "plex_person_items":
      // Démo : chaque personne joue dans une partie du catalogue fictif.
      return [...movies, ...shows].filter((_, i) => i % 3 === Number(a.id) % 3);
    // Utilisateurs du serveur (Dashboard › Utilisateurs) : deux amis fictifs, l'un avec toutes les bibliothèques.
    case "plex_server_libraries":
      return SECTIONS.map((x, i) => ({ id: i + 1, key: x.key, title: x.title, kind: x.kind, shared: true }));
    // Admin › Utilisateurs d'un serveur Jellyfin (`&plugin&admin`) ; `&droits-hs` (ou `__refuserDroits`) : le serveur refuse le changement.
    case "jellyfin_users":
      return jellyfinUsers.map((u) => ({ ...u }));
    case "jellyfin_access_folders":
      return SECTIONS.map((x, i) => ({ id: `f${i + 1}`, title: x.title, kind: ({ movie: "movies", show: "tvshows", artist: "music" } as Record<string, string>)[x.kind] ?? null }));
    case "jellyfin_user_libraries":
      if ((window as { __refuserDroits?: boolean }).__refuserDroits) throw new Error("Le serveur a refusé le changement");
      jellyfinDownloadChanges.push({ userId: a.userId, all: a.all, libraries: a.libraryIds });
      return null;
    // Tableau de bord d'un serveur Jellyfin ou Emby (administrateur).
    case "jellyfin_server_overview": {
      const emby = new URLSearchParams(location.search).has("emby");
      const disk = (used: number) => (emby ? { usedBytes: null, freeBytes: null } : { usedBytes: used, freeBytes: 1.1e12 });
      return {
        name: "Maison",
        version: emby ? "4.9.1.80" : "10.11.4",
        os: "Linux",
        pendingRestart: !emby,
        updateAvailable: emby,
        paths: [
          { id: "cache", path: "/cache", ...disk(2.8e11) },
          { id: "programData", path: "/config", ...disk(2.8e11) },
          { id: "log", path: "/config/log", ...disk(2.8e11) },
          { id: "transcode", path: "/cache/transcodes", ...disk(2.8e11) },
        ],
        counts: { movies: movies.length, series: shows.length, episodes: shows.length * 10, albums: albums.length, songs: albums.length * 9 },
      };
    }
    case "jellyfin_activity": {
      const at = (h: number) => Date.now() - h * 3600_000;
      return {
        recent: [
          { id: 7, name: "Hugo a commencé « La Dernière Orbite »", overview: "Salon · Maku", kind: "VideoPlayback", severity: "Information", dateMs: at(0.2), userThumb: avatar("Hugo") },
          { id: 6, name: "Camille s'est connectée depuis Maku", overview: null, kind: "SessionStarted", severity: "Information", dateMs: at(2), userThumb: avatar("Camille") },
        ],
        alerts: [
          { id: 5, name: "Extension Sous-titres installée", overview: "Version 2.1.0", kind: "PluginInstalled", severity: "Information", dateMs: at(30), userThumb: null },
          { id: 4, name: "Échec de « Télécharger les sous-titres manquants »", overview: null, kind: "ScheduledTaskFailed", severity: "Error", dateMs: at(26), userThumb: null },
        ],
      };
    }
    case "jellyfin_scheduled_tasks":
      return demoTasks.map((x) => ({ ...x }));
    case "jellyfin_run_task": {
      jellyfinAdminCalls.push({ run: a.id });
      const task = demoTasks.find((x) => x.id === a.id);
      if (task) Object.assign(task, { running: true, progress: 5 });
      return null;
    }
    case "jellyfin_refresh_libraries":
    case "jellyfin_restart":
    case "jellyfin_shutdown":
      jellyfinAdminCalls.push({ action: cmd.replace("jellyfin_", "") });
      return null;
    case "jellyfin_send_message":
      jellyfinAdminCalls.push({ message: a.sessionId, text: a.text });
      return null;
    case "jellyfin_user_download": {
      if (new URLSearchParams(location.search).has("droits-hs") || (window as { __refuserDroits?: boolean }).__refuserDroits) throw new Error("Le serveur a refusé le changement");
      const u = jellyfinUsers.find((x) => x.id === a.userId);
      if (u) u.canDownload = a.allowed as boolean;
      jellyfinDownloadChanges.push({ userId: a.userId, allowed: a.allowed });
      return null;
    }
    case "plex_users": {
      const libs = (shared: boolean[]) => SECTIONS.map((x, i) => ({ id: i + 1, key: x.key, title: x.title, kind: x.kind, shared: shared[i] }));
      const user = (n: number, name: string, all: boolean, shared: boolean[]) => ({
        shareId: n, userId: 100 + n, name, username: name.toLowerCase(), email: `${name.toLowerCase()}@exemple.fr`, thumb: null,
        home: false, pending: false, allLibraries: all, libraries: libs(shared), allowSync: all, allowCameraUpload: false,
        allowChannels: false, allowSubtitleAdmin: false, filterMovies: "", filterTelevision: "", filterMusic: "",
      });
      return [user(1, "Camille", true, [true, true, true]), user(2, "Hugo", false, [true, true, false])];
    }
    // `?demo=…&admin` : la démo en administrateur (collections intelligentes…).
    case "plex_is_admin":
      return new URLSearchParams(location.search).has("admin");
    case "server_sections":
    case "plex_sections":
      return SECTIONS.map(({ key, title, kind }) => ({ key, title, kind }));
    // `__marque` (tests) : le contenu des bibliothèques vient de changer.
    case "library_marks":
      return Object.fromEntries(SECTIONS.map((s) => [s.key, String((window as { __marque?: number }).__marque ?? 0)]));
    case "plex_home":
      // `__accueilSuivant` (tests) : le serveur a changé entre deux visites de l'accueil, le premier titre à suivre est fini.
      return {
        onDeck: (window as { __accueilSuivant?: boolean }).__accueilSuivant ? onDeck.slice(1) : onDeck,
        recentlyAdded: [...movies.slice(6), ...shows.slice(0, 4), ...movies.slice(0, 4)],
      };
    case "plex_section_hubs":
      return hubs(a.key);
    case "plex_section_items": {
      // `__accueilSuivant` (tests) : le dernier ajout d'une bibliothèque a été retiré entre deux visites de l'accueil.
      const all = sectionList(a).slice((window as { __accueilSuivant?: boolean }).__accueilSuivant ? 1 : 0);
      return { items: all.slice(Number(a.start ?? 0), Number(a.start ?? 0) + Number(a.size ?? all.length)), total: all.length };
    }
    // Comme Plex : les titres comptés par première lettre (chiffres et symboles sous « # »), dans l'ordre alphabétique.
    // Jellyfin et Emby (`&plugin`, `&emby`) : comme Maku pour eux (jellyfin.rs, `letter_runs`), les suites de titres de
    // même initiale dans l'ordre de la liste, initiale accentuée gardée telle quelle.
    case "plex_first_characters": {
      const q = new URLSearchParams(location.search);
      if (q.has("plugin") || q.has("emby")) {
        const runs: { letter: string; size: number }[] = [];
        for (const m of sectionList({ ...a, sort: null })) {
          const c = m.title.trim().charAt(0).toUpperCase();
          const letter = c.toLowerCase() !== c ? c : "#";
          const last = runs[runs.length - 1];
          if (last?.letter === letter) last.size++;
          else runs.push({ letter, size: 1 });
        }
        return runs;
      }
      const counts = new Map<string, number>();
      for (const m of sectionList({ ...a, sort: null })) {
        const c = m.title.normalize("NFD").replace(/[̀-ͯ]/g, "").charAt(0).toUpperCase();
        const l = c >= "A" && c <= "Z" ? c : "#";
        counts.set(l, (counts.get(l) ?? 0) + 1);
      }
      return [...counts].sort(([x], [y]) => (x === "#" ? -1 : y === "#" ? 1 : x.localeCompare(y))).map(([letter, size]) => ({ letter, size }));
    }
    // Tableau de bord (administrateur) : une lecture en cours, le débit, les statistiques et l'historique fictifs.
    case "plex_sessions":
      return [{ sessionId: "demo1", user: "Hugo", userThumb: avatar("Hugo"), title: movies[3].title, subtitle: String(movies[3].year), poster: movies[3].poster, progressMs: 41 * MIN, durationMs: 112 * MIN, state: "playing", player: new URLSearchParams(location.search).has("plugin") || new URLSearchParams(location.search).has("emby") ? "TV du salon · Maku" : "TV du salon · Plex for Samsung", local: false, transcode: false, bandwidthKbps: 8200, music: false },
        { sessionId: "demo2", user: "Camille", userThumb: avatar("Camille"), title: albums[0].title, subtitle: `${albums[0].subtitle ?? ""} — ${albums[0].title}`, poster: albums[0].poster, progressMs: 95_000, durationMs: 214_000, state: "paused", player: "Téléphone Android · Pixel 8 · Maku", local: true, transcode: false, bandwidthKbps: 320, music: true },
      ];
    case "library_action":
      if (a.action === "delete") SECTIONS.splice(SECTIONS.findIndex((s) => s.key === a.key), 1);
      return null;
    case "library_settings": {
      const plex = !new URLSearchParams(location.search).has("plugin") && !new URLSearchParams(location.search).has("emby");
      const title = SECTIONS.find((s) => s.key === a.key)!.title;
      const options = [
        { id: "enableCinemaTrailers", label: "Activer les bandes-annonces", summary: "Avant le film, des bandes-annonces.", kind: "bool", value: "1", default: "1", advanced: false, group: "", options: [] },
        { id: "collectionMode", label: "Collections", summary: "", kind: "int", value: "2", default: "2", advanced: false, group: "", options: [["0", "Désactivées"], ["2", "Afficher les collections"]] },
      ];
      return { title, folders: [`/media/${title}`], options: plex ? options : [] };
    }
    case "library_edit":
      SECTIONS.find((s) => s.key === a.key)!.title = String(a.title);
      return null;
    case "server_folders":
      return a.path ? ["Archives", "Nouveautés"].map((title) => ({ title, path: `${a.path}/${title}` })) : [{ title: "media", path: "/media" }, { title: "mnt", path: "/mnt" }];
    case "plex_prefs":
      return [
        { id: "FriendlyName", label: "Nom d'usage", summary: "Le nom du serveur sur les autres appareils du réseau.", kind: "text", value: "", default: "", advanced: false, group: "general", options: [] },
        { id: "logDebug", label: "Envoyer les rapports de crash", summary: "Aide à améliorer le serveur.", kind: "bool", value: "false", default: "false", advanced: false, group: "general", options: [] },
        { id: "PushNotifications", label: "Notifications push", summary: "Autorise le serveur à envoyer des notifications aux appareils mobiles.", kind: "bool", value: "true", default: "false", advanced: false, group: "general", options: [] },
        { id: "ButlerUpdateChannel", label: "Canal de mise à jour", summary: "", kind: "text", value: "16", default: "16", advanced: false, group: "general", options: [["16", "Public"], ["8", "Beta"]] },
        { id: "LogVerbose", label: "Journal détaillé", summary: "Note plus d'événements dans le journal du serveur.", kind: "bool", value: "false", default: "false", advanced: true, group: "general", options: [] },
        { id: "ManualPortMappingPort", label: "Port public", summary: "Port ouvert sur la box pour l'accès à distance.", kind: "int", value: "32400", default: "32400", advanced: false, group: "network", options: [] },
      ];
    case "plex_stop_session":
      jellyfinAdminCalls.push({ stop: a.sessionId, reason: a.reason });
      return null;
    case "plex_bandwidth": {
      const end = Math.floor(Date.now() / 1000);
      const points = Array.from({ length: 20 }, (_, i) => [
        { at: end - (19 - i) * 6, lan: false, bytes: (4 + Math.sin(i / 2) * 2) * 6e6 / 8, accountId: 2 },
        { at: end - (19 - i) * 6, lan: true, bytes: (1 + Math.cos(i / 3)) * 6e6 / 8, accountId: 1 },
      ]).flat();
      return { points, accounts: demoAccounts };
    }
    case "plex_media_stats": {
      const end = Math.floor(Date.now() / 1000);
      const entries = Array.from({ length: 4 }, (_, i) => [
        { at: end - i * 7 * 86400, accountId: 1, kind: 10, count: 40 - i * 5, duration: (30 - i * 4) * 3600 },
        { at: end - i * 7 * 86400, accountId: 1, kind: 4, count: 6, duration: 5 * 3600 },
        { at: end - i * 7 * 86400, accountId: 2, kind: 1, count: 3, duration: 6 * 3600 },
        { at: end - i * 7 * 86400, accountId: 2, kind: 4, count: 9, duration: (8 + i) * 3600 },
      ]).flat();
      return { entries, accounts: demoAccounts };
    }
    case "plex_history": {
      const f = a.filter as { since: number; account: number | null; section: string | null; item: string | null; start: number; size: number };
      const list = demoPlays()
        .filter((e) => e.viewedAt >= f.since && (f.account === null || e.accountId === f.account) && (f.section === null || e.section === f.section) && (f.item === null || e.ratingKey === f.item || e.owner === f.item))
        .sort((x, y) => y.viewedAt - x.viewedAt);
      const devices = [{ id: 7, name: "Salon", platform: "Android" }, { id: 8, name: "Bureau", platform: "Windows" }];
      // Au plus 120 par réponse : une liste entière se lit toujours en plusieurs fois.
      return { entries: list.slice(f.start, f.start + Math.min(f.size, 120)), total: list.length, accounts: f.start ? [] : demoAccounts, devices: f.start ? [] : devices };
    }
    case "plex_top_titles": {
      const source = { 1: movies, 2: shows, 8: artists }[a.kind as 1 | 2 | 8];
      const list = demoPlays().filter((e) => e.viewedAt >= Number(a.since) && (a.account === null || e.accountId === a.account));
      return source
        .map((m) => ({ m, mine: list.filter((e) => e.ratingKey === m.ratingKey || e.owner === m.ratingKey) }))
        .filter(({ mine }) => mine.length)
        // Le deuxième film : un compteur plus grand que l'historique, comme le donne parfois Plex.
        .map(({ m, mine }) => ({ ratingKey: m.ratingKey, title: m.title, poster: m === artists[2] ? null : m.poster, backdrop: m.backdrop, plays: mine.length + (m === movies[1] ? 3 : 0), users: new Set(mine.map((e) => e.accountId)).size }))
        .sort((x, y) => y.plays - x.plays)
        .slice(0, 6);
    }
    case "plex_resources": {
      const end = Math.floor(Date.now() / 1000);
      return Array.from({ length: 25 }, (_, i) => ({ at: end - (24 - i) * 5, cpu: 6 + Math.sin(i / 2) * 4, hostCpu: 22 + Math.sin(i / 3) * 9, memory: 1.2, hostMemory: 56 + Math.sin(i / 5) }));
    }
    case "plex_collection_items":
      return a.ratingKey === collections[0].ratingKey ? movies.filter((m) => m.genres.includes("Science-fiction")) : movies.slice(4, 8);
    // `?demo=…&nocollections` : une bibliothèque de films sans collection (l'onglet disparaît).
    case "plex_collections":
      return a.key === "1" && !new URLSearchParams(location.search).has("nocollections") ? collections : [];
    case "plex_genres":
      return genres(a.key, a.kind);
    case "plex_section_filters":
      return {
        filters: [
          { id: "unwatched", title: "Unwatched", boolean: true },
          { id: "inProgress", title: "In Progress", boolean: true },
          { id: "genre", title: "Genre", boolean: false },
          { id: "year", title: "Year", boolean: false },
        ],
        sorts: [
          { key: "titleSort", title: "Title", desc: false },
          { key: "year", title: "Year", desc: true },
          { key: "audienceRating", title: "Audience Rating", desc: true },
        ],
        fields: [
          { key: "title", title: "Title", kind: "string" },
          { key: "year", title: "Year", kind: "integer" },
          { key: "genre", title: "Genre", kind: "tag" },
          { key: "unwatched", title: "Unwatched", kind: "boolean" },
        ],
        operators: [
          { kind: "string", ops: [{ key: "=", title: "contains" }, { key: "!=", title: "does not contain" }, { key: "==", title: "is" }] },
          { kind: "integer", ops: [{ key: "=", title: "is" }, { key: ">>=", title: "is greater than" }, { key: "<<=", title: "is less than" }] },
          { kind: "tag", ops: [{ key: "=", title: "is" }, { key: "!=", title: "is not" }] },
          { kind: "boolean", ops: [{ key: "=", title: "is" }] },
        ],
      };
    case "plex_create_smart_collection":
    case "plex_create_collection_with":
      return "";
    case "plex_add_many_to_collection":
      return null;
    case "plex_update_smart_collection":
      return null;
    case "plex_smart_collection": {
      const smart = collections.find((c) => c.ratingKey === a.ratingKey)?.smart === true;
      return smart
        ? { sectionKey: "1", title: "Science-fiction", content: "/library/sections/1/all?type=1&sort=year:desc&genre=Science-fiction", smart: true, sort: 0 }
        : { sectionKey: "1", title: "Soirées d'été", content: "", smart: false, sort: 2 };
    }
    case "plex_set_collection_sort":
    case "plex_move_in_collection":
      return null;
    case "plex_convert_collection":
      return a.ratingKey;
    case "plex_filter_values": {
      const pool = a.key === "2" ? shows : movies;
      const names = a.filter === "year" ? [...new Set(pool.map((m) => String(m.year)))].sort().reverse() : [...new Set(pool.flatMap((m) => m.genres))].sort();
      return names.map((n) => ({ id: n, title: n }));
    }
    case "plex_playlists":
      return playlists;
    // Corriger l'association : quelques titres proches, le premier presque sûr ; « Associer » renomme le titre.
    case "plex_matches": {
      const it = findItem(a.ratingKey);
      const name = (a.title as string | null)?.trim() || it?.title || "";
      const year = (a.year as number | null) ?? it?.year ?? 2024;
      // Artiste ou album : MusicBrainz, sans image ; l'album avec son artiste, comme Plex.
      if (it?.kind === "album" || it?.kind === "artist") {
        const artist = (a.artist as string | null)?.trim() || it.showTitle || null;
        return [
          [name, 2026, 50, "Album · 12 titres"],
          [`${name} (édition deluxe)`, 2027, 44, "Album · 18 titres"],
        ].map(([n, y, score, summary], i) => ({ guid: `mbid://demo/${a.ratingKey}/${i}`, name: n, year: y, score, thumb: null, summary, artist: it.kind === "album" ? artist : null }));
      }
      const kind = it?.kind === "show" ? "Série" : "Film";
      return [
        [name, year, 98, "La version exacte du fichier, d'après son nom et son année."],
        [`${name} : Le Retour`, year + 3, 71, "La suite, sortie trois ans plus tard."],
        [`${name} (version restaurée)`, year - 20, 54, "Le premier film du même nom, restauré en 4K."],
        [`Les Héritiers de ${name}`, year + 1, 38, "Une histoire voisine, dans le même univers."],
      ].map(([n, y, score, summary], i) => ({ guid: `plex://demo/${a.ratingKey}/${i}`, name: n, year: y, score, thumb: poster(String(n), kind), summary }));
    }
    case "plex_fix_match": {
      const it = findItem(a.ratingKey);
      if (it) Object.assign(it, { title: a.name, year: a.year ?? it.year });
      return null;
    }
    case "plex_unmatch":
      return null;
    // « Modifier » : le titre et le résumé, et les logos proposés (un seul peut être choisi).
    case "plex_edit_info": {
      const it = findItem(a.ratingKey);
      const field = (name: string, label: string, input: string, value: string) => ({ name, label, input, value, locked: false });
      return {
        ratingKey: a.ratingKey,
        kind: it?.kind ?? "movie",
        title: it?.title ?? "",
        fields: [field("title", "Titre", "text", it?.title ?? ""), field("summary", "Résumé", "long", it?.summary ?? "")],
        genres: it?.genres ?? [],
        genresLocked: false,
        images: true,
      };
    }
    // « Modifier » une playlist ; `&membre` : un compte qui ne peut que la renommer (Jellyfin, sans l'administrer).
    case "playlist_info": {
      const it = playlists.find((p) => p.ratingKey === a.playlist)!;
      const member = new URLSearchParams(location.search).has("membre");
      const field = (name: string, label: string, input: string, value: string) => ({ name, label, input, value, locked: false });
      return {
        ratingKey: a.playlist,
        kind: "playlist",
        title: it.title,
        fields: [field("title", "Titre", "text", it.title), ...(member ? [] : [field("summary", "Résumé", "long", it.summary ?? "")])],
        genres: null,
        genresLocked: false,
        images: !member,
      };
    }
    case "edit_playlist": {
      const it = playlists.find((p) => p.ratingKey === a.playlist)!;
      if (a.title !== null) it.title = a.title;
      if (a.summary !== null) it.summary = a.summary;
      return null;
    }
    case "playlist_covers": {
      const now = playlists.find((p) => p.ratingKey === a.playlist)!.poster!;
      return [...new Set([now, demoLogo("#4af", "AUTRE POCHETTE")])].map((p) => ({ key: p, preview: p, selected: p === now, provider: null }));
    }
    case "set_playlist_cover":
      playlists.find((p) => p.ratingKey === a.playlist)!.poster = String(a.url);
      return null;
    case "upload_playlist_cover":
      playlists.find((p) => p.ratingKey === a.playlist)!.poster = `data:image/png;base64,${a.data}`;
      return null;
    case "plex_images":
      // Pochettes d'un album : deux au choix, celle du moment et une autre.
      if (a.kind === "posters" && albums.some((x) => x.ratingKey === a.ratingKey)) {
        const now = findItem(a.ratingKey)!.poster!;
        const other = demoLogo("#4af", "AUTRE POCHETTE");
        return [...new Set([now, other])].map((p) => ({ key: p, preview: p, selected: p === now, provider: null }));
      }
      if (a.kind !== "clearLogos") return [];
      return ["#fff", "#f4c542", "#111"].map((color) => ({ key: demoLogo(color), preview: demoLogo(color), selected: demoLogo(color) === (chosenLogo ?? findItem(a.ratingKey)?.logo), provider: "tmdb" }));
    case "plex_set_image": {
      const it = findItem(a.ratingKey);
      if (it && a.kind === "clearLogos") it.logo = chosenLogo = String(a.url);
      // (Un morceau n'est pas trouvé ici : comme chez Plex, sa propre image ne changerait rien à l'écran.)
      if (it && a.kind === "posters") it.poster = String(a.url);
      return null;
    }
    // Logo en ligne : partout, sauf à la place de celui qu'on a choisi.
    case "plex_remote_logo":
      return a.logo && a.logo === chosenLogo ? null : demoLogo("#f00", "EN LIGNE");
    case "plex_metadata":
      return detail(a.ratingKey);
    // Le son des titres, du meilleur au pire selon leur place dans l'album.
    case "audio_formats": {
      const f = (codec: string, bitrateKbps: number, samplingRate = 44100, bitDepth: number | null = null) => ({ codec, bitrateKbps, channels: 2, samplingRate, bitDepth });
      const all = [f("flac", 2400, 96000, 24), f("flac", 900, 44100, 16), f("mp3", 320), f("opus", 138, 48000), f("mp3", 128)];
      return Object.fromEntries((a.keys as string[]).map((key) => [key, all[((givenTracks.get(key)?.index ?? 1) - 1) % all.length]]));
    }
    case "media_info":
      return { container: "mkv", codec: "eac3", bitrateKbps: 18400, channels: 6, samplingRate: 48000, bitDepth: null, sizeBytes: 17.6e9, durationMs: 128 * MIN, file: "/films/secret/film.mkv", addedAt: null, playCount: null, video: "4K (HEVC Main 10 HDR)", frameRate: "24p", audio: "Français (EAC3 5.1)", subtitles: 2 };
    // Connexion et appareil d'un signalement fait pendant une vidéo ; `&serveur-muet` : le serveur ne répond pas.
    case "playback_link":
      return new URLSearchParams(location.search).has("serveur-muet") ? new Promise((r) => setTimeout(() => r({ latencyMs: null, local: false, device: "Windows" }), 800)) : { latencyMs: 23, local: true, device: "Windows" };
    // `&sans-popularite` : un serveur qui ne connaît ni la popularité des titres, ni d'artistes proches.
    case "artist_extras": {
      const me = artists.findIndex((x) => x.ratingKey === a.ratingKey);
      const popular = children(a.ratingKey).flatMap((d, i) => tracksOf(d).slice(0, 4).map((tr, j) => ({ ...tr, ratingKey: `pop-${me}-${i}-${j}`, title: i ? `${tr.title} ${i + 1}` : tr.title })));
      const others = artists.filter((_, i) => i !== me);
      const bare = new URLSearchParams(location.search).has("sans-popularite");
      return { popular: popular.slice(0, 20), ranked: !bare, similar: bare ? [] : others.slice(0, 3), nearby: bare ? [] : others.slice(3) };
    }
    case "plex_related":
      return LONG ? Array.from({ length: 30 }, (_, i) => ({ ...movies[i % movies.length], ratingKey: `similaire-${i}`, title: `${movies[i % movies.length].title} ${i + 1}` })) : [];
    // Épisodes voisins dans leur saison (bouton suivant, écran de fin).
    case "plex_adjacent": {
      const eps = [...seasonEpisodes.values()].find((l) => l.some((e) => e.ratingKey === a.ratingKey)) ?? [];
      const i = eps.findIndex((e) => e.ratingKey === a.ratingKey);
      return { prev: eps[i - 1]?.ratingKey ?? null, next: i >= 0 ? (eps[i + 1]?.ratingKey ?? null) : null };
    }
    case "plex_children":
      return children(a.ratingKey);
    // Playlist : chaque titre a son entrée, pour l'en retirer (« Concentration » est intelligente : aucun ne se retire).
    case "playlist_choices":
      return doubles && playlists.filter((p) => p.title !== "Concentration");
    case "add_to_playlist":
      if (new URLSearchParams(location.search).has("ajout-refuse")) throw "Le serveur refuse l'ajout.";
      if (doubles) doubles.lists.get(a.playlist)!.push(doubles.put(givenTracks.get(a.ratingKey)!));
      return null;
    case "plex_tracks": {
      const fixed = doubles?.lists.get(a.ratingKey) ?? doubles?.albumTracks.get(a.ratingKey);
      if (fixed) return [...fixed];
      const kept = (list: Item[]) => list.filter((tr) => !deletedTracks.has(spotOf(tr)));
      const playlist = playlists.find((p) => p.ratingKey === a.ratingKey);
      if (!playlist || playlist.title === "Concentration") return kept(tracks(a.ratingKey));
      return kept(tracks(a.ratingKey))
        .map((tr, i) => ({ ...tr, playlistItemId: `${a.ratingKey}${i}` }))
        .filter((tr) => !removedEntries.has(tr.playlistItemId))
        .sort((x, y) => (movedEntries[a.ratingKey] ?? []).indexOf(x.playlistItemId) - (movedEntries[a.ratingKey] ?? []).indexOf(y.playlistItemId));
    }
    case "move_in_playlist": {
      const list = doubles?.lists.get(a.playlist);
      if (list) {
        const [moved] = list.splice(list.findIndex((tr) => tr.playlistItemId === a.entry), 1);
        list.splice(a.after ? list.findIndex((tr) => tr.playlistItemId === a.after) + 1 : 0, 0, moved);
        return null;
      }
      const order = ((handle("plex_tracks", { ratingKey: a.playlist })) as Item[]).map((tr) => tr.playlistItemId!).filter((e) => e !== a.entry);
      order.splice(a.after ? order.indexOf(a.after) + 1 : 0, 0, a.entry);
      movedEntries[a.playlist] = order;
      return null;
    }
    case "delete_title": {
      if (new URLSearchParams(location.search).has("suppression-refusee")) throw "Le serveur interdit de supprimer des fichiers.";
      for (const list of [playlists, albums]) {
        const at = list.findIndex((x) => x.ratingKey === a.ratingKey);
        if (at >= 0) list.splice(at, 1);
      }
      // Comme le serveur : le morceau quitte aussi son album et ses playlists.
      for (const list of doubles ? [...doubles.lists.values(), ...doubles.albumTracks.values()] : []) {
        const kept = list.filter((tr) => tr.ratingKey !== a.ratingKey && tr.albumKey !== a.ratingKey);
        list.splice(0, list.length, ...kept);
      }
      if (givenTracks.has(a.ratingKey)) deletedTracks.add(spotOf(givenTracks.get(a.ratingKey)));
      return null;
    }
    case "playlist_people":
      return [...people].sort((x, y) => +(x.shareId === null) - +(y.shareId === null)).map((p) => ({ ...p }));
    case "share_playlist": {
      if (a.who?.includes("inconnu")) throw "Compte introuvable";
      const known = people.find((p) => p.userId === a.userId && a.userId !== null);
      if (known) Object.assign(known, { shareId: 900 + known.userId!, pending: true });
      else people.push({ userId: null, name: a.who, username: a.who, thumb: null, home: false, shareId: 990, pending: true });
      return null;
    }
    case "unshare_playlist":
      Object.assign(people.find((p) => p.shareId === a.shareId)!, { shareId: null, pending: false });
      return null;
    case "remove_from_playlist":
      for (const list of doubles?.lists.values() ?? []) {
        const at = list.findIndex((tr) => tr.playlistItemId === a.entry);
        if (at >= 0) list.splice(at, 1);
      }
      removedEntries.add(a.entry);
      return null;
    case "plex_search":
      return [...movies, ...shows].filter((m) => m.title.toLowerCase().includes(String(a.query).toLowerCase()));
    case "plex_search_section": {
      const wanted = SECTIONS.find((s) => s.key === a.key)?.items ?? [];
      const all = a.kind === "artist" ? [...artists, ...albums, ...(doubles ? [...doubles.albumTracks.get(albums[0].ratingKey) ?? [], ...doubles.copies] : tracksOf(albums[0]))] : wanted;
      return all.filter((m) => m.title.toLowerCase().includes(String(a.query).toLowerCase()));
    }
    // Un artiste présent seulement sur une compilation (« Invités ») n'a pas de page. `&playlists=hs` : le serveur refuse ;
    // `&playlists=lentes` : il répond après le reste.
    case "plex_playlists_with": {
      const mode = new URLSearchParams(location.search).get("playlists");
      if (mode === "hs") throw new Error("Le serveur ne répond pas");
      if (mode === "lentes") return new Promise((r) => setTimeout(() => r([]), 1500));
      if (String(a.query) === "invités") return [playlists[0]];
      const q = ` ${String(a.query).trim().toLowerCase()}`;
      const holds = (p: Item) => (handle("plex_tracks", { ratingKey: p.ratingKey }) as Item[]).some((tr) => [tr.title, tr.subtitle].some((n) => ` ${n ?? ""}`.toLowerCase().includes(q)));
      return playlists.filter(holds);
    }
    case "artist_playlists":
      return playlists.filter((p) => (handle("plex_tracks", { ratingKey: p.ratingKey }) as Item[]).some((tr) => tr.subtitle === a.name));
    case "play":
      return { session: "demo", title: findItem(a.ratingKey)?.title ?? "", subtitle: null };
    case "release_notes": {
      const r = demoReleases[1];
      return { version: r.version, current: r.version, notes: r.notes, date: r.date, assetUrl: "", assetName: "", size: 0 };
    }
    // `&historique-hs` : GitHub ne répond pas.
    case "release_history":
      if (new URLSearchParams(location.search).has("historique-hs")) throw new Error("GitHub ne répond pas");
      return demoReleases;
    // `?demo=…&android` : Android, avec son lecteur natif (les tests fournissent le pont, `MakuBridge`) ; `&ios` :
    // l'iPad et l'iPhone (`webkit.messageHandlers.makuPlayer`).
    case "platform":
      // `&ordinateur` : Windows, avec mpv (téléchargements lus hors ligne par mpv).
      if (new URLSearchParams(location.search).has("ordinateur")) return "windows";
      // `&linux` : Linux, avec ses listes déroulantes dessinées par Maku.
      if (new URLSearchParams(location.search).has("linux")) return "linux";
      return ["android", "ios"].find((os) => new URLSearchParams(location.search).has(os)) ?? null;
    // Progression envoyée au serveur, et fin signalée à mpv : notées pour les tests.
    case "report_timeline":
      ((window as unknown as { __timelines?: unknown[] }).__timelines ??= []).push(a);
      // `__terminated` : l'administrateur a arrêté la lecture, avec ce message.
      return (window as unknown as { __terminated?: string }).__terminated ?? null;
    case "player_finished":
    case "player_stop":
      ((window as unknown as { __mpv?: string[] }).__mpv ??= []).push(cmd);
      return null;
    // Sous-titres cherchés en ligne (« Rechercher des sous-titres ») : `&sans-ajout`, le compte n'a pas ce droit ;
    // `&plugin` ou `&emby` : Jellyfin et Emby cherchent d'après la fiche, sans texte. Appels notés pour les tests.
    // Repères de la vidéo (intro, générique) : aucun en démo, mais une liste, comme le serveur.
    case "plex_markers":
      return [];
    case "subtitle_search_info": {
      const q = new URLSearchParams(location.search);
      return { allowed: !q.has("sans-ajout"), query: q.has("plugin") || q.has("emby") ? null : "La.Derniere.Orbite.2026.1080p.WEB-DL.mkv", tracks: q.has("plugin") || q.has("emby") ? null : [{ id: 21, autoSync: false }, { id: 22, autoSync: true }] };
    }
    case "subtitle_search":
      ((window as unknown as { __subSearch?: unknown[] }).__subSearch ??= []).push(a);
      return demoSubtitleResults(String(a.language));
    // Synchronisation automatique : `__syncRefused`, le serveur la refuse à ce compte. Appels notés pour les tests.
    case "subtitle_sync_check": {
      const w = window as unknown as { __subSync?: unknown[]; __syncRefused?: string };
      (w.__subSync ??= []).push(a);
      if (w.__syncRefused) throw new Error(w.__syncRefused);
      return null;
    }
    case "subtitle_add": {
      ((window as unknown as { __subAdd?: unknown[] }).__subAdd ??= []).push(a);
      const id = 50 + addedSubtitles.length;
      addedSubtitles.push({ id, label: `${new Intl.DisplayNames(["fr"], { type: "language" }).of(String(a.id).split("/")[3])} (SRT)`, selected: false });
      return id;
    }
    case "native_video":
      return { session: "demo-native", url: "demo://original", title: findItem(a.ratingKey)?.title ?? "", subtitle: null, offsetMs: 0, durationMs: 128 * 60_000, aid: null, sid: "auto", subFiles: [] };
    case "video_stream":
      return { session: "demo-conversion", url: `demo://conversion?copy=${a.copyVideo ? 1 : 0}`, title: findItem(a.ratingKey)?.title ?? "", subtitle: null, offsetMs: 0, durationMs: 128 * 60_000 };
    case "play_music":
      return { session: "demo-music", tracks: queue(a.ratingKey), index: 2 };
    // Musique entre appareils : `&appareils` (un PC joue), `&appareils=tel` (un téléphone joue), `&appareils=libre` (un PC
    // où rien ne joue). Les essais lisent `__remote.sent` et changent `__remote.devices` (puis `version`).
    case "remote_state":
      remoteDemo().states.push(a);
      return remoteDemo().on;
    case "remote_wait": {
      const r = remoteDemo();
      if (!r.on) return null;
      return (async () => {
        while (r.version <= a.since && !r.commands.length) await new Promise((done) => setTimeout(done, 20));
        return { version: r.version, devices: structuredClone(r.devices), commands: r.commands.splice(0) };
      })();
    }
    case "remote_command":
      remoteDemo().sent.push(a.order);
      return true;
    case "music_tracks_of":
      return queueOfKeys(a.keys);
    case "music_resume":
      remoteDemo().sent.push({ action: "(reprise ici)", ...a });
      return { session: "demo-resume", tracks: queueOfKeys(a.keys), index: a.index };
    // File d'un album, ou d'une playlist (deux titres de chacun des trois premiers albums, chacun avec sa pochette).
    case "music_queue": {
      const playlist = playlists.some((p) => p.ratingKey === a.ratingKey);
      return { session: "demo-music", tracks: playlist ? albums.slice(0, 3).flatMap((al) => queue(al.ratingKey).slice(0, 2)) : queue(a.ratingKey), index: 0 };
    }
    case "seerr_trending":
    case "seerr_slider":
    case "seerr_search":
      return seerr;
    case "seerr_discover":
      ((window as unknown as { __seerrDiscover?: unknown[] }).__seerrDiscover ??= []).push({ mediaType: a.mediaType, page: a.page, ...a.query });
      // `&toutvu` : cinq cents pages de titres, tous déjà sur le serveur.
      if (new URLSearchParams(location.search).has("toutvu"))
        return { results: Array.from({ length: 20 }, (_, i) => ({ ...seerr[0], tmdbId: a.page * 100 + i, status: 5 })), total: 10_000, pages: 500 };
      return discoverPage(a.mediaType, a.query, a.page);
    case "seerr_discover_genres":
      return SEERR_GENRES.map((name, i) => ({ id: i + 1, name, backdrop: scene(`${name} ${a.mediaType}`, 780, 440) }));
    // Le dernier n'a pas de logo : son nom le remplace.
    case "seerr_discover_companies":
      return COMPANIES.map((name, i) => ({ id: i + 1, name, logo: i === COMPANIES.length - 1 ? null : i === 2 ? emblem : wordmark(name) }));
    case "seerr_discover_providers":
      return ["A", "B", "C"].map((l, i) => ({ id: i + 1, name: `Plateforme ${l}`, logo: logo(l, i * 120) }));
    case "seerr_recent_requests":
      return seerr.filter((m) => m.status === 2 || m.status === 3 || m.status === 5);
    case "seerr_watchlist":
      return [...seerr].reverse();
    // L'avancement relu : il a progressé, puis le titre est arrivé.
    case "seerr_progress": {
      const m = seerr.find((x) => x.tmdbId === a.tmdbId)!;
      const w = window as unknown as { __seerrProgress?: number[] };
      (w.__seerrProgress ??= []).push(a.tmdbId);
      if (w.__seerrProgress.filter((id) => id === a.tmdbId).length > 1) return { status: 5, downloads: [] };
      return { status: m.status, downloads: arriving(m.title).map((d) => ({ ...d, sizeLeft: d.sizeLeft / 2 })) };
    }
    // Tout le monde peut signaler un problème, sauf avec `&sanssignaler` ; l'administrateur gère ceux des autres.
    case "seerr_issue_rights": {
      if ((window as unknown as { __seerrMuet?: boolean }).__seerrMuet) throw "Seerr ne répond pas";
      const q = new URLSearchParams(location.search);
      return { create: !q.has("sanssignaler"), manage: q.has("admin") };
    }
    // `film-502` : un film qui a déjà un signalement (`&signalements`).
    case "seerr_title":
      return a.ratingKey === "film-502" ? { mediaType: "movie", tmdbId: 502 } : { mediaType: "tv", tmdbId: 504 };
    case "seerr_open_issues":
      return issueList().filter((i) => !i.resolved).length;
    case "seerr_issues": {
      const list = issueList().filter((i) => i.resolved === (a.filter === "resolved"));
      return { results: list.slice(a.skip, a.skip + a.take).map(issueRights), total: list.length };
    }
    case "seerr_title_issues":
      return issueList().filter((i) => i.media?.tmdbId === a.tmdbId).map((i) => ({ ...issueRights(i), media: null }));
    case "seerr_issue_create": {
      const i = a.issue as NewIssue;
      ((window as unknown as { __seerrIssues?: unknown[] }).__seerrIssues ??= []).push(i);
      const me = { id: 1, name: "Camille", avatar: avatar("Camille") };
      const now = new Date().toISOString();
      const media = seerr.find((m) => m.tmdbId === i.tmdbId)!;
      const id = Math.max(0, ...issueList().map((x) => x.id)) + 1;
      demoIssues = [{ id, kind: i.kind, resolved: false, media, season: i.season, episode: i.episode, createdBy: me, createdAt: now, comments: [{ id: id * 10, user: me, message: i.message, createdAt: now, editable: true, deletable: false }], deletable: true }, ...issueList()];
      return null;
    }
    case "seerr_issue_comment": {
      const i = issueList().find((x) => x.id === a.id)!;
      i.comments = [...i.comments, { id: i.id * 10 + i.comments.length, user: { id: 1, name: "Camille", avatar: avatar("Camille") }, message: a.message, createdAt: new Date().toISOString(), editable: true, deletable: true }];
      return null;
    }
    case "seerr_issue_comment_edit":
      issueList().flatMap((i) => i.comments).find((c) => c.id === a.id)!.message = a.message;
      return null;
    case "seerr_issue_comment_delete":
      for (const i of issueList()) i.comments = i.comments.filter((c) => c.id !== a.id);
      return null;
    case "seerr_issue_delete":
      demoIssues = issueList().filter((i) => i.id !== a.id);
      return null;
    case "seerr_issue_resolve":
      issueList().find((x) => x.id === a.id)!.resolved = a.resolved;
      return null;
    case "seerr_related":
    case "seerr_person_credits":
      return [...seerr].reverse();
    case "seerr_details":
      return seerrDetail(a.tmdbId);
    case "seerr_tv_seasons":
      return [1, 2].map((n) => ({ seasonNumber: n, name: `Saison ${n}`, episodeCount: 8, status: n === 1 ? 5 : 0 }));
    // Administrateur de Seerr : avec `?demo=…&admin`, comme l'administrateur du serveur. `__seerrMuet` : il ne répond pas.
    case "seerr_can_manage":
      if ((window as unknown as { __seerrMuet?: boolean }).__seerrMuet) throw "Seerr ne répond pas";
      return new URLSearchParams(location.search).has("admin");
    case "seerr_request_counts": {
      const list = requestList();
      const n = (f: string) => list.filter((r) => requestMatches(r, f)).length;
      return { pending: n("pending"), processing: n("processing"), available: n("available"), total: list.length };
    }
    case "seerr_requests": {
      const list = requestList().filter((r) => requestMatches(r, a.filter));
      return { results: list.slice(a.skip, a.skip + a.take), total: list.length };
    }
    case "seerr_request_status":
    case "seerr_request_retry": {
      const r = requestList().find((x) => x.id === a.id)!;
      const approve = cmd === "seerr_request_retry" || a.approve;
      r.status = approve ? 2 : 3;
      r.media = { ...r.media, status: approve ? 3 : 0 };
      r.modifiedBy = { id: 1, name: "Camille", avatar: avatar("Camille") };
      return null;
    }
    case "seerr_request_delete":
      demoRequests = requestList().filter((x) => x.id !== a.id);
      return null;
    case "seerr_request_update": {
      const r = requestList().find((x) => x.id === a.id)!;
      r.serverId = a.changes.serverId;
      r.profileId = a.changes.profileId;
      r.profileName = ARR_PROFILES.find((p) => p.id === a.changes.profileId)?.name ?? null;
      r.rootFolder = a.changes.rootFolder;
      return null;
    }
    // `&avance` : le compte a droit aux « Options avancées » d'une demande (l'administrateur aussi).
    case "seerr_can_advanced":
      return ["avance", "admin"].some((p) => new URLSearchParams(location.search).has(p));
    // Les demandes envoyées, relues par les tests.
    case "seerr_request":
      ((window as unknown as { __seerrRequests?: unknown[] }).__seerrRequests ??= []).push(a);
      return null;
    // `&simple` : un seul serveur, un seul profil, un seul dossier (rien à choisir) ; `&animes` : un second Radarr,
    // déclaré avant celui par défaut.
    case "seerr_arr_servers":
      return a.mediaType === "tv"
        ? [{ id: 0, name: "Sonarr", is4k: false, isDefault: true }]
        : [
            ...(new URLSearchParams(location.search).has("animes") ? [{ id: 2, name: "Radarr animés", is4k: false, isDefault: false }] : []),
            { id: 0, name: "Radarr", is4k: false, isDefault: true },
            { id: 1, name: "Radarr 4K", is4k: true, isDefault: true },
          ];
    case "seerr_arr_options": {
      const folders = ARR_FOLDERS[a.mediaType as "movie" | "tv"];
      if (new URLSearchParams(location.search).has("simple")) return { profiles: ARR_PROFILES.slice(0, 1), rootFolders: folders.slice(0, 1), activeProfileId: 1, activeDirectory: folders[0].path };
      // Le serveur des animés a son propre profil par défaut.
      return { profiles: ARR_PROFILES, rootFolders: folders, activeProfileId: a.serverId === 2 ? 3 : 1, activeDirectory: folders[0].path };
    }
    case "tracearr_year":
      return demoYear(a.months as number[]);
    case "tracearr_year_art":
      return (a.wanted as { kind: string; title: string }[]).map((w) => {
        const i = [...artists, ...shows, ...movies].find((x) => x.kind === w.kind && x.title === w.title);
        return i ? { ratingKey: i.ratingKey, poster: i.poster, backdrop: i.backdrop } : null;
      });
    case "tracearr_dashboard":
      return dashboard;
    case "kavita_configure":
      kavitaUrl = String(a.url ?? "").trim() ? String(a.url).trim().replace(/\/home$/, "") : null;
      return kavitaUrl;
    case "kavita_libraries":
      return kavitaLibraries;
    // `&avenir` : des saisons en cours. Le premier épisode rendu est déjà sur le serveur, le dernier n'a pas de date.
    case "upcoming_episodes": {
      if (!new URLSearchParams(location.search).has("avenir")) return [];
      const in_ = (days: number, hour: number) => {
        const d = new Date();
        d.setDate(d.getDate() + days);
        d.setHours(hour, 0, 0, 0);
        return d;
      };
      const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const next = (episode: number, title: string | null, d: Date | null, hour = false) => ({
        episode, title, summary: episode === 11 ? "La station retrouve le contact, mais la voix au bout du fil n'est pas celle qu'on attendait." : null,
        still: episode === 11 ? scene("À venir 11", 480, 270) : null, date: d && day(d), at: d && hour ? d.toISOString() : null,
      });
      return [next(10, "Équinoxe", in_(1, 21)), next(11, "Rivage", in_(1, 21), true), next(12, "Les Veilleurs", in_(8, 21), true), next(13, "Contre-jour", in_(15, 21)), next(14, null, null)];
    }
    // `?demo=calendrier` ou `&calendrier` : un Maku Server qui propose le calendrier des sorties. `&calendriervide` :
    // rien de prévu ; `&calendrierpanne` : Sonarr ne répond pas. `&calendrierplex` : seulement avec le serveur Plex.
    case "calendar": {
      const q = new URLSearchParams(location.search);
      if (q.get("demo") !== "calendrier" && !q.has("calendrier") && !(q.has("calendrierplex") && demoEntered === "plex")) return null;
      if (q.has("calendriervide")) return { items: [], missing: [] };
      const items = demoCalendar();
      return q.has("calendrierpanne") ? { items: items.filter((i) => i.kind === "movie"), missing: ["sonarr"] } : { items, missing: [] };
    }
    case "kavita_relay": {
      if (!new URLSearchParams(location.search).has("kavitarelay")) return null;
      const changed = !relayTaken && new URLSearchParams(location.search).has("kavitamain");
      relayTaken = true;
      return { admin: true, changed };
    }
    case "kavita_admin":
      return { libraries: kavitaLibraries.map((l) => ({ id: l.id, name: l.name, type: l.kind === "manga" ? 0 : 2 })), users: kavitaGrants.map((g) => ({ ...g })), members: relayMembers() };
    case "kavita_admin_set": {
      const libraries = [...(a.libraries as number[])].sort((x, y) => x - y);
      let grant = kavitaGrants.find((g) => g.id === a.id);
      if (!grant && libraries.length) kavitaGrants.push((grant = { id: String(a.id), name: String(a.name), username: `${a.name}.${String(a.id).split(":")[1]}`, libraries }));
      if (grant) grant.libraries = libraries;
      return { id: a.id, name: a.name, libraries };
    }
    case "kavita_series": {
      // « added » : les dernières ajoutées d'abord (ici, l'ordre inverse) ; « reading » : celles en cours seulement.
      let list = kavitaSeries.filter((x) => x.libraryId === a.libraryId);
      if (a.sort === "added") list = [...list].reverse();
      if (a.sort === "reading") list = list.filter((x) => x.pagesRead > 0 && x.pagesRead < x.pages);
      const size = Number(a.size) || 60;
      return { items: list.slice((Number(a.page) - 1) * size, Number(a.page) * size), total: list.length };
    }
    // Comme Kavita : le nom de la série, ou son auteur (celui de toute la bibliothèque, ici).
    case "kavita_search": {
      const q = String(a.query ?? "").trim().toLowerCase();
      const library = kavitaSeries.filter((x) => x.libraryId === a.libraryId);
      return kavitaWriter(Number(a.libraryId)).toLowerCase().includes(q) ? library : library.filter((x) => x.name.toLowerCase().includes(q));
    }
    // Illustrations en ligne : seulement pour « Le Gardien des Marées » (un fond paysage et un logo).
    case "kavita_artwork":
      return a.name === "Le Gardien des Marées"
        ? {
            backdrop: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='1600' height='900'><rect width='1600' height='900' fill='%23246'/><circle cx='1200' cy='300' r='220' fill='%23fc6'/></svg>",
            logo: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='600' height='160'><text x='10' y='120' font-size='110' fill='white'>MARÉES</text></svg>",
          }
        : { backdrop: null, logo: null };
    // Comme Kavita : chaque initiale (en capitales, « # » pour le reste) et son nombre de séries, dans l'ordre.
    case "kavita_jump_bar": {
      const keys: { letter: string; size: number }[] = [];
      for (const x of kavitaSeries.filter((x) => x.libraryId === a.libraryId)) {
        const c = x.name.charAt(0).toUpperCase();
        const letter = /\p{L}/u.test(c) ? c : "#";
        const key = keys.find((k) => k.letter === letter);
        if (key) key.size++;
        else keys.push({ letter, size: 1 });
      }
      return keys;
    }
    case "kavita_mark_read": {
      const m = a.mark as { seriesId: number; volumeId?: number | null; chapterId?: number | null; read: boolean };
      kavitaMarks.push(m);
      const ids = m.chapterId ? [m.chapterId] : kavitaChapterIds(m.seriesId, m.volumeId ?? undefined);
      for (const c of ids) kavitaRead.set(c, m.read);
      if (!m.chapterId && !m.volumeId) {
        const series = kavitaSeries.find((x) => x.id === m.seriesId);
        if (series) series.pagesRead = m.read ? series.pages : 0;
      }
      return null;
    }
    case "kavita_details":
      return a.chapterId
        ? { pages: 20, words: 5400, hours: 0.4, bytes: 2_400_000, added: "2025-12-09T12:40:00", files: [`Chapitre ${Number(a.chapterId) % 100}.cbz`] }
        : { pages: 54, words: 0, hours: 0.9, bytes: 101_300_000, added: "2025-12-09T12:40:00", files: [`Volume ${Number(a.volumeId) % 100}.cbz`] };
    case "kavita_on_deck":
      return kavitaSeries.filter((x) => x.libraryId === a.libraryId && x.pagesRead > 0 && x.pagesRead < x.pages);
    case "kavita_series_detail": {
      const series = kavitaSeries.find((x) => x.id === a.seriesId) ?? kavitaSeries[0];
      const base = series.id * 100;
      return {
        series,
        // Un résumé long, en plusieurs paragraphes, pour la première série ; court pour les autres.
        summary:
          series.id === 11
            ? Array.from({ length: 9 }, (_, i) => `Chapitre ${i + 1} : une nuit, une lanterne de papier s'envole au-dessus des toits et entraîne avec elle toute une ville endormie.`).join("\n")
            : "Une série de démonstration, pour essayer la lecture.",
        libraryKind: kavitaLibraries.find((l) => l.id === series.libraryId)?.kind ?? "comic",
        volumes: [
          kavitaVolume(base + 1, "Volume 1", poster(`${series.name} 1`, ""), [kavitaChapter(base + 11, base + 1, "1", 20, 20), kavitaChapter(base + 12, base + 1, "2", 20, 20)]),
          kavitaVolume(base + 2, "Volume 2", poster(`${series.name} 2`, ""), [kavitaChapter(base + 13, base + 2, "3", 20, 5), kavitaChapter(base + 14, base + 2, "4", 20, 0)]),
          // Une BD au long cours : quinze volumes, de quoi trier et chercher un numéro.
          ...(series.libraryId === 3
            ? Array.from({ length: 13 }, (_, i) => i + 3).map((n) =>
                kavitaVolume(base + 20 + n, `Volume ${n}`, poster(`${series.name} ${n}`, ""), [kavitaChapter(9_000_000 + base + n, base + 20 + n, String(n + 2), 20, 0)]),
              )
            : []),
        ],
        // Comme Kavita : le titre reprend le numéro.
        // Le chapitre 6 en double (deux fichiers pour le même numéro), le second entamé : une seule ligne dans la fiche.
        chapters: [kavitaChapter(base + 15, base + 3, "5", 20, 0, "Chapitre 5"), kavitaChapter(base + 16, base + 3, "6", 20, 0), kavitaChapter(base + 17, base + 3, "6", 20, 10)],
        // Un hors-série dont le « numéro » est le nom du fichier, avec ses mentions : la série 11 y reprend sa lecture.
        specials: series.id === 11 ? [{ ...kavitaChapter(base + 18, base + 3, "Carnet de croquis (2021) [Digital-1920] (Atelier)", 20, 4, "Carnet de croquis (2021) [Digital-1920] (Atelier)"), special: true }] : [],
        continueChapter: series.id === 11 ? base + 18 : base + 13,
        writers: [kavitaWriter(series.libraryId)],
        genres: ["Aventure", "Fantastique"],
        year: 2019,
        status: series.libraryId === 1 ? "ongoing" : "completed",
        anilistId: null,
        color: "#3a6ea5",
      };
    }
    case "kavita_chapter": {
      const id = Number(a.chapterId);
      const seriesId = Math.floor(id / 100);
      const order = [11, 12, 13, 14, 15].map((n) => seriesId * 100 + n);
      const at = order.indexOf(id);
      const series = kavitaSeries.find((x) => x.id === seriesId) ?? kavitaSeries[0];
      return {
        chapterId: id, volumeId: seriesId * 100 + (at < 2 ? 1 : at < 4 ? 2 : 3), seriesId, libraryId: series.libraryId,
        libraryKind: kavitaLibraries.find((l) => l.id === series.libraryId)?.kind ?? "comic",
        seriesName: series.name, title: `Chapitre ${at + 1}`, pages: series.format === "epub" ? 4 : 20, format: series.format,
        pageUrl: series.format === "epub" ? `${KAVITA_DEMO}/api/Reader/image?chapterId=${id}&page={page}` : kavitaPage(id),
        resumePage: id % 100 === 13 ? (series.format === "epub" ? 1 : 5) : 0, nextChapter: order[at + 1] ?? -1, prevChapter: order[at - 1] ?? -1,
        // La 10e page est une double page (en largeur).
        wide: Array.from({ length: 20 }, (_, i) => i === 9),
      };
    }
    case "kavita_book_page":
      return epubSection(Number(a.page));
    case "kavita_book_toc":
      return [
        { title: "Ouverture", page: 0, part: "", children: [{ title: "La tempête", page: 1, part: "", children: [] }] },
        { title: "Note du gardien", page: 2, part: "note-1", children: [] },
        { title: "Épilogue", page: 3, part: "", children: [] },
      ];
    case "kavita_progress":
      kavitaSaved.push(a.progress as Record<string, unknown>);
      return null;
    // Mini lecteur : la fenêtre elle-même n'existe pas en démo ; ce qu'on lui demande est noté pour les tests.
    case "mini_open":
    case "mini_place":
    case "mini_close":
    case "mini_veil":
      ((window as unknown as { __mini?: unknown[] }).__mini ??= []).push({ cmd, ...a });
      return cmd === "mini_place" ? { x: 900, y: 500, width: 300 } : null;
    case "plugin:window|is_maximized":
      return maximized;
    case "plugin:window|toggle_maximize":
      maximized = !maximized;
      // La vraie fenêtre change de taille : elle l'annonce.
      emit("tauri://resize", { width: innerWidth, height: innerHeight });
      return null;
    case "plugin:window|is_fullscreen":
      return false;
    // Plein écran demandé par un lecteur : noté pour les tests.
    case "plugin:window|set_fullscreen":
      (window as unknown as { __fullscreen: unknown }).__fullscreen = a.value;
      return null;
    default:
      return null;
  }
}

/** Installe la simulation puis, une fois l'interface montée, ouvre la vue demandée. */
export async function installDemo(view: string): Promise<() => Promise<void>> {
  // `&logos` : les films ont un logo sur le serveur, et un autre en ligne ; les saisons et les épisodes, celui de leur série.
  if (new URLSearchParams(location.search).has("logos")) {
    for (const m of movies) Object.assign(m, { logo: demoLogo("#fff"), logoGuid: `plex://movie/${m.ratingKey}` });
    for (const e of [...showSeasons.values(), ...seasonEpisodes.values()].flat()) e.logo = demoLogo("#fff", "SERIE");
  }
  // `&imagesbloquees` : les affiches et les fonds des films et des séries sont sur un serveur que la page n'arrive pas à
  // joindre (certificat refusé par un vieux téléviseur, par exemple) ; Maku, lui, y arrive (`server_image`).
  if (new URLSearchParams(location.search).has("imagesbloquees")) {
    const at = (key: string, kind: string) => `${DEMO_BLOCKED}/photo/:/transcode?width=300&url=%2Flibrary%2Fmetadata%2F${key}%2F${kind}&X-Plex-Token=demo`;
    for (const m of [...movies, ...shows, ...onDeck]) Object.assign(m, { poster: at(m.ratingKey, "thumb"), backdrop: at(m.ratingKey, "art") });
  }
  mockWindows("main");
  // Barres des lecteurs : toujours là (captures, tests) ; le test des barres qui se rétractent règle son délai.
  (window as unknown as { __readerIdleMs?: number }).__readerIdleMs ??= 0;
  // Captures nettes : pas de fondu ni d'animation en cours au moment de la prise.
  const still = document.createElement("style");
  still.textContent = "*,*::before,*::after{transition:none!important;animation-duration:0s!important;animation-delay:0s!important}";
  document.head.append(still);
  // Tests : une commande peut être retardée ou mise en échec, pour jouer un serveur lent ou une session expirée
  // (`window.__demoHooks = { play: { delay: 600 }, tracearr_dashboard: { error: "SESSION_EXPIRED" } }` ; `delay` et
  // `error` peuvent être des fonctions des arguments de la commande).
  type Hook = { delay?: number | ((a: Args) => number); error?: string | ((a: Args) => string | null) };
  const hooks = () => (window as unknown as { __demoHooks?: Record<string, Hook> }).__demoHooks ?? {};
  // `&unifie` : le mode unifié, avec quatre serveurs inventés (Réglages › Compte l'active aussi sans cela).
  const answer = unifiedDemo(handle, movies);
  mockIPC(
    (cmd, args) => {
      const a = (args ?? {}) as Args;
      const hook = hooks()[cmd];
      if (!hook) return answer(cmd, a);
      const delay = typeof hook.delay === "function" ? hook.delay(a) : (hook.delay ?? 0);
      const error = typeof hook.error === "function" ? hook.error(a) : (hook.error ?? null);
      return new Promise((resolve, reject) => setTimeout(() => (error ? reject(error) : resolve(answer(cmd, a))), delay));
    },
    { shouldMockEvents: true },
  );
  // Adresses des fichiers de l'appareil (téléchargements), comme les donne Tauri.
  mockConvertFileSrc("windows");

  return async () => {
    const { go } = await import("./nav.svelte");
    const { player, playMusic, play, onStalled } = await import("./player.svelte");
    const music = () => playMusic(albums[0].ratingKey);
    switch (view) {
      // Accueil sans musique en cours (tests de l'interface).
      case "vide":
        return;
      case "serie":
        go({ name: "item", ratingKey: shows[0].ratingKey });
        return;
      case "reglages":
        go({ name: "settings" });
        return;
      // Notes de version, ouvertes comme depuis Réglages › Compte.
      case "notes": {
        const { showReleaseNotes } = await import("./update.svelte");
        await showReleaseNotes();
        return;
      }
      // Téléchargements : la démo se présente comme un téléphone Android (`&ordinateur` : comme un ordinateur).
      case "telechargements": {
        const { device } = await import("./device");
        if (!new URLSearchParams(location.search).has("ordinateur")) device.os = "android";
        // Le droit de télécharger, redemandé pour cet appareil (la page n'existe pas sans lui).
        await (await import("./offline.svelte")).checkOfflineAllowed();
        go({ name: "downloads" });
        return;
      }
      case "reglages-interface":
        go({ name: "settings", page: "interface" });
        return;
      // Admin › Demandes (avec `&admin`).
      case "demandes-admin":
        go({ name: "admin", page: "requests" });
        return;
      case "films":
        go({ name: "section", key: "1", title: "Films", kind: "movie" });
        break;
      case "categories":
        go({ name: "section", key: "1", title: "Films", kind: "movie", tab: "categories" });
        break;
      case "series":
        go({ name: "section", key: "2", title: "Séries TV", kind: "show" });
        break;
      case "fiche":
        go({ name: "item", ratingKey: movies[0].ratingKey });
        break;
      case "episode":
        go({ name: "item", ratingKey: seasonEpisodes.get(showSeasons.get(shows[0].ratingKey)![1].ratingKey)![1].ratingKey });
        break;
      case "decouvrir":
        go({ name: "discover" });
        break;
      // Grille de Découvrir ; `&series` : celle des séries.
      case "grille":
        browse(new URLSearchParams(location.search).has("series") ? "tv" : "movie");
        break;
      case "seerr":
        go({ name: "seerr", mediaType: "movie", tmdbId: seerr[0].tmdbId });
        break;
      case "seerr-serie": {
        const m = seerr.find((s) => s.mediaType === "tv")!;
        go({ name: "seerr", mediaType: "tv", tmdbId: m.tmdbId });
        break;
      }
      case "stats":
        go({ name: "stats" });
        break;
      case "calendrier":
        go({ name: "calendar" });
        break;
      case "musique":
        go({ name: "section", key: "3", title: "Musique", kind: "artist" });
        await music();
        break;
      case "ecoute":
        go({ name: "item", ratingKey: albums[0].ratingKey });
        await music();
        player.expanded = true;
        break;
      // Fin d'un épisode qui a une suite : l'écran « Épisode suivant ».
      case "fin-episode": {
        const eps = seasonEpisodes.get(showSeasons.get(shows[0].ratingKey)![1].ratingKey)!;
        await play(eps[2].ratingKey);
        Object.assign(player, { title: shows[0].title, subtitle: eps[2].title, duration: 52 * 60, position: 51 * 60, buffering: false });
        document.body.style.background = `#000 url("${shows[0].backdrop}") center / cover no-repeat`;
        for (let i = 0; i < 50 && !player.upNext; i++) await new Promise((r) => setTimeout(r, 50));
        player.endScreen = true;
        break;
      }
      // Vidéo figée (lecteur Android) : le message et ses boutons.
      case "lecteur-fige":
        await play(movies[2].ratingKey);
        Object.assign(player, { title: movies[2].title, subtitle: "2026", duration: 128 * 60, position: 187, bufferedUntil: 232, buffering: false, paused: false, stalled: { at: 187, passthrough: true } });
        document.body.style.background = `#000 url("${movies[2].backdrop}") center / cover no-repeat`;
        break;
      // Même blocage, mais le son partait tel quel : Maku passe seul en « Décodé ici ».
      case "lecteur-fige-son":
        await play(movies[2].ratingKey);
        Object.assign(player, { title: movies[2].title, subtitle: "2026", duration: 128 * 60, position: 187, bufferedUntil: 232, buffering: false, paused: false });
        document.body.style.background = `#000 url("${movies[2].backdrop}") center / cover no-repeat`;
        onStalled({ at: 187000, passthrough: true, bitstream: true });
        break;
      case "lecteur": {
        // La vraie vidéo est dessinée par mpv : en démo, une scène fixe la remplace.
        await play(movies[2].ratingKey);
        Object.assign(player, { title: movies[2].title, subtitle: "2026", duration: 128 * 60, position: 41 * 60 + 12, bufferedUntil: 55 * 60, buffering: false, paused: true, volume: 80, videoReady: true });
        document.body.style.background = `#000 url("${movies[2].backdrop}") center / cover no-repeat`;
        break;
      }
      default:
        await music();
        break;
    }
    if (!["lecteur", "lecteur-fige", "lecteur-fige-son", "fin-episode"].includes(view)) player.position = 74;
  };
}
