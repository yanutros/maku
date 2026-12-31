// Écran de lecture de la musique : le bouton « ⋮ » et le menu du titre en cours.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

const ecran = (page: Page) => page.locator(".now-playing");
const menu = (page: Page) => page.getByRole("menu");
const ouvrirMenu = async (page: Page) => {
  await ecran(page).getByRole("button", { name: "Plus d'actions" }).click();
  await expect(menu(page)).toBeVisible();
};
const entree = (page: Page, nom: string) => menu(page).getByRole("menuitem", { name: nom });

test.beforeEach(async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "la télé a son propre écran de lecture");
  await ouvrir(page, info, "ecoute");
  await expect(ecran(page)).toBeVisible();
});

test("le bouton est en haut à droite, à la hauteur de celui qui replie ; le menu tient à l'écran", async ({ page }) => {
  const plus = (await ecran(page).getByRole("button", { name: "Plus d'actions" }).boundingBox())!;
  const replier = (await ecran(page).locator(".close").first().boundingBox())!;
  const { width, height } = page.viewportSize()!;
  expect([plus.y, plus.width, plus.height]).toEqual([replier.y, replier.width, replier.height]);
  expect(width - plus.x - plus.width).toBeLessThan(30);
  await ouvrirMenu(page);
  await expect(menu(page).locator(".head")).toHaveText((await ecran(page).locator("h1").innerText()).trim());
  const m = (await menu(page).boundingBox())!;
  expect(m.x).toBeGreaterThanOrEqual(0);
  // Aligné sur le bord droit du bouton, juste dessous.
  expect(Math.abs(m.x + m.width - plus.x - plus.width)).toBeLessThan(2);
  expect(m.y).toBeGreaterThanOrEqual(plus.y + plus.height);
  expect(m.x + m.width).toBeLessThanOrEqual(width);
  expect(m.y + m.height).toBeLessThanOrEqual(height);
  // Ses pages d'abord ; rien pour relancer ni mettre dans la file le titre qui joue.
  await expect(menu(page).getByRole("menuitem").first()).toHaveText("Aller à l'album");
  await expect(entree(page, "Lire")).toHaveCount(0);
  await expect(entree(page, "Ajouter à la file")).toHaveCount(0);
});

test("aller à l'album et à l'artiste : l'écran se replie, la musique continue", async ({ page }) => {
  const [artiste, album] = await ecran(page).locator(".sub .link").allInnerTexts();
  await ouvrirMenu(page);
  await entree(page, "Aller à l’artiste").click();
  await expect(ecran(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: artiste, level: 1 })).toBeVisible();
  await expect(page.locator(".dock .title")).not.toBeEmpty();
  await page.evaluate(async () => {
    (await import(/* @vite-ignore */ "/src/lib/player/state.svelte.ts" as string)).player.expanded = true;
  });
  await ouvrirMenu(page);
  await entree(page, "Aller à l'album").click();
  await expect(ecran(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: album, level: 1 })).toBeVisible();
});

test("radio de l'artiste : lancée sans quitter l'écran", async ({ page }) => {
  await page.evaluate(() => {
    const w = window as unknown as { radios: unknown[]; __TAURI_INTERNALS__: { invoke: (c: string, a: { ratingKey: string; radio: boolean }, o?: unknown) => unknown } };
    const vrai = w.__TAURI_INTERNALS__.invoke;
    w.radios = [];
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      if (c === "play_music" || c === "music_queue") w.radios.push(a.radio);
      return vrai(c, a, o);
    };
  });
  await ouvrirMenu(page);
  await entree(page, "Radio").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { radios: unknown[] }).radios)).toEqual([true]);
  await expect(menu(page)).toHaveCount(0);
  await expect(ecran(page)).toBeVisible();
});

test("ajouter à une playlist : la fenêtre passe devant ; Échap ne ferme que ce qui est devant", async ({ page }) => {
  await ouvrirMenu(page);
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  await expect(ecran(page)).toBeVisible();
  await ouvrirMenu(page);
  await entree(page, "Ajouter à une playlist").click();
  const fenetre = page.getByRole("dialog");
  await expect(fenetre).toBeVisible();
  expect(await fenetre.evaluate((d) => {
    const b = d.getBoundingClientRect();
    return d.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
  })).toBe(true);
  await page.keyboard.press("Escape");
  await expect(fenetre).toHaveCount(0);
  await expect(ecran(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(ecran(page)).toHaveCount(0);
});

test("ouvrir une page du menu de gauche replie l'écran, la musique continue", async ({ page }, info) => {
  test.skip(appareil(info) === "telephone", "le téléphone n'a pas ce menu");
  const etendre = () =>
    page.evaluate(async () => {
      (await import(/* @vite-ignore */ "/src/lib/player/state.svelte.ts" as string)).player.expanded = true;
    });
  const films = page.locator("aside").getByRole("button", { name: "Films", exact: true });
  await films.click();
  await expect(ecran(page)).toHaveCount(0);
  await expect(films).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".dock .title")).not.toBeEmpty();
  // La page déjà ouverte dessous : son entrée la montre aussi.
  await etendre();
  await expect(ecran(page)).toBeVisible();
  await films.click();
  await expect(ecran(page)).toHaveCount(0);
  // Et la carte du profil, qui ouvre les Réglages.
  await etendre();
  await expect(ecran(page)).toBeVisible();
  await page.locator("aside .profile").click();
  await expect(ecran(page)).toHaveCount(0);
  await expect(page.locator(".settings")).toBeVisible();
});

test("ordinateur : replier le menu de gauche laisse l'écran de lecture ouvert ; gérer les accès d'une bibliothèque le replie", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "menu ⋮ des bibliothèques : ordinateur");
  await ouvrir(page, info, "ecoute&admin");
  await expect(ecran(page)).toBeVisible();
  await page.locator("aside .toggle").click();
  await page.locator("aside .toggle").click();
  await expect(ecran(page)).toBeVisible();
  await page.locator("aside").getByRole("button", { name: "Films", exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: /accès/i }).click();
  await expect(ecran(page)).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Utilisateurs" })).toHaveAttribute("aria-selected", "true");
});
