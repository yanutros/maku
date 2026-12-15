// Changer l'ordre d'une playlist, comme dans Plex : la poignée d'une ligne se glisse à la souris ; sur téléphone, un
// titre maintenu se glisse ; au clavier et à la télécommande, le titre saisi suit les flèches.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir, retour } from "./outils";

type Spy = { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> }; calls: [string, Record<string, unknown>][]; refuser?: boolean };

async function playlist(page: Page, titre = "Chill du dimanche") {
  await page.evaluate(async (titre) => {
    const w = window as unknown as Spy;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.calls = [];
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      w.calls.push([c, (a ?? {}) as Record<string, unknown>]);
      if (c === "move_in_playlist" && w.refuser) return Promise.reject("Accès refusé");
      return invoke(c, a, o);
    };
    const nav = await import("/src/lib/nav.svelte.ts");
    const { api } = await import("/src/lib/api.ts");
    nav.go({ name: "item", ratingKey: (await api.playlists("3")).find((p) => p.title === titre)!.ratingKey });
  }, titre);
  await expect(page.getByRole("heading", { name: titre })).toBeVisible();
  await expect(lignes(page).first()).toBeVisible();
}
const lignes = (page: Page) => page.locator(".tracks .row:not(.header)");
const noms = (page: Page) => lignes(page).locator(".t").allTextContents();
const appels = (page: Page, cmd: string) => page.evaluate((cmd) => (window as unknown as Spy).calls.filter(([c]) => c === cmd).map(([, a]) => a), cmd);
/** L'ordre gardé par le serveur (la démo), relu sans passer par la page. */
const surLeServeur = (page: Page) =>
  page.evaluate(async () => {
    const { api } = await import("/src/lib/api.ts");
    const key = (window as unknown as Spy).calls.find(([c]) => c === "move_in_playlist")![1].playlist as string;
    return (await api.tracks(key)).map((t) => t.title);
  });
const deplace = (liste: string[], de: number, a: number) => {
  const l = [...liste];
  l.splice(a, 0, ...l.splice(de, 1));
  return l;
};

/** Glisse la poignée de la ligne `de` sur la ligne `a`. */
async function glisser(page: Page, de: number, a: number) {
  await lignes(page).nth(de).hover();
  const p = (await lignes(page).nth(de).locator(".grip").boundingBox())!;
  const h = (await lignes(page).nth(1).boundingBox())!.y - (await lignes(page).nth(0).boundingBox())!.y;
  await page.mouse.move(p.x + p.width / 2, p.y + p.height / 2);
  await page.mouse.down();
  await page.mouse.move(p.x + p.width / 2, p.y + p.height / 2 + (h * (a - de)) / 2, { steps: 4 });
  await page.mouse.move(p.x + p.width / 2, p.y + p.height / 2 + h * (a - de), { steps: 4 });
  await page.mouse.up();
}

test("ordinateur : la poignée, au survol, change un titre de place", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "safari", "souris");
  await ouvrir(page, info, "musique");
  await playlist(page);
  const avant = await noms(page);
  await expect(lignes(page).first().locator(".grip")).toHaveCSS("opacity", "0");
  await glisser(page, 0, 2);
  const apres = deplace(avant, 0, 2);
  await expect.poll(() => noms(page)).toEqual(apres);
  await expect.poll(async () => (await appels(page, "move_in_playlist")).length).toBe(1);
  expect(await surLeServeur(page)).toEqual(apres);
  // Les numéros suivent la nouvelle place, et le glisser n'a lancé aucune lecture.
  await page.mouse.move(5, 5);
  expect(await lignes(page).locator(".num").allTextContents().then((l) => l.map((n) => n.trim()).slice(0, 2))).toEqual(["1", "2"]);
  expect(await appels(page, "play_music")).toEqual([]);
  // En tête : aucun titre avant lui. Deux déplacements à la suite partent dans l'ordre.
  await glisser(page, 2, 0);
  await glisser(page, 3, 1);
  const fin = deplace(avant, 3, 1);
  await expect.poll(() => noms(page)).toEqual(fin);
  await expect.poll(async () => (await appels(page, "move_in_playlist")).length).toBe(3);
  expect((await appels(page, "move_in_playlist"))[1]).toMatchObject({ after: null, index: 0 });
  expect(await surLeServeur(page)).toEqual(fin);
});

