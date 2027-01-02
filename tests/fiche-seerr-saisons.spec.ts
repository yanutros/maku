// Fiche Seerr d'une série : chaque saison avec son état, et le compte de celles qui sont sur le serveur.
import { expect, test } from "@playwright/test";
import { appareil, ouvrir, selectionVisible, touche } from "./outils";

test("fiche Seerr d'une série : l'état de chaque saison", async ({ page }, info) => {
  await ouvrir(page, info, "seerr-serie");
  const saisons = page.locator(".seasons li");
  // Ni les épisodes spéciaux, ni la saison 5, annoncée sans épisode.
  await expect(saisons).toHaveCount(4);
  await expect(saisons.locator("strong")).toHaveText(["Saison 1", "Saison 2", "Saison 3", "Saison 4"]);
  await expect(saisons.locator("em")).toHaveText(["Disponible", "Incomplète", "Demandée", "Non demandée"]);
  await expect(saisons.first()).toContainText("8 ép.");
  await expect(page.locator(".head .meta")).toContainText("1 saison sur 4 disponible");
  // Quatre saisons ou moins : rien à déplier.
  await expect(page.locator(".see-all")).toHaveCount(0);
  // Rien n'est coupé, ni ne dépasse de l'écran.
  for (const el of await saisons.locator(".s-line").all()) expect(await el.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test("fiche Seerr d'une longue série : quatre saisons, et les autres sur demande", async ({ page }, info) => {
  // La largeur où chaque pilule est la plus étroite avec quatre colonnes.
  if (appareil(info) === "pc") await page.setViewportSize({ width: 1600, height: 1000 });
  await ouvrir(page, info, "seerr-serie&saisons");
  const saisons = page.locator(".seasons li");
  const bouton = page.locator(".see-all");
  await expect(saisons).toHaveCount(4);
  await expect(bouton).toHaveText("Tout voir (25)");
  if (appareil(info) !== "telephone") {
    const hauts = await saisons.evaluateAll((l) => l.map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(new Set(hauts).size, "les quatre premières sur une ligne").toBe(1);
  }
  for (const el of await saisons.locator(".s-line").all()) expect(await el.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  if (appareil(info) === "tv") {
    // Télécommande : le bouton est sur le chemin, entre ceux du haut et le casting.
    await touche(page, "ArrowDown");
    await expect(bouton).toBeFocused();
    await selectionVisible(page);
    await touche(page, "Enter");
  } else await bouton.click();
  await expect(saisons).toHaveCount(25);
  await expect(bouton).toHaveText("Réduire");
  await expect(bouton).toHaveAttribute("aria-expanded", "true");
  await bouton.click();
  await expect(saisons).toHaveCount(4);
});

test("fiche Seerr d'un film : pas de saisons", async ({ page }, info) => {
  await ouvrir(page, info, "seerr");
  await expect(page.locator(".page.detail h1")).toBeVisible();
  await expect(page.locator(".seasons li")).toHaveCount(0);
});
