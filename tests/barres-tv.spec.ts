import { expect, test, type Locator, type Page } from "@playwright/test";
import { appareil, deplier, ouvrir } from "./outils";

// Sur le téléviseur, le contour de l'élément sélectionné déborde de 6 px : dans une barre à plusieurs choix, il mordait
// sur le choix voisin. Le bouton sous la télécommande se remplit donc dans sa bulle, et il est le seul à être plein.

const style = (b: Locator) =>
  b.evaluate((el) => {
    const s = getComputedStyle(el);
    return { contour: s.outlineStyle, fond: s.backgroundColor };
  });

/** Dans cette barre : le focus sur le voisin du choix en cours ne dessine pas de contour, et lui seul est plein. */
async function sansChevauchement(page: Page, barre: string) {
  const choisi = page.locator(`${barre} button:is(.active, .on)`).first();
  await expect(choisi).toBeVisible();
  const voisin = page.locator(`${barre} button:is(.active, .on) + button`).first();
  await voisin.focus();
  // Les deux bulles sont séparées.
  const [a, b] = [await choisi.boundingBox(), await voisin.boundingBox()];
  expect(b!.x - (a!.x + a!.width)).toBeGreaterThanOrEqual(6);
  const plein = await style(voisin);
  expect(plein.contour).toBe("none");
  const accent = await page.evaluate(() => {
    const d = document.createElement("i");
    d.style.background = "var(--accent)";
    document.body.append(d);
    const c = getComputedStyle(d).backgroundColor;
    d.remove();
    return c;
  });
  expect(plein.fond).toBe(accent);
  // Le choix en cours reste repérable, sans être plein (une fois son fondu fini).
  await expect.poll(async () => (await style(choisi)).fond).not.toBe(accent);
  const teinte = (await style(choisi)).fond;
  expect(teinte).not.toBe(accent);
  expect(teinte).not.toBe("rgba(0, 0, 0, 0)");
  // Revenu sur le choix en cours, c'est lui qui est plein.
  await choisi.focus();
  expect(await style(choisi)).toEqual({ contour: "none", fond: accent });
}

for (const [vue, barre] of [
  ["calendrier", ".seg.switch"],
  ["calendrier", ".seg.kinds"],
  ["films", ".tabs"],
  ["reglages", ".settings-tabs"]
] as const) {
  test(`télé : ${vue}, dans la barre ${barre} le focus remplit le bouton sans déborder sur le choix voisin`, async ({ page }, info) => {
    test.skip(appareil(info) !== "tv", "téléviseur");
    await ouvrir(page, info, vue);
    await sansChevauchement(page, barre);
  });
}

test("télé : le contour d'une pastille de thème ne touche pas le liseré de la pastille choisie", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "reglages-interface");
  await deplier(page, "Apparence");
  const voisin = page.locator(".themes .theme.on + .theme").first();
  await voisin.focus();
  const bord = await voisin.evaluate((el) => {
    const s = getComputedStyle(el);
    const autre = el.previousElementSibling!.querySelector(".swatch")!.getBoundingClientRect();
    // Le liseré de la pastille choisie dépasse d'elle de 5 px.
    return { contour: el.getBoundingClientRect().left - parseFloat(s.outlineOffset) - parseFloat(s.outlineWidth), lisere: autre.right + 5 };
  });
  expect(bord.contour - bord.lisere).toBeGreaterThanOrEqual(9);
});

test("ordinateur : les barres gardent leur choix plein", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "ordinateur");
  await ouvrir(page, info, "calendrier");
  const choisi = page.locator(".seg.switch button.on");
  const voisin = page.locator(".seg.switch button.on + button");
  await voisin.focus();
  const fond = (await style(choisi)).fond;
  expect(fond).not.toBe("rgba(0, 0, 0, 0)");
  expect(fond).not.toContain("color(");
  expect(fond).not.toContain("/ 0.");
  expect((await style(voisin)).fond).toBe("rgba(0, 0, 0, 0)");
});
