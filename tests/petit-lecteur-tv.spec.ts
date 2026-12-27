import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir, retour, touche } from "./outils";

// Téléviseur : le petit lecteur de la musique, posé en bas à droite, ne doit ni capter les flèches du menu, ni cacher
// ce qui est sélectionné derrière lui (voir lib/spatial.ts).

const zone = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement!;
    return el.closest(".tv-mini") ? "petit lecteur" : el.closest("aside") ? "menu" : el.closest("main") ? "page" : "rien";
  });

test.beforeEach(async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await page.setViewportSize({ width: 1280, height: 720 });
  await ouvrir(page, info, "musique");
  await retour(page); // le lecteur plein écran de la démo
  await page.locator("aside button[data-auto]", { hasText: "Réglages" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("main .settings-tabs")).toBeVisible();
  await expect(page.locator(".tv-mini")).toBeVisible();
  expect(await zone(page)).toBe("menu");
});

for (const [nom, geste] of [["droite", "ArrowRight"], ["OK", "Enter"]] as const) {
  test(`télé, musique en cours : du menu, ${nom} entre dans les Réglages, pas dans le petit lecteur`, async ({ page }) => {
    await touche(page, geste);
    expect(await zone(page)).toBe("page");
    // Haut remonte jusqu'aux rubriques, au lieu de renvoyer au menu.
    await touche(page, "ArrowUp", 8);
    await expect(page.locator(".settings-tabs button.active")).toBeFocused();
  });
}

test("télé, musique en cours : la dernière ligne des Réglages reste visible, puis bas entre dans le petit lecteur", async ({ page }) => {
  await page.locator(".settings-tabs button").first().focus();
  let lignes = 0;
  for (; lignes < 15; lignes++) {
    await touche(page, "ArrowDown");
    if ((await zone(page)) !== "page") break;
    const cache = await page.evaluate(() => {
      const [r, m] = [document.activeElement!, document.querySelector(".tv-mini")!].map((e) => e.getBoundingClientRect());
      return r.right > m.left && r.bottom > m.top;
    });
    expect(cache, `ligne ${lignes + 1} cachée`).toBe(false);
  }
  expect(lignes).toBeGreaterThan(3);
  expect(await zone(page)).toBe("petit lecteur");
  // Haut rend la sélection à la page.
  await touche(page, "ArrowUp");
  expect(await zone(page)).toBe("page");
});

test("télé, musique en cours : une page sans rien à sélectionner laisse le petit lecteur accessible", async ({ page }) => {
  await page.locator("main .page.settings").evaluate((el) => el.setAttribute("inert", ""));
  await touche(page, "ArrowRight");
  expect(await zone(page)).toBe("petit lecteur");
});
