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

export function chapterLabel(number: string, title: string, numbered: (number: string) => string, untitled: string): string {
  const n = number.trim();
  const full = title.trim();
  // Un vrai numéro : 1, 12.5, 3-4. Sinon c'est un nom (fichier d'un hors-série), qui ne se préfixe pas de « Chapitre ».
  if (!/^\d+([.,]\d+)?(\s*-\s*\d+([.,]\d+)?)?$/.test(n)) return clean(full || n) || untitled;
  if (!full) return numbered(n);
  const num = n.replace(/^0+(?=\d)/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // « Chapitre 1: Le départ », « Ch. 01 - Le départ », « #1 Le départ », « 1. Le départ » : le numéro en tête est retiré.
  const named = new RegExp(`^(?:chapitre|chapter|chap\\.?|ch\\.?|épisode|episode|#)\\s*0*${num}(?!\\d|[.,]\\d)\\s*[:.\\-–—]?\\s*`, "i");
  const bare = new RegExp(`^0*${num}(?:\\s*[:\\-–—]\\s*|\\.\\s+|$)`);
  const rest = (named.test(full) ? full.replace(named, "") : full.replace(bare, "")).trim();
  return rest ? `${numbered(n)} · ${rest}` : numbered(n);
}
