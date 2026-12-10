// Téléphone : le nom de la page (ou « MAKU »), avec son logo, est au milieu de l'écran, qu'il y ait ou non une flèche
// de retour à gauche et une loupe à droite.
import { expect, test } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

for (const [vue, nom] of [
  ["accueil", "MAKU"],
  ["films", "Films"],
  ["musique", "Musique"],
  ["stats", "Mes statistiques"],
  ["reglages", "Réglages"],
] as const) {
  test(`téléphone : le titre « ${nom} » est centré dans l'en-tête`, async ({ page }, info) => {
    test.skip(appareil(info) !== "telephone", "en-tête du téléphone");
    await ouvrir(page, info, vue);
    const titre = page.locator(".phone-header .brand");
    await expect(titre).toContainText(nom, { ignoreCase: true });
    for (const l of [360, 412, 600]) {
      await page.setViewportSize({ width: l, height: 800 });
      // Le logo et le nom ensemble : du bord gauche du logo au bord droit du texte.
      const [g, d] = await titre.evaluate((e) => {
        const r = document.createRange();
        r.selectNodeContents(e.querySelector(".wordmark")!);
        return [e.firstElementChild!.getBoundingClientRect().left, r.getBoundingClientRect().right];
      });
      expect(Math.abs((g + d) / 2 - l / 2), `${l} px`).toBeLessThanOrEqual(2);
    }
  });
}

test("téléphone : un nom trop long reste entre la flèche et la loupe, coupé par « … »", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "en-tête du téléphone");
  await ouvrir(page, info, "films");
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "section", key: "1", title: "Une bibliothèque au nom vraiment très long", kind: "movie" }));
  await expect(page.locator(".phone-header .brand")).toHaveText(/très long/);
  const [fleche, titre, loupe] = await Promise.all([".icon-btn >> nth=0", ".brand", ".icon-btn >> nth=-1"].map(async (s) => (await page.locator(".phone-header").locator(s).boundingBox())!));
  expect(titre.x).toBeGreaterThanOrEqual(fleche.x + fleche.width);
  expect(titre.x + titre.width).toBeLessThanOrEqual(loupe.x);
  expect(loupe.x + loupe.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(await page.locator(".phone-header .wordmark").evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
});

test("téléphone : sur la page de recherche, le champ prend toute la place après la flèche", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "en-tête du téléphone");
  await ouvrir(page, info, "accueil");
  await page.locator(".phone-header .icon-btn").last().click();
  const champ = (await page.locator(".phone-header .search").boundingBox())!;
  const fleche = (await page.locator(".phone-header .icon-btn").first().boundingBox())!;
  const l = page.viewportSize()!.width;
  expect(champ.x).toBeGreaterThanOrEqual(fleche.x + fleche.width);
  expect(champ.x + champ.width).toBeGreaterThan(l - 20);
  expect(champ.width).toBeGreaterThan(l - 90);
});
