// Le casting d'une fiche : les portraits sont alignés en haut, quel que soit le nombre de lignes du nom ou du rôle,
// et sur téléphone ceux de la fiche d'une demande ne se touchent pas.
import { expect, test, type Locator } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

const boites = (loc: Locator) =>
  loc.evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((b) => ({ x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), r: Math.round(b.right) })));

for (const vue of ["fiche", "serie"]) {
  test(`${vue} : les portraits du casting sont à la même hauteur, même quand un nom prend deux lignes`, async ({ page }, info) => {
    // Sur un écran étroit, « Hugo Marchand » se replie sur deux lignes et ses voisins tiennent sur une.
    if (appareil(info) === "telephone") await page.setViewportSize({ width: 375, height: 800 });
    await ouvrir(page, info, vue);
    await page.locator(".cast .person").first().scrollIntoViewIfNeeded();
    const portraits = (await boites(page.locator(".cast .person .avatar"))).slice(0, 3);
    expect(portraits.length).toBe(3);
    expect(new Set(portraits.map((b) => b.y)).size, JSON.stringify(portraits)).toBe(1);
    if (appareil(info) !== "telephone") return;
    // Le cas visé est bien là : les noms n'ont pas tous la même hauteur.
    const noms = (await boites(page.locator(".cast .person .name"))).slice(0, 3);
    expect(new Set(noms.map((b) => b.h)).size).toBeGreaterThan(1);
    // Le portrait est en haut de sa case, pas centré dans la hauteur de la rangée.
    const cases = (await boites(page.locator(".cast .person"))).slice(0, 3);
    expect(new Set(cases.map((b) => b.y)).size).toBe(1);
  });
}

for (const width of [412, 340]) {
  test(`téléphone (${width} px) : sur la fiche d'une demande, les portraits du casting ne se touchent pas`, async ({ page }, info) => {
    test.skip(appareil(info) !== "telephone", "téléphone");
    await page.setViewportSize({ width, height: 800 });
    await ouvrir(page, info, "seerr");
    await page.locator(".person").first().scrollIntoViewIfNeeded();
    const portraits = (await boites(page.locator(".person .avatar"))).slice(0, 3);
    const cases = (await boites(page.locator(".person"))).slice(0, 3);
    expect(portraits.length).toBe(3);
    // La taille de ceux d'une fiche de la bibliothèque, chacun dans sa colonne, à bonne distance du voisin.
    expect(new Set(portraits.map((b) => `${b.w}x${b.h}`))).toEqual(new Set(["88x88"]));
    portraits.forEach((b, i) => {
      expect(b.x, `portrait ${i}`).toBeGreaterThanOrEqual(cases[i].x);
      expect(b.r, `portrait ${i}`).toBeLessThanOrEqual(cases[i].r);
    });
    expect(Math.min(...portraits.slice(1).map((b, i) => b.x - portraits[i].r))).toBeGreaterThanOrEqual(12);
    expect(new Set(portraits.map((b) => b.y)).size).toBe(1);
  });
}

test("ordinateur : sur la fiche d'une demande, les portraits gardent leur taille", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "ordinateur");
  await ouvrir(page, info, "seerr");
  const [portrait] = await boites(page.locator(".person .avatar"));
  expect([portrait.w, portrait.h]).toEqual([120, 120]);
});
