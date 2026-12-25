// iPad et tablettes Android : l'heure et la batterie restent affichées par-dessus Maku, et l'appareil garde pour lui
// les appuis à cette hauteur. Rien de cliquable ne doit s'y trouver ; ce qui y défile est flouté.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

const BARRE = 24;

const barre = (page: Page) => page.evaluate((h) => document.documentElement.style.setProperty("--inset-top", `${h}px`), BARRE);

const sousLaBarre = (page: Page) =>
  page.evaluate(
    (h) =>
      [...document.querySelectorAll<HTMLElement>("button, a, input, [role=button], [role=tab]")]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.top < h && r.bottom > 0 && getComputedStyle(el).visibility !== "hidden";
        })
        .map((el) => el.outerHTML.slice(0, 100)),
    BARRE,
  );

for (const vue of ["accueil", "fiche", "series", "musique", "stats", "calendrier", "reglages", "decouvrir", "lecteur", "ecoute"]) {
  test(`tablette : « ${vue} » laisse libre la barre d'état`, async ({ page }, info) => {
    test.skip(appareil(info) !== "pc", "la tablette est imitée, une fois");
    await page.setViewportSize({ width: 1180, height: 820 });
    await ouvrir(page, info, `${vue}&kavita&calendrier&admin&device=tablet`);
    await barre(page);
    await expect.poll(() => sousLaBarre(page)).toEqual([]);
    // Le menu commence sous l'heure, sans s'en éloigner (il est caché derrière une vidéo).
    const menu = await page.locator("aside").first().evaluate((el) => el.getBoundingClientRect().top);
    expect(menu).toBeGreaterThanOrEqual(BARRE);
    expect(menu).toBeLessThanOrEqual(BARRE + 10);
  });
}

test("tablette : le bandeau flouté n'apparaît qu'une fois la page défilée, et laisse passer les appuis", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "la tablette est imitée, une fois");
  await page.setViewportSize({ width: 1180, height: 820 });
  await ouvrir(page, info, "accueil&device=tablet");
  await barre(page);
  const bandeau = page.locator(".status-band");
  await expect(bandeau).toHaveCSS("opacity", "0");
  await page.locator(".content").evaluate((el) => (el.scrollTop = 260));
  await expect(bandeau).toHaveCSS("opacity", "1");
  const r = await bandeau.evaluate((el) => {
    const b = el.getBoundingClientRect();
    return { haut: b.top, gauche: b.left, largeur: b.width, bas: b.bottom, flou: getComputedStyle(el).backdropFilter };
  });
  expect(r).toMatchObject({ haut: 0, gauche: 0, largeur: 1180 });
  expect(r.flou).toContain("blur");
  // Il couvre aussi la barre de recherche, qui reste utilisable.
  const champ = page.locator("main header input[type=search]");
  expect(r.bas).toBeGreaterThanOrEqual((await champ.evaluate((el) => el.getBoundingClientRect().bottom)));
  await champ.click();
  await expect(champ).toBeFocused();
  await page.locator(".content").evaluate((el) => (el.scrollTop = 0));
  await expect(bandeau).toHaveCSS("opacity", "0");
});

test("ordinateur : ni marge ni bandeau en haut", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "ordinateur");
  await ouvrir(page, info, "accueil");
  await barre(page);
  await expect(page.locator(".status-band")).toHaveCount(0);
  expect(await page.locator("aside").first().evaluate((el) => el.getBoundingClientRect().top)).toBe(10);
});
