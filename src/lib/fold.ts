/** Texte comparable dans une recherche : sans accents ni majuscules. */
export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
