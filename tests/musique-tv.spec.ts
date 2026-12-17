import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir, retour, touche } from "./outils";

// La page d'un téléviseur fait toujours 1280 px de large (voir setTvViewport).
async function biblio(page: Page, info: Parameters<typeof ouvrir>[1], vue: string) {
  await page.setViewportSize({ width: 1280, height: 720 });
  await ouvrir(page, info, vue);
  if (vue === "musique") await retour(page); // le lecteur plein écran de la démo
  await expect(page.locator(".tv-rows .card").first()).toBeVisible();
  await page.locator(".tv-rows .card").first().focus();
}

const cadre = async (page: Page, sel: string) => (await page.locator(sel).first().boundingBox())!;

test("TV, musique : la fiche est en haut à droite, en face des onglets, et deux rangées tiennent à l'écran", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await biblio(page, info, "musique");
  const fiche = await cadre(page, ".spotlight");
  const onglets = await cadre(page, ".tv-rows .tabs");
  const rangees = await cadre(page, ".tv-rows .rows");
  // En face des onglets, calée sur la marge de droite, sans toucher ni les onglets ni les rangées.
  expect(fiche.x + fiche.width).toBeGreaterThan(1280 - 60);
  expect(fiche.x).toBeGreaterThan(onglets.x + onglets.width);
  expect(fiche.y).toBeLessThan(onglets.y + onglets.height);
  expect(fiche.y + fiche.height).toBeLessThanOrEqual(rangees.y);
  // Plus de vide sous les onglets.
  expect(rangees.y - (onglets.y + onglets.height)).toBeLessThan(70);
  // La deuxième rangée se voit en entier, sélection comprise quand elle remonte.
  const seconde = (await page.locator('[data-cell="1-0"]').boundingBox())!;
  expect(seconde.y + seconde.height).toBeLessThanOrEqual(720);
  // La fiche suit la sélection, et la rangée active remonte à la place de la première.
  const titre = page.locator(".spotlight h1");
  const premier = await titre.textContent();
  const haut = (await page.locator('[data-cell="0-0"]').boundingBox())!.y;
  await touche(page, "ArrowDown");
  await expect(titre).not.toHaveText(premier!);
  await expect.poll(async () => Math.abs((await page.locator('[data-cell="1-0"]').boundingBox())!.y - haut)).toBeLessThan(2);
});

test("TV, musique : un titre très long est coupé, sans passer sur les onglets", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await biblio(page, info, "musique");
  await page.locator(".spotlight h1").evaluate((e) => (e.textContent = "Une compilation au nom vraiment interminable ".repeat(4)));
  const fiche = await cadre(page, ".spotlight");
  const onglets = await cadre(page, ".tv-rows .tabs");
  expect(fiche.x).toBeGreaterThan(onglets.x + onglets.width);
  expect(fiche.x + fiche.width).toBeLessThanOrEqual(1280);
  expect(fiche.y + fiche.height).toBeLessThanOrEqual((await cadre(page, ".tv-rows .rows")).y);
});

test("TV, films : la fiche reste à gauche, sous les onglets, devant l'image de fond", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await biblio(page, info, "films");
  const fiche = await cadre(page, ".spotlight");
  const onglets = await cadre(page, ".tv-rows .tabs");
  expect(Math.abs(fiche.x - onglets.x)).toBeLessThan(2);
  expect(fiche.y).toBeGreaterThan(onglets.y + onglets.height);
  expect((await cadre(page, ".tv-rows .rows")).y).toBeGreaterThan(330);
});
