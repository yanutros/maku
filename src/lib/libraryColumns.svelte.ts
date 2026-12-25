// Onglet « Bibliothèques » du téléphone (Réglages → Interface) : ses entrées sur deux colonnes (par défaut), ou une
// seule, plus large. Le choix est gardé sur l'appareil.
export type LibraryColumns = 1 | 2;

const KEY = "maku.libraryColumns";

function load(): LibraryColumns {
  try {
    return localStorage.getItem(KEY) === "1" ? 1 : 2;
  } catch {
    return 2;
  }
}

export const libraryColumns = $state({ count: load() });

export function setLibraryColumns(count: LibraryColumns) {
  libraryColumns.count = count;
  try {
    localStorage.setItem(KEY, String(count));
  } catch {
    // Stockage indisponible : le choix vaut jusqu'à la fermeture.
  }
}
