// Images du serveur que la page n'arrive pas à charger elle-même : Maku les charge à sa place.
//
// La WebView a son propre réseau et, sur Android, la liste d'autorités de certificats du système, figée sur les vieux
// téléviseurs : elle peut refuser le certificat du serveur (ou ne pas trouver son adresse) là où Maku, qui charge les
// fiches, y arrive. Les titres s'affichaient alors, mais aucune affiche ni aucun fond.
//
// Quand une image du serveur ne se charge pas, Maku essaie de la charger lui-même (`server_image`). S'il y arrive, les
// images de ce serveur passent désormais par lui (protocole `makuimg`, voir `serve_rescued_image`) : celles déjà
// affichées, celles que donnent les prochaines réponses (`rescueImages`, appelée par api.ts), et les fonds posés en
// CSS. Ce choix est retenu pour les lancements suivants. Le journal de diagnostic note ce qui s'est passé.
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { diag } from "./player/bridge";

const KEY = "maku.imageRescue";
/** Serveurs (origines) dont les images passent par Maku. */
const rescued = new Set<string>(load());
/** Essais en cours, par origine : les images qui attendent la réponse. */
const probing = new Map<string, HTMLImageElement[]>();
/** Origines que Maku n'a pas pu charger non plus, et quand : nouvel essai au plus toutes les 5 minutes. */
const failed = new Map<string, number>();
const RETRY_MS = 5 * 60_000;
/** Images que le serveur annonce mais n'a plus (404), et quand : pas redemandées pendant 10 minutes (un serveur
 * qui redémarre peut répondre 404 à tort). */
const missing = new Map<string, number>();
const MISSING_MS = 10 * 60_000;

/** Image que le serveur n'a pas, d'après un essai récent : inutile de la redemander. */
export function imageMissing(src: string | null): boolean {
  return !!src && Date.now() - (missing.get(src) ?? -Infinity) < MISSING_MS;
}

function load(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((s) => typeof s === "string") : [];
  } catch {
    return [];
  }
}

function save() {
  try {
    // Les derniers serveurs seulement (un changement de serveur en laisse un de côté ; le mode unifié en a plusieurs).
    localStorage.setItem(KEY, JSON.stringify([...rescued].slice(-12)));
  } catch {
    // Stockage indisponible : le choix ne vaut que pour cette session.
  }
}

/** Origine d'une adresse d'image `http(s)` qui n'est pas celle de la page ; sinon rien. */
export function imageOrigin(src: string): string | null {
  if (!/^https?:\/\//i.test(src)) return null;
  try {
    const url = new URL(src);
    if (url.origin === location.origin || url.hostname.endsWith(".localhost")) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Adresse de l'image servie par Maku. */
export const rescuedUrl = (src: string) => convertFileSrc(src, "makuimg");

let prefix: string | null = null;
/** Début des adresses servies par Maku (`http://makuimg.localhost/` ou `makuimg://localhost/` selon le système). */
function rescuedPrefix(): string | null {
  try {
    return (prefix ??= rescuedUrl(""));
  } catch {
    return null;
  }
}

/** Adresse à utiliser pour cette image : par Maku si son serveur est passé en secours. */
function rewrite(src: string): string {
  const origin = imageOrigin(src);
  return origin && rescued.has(origin) && src.startsWith(`${origin}/`) ? rescuedUrl(src) : src;
}

/**
 * Réponse d'une commande, ses adresses d'images redirigées vers Maku pour les serveurs passés en secours. Rien n'est
 * parcouru tant qu'aucun ne l'est.
 */
export function rescueImages<T>(value: T): T {
  if (rescued.size === 0) return value;
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return rewrite(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && Object.getPrototypeOf(v) === Object.prototype) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x)]));
    }
    return v;
  };
  return walk(value) as T;
}

/** Image déjà affichée : son adresse passe par Maku. */
function fix(img: HTMLImageElement, src: string) {
  if ((img.currentSrc || img.src) !== src) return;
  img.removeAttribute("srcset");
  img.src = rescuedUrl(src);
}

