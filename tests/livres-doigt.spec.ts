// Romans et BD au doigt, tablette et téléphone : glisser et appuyer tournent la page, l'un après l'autre. Android prenait le
// glissé pour un défilement lancé, et avalait l'appui suivant.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

test.use({ hasTouch: true });
test.beforeEach(({}, info) => {
  test.skip(!["pc", "telephone"].includes(appareil(info)), "tablette (simulée) et téléphone, avec de vrais gestes : Chromium");
});

const go = (page: Page, vue: unknown) => page.evaluate(async (v) => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go(v), vue);
const lecteur = (page: Page) => page.getByRole("dialog");
const section = (page: Page) => lecteur(page).getByText(/^Section \d sur 4/);

async function roman(page: Page, info: TestInfo) {
  await ouvrir(page, info, `accueil&kavita${appareil(info) === "pc" ? "&device=tablet" : ""}`);
  await go(page, { name: "book", id: 21 });
  await page.getByRole("button", { name: "Lire", exact: true }).click();
  await expect(section(page)).toHaveText(/^Section 2 sur 4 · 1\/\d+$/);
}

async function manga(page: Page, info: TestInfo) {
  await ouvrir(page, info, `accueil&kavita${appareil(info) === "pc" ? "&device=tablet" : ""}`);
  await go(page, { name: "section", key: "kavita:1", title: "Mangas", kind: "book" });
  await page.getByRole("button", { name: "Le Gardien des Marées" }).first().click();
  await page.getByRole("button", { name: "Continuer" }).click();
  await expect(lecteur(page).getByRole("img", { name: "Page 6" })).toBeVisible();
}

/** Un doigt qui glisse de `de` à `vers` (parts de la largeur ou de la hauteur) ; `interrompu` : l'appareil annule le geste. */
async function glisser(page: Page, de: number, vers: number, { interrompu = false, vertical = false } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const { width, height } = page.viewportSize()!;
  const point = (p: number) => [vertical ? { x: width / 2, y: height * p } : { x: width * p, y: height / 2 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(de) });
  for (let i = 1; i <= 12; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(de + ((vers - de) * i) / 12) });
    await page.waitForTimeout(12);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: interrompu ? "touchCancel" : "touchEnd", touchPoints: [] });
}
const appuyer = (page: Page, x: number) => page.touchscreen.tap(page.viewportSize()!.width * x, page.viewportSize()!.height / 2);

test("roman : glisser puis appuyer, chaque geste tourne une page", async ({ page }, info) => {
  await roman(page, info);
  await glisser(page, 0.8, 0.2);
  await expect(section(page)).toHaveText(/^Section 2 sur 4 · 2\//);
  await appuyer(page, 0.9);
  await expect(section(page)).toHaveText(/^Section 2 sur 4 · 3\//);
  await glisser(page, 0.2, 0.8);
  await expect(section(page)).toHaveText(/^Section 2 sur 4 · 2\//);
  await appuyer(page, 0.1);
  await expect(section(page)).toHaveText(/^Section 2 sur 4 · 1\//);
  // Vers le haut : rien à tourner.
  await glisser(page, 0.7, 0.3, { vertical: true });
  await page.waitForTimeout(300);
  await expect(section(page)).toHaveText(/^Section 2 sur 4 · 1\//);
});

test("BD : glisser puis appuyer, chaque geste tourne une page", async ({ page }, info) => {
  // En hauteur : une page à la fois.
  if (appareil(info) === "pc") await page.setViewportSize({ width: 800, height: 1280 });
  await manga(page, info);
  // Manga : la page suivante est à gauche.
  for (const n of [7, 9]) {
    await glisser(page, 0.2, 0.8);
    await expect(lecteur(page).getByRole("img", { name: `Page ${n}`, exact: true })).toBeVisible();
    await appuyer(page, 0.1);
    await expect(lecteur(page).getByRole("img", { name: `Page ${n + 1}`, exact: true })).toBeVisible();
  }
});

test("un geste que l'appareil interrompt tourne quand même la page", async ({ page }, info) => {
  await roman(page, info);
  await glisser(page, 0.8, 0.2, { interrompu: true });
  await expect(section(page)).toHaveText(/^Section 2 sur 4 · 2\//);
  if (appareil(info) === "pc") await page.setViewportSize({ width: 800, height: 1280 });
  await manga(page, info);
  await glisser(page, 0.2, 0.8, { interrompu: true });
  await expect(lecteur(page).getByRole("img", { name: "Page 7", exact: true })).toBeVisible();
});

test("roman en défilement : le doigt fait défiler, et glisser de côté avance d'un écran", async ({ page }, info) => {
  await roman(page, info);
  await lecteur(page).getByRole("button", { name: "Affichage" }).click();
  await lecteur(page).getByRole("radio", { name: "Défilement" }).click();
  await lecteur(page).getByRole("button", { name: "Affichage" }).click();
  const haut = () => page.evaluate(() => document.querySelector(".reader .book")!.shadowRoot!.querySelector(".viewport")!.scrollTop);
  const depart = await haut();
  await glisser(page, 0.7, 0.4, { vertical: true });
  await expect.poll(haut).toBeGreaterThan(depart + 100);
  await page.waitForTimeout(600);
  const apres = await haut();
  await glisser(page, 0.8, 0.2);
  await expect.poll(haut).toBeGreaterThan(apres + 200);
});
