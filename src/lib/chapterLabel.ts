/**
 * Nom d'un chapitre Kavita dans une liste, sans redite. Kavita donne un « numéro » (parfois le nom du fichier, pour un
 * hors-série ou un livre seul) et un titre qui reprend souvent ce numéro : « Chapitre 1 », « Chapitre 1: Le départ ».
 *
 * - numéro et titre identiques, ou numéro qui est un nom : le titre seul ;
 * - titre qui commence par le numéro : « Chapitre 1 · Le départ » ;
 * - titre qui n'est que le numéro, ou pas de titre : « Chapitre 1 ».
 */
/** Nom de fichier : les mentions entre parenthèses ou crochets à la fin (année, édition, équipe) sont retirées. */
const clean = (name: string) => name.replace(/(\s*[[(][^\])]*[\])])+$/, "").trim() || name;

/** Un vrai numéro : 1, 12.5, 3-4. Sinon c'est un nom (le fichier d'un hors-série ou d'un livre seul). */
const isNumber = (number: string) => /^\d+([.,]\d+)?(\s*-\s*\d+([.,]\d+)?)?$/.test(number.trim());

export function chapterLabel(number: string, title: string, numbered: (number: string) => string, untitled: string): string {
  const n = number.trim();
  const full = title.trim();
  // Un nom (fichier d'un hors-série) ne se préfixe pas de « Chapitre ».
  if (!isNumber(n)) return clean(full || n) || untitled;
  if (!full) return numbered(n);
  const num = n.replace(/^0+(?=\d)/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // « Chapitre 1: Le départ », « Ch. 01 - Le départ », « #1 Le départ », « 1. Le départ » : le numéro en tête est retiré.
  const named = new RegExp(`^(?:chapitre|chapter|chap\\.?|ch\\.?|épisode|episode|#)\\s*0*${num}(?!\\d|[.,]\\d)\\s*[:.\\-–—]?\\s*`, "i");
  const bare = new RegExp(`^0*${num}(?:\\s*[:\\-–—]\\s*|\\.\\s+|$)`);
  const rest = (named.test(full) ? full.replace(named, "") : full.replace(bare, "")).trim();
  return rest ? `${numbered(n)} · ${rest}` : numbered(n);
}

/** Où reprend la lecture : « chap. 5 » pour un chapitre numéroté, sinon son nom (un hors-série, un livre seul). */
export const resumePlace = (number: string, label: string, atChapter: (number: string) => string) => (isNumber(number) ? atChapter(number.trim()) : label);

/**
 * Chapitres en double : deux fichiers pour le même numéro donnent deux chapitres dans Kavita. La fiche n'en montre
 * qu'un par numéro, à la place du premier : le plus avancé dans la lecture (le premier à égalité). `twins` garde tous
 * les chapitres du numéro, pour les marquer comme lus ensemble. Seulement dans un même volume : la liste de Kavita
 * reprend les chapitres de tous les volumes, et une numérotation qui repart à 1 à chaque volume n'est pas un doublon.
 */
export function mergeTwins<T extends { number: string; volumeId: number; pagesRead: number }>(list: T[]): { chapter: T; twins: T[] }[] {
  const rows: { chapter: T; twins: T[] }[] = [];
  for (const c of list) {
    const n = c.number.trim();
    const row = n ? rows.find((r) => r.chapter.volumeId === c.volumeId && r.chapter.number.trim() === n) : undefined;
    if (!row) rows.push({ chapter: c, twins: [c] });
    else {
      row.twins.push(c);
      if (c.pagesRead > row.chapter.pagesRead) row.chapter = c;
    }
  }
  return rows;
}
