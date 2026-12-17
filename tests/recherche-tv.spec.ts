import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir, touche } from "./outils";

const champ = (page: Page) => page.locator("main > header input[type=search]");
const dansMenu = (page: Page) => page.evaluate(() => !!document.activeElement?.closest("aside"));
const dansResultats = (page: Page) => page.evaluate(() => !!document.activeElement?.closest(".content"));

async function recherche(page: Page, info: Parameters<typeof ouvrir>[1]) {
  await page.setViewportSize({ width: 1280, height: 720 });
  await ouvrir(page, info, "vide");
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "search", query: "la" }));
  await expect(page.locator(".content .page .card").first()).toBeVisible();
  await expect(champ(page)).toBeFocused();
}

test("TV : après une recherche, haut remonte des résultats jusqu'au champ, jamais dans le menu", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  await recherche(page, info);
  // Depuis la première rangée comme depuis plus bas, au début de la rangée ou plus loin à droite.
  for (const [bas, droite] of [[1, 0], [1, 3], [3, 0], [3, 2]]) {
    await touche(page, "ArrowDown", bas);
    if (droite) await touche(page, "ArrowRight", droite);
    expect(await dansResultats(page)).toBe(true);
    for (let i = 0; i < 5 && !(await champ(page).evaluate((e) => e === document.activeElement)); i++) {
      await touche(page, "ArrowUp");
      expect(await dansMenu(page), `${bas} bas, ${droite} droite`).toBe(false);
    }
    await expect(champ(page)).toBeFocused();
    // Le haut de la page revient avec lui.
    await expect.poll(() => page.locator(".content").evaluate((e) => e.scrollTop)).toBeLessThan(2);
  }
  // Le champ se modifie : OK l'ouvre pour une nouvelle saisie.
  await page.keyboard.press("Enter");
  await expect(champ(page)).toHaveJSProperty("readOnly", false);
});

test("TV : depuis les résultats, la flèche gauche rejoint toujours le menu", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  await recherche(page, info);
  await touche(page, "ArrowDown");
  await touche(page, "ArrowLeft");
  expect(await dansMenu(page)).toBe(true);
});

test("TV : dans les résultats, droite s'arrête au bout de la rangée et gauche y revient, sans changer de rangée", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  await recherche(page, info);
  const rangee = () => page.evaluate(() => [...document.querySelectorAll("[data-nav-row]")].indexOf(document.activeElement!.closest("[data-nav-row]")!));
  // La première rangée n'a qu'un titre : droite ne la quitte pas.
  await touche(page, "ArrowDown");
  expect(await page.locator("[data-nav-row]").first().locator(".card").count()).toBe(1);
  await touche(page, "ArrowRight", 2);
  expect(await rangee()).toBe(0);
  // Une longue rangée, jusqu'au bout, deux appuis de trop compris.
  await touche(page, "ArrowDown", 2);
  expect(await rangee()).toBe(2);
  const n = await page.locator("[data-nav-row]").nth(2).locator(".card").count();
  expect(n).toBeGreaterThan(3);
  await touche(page, "ArrowRight", n + 1);
  expect(await rangee()).toBe(2);
  await expect(page.locator("[data-nav-row]").nth(2).locator(".card").last().locator(":focus")).toHaveCount(1);
  // Gauche, depuis le seul titre de la première rangée, mène au menu.
  await page.locator("[data-nav-row]").first().locator(".card button").first().focus();
  await touche(page, "ArrowLeft");
  expect(await dansMenu(page)).toBe(true);
});
