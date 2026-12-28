// Sous-titres cherchés en ligne pendant la lecture, comme « Rechercher… » dans Plex : le serveur interroge son
// fournisseur (OpenSubtitles le plus souvent), et le sous-titre choisi est ajouté au titre, sur le serveur, pour tous.
// Le Rust parle à chaque serveur (src-tauri/src/subtitles.rs) ; ici, la liste des langues et les appels.
import { invoke } from "@tauri-apps/api/core";
import { locale } from "./i18n";
import { languageName, subtitlePreference } from "./trackPrefs";

/** Ce que le serveur permet pour le titre en cours : chercher (droit du compte), et avec quel texte de départ. */
export interface SubtitleSearchInfo {
  /** Le compte peut ajouter des sous-titres sur ce serveur. */
  allowed: boolean;
  /** Texte de recherche proposé (le nom du fichier, chez Plex) ; `null` : le serveur ne cherche que par le titre. */
  query: string | null;
  /** Sous-titres du fichier, numérotés comme dans le lecteur, et ceux que le serveur sait synchroniser ; `null` : ce serveur ne le fait pas. */
  tracks: { id: number; autoSync: boolean }[] | null;
}

/** Un résultat du fournisseur de sous-titres. */
export interface SubtitleResult {
  /** Identifiant à rendre au serveur pour l'ajouter. */
  id: string;
  name: string;
  /** Code de langue (« fr », « pt-BR »). */
  language: string;
  /** Format (« srt »), s'il est connu. */
  format: string | null;
  /** Fournisseur (« OpenSubtitles »), s'il est connu. */
  provider: string | null;
  /** Nombre de téléchargements chez le fournisseur, s'il est connu. */
  downloads: number | null;
}

/**
 * Langues proposées, en codes ISO 639-1 (« pt-BR » pour le portugais du Brésil, que les fournisseurs séparent) : celles
 * qu'OpenSubtitles connaît le mieux.
 */
export const SUBTITLE_LANGUAGES = [
  "fr", "en", "es", "pt", "pt-BR", "de", "it", "nl", "ar", "bg", "ca", "cs", "da", "el", "et", "eu", "fa", "fi", "gl",
  "he", "hi", "hr", "hu", "id", "is", "ja", "ko", "lt", "lv", "ms", "no", "pl", "ro", "ru", "sk", "sl", "sr", "sv",
  "th", "tr", "uk", "vi", "zh",
];

/**
 * Langue proposée d'abord : celle des sous-titres préférés (Réglages → Lecteur), sinon celle de l'interface.
 */
export function defaultSubtitleLanguage(): string {
  const pref = subtitlePreference();
  if (SUBTITLE_LANGUAGES.includes(pref)) return pref;
  const ui = locale.split("-")[0];
  return SUBTITLE_LANGUAGES.includes(ui) ? ui : "en";
}

/** Les langues à choisir, celle de départ en tête, puis toutes les autres par ordre alphabétique de leur nom. */
export function subtitleLanguageOptions(first: string): { value: string; label: string }[] {
  const named = SUBTITLE_LANGUAGES.map((code) => ({ value: code, label: languageName(code, locale) }));
  const head = named.filter((o) => o.value === first);
  const rest = named.filter((o) => o.value !== first).sort((a, b) => a.label.localeCompare(b.label, locale));
  return [...head, ...rest];
}

/** Deuxième ligne d'un résultat, comme dans Plex : « Français (SRT OpenSubtitles) ». */
export function resultDetail(r: SubtitleResult): string {
  const extra = [r.format?.toUpperCase(), r.provider].filter(Boolean).join(" ");
  const name = languageName(r.language, locale);
  return extra ? `${name} (${extra})` : name;
}

export const subtitleSearchInfo = (ratingKey: string, mediaIndex: number) =>
  invoke<SubtitleSearchInfo>("subtitle_search_info", { ratingKey, mediaIndex });

export const searchSubtitles = (ratingKey: string, mediaIndex: number, language: string, query: string | null) =>
  invoke<SubtitleResult[]>("subtitle_search", { ratingKey, mediaIndex, language, query });

/** Ajoute le sous-titre au titre, sur le serveur ; rend l'identifiant de la nouvelle piste. */
export const addSubtitle = (ratingKey: string, mediaIndex: number, id: string) => invoke<number>("subtitle_add", { ratingKey, mediaIndex, id });
