// Les notes de qualité audio, pour l'administrateur : dans « Voir les informations », et partout où un titre s'affiche si
// le réglage est mis (Réglages → Interface). Demandées au serveur pour les seuls titres affichés, regroupés,
// puis gardées. Les autres comptes et le téléviseur ne demandent rien.
import { SvelteMap } from "svelte/reactivity";
import { api, type AudioFormat, type Item } from "./api";
import { device } from "./device";
import { locale } from "./i18n";
import { nav } from "./nav.svelte";
import { score } from "./quality";

export type Quality = { note: number | null; detail: string };

/** Notes connues, par serveur et par titre. */
const known = new SvelteMap<string, Quality>();
/** Quand chaque titre a été demandé : au bout de dix minutes, un fichier remplacé entre-temps est relu. */
const asked = new Map<string, number>();
const FRESH = 10 * 60_000;
const BATCH = 100;

let waiting: string[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

/** L'utilisateur voit-il la note de ce titre ? (Sans titre : celle de la musique en cours, dont on n'a pas l'origine.) */
export const seesQuality = (item?: Pick<Item, "origin">) => !device.tv && (item?.origin ? item.origin.manage : nav.admin || nav.jellyfinAdmin);

const EVERYWHERE = "maku.audioQuality";

function load(): boolean {
  try {
    return localStorage.getItem(EVERYWHERE) === "1";
  } catch {
    return false;
  }
}

/** `everywhere` : la note sur chaque titre (Réglages → Interface), et non dans ses seules informations. */
export const qualityPrefs = $state({ everywhere: load() });

export function setQualityEverywhere(on: boolean) {
  qualityPrefs.everywhere = on;
  try {
    localStorage.setItem(EVERYWHERE, on ? "1" : "0");
  } catch {
    // Stockage indisponible : le choix vaut jusqu'à la fermeture.
  }
}

/** La note de ce titre s'affiche-t-elle dans les listes et l'écran de lecture ? */
export const showsQuality = (item?: Pick<Item, "origin">) => qualityPrefs.everywhere && seesQuality(item);

const id = (key: string) => `${nav.serverId}|${key}`;

export const qualityOf = (key: string): Quality | undefined => known.get(id(key));

const detail = (f: AudioFormat) =>
  [
    f.codec?.toUpperCase(),
    f.bitrateKbps && `${f.bitrateKbps.toLocaleString(locale)} kb/s`,
    f.samplingRate && `${(f.samplingRate / 1000).toLocaleString(locale)} kHz`,
    f.bitDepth && `${f.bitDepth} bits`,
  ]
    .filter(Boolean)
    .join(" · ");

export function askQuality(keys: string[]) {
  const now = performance.now();
  for (const key of keys) {
    const at = asked.get(id(key));
    if (at !== undefined && now - at < FRESH) continue;
    asked.set(id(key), now);
    waiting.push(key);
  }
  if (waiting.length) timer ??= setTimeout(send, 60);
}

function send() {
  timer = undefined;
  const all = waiting;
  waiting = [];
  for (let i = 0; i < all.length; i += BATCH) {
    const keys = all.slice(i, i + BATCH);
    // Le serveur peut changer avant la réponse : les notes restent rangées sous celui à qui on les a demandées.
    const ids = keys.map(id);
    api.audioFormats(keys).then(
      (formats) => keys.forEach((key, n) => known.set(ids[n], formats[key] ? { note: score(formats[key]), detail: detail(formats[key]) } : { note: null, detail: "" })),
      // Pas de réponse : la note manque, et sera redemandée au prochain affichage.
      () => ids.forEach((one) => asked.delete(one)),
    );
  }
}
