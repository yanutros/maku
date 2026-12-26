// La note de qualité audio des titres, pour l'administrateur : dans leurs informations, et partout si le réglage est mis.
// Jamais à la télé.
import { expect, test, type Page } from "@playwright/test";
import { appareil, deplier, ouvrir } from "./outils";

type Spy = { __TAURI_INTERNALS__: { invoke: (c: string, a: { keys: string[] }, o?: unknown) => Promise<unknown> }; asked: string[][] };
/** Note les titres dont la qualité est demandée. */
const espionner = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as Spy;
    const vrai = w.__TAURI_INTERNALS__.invoke;
    w.asked = [];
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      if (c === "audio_formats") w.asked.push(a.keys);
      return vrai(c, a, o);
    };
  });
/** Met le réglage « sur les titres ». */
const partout = (page: Page) =>
  page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/quality.svelte.ts" as string)).setQualityEverywhere(true));
const demandes = (page: Page) => page.evaluate(() => (window as unknown as Spy).asked);
/** Ouvre un album, par son numéro dans la démo. */
const album = (page: Page) =>
  page.evaluate(async () => {
    const { invoke } = (window as unknown as Spy).__TAURI_INTERNALS__;
    const { go } = await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string);
    const { items } = (await invoke("plex_section_items", { key: "3", kind: 9, start: 0, size: 3 } as never)) as { items: { ratingKey: string }[] };
    go({ name: "item", ratingKey: items[0].ratingKey });
  });
const notes = (page: Page) => page.locator(".tracks .row:not(.header) .audio-note:visible");

test("album : chaque titre a sa note et sa couleur, l'album leur moyenne, en une seule demande", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "rien à la télé");
  await ouvrir(page, info, "vide&admin");
  await espionner(page);
  await partout(page);
  await album(page);
  await expect(notes(page).nth(4)).toHaveText("4");
  expect((await notes(page).allInnerTexts()).slice(0, 5).map((n) => n.trim())).toEqual(["10", "9", "8", "7", "4"]);
  await expect(notes(page).nth(0)).toHaveClass(/good/);
  await expect(notes(page).nth(3)).toHaveClass(/fair/);
  await expect(notes(page).nth(4)).toHaveClass(/poor/);
  await expect(notes(page).nth(0)).toHaveAttribute("title", "Qualité audio : 10 sur 10 · FLAC · 2 400 kb/s · 96 kHz · 24 bits".replace("2 400", (2400).toLocaleString("fr")));
  const toutes = (await notes(page).allInnerTexts()).map(Number);
  const moyenne = Math.round((toutes.reduce((a, b) => a + b, 0) / toutes.length) * 10) / 10;
  await expect(page.locator(".meta .audio-note")).toHaveText(moyenne.toLocaleString("fr"));
  // Une demande, chaque titre une fois ; revenir sur la page ne redemande rien.
  const vu = await demandes(page);
  expect(vu).toHaveLength(1);
  expect(new Set(vu[0]).size).toBe(vu[0].length);
  expect(vu[0]).toHaveLength(toutes.length);
  // Tout tient sur la ligne, sans déborder.
  const ligne = page.locator(".tracks .row:not(.header)").first();
  const [l, n, d] = await Promise.all([ligne, ligne.locator(".audio-note"), ligne.locator(".dur")].map((x) => x.boundingBox()));
  expect(n!.x + n!.width).toBeLessThanOrEqual(d!.x + 1);
  expect(d!.x + d!.width).toBeLessThanOrEqual(l!.x + l!.width + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("sans être administrateur, ou à la télé : ni note, ni demande au serveur", async ({ page }, info) => {
  await ouvrir(page, info, appareil(info) === "tv" ? "vide&admin" : "vide");
  await espionner(page);
  await partout(page);
  await album(page);
  await expect(page.locator(".tracks .row").nth(2)).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.locator(".audio-note .pill")).toHaveCount(0);
  expect(await demandes(page)).toEqual([]);
});

test("administrateur de Jellyfin : il a les notes aussi", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "un seul appareil suffit");
  await ouvrir(page, info, "vide&admin&jellyfin");
  await partout(page);
  await album(page);
  await expect(notes(page).nth(0)).toHaveText("10");
});

test("écran de lecture et informations d'un titre : la note, et le format en toutes lettres", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "rien à la télé");
  await ouvrir(page, info, "ecoute&admin");
  await partout(page);
  const note = page.locator(".now-playing .main .audio-note .pill");
  await expect(note).toHaveText(/^\d+$/);
  await expect(page.locator(".now-playing .main .detail")).toContainText("kb/s");
  const attendue = await note.innerText();
  await page.locator(".track-menu").click();
  await page.getByRole("menuitem", { name: "Voir les informations" }).click();
  await expect(page.getByRole("dialog").locator(".audio-note .pill")).toHaveText(`${attendue.trim()}/10`);
});

test("listes de la bibliothèque : seuls les titres proches de l'écran sont demandés", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "un seul appareil suffit");
  await ouvrir(page, info, "vide&admin");
  await espionner(page);
  await partout(page);
  await page.evaluate(async () => {
    const { go } = await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string);
    go({ name: "section", key: "3", title: "Musique", kind: "artist", musicTab: "library", musicShelf: "tracks" });
  });
  await expect(page.locator(".list .audio-note:visible .pill").first()).toHaveText(/^\d+$/);
  await page.waitForTimeout(400);
  const lignes = await page.locator(".list .track").count();
  const vus = (await demandes(page)).flat().length;
  expect(vus).toBeGreaterThan(3);
  expect(vus).toBeLessThan(lignes);
});

test("par défaut, la note n'est que dans les informations du titre ; le réglage l'affiche partout, et reste", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "rien à la télé");
  await ouvrir(page, info, "vide&admin");
  await espionner(page);
  await album(page);
  await expect(page.locator(".tracks .row").nth(1)).toBeVisible();
  await page.waitForTimeout(400);
  await expect(page.locator(".audio-note")).toHaveCount(0);
  await expect(page.getByText("Qualité", { exact: true })).toHaveCount(0);
  expect(await demandes(page)).toEqual([]);
  await page.locator(".tracks .row:not(.header) .dots").first().click();
  await page.getByRole("menuitem", { name: "Voir les informations" }).click();
  await expect(page.getByRole("dialog").locator(".audio-note .pill")).toHaveText("10/10");
  await page.getByRole("button", { name: "Fermer" }).click();

  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "settings", page: "interface" }));
  await deplier(page, "Apparence");
  const reglage = page.getByRole("checkbox", { name: "Note de qualité audio sur les titres" });
  await expect(reglage).not.toBeChecked();
  await reglage.click();
  await expect(reglage).toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem("maku.audioQuality"))).toBe("1");
  await album(page);
  await expect(notes(page).first()).toHaveText("10");
});

test("le réglage n'existe que pour l'administrateur, hors de la télé", async ({ page }, info) => {
  await ouvrir(page, info, appareil(info) === "tv" ? "reglages-interface&admin" : "reglages-interface");
  await deplier(page, "Apparence");
  await expect(page.locator(".settings .line").first()).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Note de qualité audio sur les titres" })).toHaveCount(0);
});
