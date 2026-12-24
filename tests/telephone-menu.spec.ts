// Téléphone : la barre d'onglets est une pilule qui flotte sur la page, le mini-lecteur se pose dessus, et la page
// Bibliothèques range ses entrées en pilules sur deux colonnes.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

test.beforeEach(({}, info) => test.skip(appareil(info) !== "telephone", "menu du téléphone"));

const go = (page: Page, vue: unknown) => page.evaluate(async (v) => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go(v), vue);
const boite = async (l: Locator) => (await l.boundingBox())!;
const centre = (b: { x: number; width: number }) => b.x + b.width / 2;

test("barre d'onglets : une pilule détachée des bords, et le nom de chaque rubrique en entier", async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await ouvrir(page, info, "vide&admin");
  const barre = page.locator("nav.tabs");
  const b = await boite(barre);
  expect(b.x).toBe(12);
  expect(360 - b.x - b.width).toBe(12);
  expect(740 - b.y - b.height).toBe(10);
  expect(await barre.evaluate((e) => parseFloat(getComputedStyle(e).borderRadius) >= e.clientHeight / 2)).toBe(true);
  await expect(barre.locator("button")).toHaveCount(5);
  // L'onglet ouvert est lui aussi une pilule, colorée ; les autres n'ont pas de fond.
  const fonds = await barre.locator("button").evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
  expect(new Set(fonds.slice(1)).size).toBe(1);
  expect(fonds[0]).not.toBe(fonds[1]);
  for (const o of await barre.locator("button").all()) expect((await boite(o)).height).toBeGreaterThanOrEqual(48);
});

test("la fin d'une page reste au-dessus de la barre, et au-dessus du mini-lecteur pendant l'écoute", async ({ page }, info) => {
  for (const [vue, dessus] of [["demandes-admin&admin", "nav.tabs"], ["accueil", ".dock .bar"]] as const) {
    await ouvrir(page, info, vue);
    if (vue !== "accueil") await go(page, { name: "settings" });
    await expect(page.locator(dessus)).toBeVisible();
    await page.locator(".content").evaluate((e) => e.scrollTo(0, 1e6));
    const haut = (await boite(page.locator(dessus))).y;
    await expect.poll(() => page.locator(".content .page").first().evaluate((e) => {
      const boutons = [...e.querySelectorAll("button")].filter((x) => x.getBoundingClientRect().height);
      return Math.max(...boutons.map((x) => x.getBoundingClientRect().bottom));
    }), vue).toBeLessThanOrEqual(haut);
  }
});

test("mini-lecteur : une pilule de la largeur de la barre, posée juste au-dessus sans la toucher", async ({ page }, info) => {
  await ouvrir(page, info, "accueil");
  const [lecteur, barre] = [await boite(page.locator(".dock .bar")), await boite(page.locator("nav.tabs"))];
  expect([lecteur.x, lecteur.width]).toEqual([barre.x, barre.width]);
  const ecart = barre.y - lecteur.y - lecteur.height;
  expect(ecart).toBeGreaterThanOrEqual(4);
  expect(ecart).toBeLessThanOrEqual(10);
  expect(await page.locator(".dock .bar").evaluate((e) => parseFloat(getComputedStyle(e).borderRadius) >= e.clientHeight / 2)).toBe(true);
  // La page continue derrière les deux, jusqu'au bas de l'écran.
  const contenu = await boite(page.locator(".content"));
  expect(Math.round(contenu.y + contenu.height)).toBe(page.viewportSize()!.height);
  // Rien ne recouvre les onglets : chacun se touche en son milieu.
  await page.locator("nav.tabs button").nth(1).click();
  await expect(page.locator("nav.tabs button").nth(1)).toHaveAttribute("aria-current", "page");
});

test("Bibliothèques : deux colonnes de pilules, un nom long sur deux lignes sans être coupé", async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await ouvrir(page, info, "demandes-admin&admin");
  await go(page, { name: "libraries" });
  const entrees = page.locator("button.library");
  await expect(entrees.first()).toBeVisible();
  const [a, b] = [await boite(entrees.nth(0)), await boite(entrees.nth(1))];
  expect(b.y).toBe(a.y);
  expect(b.x).toBeGreaterThan(a.x + a.width);
  expect(a.height).toBeLessThan(60);
  expect(await entrees.first().evaluate((e) => parseFloat(getComputedStyle(e).borderRadius) >= e.clientHeight / 2)).toBe(true);
  await expect(page.locator(".library", { hasText: "Demandes" }).locator(".count")).toHaveText("2");
  await page.locator(".library .name").first().evaluate((e) => (e.textContent = "Documentaires et spectacles"));
  const long = page.locator(".library .name").first();
  expect(await long.evaluate((e) => e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth)).toBe(true);
  expect((await boite(entrees.first())).height).toBeLessThan(60);
});

test("musique : ses onglets se partagent la pilule avec l'accueil", async ({ page }, info) => {
  await ouvrir(page, info, "musique");
  const cases = page.locator("nav.tabs button");
  await expect(cases).toHaveCount(4);
  const [barre, premiere, derniere] = [await boite(page.locator("nav.tabs")), await boite(cases.first()), await boite(cases.last())];
  expect(premiere.x - barre.x).toBeLessThan(8);
  expect(barre.x + barre.width - derniere.x - derniere.width).toBeLessThan(8);
  // Chaque case a pris sa part de la place : aucune n'est restée à la seule largeur de son nom.
  const marges = await cases.evaluateAll((els) => els.map((e) => e.clientWidth - e.querySelector("span")!.offsetWidth));
  expect(Math.max(...marges) - Math.min(...marges)).toBeLessThan(12);
  expect(centre(derniere)).toBeGreaterThan(centre(premiere));
});
