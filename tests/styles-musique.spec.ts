// Bibliothèque musicale, onglet Styles : une tuile par style, comme les catégories des films. Elle ouvre ses albums, et
// « Écouter » lance ses morceaux dans le désordre.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, ouvrir, retour, touche } from "./outils";

type Appel = { cmd: string; args: Record<string, unknown> };

const silence = (page: Page) => page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).stop());

/** Ouvre la musique, rien en cours de lecture, et note les demandes de listes et de lecture. */
async function musique(page: Page, info: TestInfo) {
  await ouvrir(page, info, "musique");
  await silence(page);
  await page.evaluate(async () => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a?: unknown, o?: unknown) => Promise<unknown> }; __appels: unknown[] };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__appels = [];
    w.__TAURI_INTERNALS__.invoke = (cmd, args, o) => {
      if (/^(plex_genres|plex_section_items|play_music|music_queue)$/.test(cmd)) w.__appels.push({ cmd, args });
      return invoke(cmd, args, o);
    };
  });
}
const appels = (page: Page, cmd: RegExp) =>
  page.evaluate(() => (window as unknown as { __appels: Appel[] }).__appels).then((l) => (l as Appel[]).filter((a) => cmd.test(a.cmd)).map((a) => a.args));

/** Une seule lecture demandée : des albums de Jazz tirés au hasard, dans le désordre. */
async function jazzLance(page: Page) {
  await expect.poll(async () => (await appels(page, /play_music|music_queue/)).length).toBe(1);
  const [lecture] = await appels(page, /play_music|music_queue/);
  expect(lecture).toMatchObject({ ratingKey: "style:Jazz", shuffle: true });
  expect((lecture.keys as string[]).length).toBe(4);
  const tirage = (await appels(page, /plex_section_items/)).filter((a) => a.sort === "random");
  expect(tirage).toHaveLength(1);
  expect(tirage[0]).toMatchObject({ kind: 9, genre: "Jazz", start: 0, size: 40 });
}

test("Styles : les tuiles des styles, leurs albums, et l'écoute", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "à la télécommande : voir plus bas");
  await musique(page, info);
  const onglet = page.getByRole("tab", { name: "Styles" });
  await onglet.click();
  const tuiles = page.locator(".style .tile");
  await expect(tuiles.locator(".name")).toHaveText(["Pop", "Ambient", "Électro", "Folk", "Jazz"]);
  // Les styles des albums (type 9), les plus fournis d'abord, avec leur nombre d'albums.
  expect(await appels(page, /plex_genres/)).toEqual([{ key: "3", kind: 9 }]);
  await expect(tuiles.nth(4).locator(".count")).toHaveText("4 albums");
  // Rien ne dépasse de l'écran, et les pochettes sont carrées.
  for (const t of await page.locator(".style").all()) {
    const r = (await t.boundingBox())!;
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
  expect(await page.locator(".style .fan").first().evaluate((e) => Math.abs((e as HTMLElement).offsetWidth - (e as HTMLElement).offsetHeight))).toBeLessThanOrEqual(1);

  // Le bouton d'une tuile lance le style, sans l'ouvrir.
  await page.getByRole("button", { name: "Écouter Jazz" }).click();
  await jazzLance(page);
  await expect(tuiles).toHaveCount(5);

  // La tuile ouvre ses albums, et eux seuls. (Au téléphone, la musique en cours prendrait la place des onglets.)
  await silence(page);
  await tuiles.nth(4).click();
  await expect(page.locator(".style-head h2")).toHaveText("Jazz");
  await expect(page.locator(".style-head")).toContainText("4 albums");
  await expect(page.locator(".page .grid > *")).toHaveCount(4);
  await expect(page.locator(".page .grid")).not.toContainText("Rivage");
  // Retour, puis l'onglet lui-même, ramènent aux styles, sans les redemander au serveur.
  await retour(page);
  await expect(tuiles).toHaveCount(5);
  await tuiles.nth(0).click();
  await expect(page.locator(".style-head h2")).toHaveText("Pop");
  await onglet.click();
  await expect(tuiles).toHaveCount(5);
  await expect(page.locator(".style-head")).toHaveCount(0);
  expect(await appels(page, /plex_genres/)).toHaveLength(1);
  // Un autre onglet quitte le style : sa liste est entière.
  await tuiles.nth(0).click();
  await page.getByRole("tab", { name: "Playlists" }).click();
  await expect(page.locator(".style-head")).toHaveCount(0);
  await expect(page.locator(".mix-bar")).toBeVisible();
});

test("Styles : « Écouter » un style ouvert, dans la barre du haut comme « Écouter tout » des playlists", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "à la télécommande : voir plus bas");
  await musique(page, info);
  await page.getByRole("tab", { name: "Styles" }).click();
  await page.locator(".style .tile").nth(4).click();
  // Au téléphone, sans barre en haut : à côté du nom du style.
  const telephone = appareil(info) === "telephone";
  const bouton = page.locator(telephone ? ".style-head .btn" : "#topbar-tools .btn");
  await expect(bouton).toHaveText("Écouter");
  await expect(page.locator(".style-head .btn")).toHaveCount(telephone ? 1 : 0);
  if (!telephone) {
    // Grande fenêtre : dans une petite, la recherche se resserre pour les deux boutons des playlists.
    await page.setViewportSize({ width: 1700, height: 900 });
    const place = async () => (await page.locator("#topbar-tools .btn").first().boundingBox())!;
    const ici = await place();
    await page.getByRole("tab", { name: "Playlists" }).click();
    await expect(page.locator("#topbar-tools .btn").first()).toHaveText("Écouter tout");
    const la = await place();
    expect([ici.x, ici.y, ici.height].map(Math.round)).toEqual([la.x, la.y, la.height].map(Math.round));
    // Sur la liste des styles, il n'a rien à lancer.
    await page.getByRole("tab", { name: "Styles" }).click();
    await expect(page.locator(".style .tile")).toHaveCount(5);
    await expect(page.locator("#topbar-tools .btn")).toHaveCount(0);
    await page.locator(".style .tile").nth(4).click();
  }
  await bouton.click();
  await jazzLance(page);
});

test("TV, Styles : à la télécommande, des tuiles aux albums, et l'écoute sur la première case", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await page.setViewportSize({ width: 1280, height: 720 });
  await musique(page, info);
  await page.getByRole("tab", { name: "Playlists" }).focus();
  await touche(page, "ArrowRight");
  const cases = page.locator(".tv-grid .cell");
  await expect(cases).toHaveCount(5);
  await touche(page, "ArrowDown");
  await expect(cases.first()).toBeFocused();
  // Deux par ligne : Jazz, la cinquième, est deux lignes sous la première.
  await touche(page, "ArrowDown");
  await expect(cases.nth(2)).toBeFocused();
  await touche(page, "ArrowDown");
  await expect(cases.nth(4)).toBeFocused();
  await expect(cases.nth(4)).toHaveAttribute("aria-label", "Jazz");
  await touche(page, "Enter");
  await expect(page.locator(".style-name")).toHaveText("Jazz");
  await expect(cases).toHaveCount(5);
  await expect(cases.first()).toHaveAttribute("aria-label", "Écouter");
  await expect(cases.first()).toBeFocused();
  // Retour : la tuile quittée.
  await retour(page);
  await expect(page.locator('.cell[aria-label="Jazz"]')).toBeFocused();
  await touche(page, "Enter");
  await expect(cases.first()).toBeFocused();
  await touche(page, "Enter");
  await jazzLance(page);
});