test("le serveur refuse : la playlist reprend son ordre, l'erreur est dite", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "souris");
  await ouvrir(page, info, "musique");
  await playlist(page);
  const avant = await noms(page);
  await page.evaluate(() => ((window as unknown as Spy).refuser = true));
  await glisser(page, 0, 2);
  await expect(page.getByText("Accès refusé").first()).toBeVisible();
  await expect.poll(() => noms(page)).toEqual(avant);
});

test("clavier : Entrée saisit le titre, les flèches le déplacent, Échap annule", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "clavier");
  await ouvrir(page, info, "musique");
  await playlist(page);
  const avant = await noms(page);
  await lignes(page).nth(1).locator(".grip").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => noms(page)).toEqual(deplace(avant, 1, 2));
  await page.keyboard.press("Escape");
  await expect.poll(() => noms(page)).toEqual(avant);
  await expect(lignes(page).nth(1).locator(".grip")).toBeFocused();
  expect(await appels(page, "move_in_playlist")).toEqual([]);
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  await expect(lignes(page).nth(0).locator(".grip")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await appels(page, "move_in_playlist")).length).toBe(1);
  expect(await surLeServeur(page)).toEqual(deplace(avant, 1, 0));
});

test("téléphone : un titre maintenu se glisse, sans ouvrir son menu ni le lire", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "doigt");
  await ouvrir(page, info, "musique");
  await playlist(page);
  const avant = await noms(page);
  await expect(lignes(page).first().locator(".grip")).toBeHidden();
  await lignes(page).nth(1).scrollIntoViewIfNeeded();
  const b = (await lignes(page).nth(0).boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const x = b.x + 120;
  const y = b.y + b.height / 2;
  const doigt = (type: "touchStart" | "touchMove" | "touchEnd", dy = 0) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: y + dy }] });
  await doigt("touchStart");
  await page.waitForTimeout(700);
  for (const part of [0.25, 0.5, 0.75, 1]) await doigt("touchMove", b.height * part);
  await doigt("touchEnd");
  await expect.poll(() => noms(page)).toEqual(deplace(avant, 0, 1));
  await expect(page.getByRole("menu")).toHaveCount(0);
  expect(await appels(page, "play_music")).toEqual([]);
  expect(await surLeServeur(page)).toEqual(deplace(avant, 0, 1));
});

test("TV : « Déplacer », les flèches, puis OK pose le titre ; Retour annule", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "musique");
  // Le lecteur plein écran de la musique en cours se referme : la playlist est bien devant.
  await expect(page.locator(".tv-np")).toBeVisible();
  await retour(page);
  await expect(page.locator(".tv-np")).toBeHidden();
  await playlist(page);
  const avant = await noms(page);
  const saisir = async (i: number) => {
    await lignes(page).nth(i).locator("button.track").focus();
    await page.keyboard.press("ContextMenu");
    await page.getByRole("menuitem", { name: "Déplacer" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".move-hint")).toBeVisible();
  };
  await saisir(1);
  await page.keyboard.press("ArrowDown");
  await expect(lignes(page).nth(2).locator("button.track")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(lignes(page).nth(3).locator("button.track")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".move-hint")).toBeHidden();
  await expect.poll(async () => (await appels(page, "move_in_playlist")).length).toBe(1);
  const apres = deplace(avant, 1, 3);
  expect(await noms(page)).toEqual(apres);
  expect(await surLeServeur(page)).toEqual(apres);
  expect(await appels(page, "play_music")).toEqual([]);
  await saisir(0);
  await page.keyboard.press("ArrowDown");
  await expect(lignes(page).nth(1).locator("button.track")).toBeFocused();
  await retour(page);
  await expect.poll(() => noms(page)).toEqual(apres);
  await expect(page.locator(".move-hint")).toBeHidden();
  await expect(page.getByRole("heading", { name: "Chill du dimanche" })).toBeVisible();
  expect((await appels(page, "move_in_playlist")).length).toBe(1);
});

test("une playlist intelligente ne se réordonne pas", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même règle partout");
  await ouvrir(page, info, "musique");
  await playlist(page, "Concentration");
  await expect(page.locator(".tracks .grip")).toHaveCount(0);
});
