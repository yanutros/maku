// Retirer un titre d'une playlist, comme dans Plex : une croix au bout de la ligne sur ordinateur, et « Retirer de la
// playlist » dans le menu du titre (« ⋮ », appui long sur OK). La ligne part sur place, sans recharger la page.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

type Spy = { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> }; retraits: Record<string, string>[]; refuser?: boolean };

/** Ouvre la playlist `titre` de la démo, et note les retraits demandés au moteur. */
async function playlist(page: Page, titre = "Chill du dimanche") {
  await page.evaluate(async (titre) => {
    const w = window as unknown as Spy;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.retraits = [];
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      if (c === "remove_from_playlist") {
        w.retraits.push(a as Record<string, string>);
        if (w.refuser) return Promise.reject("Accès refusé");
      }
      return invoke(c, a, o);
    };
    const nav = await import("/src/lib/nav.svelte.ts");
    const { api } = await import("/src/lib/api.ts");
    const p = (await api.playlists("3")).find((p) => p.title === titre)!;
    nav.go({ name: "item", ratingKey: p.ratingKey });
  }, titre);
  await expect(page.getByRole("heading", { name: titre })).toBeVisible();
  await expect(lignes(page).first()).toBeVisible();
}
const lignes = (page: Page) => page.locator(".tracks .row:not(.header)");
const noms = (page: Page) => lignes(page).locator(".t").allTextContents();
/** La fenêtre de confirmation, puis « Retirer ». */
const fenetre = (page: Page) => page.getByRole("dialog", { name: "Retirer ce titre ?" });
const confirmer = (page: Page) => fenetre(page).getByRole("button", { name: "Retirer", exact: true }).click();
const retraits = (page: Page) => page.evaluate(() => (window as unknown as Spy).retraits);

test("ordinateur : la croix d'une ligne retire son titre, et lui seul", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "safari", "souris");
  await ouvrir(page, info, "musique");
  await playlist(page);
  const avant = await noms(page);
  const ligne = lignes(page).nth(1);
  const croix = ligne.getByRole("button", { name: "Retirer de la playlist" });
  // Cachée tant que la souris n'est pas sur la ligne ; l'en-tête garde ses colonnes alignées.
  await expect(croix).toHaveCSS("opacity", "0");
  await ligne.hover();
  await expect(croix).toHaveCSS("opacity", "1");
  const duree = (loc: string) => page.locator(loc).first().evaluate((e) => Math.round(e.getBoundingClientRect().right));
  expect(await duree(".tracks .row.header .dur")).toBe(await duree(".tracks .row:not(.header) .dur"));
  // Clic par erreur : Annuler, Échap et un clic à côté referment la fenêtre sans rien retirer.
  await croix.click();
  await expect(fenetre(page)).toContainText(`« ${avant[1]} »`);
  await expect(fenetre(page).getByRole("button", { name: "Annuler" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(fenetre(page)).toBeHidden();
  await croix.click();
  await page.keyboard.press("Escape");
  await expect(fenetre(page)).toBeHidden();
  await croix.click();
  await page.mouse.click(5, 5);
  await expect(fenetre(page)).toBeHidden();
  expect(await retraits(page)).toEqual([]);
  expect(await noms(page)).toEqual(avant);
  await croix.click();
  await confirmer(page);
  await expect(lignes(page)).toHaveCount(avant.length - 1);
  expect(await noms(page)).toEqual(avant.filter((_, i) => i !== 1));
  await expect(page.locator(".page.detail .info .meta")).toContainText(`${avant.length - 1} titres`);
  await expect(page.getByText(`« ${avant[1]} » retiré de la playlist`)).toBeVisible();
  const [demande, ...autres] = await retraits(page);
  expect(autres).toEqual([]);
  expect(demande.entry).toBe(`${demande.playlist}1`);
});

test("le serveur refuse : le titre reste, l'erreur est dite", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "souris");
  await ouvrir(page, info, "musique");
  await playlist(page);
  const avant = await noms(page);
  await page.evaluate(() => ((window as unknown as Spy).refuser = true));
  await lignes(page).first().hover();
  await lignes(page).first().getByRole("button", { name: "Retirer de la playlist" }).click();
  await confirmer(page);
  await expect(page.getByText("Accès refusé").first()).toBeVisible();
  expect(await noms(page)).toEqual(avant);
});

test("le menu « ⋮ » d'un titre le retire aussi (téléphone : sans croix)", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "le téléviseur a son propre menu");
  await ouvrir(page, info, "musique");
  await playlist(page);
  const avant = await noms(page);
  if (appareil(info) === "telephone") await expect(lignes(page).first().locator(".remove")).toBeHidden();
  await lignes(page).first().hover();
  await lignes(page).first().getByRole("button", { name: "Plus d'actions" }).click();
  await page.getByRole("menuitem", { name: "Retirer de la playlist" }).click();
  await confirmer(page);
  await expect(lignes(page)).toHaveCount(avant.length - 1);
  expect(await noms(page)).toEqual(avant.slice(1));
});

test("TV : l'appui long retire le titre, la sélection passe au suivant", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "musique");
  await playlist(page);
  const avant = await noms(page);
  await expect(lignes(page).first().locator(".remove")).toBeHidden();
  await lignes(page).nth(1).locator("button.track").focus();
  await page.keyboard.press("ContextMenu");
  await page.getByRole("menuitem", { name: "Retirer de la playlist" }).click();
  // Un second OK ne retire rien : « Annuler » est choisi, et la sélection revient sur le titre.
  await expect(fenetre(page).getByRole("button", { name: "Annuler" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(fenetre(page)).toBeHidden();
  await expect(lignes(page).nth(1).locator("button.track")).toBeFocused();
  expect(await retraits(page)).toEqual([]);
  await page.keyboard.press("ContextMenu");
  await page.getByRole("menuitem", { name: "Retirer de la playlist" }).click();
  await expect(fenetre(page).getByRole("button", { name: "Annuler" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(lignes(page)).toHaveCount(avant.length - 1);
  await expect(lignes(page).nth(1).locator("button.track")).toBeFocused();
  expect((await noms(page))[1]).toBe(avant[2]);
});

test("rien à retirer d'une playlist intelligente ni d'un album", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même règle partout");
  await ouvrir(page, info, "musique");
  await playlist(page, "Concentration");
  await expect(page.locator(".tracks .remove")).toHaveCount(0);
  await lignes(page).first().hover();
  await lignes(page).first().getByRole("button", { name: "Plus d'actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Lire ensuite" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Retirer de la playlist" })).toHaveCount(0);
});
