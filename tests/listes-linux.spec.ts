// Linux : le moteur de la page ne sait pas styler une liste déroulante ouverte. Maku dessine la sienne, comme sous
// Windows (voir `src/lib/selectMenu.ts`). Les moteurs d'essai savent la styler : ils disent ici le contraire, comme
// WebKitGTK 2.52.
import { expect, test, type Page } from "@playwright/test";
import { appareil, deplier } from "./outils";

const menu = (page: Page) => page.locator(".select-menu");
const actif = (page: Page) => menu(page).locator(".active");

async function ouvrir(page: Page, vue: string, options = "&linux") {
  // Assez haute pour que les listes aient la place de s'ouvrir sous leur champ.
  await page.setViewportSize({ width: 1280, height: 1100 });
  await page.addInitScript(() => {
    localStorage.clear();
    const supports = CSS.supports.bind(CSS) as (...a: string[]) => boolean;
    CSS.supports = (...a: string[]) => a[0] !== "appearance: base-select" && supports(...a);
  });
  await page.goto(`/?demo=${vue}${options}`);
  await page.locator("main").waitFor({ state: "attached" });
  await deplier(page, "Apparence");
}

test.beforeEach(({}, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "Linux est un ordinateur");
});

test("Linux : une liste ouverte est un cadre arrondi sous son champ, aux lignes en pilule", async ({ page }) => {
  await ouvrir(page, "reglages-interface");
  const langue = page.locator("select").filter({ has: page.locator('option[value="es"]') });
  await langue.click();
  await expect(menu(page)).toBeVisible();
  const champ = (await langue.boundingBox())!;
  const cadre = (await menu(page).boundingBox())!;
  expect(cadre.y).toBeGreaterThanOrEqual(champ.y + champ.height);
  expect(Math.abs(cadre.x - champ.x)).toBeLessThanOrEqual(1);
  expect(cadre.width).toBeGreaterThanOrEqual(champ.width - 1);
  expect(await menu(page).evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius))).toBeGreaterThanOrEqual(16);
  const lignes = menu(page).getByRole("option");
  expect(await lignes.count()).toBe(await langue.locator("option").count());
  for (const l of await lignes.all()) {
    const { rayon, hauteur } = await l.evaluate((el) => ({ rayon: parseFloat(getComputedStyle(el).borderTopLeftRadius), hauteur: el.getBoundingClientRect().height }));
    expect(rayon).toBeGreaterThanOrEqual(hauteur / 2 - 0.5);
  }
  await expect(menu(page).locator('[aria-selected="true"]')).toHaveCount(1);
  // Un second clic sur le champ la referme.
  await langue.click();
  await expect(menu(page)).toHaveCount(0);
  // Un clic ailleurs aussi, sans rien changer.
  await langue.click();
  await page.mouse.click(5, 5);
  await expect(menu(page)).toHaveCount(0);
  await expect(langue).toHaveValue("auto");
});

test("Linux : le choix fait dans la liste est appliqué", async ({ page }) => {
  await ouvrir(page, "reglages-interface");
  const style = page.locator("select").filter({ has: page.locator('option[value="glass"]') });
  await style.click();
  await menu(page).getByRole("option", { name: "Liquid Glass" }).click();
  await expect(menu(page)).toHaveCount(0);
  await expect(style).toHaveValue("glass");
  await expect(page.locator("html")).toHaveAttribute("data-look", "glass");
});

test("Linux : la liste se pilote au clavier, et Échap ne ferme qu'elle", async ({ page }) => {
  await ouvrir(page, "reglages-interface");
  const langue = page.locator("select").filter({ has: page.locator('option[value="es"]') });
  await langue.focus();
  await page.keyboard.press("ArrowDown");
  await expect(actif(page)).toHaveText(await langue.locator("option:checked").innerText());
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowDown");
  await expect(actif(page)).toHaveText("Nederlands");
  await page.keyboard.press("e");
  await expect(actif(page)).toHaveText("English");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(langue).toHaveValue("auto");
  await expect(langue).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(langue).toHaveValue("nl");
});

test("Linux : une longue liste tient dans la fenêtre et suit le choix en cours", async ({ page }) => {
  await ouvrir(page, "reglages-interface");
  const langue = page.locator("select").filter({ has: page.locator('option[value="es"]') });
  await langue.evaluate((el: HTMLSelectElement) => {
    for (let i = 0; i < 80; i++) el.add(new Option(`Choix ${i}`, `c${i}`));
  });
  await langue.click();
  await page.keyboard.press("End");
  const cadre = (await menu(page).boundingBox())!;
  const haut = page.viewportSize()!.height;
  expect(cadre.y).toBeGreaterThanOrEqual(0);
  expect(cadre.y + cadre.height).toBeLessThanOrEqual(haut);
  const ligne = (await actif(page).boundingBox())!;
  await expect(actif(page)).toHaveText("Choix 79");
  expect(ligne.y).toBeGreaterThanOrEqual(cadre.y);
  expect(ligne.y + ligne.height).toBeLessThanOrEqual(cadre.y + cadre.height);
});

test("Linux : sans place dessous, la liste s'ouvre au-dessus du champ", async ({ page }) => {
  await ouvrir(page, "reglages-interface");
  const langue = page.locator("select").filter({ has: page.locator('option[value="es"]') });
  // Le bandeau qu'on vient d'ouvrir a fini de se montrer en entier : la fenêtre réduite ne le fait plus défiler.
  await page.waitForTimeout(400);
  const bas = (await langue.boundingBox())!;
  await page.setViewportSize({ width: 1280, height: Math.round(bas.y + bas.height + 60) });
  await langue.evaluate((el) => el.scrollIntoView({ block: "end" }));
  await langue.click();
  const champ = (await langue.boundingBox())!;
  const cadre = (await menu(page).boundingBox())!;
  expect(cadre.y).toBeGreaterThanOrEqual(0);
  expect(cadre.y + cadre.height).toBeLessThanOrEqual(champ.y);
});

test("Linux : la page qui défile ou la liste retirée referme le menu", async ({ page }) => {
  await ouvrir(page, "reglages-interface");
  const langue = page.locator("select").filter({ has: page.locator('option[value="es"]') });
  await langue.click();
  await expect(menu(page)).toBeVisible();
  await langue.evaluate((el) => el.remove());
  await expect(menu(page)).toHaveCount(0);
  await page.locator("select").first().click();
  await expect(menu(page)).toBeVisible();
  await page.evaluate(() => document.querySelector("main")!.dispatchEvent(new Event("scroll")));
  await expect(menu(page)).toHaveCount(0);
});

test("Hors de Linux, le système garde ses listes", async ({ page }) => {
  await ouvrir(page, "reglages-interface", "");
  await expect(page.locator("select").first()).toBeVisible();
  await expect(page.locator("html")).not.toHaveClass(/drawn-select/);
});
