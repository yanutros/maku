import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir, retour, touche } from "./outils";

// Téléviseur : menu déplié, la page glisse de 164 px vers la droite sans se refaire (voir App.svelte). Les pages dont
// le bord droit porte quelque chose s'en écartent d'autant : rien n'y est rogné tant que la télécommande est sur le menu.

const LARGEUR = 1280;

async function deplier(page: Page) {
  await page.locator("aside nav button").first().focus();
  await expect(page.locator(".shell")).not.toHaveClass(/collapsed/);
  await page.waitForTimeout(400); // le glissement
}

const droite = async (page: Page, sel: string) => {
  const b = (await page.locator(sel).last().boundingBox())!;
  return b.x + b.width;
};

test.beforeEach(async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await page.setViewportSize({ width: LARGEUR, height: 720 });
});

test("télé : menu déplié, les Réglages tiennent à l'écran", async ({ page }, info) => {
  await ouvrir(page, info, "reglages");
  const avant = await droite(page, ".settings .card");
  await deplier(page);
  expect(await droite(page, ".settings .card")).toBeLessThanOrEqual(LARGEUR);
  expect(await droite(page, ".settings .seg")).toBeLessThanOrEqual(LARGEUR);
  expect(await droite(page, ".settings .card .btn")).toBeLessThanOrEqual(LARGEUR);
  // Menu replié, la page reprend toute sa largeur.
  await page.locator(".settings-tabs button").first().focus();
  await expect(page.locator(".shell")).toHaveClass(/collapsed/);
  await page.waitForTimeout(400);
  expect(await droite(page, ".settings .card")).toBe(avant);
});

test("télé : menu déplié, le titre en face des onglets de la musique reste entier", async ({ page }, info) => {
  await ouvrir(page, info, "musique");
  await retour(page); // le lecteur plein écran de la démo
  await page.locator(".tv-rows .card").first().focus();
  await expect(page.locator(".spotlight h1")).toBeVisible();
  expect(await droite(page, ".spotlight")).toBeGreaterThan(LARGEUR - 60);
  await deplier(page);
  const bord = await droite(page, ".spotlight");
  expect(bord).toBeLessThanOrEqual(LARGEUR);
  expect(bord).toBeGreaterThan(LARGEUR - 60);
});

test("télé : menu déplié, la semaine du calendrier et ses boutons tiennent à l'écran", async ({ page }, info) => {
  await ouvrir(page, info, "calendrier");
  await deplier(page);
  expect(await droite(page, ".week .col")).toBeLessThanOrEqual(LARGEUR);
  expect(await droite(page, ".choices")).toBeLessThanOrEqual(LARGEUR);
});

test("télé : Mes statistiques commence en haut de l'écran", async ({ page }, info) => {
  await ouvrir(page, info, "stats");
  const haut = (await page.locator(".hero .eyebrow").boundingBox())!.y;
  expect(haut).toBeGreaterThanOrEqual(20);
  expect(haut).toBeLessThan(48);
});

test("télé : Mes statistiques, bas depuis le top 10 descend dans la page, pas dans le menu", async ({ page }, info) => {
  await page.setViewportSize({ width: 1920, height: 1080 }); // le menu, plus bas, y est plus près de l'affiche que la tuile
  await ouvrir(page, info, "stats");
  await page.locator(".top .chart").first().focus();
  await touche(page, "ArrowDown");
  await expect(page.locator(".bento button.tile").first()).toBeFocused();
  await expect(page.locator(".shell")).toHaveClass(/collapsed/);
  // Et haut revient au classement, sur l'affiche au-dessus.
  await touche(page, "ArrowUp");
  expect(await page.evaluate(() => document.activeElement?.matches(".top .chart"))).toBe(true);
});

test("télé : dans les Réglages, l'interrupteur du mode unifié reste à droite même quand son texte tient sur une ligne", async ({ page }, info) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await ouvrir(page, info, "reglages");
  const ecart = async () => (await droite(page, ".settings .card")) - (await droite(page, ".settings .line-stack input.switch"));
  expect(await ecart()).toBeLessThan(40);
  await deplier(page);
  expect(await ecart()).toBeLessThan(40);
});
