import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir, touche } from "./outils";

// Téléviseur : la page d'une entrée du menu de gauche s'ouvre quand on s'y arrête, sans OK (voir Sidebar.svelte).

const entree = (page: Page, nom: string) => page.locator("aside button[data-auto]", { hasText: nom });
const selection = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    return `${el.closest("aside") ? "menu" : el.closest("main") ? "page" : "autre"} : ${(el.getAttribute("title") ?? el.textContent ?? "").trim()}`;
  });
const ouverte = (page: Page) => page.locator('aside [aria-current="page"]').getAttribute("title");

test.beforeEach(async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "reglages");
  await entree(page, "Réglages").focus(); // depuis la page : rien ne s'ouvre
});

test("télé : la page s'ouvre quand on s'arrête sur son entrée, et la sélection reste dans le menu", async ({ page }) => {
  await touche(page, "ArrowUp");
  await expect.poll(() => ouverte(page)).toBe("Mes statistiques");
  expect(await selection(page)).toBe("menu : Mes statistiques");
  await expect(page.locator("main .settings")).toHaveCount(0);
  await touche(page, "ArrowUp");
  await expect.poll(() => ouverte(page)).toBe("Découvrir");
  await page.waitForTimeout(600); // la page se remplit sans prendre la sélection
  expect(await selection(page)).toBe("menu : Découvrir");
  // Droite entre dans la page.
  await touche(page, "ArrowRight");
  expect(await selection(page)).toMatch(/^page/);
});

test("télé : les entrées traversées ne s'ouvrent pas, seulement celle où l'on s'arrête", async ({ page }) => {
  await page.evaluate(() => {
    const vues: (string | null)[] = ((window as unknown as { __vues: unknown }).__vues = []);
    const aside = document.querySelector("aside")!;
    new MutationObserver(() => {
      const t = aside.querySelector('[aria-current="page"]')?.getAttribute("title") ?? null;
      if (vues[vues.length - 1] !== t) vues.push(t);
    }).observe(aside, { attributes: true, subtree: true, attributeFilter: ["aria-current"] });
  });
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("ArrowUp");
    await page.waitForTimeout(80);
  }
  await expect.poll(() => ouverte(page)).toBe("Séries TV");
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => (window as unknown as { __vues: string[] }).__vues)).toEqual(["Séries TV"]);
});

test("télé : la recherche attend OK, et quitter le menu avant le délai n'ouvre rien", async ({ page }) => {
  await entree(page, "Accueil").focus();
  await expect.poll(() => ouverte(page)).toBe("Accueil");
  await touche(page, "ArrowUp");
  expect(await selection(page)).toBe("menu : Rechercher");
  await page.waitForTimeout(700);
  expect(await ouverte(page)).toBe("Accueil");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown"); // Films, quitté aussitôt pour la page
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(700);
  expect(await selection(page)).toMatch(/^page/);
  expect(await ouverte(page)).toBe("Accueil");
});

test("télé : arriver d'une page sur une autre entrée du menu ne la quitte pas", async ({ page }) => {
  await page.locator(".settings-tabs button").first().focus();
  await entree(page, "Films").focus();
  await page.waitForTimeout(700);
  expect(await ouverte(page)).toBe("Réglages");
});

test("télé : OK sur l'entrée de la page affichée y entre, sans la recharger", async ({ page }) => {
  await touche(page, "ArrowUp", 2);
  await expect.poll(() => ouverte(page)).toBe("Découvrir");
  await page.waitForTimeout(600);
  await page.locator("main .content > *").first().evaluate((el) => el.setAttribute("data-temoin", ""));
  await touche(page, "Enter");
  expect(await selection(page)).toMatch(/^page/);
  await expect(page.locator("[data-temoin]")).toHaveCount(1);
});

test("barre simplifiée : la page s'ouvre de la même façon", async ({ page }, info) => {
  await ouvrir(page, info, "reglages", { simple: true });
  await entree(page, "Réglages").focus();
  await touche(page, "ArrowUp");
  await expect.poll(() => ouverte(page)).toBe("Mes statistiques");
});
