// Réglages sur ordinateur : le bandeau reste au-dessus des cartes d'une rubrique à l'autre, et les deux colonnes
// commencent à la même hauteur. Les deux manquaient avec WebKit, le moteur de Linux et du Mac.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

test.beforeEach(async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "mise en page de l'ordinateur");
  // De quoi faire tenir deux colonnes.
  await page.setViewportSize({ width: 1600, height: 1000 });
});

/** Haut de la première carte de chaque colonne. */
const colonnes = (page: Page, cartes: string) =>
  page.locator(cartes).evaluateAll((els) => {
    const hauts = new Map<number, number>();
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.height) hauts.set(Math.round(r.left), Math.min(hauts.get(Math.round(r.left)) ?? Infinity, Math.round(r.top)));
    }
    return [...hauts.values()];
  });

test("Réglages : le bandeau reste en haut en passant d'une rubrique à l'autre", async ({ page }, info) => {
  await ouvrir(page, info, "reglages-interface");
  for (const nom of ["Lecteur", "Interface", "Compte", "Services", "Lecteur", "Services", "Compte"]) {
    await page.getByRole("tab", { name: nom }).click();
    await expect(page.getByRole("tab", { name: nom })).toHaveAttribute("aria-selected", "true");
    // La bande des rubriques est au pied du bandeau : toutes les cartes sont plus bas.
    await expect
      .poll(() =>
        page.locator(".settings .panel").evaluate((panneau) => {
          const bas = panneau.querySelector(".banner-tabs")!.getBoundingClientRect().bottom;
          const cartes = [...panneau.querySelectorAll(".card, .tile")].filter((c) => !c.querySelector(".banner-tabs") && c.getBoundingClientRect().height);
          return cartes.length > 0 && cartes.every((c) => c.getBoundingClientRect().top >= bas);
        }),
      )
      .toBe(true);
  }
});

test("Réglages : les deux colonnes commencent à la même hauteur", async ({ page }, info) => {
  await ouvrir(page, info, "reglages-interface");
  for (const nom of ["Interface", "Services"]) {
    await page.getByRole("tab", { name: nom }).click();
    await expect(page.getByRole("tab", { name: nom })).toHaveAttribute("aria-selected", "true");
    const hauts = await colonnes(page, ".settings .panel > :is(.card, .tile)");
    expect(hauts, nom).toHaveLength(2);
    expect(Math.abs(hauts[0] - hauts[1]), nom).toBeLessThanOrEqual(1);
  }
});

test("Réglages du serveur : les deux colonnes commencent à la même hauteur", async ({ page }, info) => {
  await ouvrir(page, info, "reglages&admin");
  await page.evaluate(async () => (await import("/src/lib/nav.svelte.ts" as string)).go({ name: "admin", page: "settings" }));
  await expect(page.locator(".prefs .pref").first()).toBeVisible();
  // Selon la hauteur des réglages, la coupure tombe ou non sur une marge : plusieurs hauteurs pour la rencontrer.
  for (let plus = 0; plus <= 240; plus += 20) {
    await page.locator(".prefs .pref").first().evaluate((el, h) => ((el as HTMLElement).style.paddingBottom = `${20 + h}px`), plus);
    const hauts = await colonnes(page, ".prefs .pref");
    expect(hauts).toHaveLength(2);
    expect(Math.abs(hauts[0] - hauts[1]), `premier réglage plus haut de ${plus} px`).toBeLessThanOrEqual(1);
  }
});
