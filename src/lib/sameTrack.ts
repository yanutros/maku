// Deux morceaux sont-ils le même, dans deux fichiers ? Pour proposer, quand on en supprime un, celui qui le remplace dans
// les playlists (lib/replaceTrack.ts). Prudent : une version live, un remix ou une autre partie n'est pas l'original.
import type { Item } from "./api";

type Track = Pick<Item, "title" | "subtitle" | "showTitle" | "durationMs">;

/** Mentions qui ne changent pas le morceau : invités, remasterisation, version de l'album… */
const SAME = /^(feat|ft|featuring|avec|with)\b|\b(remaster(ed|ise|isee)?|album version|version album|original (mix|version)|version originale|explicit|clean|deluxe|bonus( track)?|mono|stereo)\b/;

const bare = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const words = (s: string) => bare(s).replace(/['’`]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Le titre sans ces mentions, entre parenthèses, après un tiret ou en fin de nom. */
export function essence(title: string): string {
  const kept = bare(title)
    .replace(/[([]([^)\]]*)[)\]]/g, (all, inside) => (SAME.test(inside.trim()) ? " " : all))
    .replace(/\s[-–—]\s([^-–—]+)$/, (all, end) => (SAME.test(end.trim()) ? " " : all))
    .replace(/\s(feat|ft|featuring)\b.*$/, " ");
  return words(kept) || words(title);
}

/** Nombre de lettres à changer pour passer de l'un à l'autre. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

const people = (t: Track) =>
  new Set(
    [t.subtitle, t.showTitle]
      .flatMap((name) => [name ?? "", ...bare(name ?? "").split(/\s(?:feat|ft|featuring|vs|x)\b\.?|[,;/&()]/)])
      .map(words)
      .filter(Boolean),
  );

/** « sure » : le même, à la durée près ; « close » : presque le même nom, ou une durée un peu différente ; sinon rien. */
export function sameTrack(a: Track, b: Track): "sure" | "close" | null {
  const [x, y] = [essence(a.title), essence(b.title)];
  // Une faute de frappe passe, un autre numéro non (« Partie 1 » et « Partie 2 »).
  const typos = x === y ? 0 : distance(x, y);
  if (typos > Math.min(2, Math.floor(Math.min(x.length, y.length) / 6))) return null;
  if (typos && (x.match(/\d+/g) ?? []).join() !== (y.match(/\d+/g) ?? []).join()) return null;
  const theirs = people(b);
  if (![...people(a)].some((p) => theirs.has(p))) return null;
  const gap = a.durationMs && b.durationMs ? Math.abs(a.durationMs - b.durationMs) / 1000 : null;
  if (gap !== null && gap > 30) return null;
  return !typos && gap !== null && gap <= 5 ? "sure" : "close";
}
