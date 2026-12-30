// Supprimer un morceau ou un album rangé dans des playlists : lesquelles, par quel autre morceau de la bibliothèque les
// remplacer, et le remplacement, à la même place. Les playlists intelligentes n'en ont pas besoin : le serveur les remplit.
import { api, type Item } from "./api";
import { score } from "./quality";
import { sameTrack } from "./sameTrack";

/** Un morceau à supprimer, les playlists où il est, et ceux qui peuvent l'y remplacer, le meilleur d'abord. */
export interface Placed {
  track: Item;
  playlists: Item[];
  choices: Item[];
  /** Le premier est sans doute le même morceau, en aussi bonne qualité ou meilleure : proposé d'office. */
  sure: boolean;
}

/** Demandes au serveur à la fois : au-delà, il peinerait à répondre au reste. */
const AT_ONCE = 4;
const MOST = 4;

async function each<T, R>(list: T[], run: (one: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let at = 0;
  const worker = async () => {
    while (at < list.length) {
      const i = at++;
      out[i] = await run(list[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, list.length) }, worker));
  return out;
}

/** Mode unifié : une playlist ne contient que des titres de son serveur. */
const near = (a: Item, b: Item) => (a.origin?.id ?? null) === (b.origin?.id ?? null);

/** Les morceaux de `item` (un morceau ou un album) rangés dans des playlists. Une playlist illisible fait échouer : on ne
    doit pas laisser croire qu'il n'y est pas. */
export async function placedTracks(item: Item): Promise<Placed[]> {
  const [own, all] = await Promise.all([item.kind === "album" ? api.tracks(item.ratingKey) : [item], api.playlistChoices()]);
  const playlists = (all ?? []).filter((p) => near(p, item));
  const contents = await each(playlists, async (p) => new Set((await api.tracks(p.ratingKey)).map((tr) => tr.ratingKey)));
  const found = own
    .map((track) => ({ track, playlists: playlists.filter((_, i) => contents[i].has(track.ratingKey)) }))
    .filter((f) => f.playlists.length);
  if (!found.length) return [];
  // Sans remplaçant trouvé (recherche en échec), l'alerte reste.
  const sections = (await api.sections().catch(() => [])).filter((s) => s.kind === "artist");
  const gone = new Set(own.map((tr) => tr.ratingKey));
  return each(found, async (f) => ({ ...f, ...(await choicesFor(f.track, gone, sections.map((s) => s.key))) }));
}

async function choicesFor(track: Item, gone: Set<string>, sections: string[]): Promise<Pick<Placed, "choices" | "sure">> {
  // Le nom sans ses mentions : « Titre (Remastered) » trouve aussi « Titre ».
  const query = track.title.replace(/\s*[([].*$|\s[-–—]\s.*$/, "").trim() || track.title;
  const lists = await Promise.all(sections.map((key) => api.searchSection(key, "artist", query).catch(() => [])));
  const seen = new Set(gone);
  const close = lists
    .flat()
    .filter((tr) => tr.kind === "track" && near(tr, track) && !seen.has(tr.ratingKey) && seen.add(tr.ratingKey))
    .flatMap((tr) => {
      const same = sameTrack(track, tr);
      return same ? [{ tr, same }] : [];
    });
  if (!close.length) return { choices: [], sure: false };
  const formats = await api.audioFormats([track.ratingKey, ...close.map((c) => c.tr.ratingKey)]).catch(() => ({}) as Record<string, never>);
  const note = (tr: Item) => (formats[tr.ratingKey] && score(formats[tr.ratingKey])) || 0;
  const gap = (tr: Item) => Math.abs((tr.durationMs ?? 0) - (track.durationMs ?? 0));
  close.sort((a, b) => +(b.same === "sure") - +(a.same === "sure") || note(b.tr) - note(a.tr) || gap(a.tr) - gap(b.tr));
  return { choices: close.slice(0, MOST).map((c) => c.tr), sure: close[0].same === "sure" && note(close[0].tr) >= note(track) };
}

/**
 * Met `by` à la place de `track` dans une playlist : ajouté, posé à côté de l'ancien, qui est retiré en dernier. Une étape
 * qui échoue laisse donc l'ancien en place. Déjà dans la playlist, le nouveau n'y est pas ajouté une seconde fois.
 */
export async function replaceIn(playlist: Item, track: Item, by: Item) {
  let list = await api.tracks(playlist.ratingKey);
  const old = list.filter((tr) => tr.ratingKey === track.ratingKey && tr.playlistItemId);
  if (!old.length) return;
  if (!list.some((tr) => tr.ratingKey === by.ratingKey)) {
    await api.addToPlaylist(by.ratingKey, playlist.ratingKey);
    list = await api.tracks(playlist.ratingKey);
    const at = list.findIndex((tr) => tr.playlistItemId === old[0].playlistItemId);
    const now = list.findIndex((tr) => tr.ratingKey === by.ratingKey);
    if (now < 0 || !list[now].playlistItemId) throw new Error(playlist.title);
    if (now !== at + 1) await api.moveInPlaylist(playlist.ratingKey, list[now].playlistItemId!, old[0].playlistItemId!, at + 1);
  }
  for (const tr of old) await api.removeFromPlaylist(playlist.ratingKey, tr.playlistItemId!);
}
