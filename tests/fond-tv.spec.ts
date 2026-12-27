// Téléviseur : l'image de fond des rangées (accueil, films, séries, Découvrir) s'efface dans la page sans filet au bord.
import { expect, test } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

for (const vue of ["accueil", "films", "decouvrir"])
  test(`${vue} : le dégradé couvre le bord de l'image de fond, sans laisser de liseré`, async ({ page }, info) => {
    test.skip(appareil(info) !== "tv", "téléviseur");
    await page.setViewportSize({ width: 1280, height: 720 });
    await ouvrir(page, info, vue);
    await expect(page.locator(".tv-rows .backdrop")).toBeVisible();
    const bords = await page.evaluate(() => {
      const shade = document.querySelector(".tv-rows .shade")!;
      const i = document.querySelector(".tv-rows .backdrop")!.getBoundingClientRect();
      const s = shade.getBoundingClientRect();
      // Longueur pleine de chaque dégradé (« … rgb(…) 6px, … »), depuis le bord gauche puis depuis le bas.
      const plein = [...getComputedStyle(shade).backgroundImage.matchAll(/linear-gradient\((?:90deg|0deg), rgb\([^)]*\) ([\d.]+)px/g)].map((m) => Number(m[1]));
      return { bas: s.bottom - i.bottom, gauche: i.left - s.left, plein };
    });
    // Il dépasse l'image, et reste plein sur au moins un pixel de celle-ci.
    expect(bords.plein).toHaveLength(2);
    expect(bords.gauche).toBeGreaterThanOrEqual(2);
    expect(bords.bas).toBeGreaterThanOrEqual(2);
    expect(bords.plein[0]).toBeGreaterThan(bords.gauche + 1);
    expect(bords.plein[1]).toBeGreaterThan(bords.bas + 1);
  });
