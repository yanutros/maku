import { expect, test } from "@playwright/test";
import { ouvrir } from "./outils";

// Certaines fiches de TMDB citent deux fois le même studio (ou mot-clé, ou plateforme) : la fiche restait sur
// son cadre gris, sans jamais s'afficher.
test("Fiche Seerr : un studio, un mot-clé ou une plateforme cités deux fois n'empêchent pas la fiche de s'afficher", async ({ page }, info) => {
  const erreurs: string[] = [];
  page.on("pageerror", (e) => erreurs.push(e.message));
  await ouvrir(page, info, "seerr&doublons");
  await expect(page.locator(".page.detail h1")).toBeVisible();
  await expect(page.locator(".page .skeleton")).toHaveCount(0);
  // Chaque nom ne se lit qu'une fois.
  for (const liste of [page.locator(".facts dl dd div"), page.locator(".keywords span")]) {
    const noms = await liste.allTextContents();
    expect(noms.length).toBeGreaterThan(1);
    expect(new Set(noms).size).toBe(noms.length);
  }
  const logos = await page.locator(".providers .logos img").evaluateAll((l) => l.map((i) => (i as HTMLImageElement).alt));
  expect(logos).toEqual(["Plateforme A", "Plateforme B", "Plateforme C"]);
  expect(erreurs).toEqual([]);
});