/** Fonds posés en CSS avec une adresse de ce serveur : par Maku. */
function fixBackgrounds(origin: string) {
  for (const el of document.querySelectorAll<HTMLElement>("[style*='background-image']")) {
    const style = el.style.backgroundImage;
    if (!style.includes(origin)) continue;
    el.style.backgroundImage = style.replace(/url\((["']?)(.*?)\1\)/g, (all, quote: string, src: string) =>
      src.startsWith(`${origin}/`) ? `url(${quote}${rescuedUrl(src)}${quote})` : all,
    );
  }
}

/** Texte d'erreur sans adresse ni jeton, pour le journal. */
const clean = (e: unknown) => String(e).replace(/https?:\/\/\S+/g, "(adresse)").slice(0, 200);

async function probe(origin: string, src: string, route: string) {
  try {
    await invoke<ArrayBuffer>("server_image", { url: src });
  } catch (e) {
    const waiting = probing.get(origin) ?? [];
    probing.delete(origin);
    // Le serveur répond, mais n'a pas cette image : elle seule est en cause. Les autres qui attendaient ont leur essai.
    if (/client error \((404|410)\b/.test(String(e))) {
      missing.set(src, Date.now());
      diag("Images : une image annoncée par le serveur n'y est plus");
      for (const img of waiting) if (img.dataset.rescueSrc !== src) rescue(img, img.dataset.rescueSrc ?? "");
      return;
    }
    failed.set(origin, Date.now());
    diag(`Images : ni la page ni Maku n'arrivent à charger celles du serveur (${route}) : ${clean(e)}`);
    return;
  }
  rescued.add(origin);
  save();
  diag(`Images : la page n'arrive pas à charger celles du serveur (${route}), Maku les charge à sa place`);
  for (const img of probing.get(origin) ?? []) fix(img, img.dataset.rescueSrc ?? "");
  probing.delete(origin);
  // Les autres images de ce serveur déjà dans la page (celles hors de l'écran n'ont pas encore échoué), et les fonds.
  for (const img of document.querySelectorAll("img")) {
    const src = img.currentSrc || img.src;
    if (src.startsWith(`${origin}/`)) fix(img, src);
  }
  fixBackgrounds(origin);
}

/** Genre d'adresse du serveur en cours, pour le journal (voir `describe_route` côté Rust). */
let route = "adresse inconnue";
export function setServerRoute(description: string | null | undefined) {
  if (description && description !== route) {
    route = description;
    diag(`Serveur : ${description}${rescued.size ? " · images par Maku" : ""}`);
  }
}

function onImageError(e: Event) {
  const img = e.target;
  if (!(img instanceof HTMLImageElement)) return;
  const src = img.currentSrc || img.src;
  const prefix = rescuedPrefix();
  // Hors de Maku (page ouverte dans un navigateur) : pas de secours possible.
  if (!prefix) return;
  if (src.startsWith(prefix)) {
    // Même par Maku, cette image ne vient pas (supprimée du serveur, par exemple) : rien de plus à faire.
    return;
  }
  rescue(img, src);
}

/** Image qui ne se charge pas : par Maku si son serveur l'est déjà, sinon un essai par serveur à la fois. */
function rescue(img: HTMLImageElement, src: string) {
  const origin = imageOrigin(src);
  if (!origin || imageMissing(src)) return;
  if (rescued.has(origin)) return fix(img, src);
  img.dataset.rescueSrc = src;
  const waiting = probing.get(origin);
  if (waiting) {
    waiting.push(img);
    return;
  }
  if (Date.now() - (failed.get(origin) ?? -Infinity) < RETRY_MS) return;
  probing.set(origin, [img]);
  void probe(origin, src, route);
}

if (typeof document !== "undefined") {
  // Les erreurs d'image ne remontent pas : écoutées à la descente, avant les gestionnaires des composants.
  document.addEventListener("error", onImageError, true);
}
