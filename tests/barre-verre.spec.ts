// Barre de navigation du téléphone : classique, ou en verre (clair ou teinté) au choix dans les Réglages.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

test.beforeEach(({}, info) => test.skip(appareil(info) !== "telephone", "menu du téléphone"));

const choisir = (page: Page, style: string) =>
  page.evaluate(async (s) => (await import(/* @vite-ignore */ "/src/lib/navBar.svelte.ts" as string)).setNavBar(s), style);
const go = (page: Page, vue: unknown) => page.evaluate(async (v) => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go(v), vue);
const boite = async (page: Page, s: string) => (await page.locator(s).boundingBox())!;
const onglet = (page: Page, i: number) => page.locator("nav.tabs button").nth(i);
const ouvert = (page: Page) => page.locator("nav.tabs button").evaluateAll((l) => l.findIndex((b) => b.classList.contains("active")));
/**
 * Couleurs d'une colonne de l'écran, un point par pixel. L'écran est pris en entier : dans une capture découpée au
 * milieu de la barre, Chromium n'applique pas le filtre de la vitre.
 */
async function colonne(page: Page, x: number, haut: number, hauteur: number): Promise<number[][]> {
  const png = (await page.screenshot()).toString("base64");
  return page.evaluate(async ([p, x, haut, hauteur]) => {
    const i = new Image();
    i.src = `data:image/png;base64,${p}`;
    await i.decode();
    const c = document.createElement("canvas");
    [c.width, c.height] = [i.width, i.height];
    const g = c.getContext("2d")!;
    g.drawImage(i, 0, 0);
    const k = i.width / innerWidth;
    return Array.from({ length: hauteur as number }, (_, y) => [...g.getImageData(Math.round((x as number) * k), Math.round(((haut as number) + y + 0.5) * k), 1, 1).data].slice(0, 3));
  }, [png, x, haut, hauteur] as const);
}
/** La pastille est posée sur un onglet, et la bulle est rentrée. */
async function posee(page: Page, i: number) {
  await expect.poll(async () => {
    const [a, b] = [await boite(page, ".tabs .spot"), (await onglet(page, i).boundingBox())!];
    return Math.abs(a.x - b.x) + Math.abs(a.width - b.width);
  }).toBeLessThan(1.5);
  await expect(page.locator(".tabs .lens")).toBeHidden();
}

test("Réglages : trois barres au choix, visibles aussitôt et retenues au lancement suivant", async ({ page }, info) => {
  await ouvrir(page, info, "reglages-interface&admin");
  const choix = page.getByRole("combobox", { name: "Barre de navigation", exact: true });
  await expect(choix.locator("option")).toHaveText(["Classique", "Liquid Glass Clair", "Liquid Glass Teinté"]);
  await expect(choix).toHaveValue("classic");
  await expect(page.locator(".tabs .pane")).toHaveCount(0);
  const avant = await boite(page, "nav.tabs");
  await choix.selectOption("clear");
  await expect(page.locator(".tabs .pane")).toBeVisible();
  const clair = await page.locator(".tabs .pane").evaluate((e) => getComputedStyle(e).backgroundColor);
  await choix.selectOption("tinted");
  expect(await page.locator(".tabs .pane").evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe(clair);
  // Même place, même taille : la page et le mini-lecteur ne bougent pas.
  expect(await boite(page, "nav.tabs")).toEqual(avant);
  expect(await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/navBar.svelte.ts?neuf" as string)).navBar.style)).toBe("tinted");
  await choix.selectOption("classic");
  await expect(page.locator(".tabs .pane")).toHaveCount(0);
});

test("verre : ce qui passe derrière est courbé près du bord, et la pastille suit l'onglet ouvert", async ({ page }, info) => {
  await ouvrir(page, info, "vide&admin");
  await choisir(page, "clear");
  await posee(page, 0);
  await expect.poll(() => page.locator(".tabs .pane").evaluate((e) => getComputedStyle(e).backdropFilter)).toContain("#phone-glass");
  const b = await boite(page, "nav.tabs");
  const bleus = async () => (await colonne(page, b.x + b.width / 2, b.y, b.height)).filter((c) => c[2] > c[0]).length;
  // La limite entre les deux couleurs est placée à 6 px du bas de la barre : le bord bombé regarde plus haut, et ne voit que du rouge.
  await page.evaluate((bas) => {
    const d = document.createElement("div");
    d.style.cssText = `position:fixed;inset:0;z-index:29;background:linear-gradient(#f00 ${bas - 6}px,#00f ${bas - 6}px)`;
    document.querySelector("nav.tabs")!.before(d);
    document.querySelectorAll<HTMLElement>("nav.tabs button").forEach((b) => (b.style.opacity = "0"));
  }, b.y + b.height);
  // Le dernier pixel est le reflet du bord.
  expect(await bleus()).toBeLessThanOrEqual(1);
  await page.evaluate(() => document.querySelector<HTMLElement>("nav.tabs .pane")!.style.setProperty("backdrop-filter", "none"));
  expect(await bleus()).toBeGreaterThanOrEqual(5);
});

test("verre : toucher un onglet l'ouvre, y glisser le doigt soulève la bulle et ouvre celui où il se lève", async ({ page }, info) => {
  await ouvrir(page, info, "vide&admin");
  await choisir(page, "clear");
  await onglet(page, 1).click();
  await expect.poll(() => ouvert(page)).toBe(1);
  await posee(page, 1);
  const centre = async (i: number) => { const b = (await onglet(page, i).boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const [a, z] = [await centre(1), await centre(4)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(z.x, z.y, { steps: 8 });
  // Rien ne s'ouvre avant que le doigt se lève.
  await expect(page.locator(".tabs .lens")).toBeVisible();
  await expect(onglet(page, 4)).toHaveClass(/near/);
  expect(await ouvert(page)).toBe(1);
  await page.mouse.up();
  await expect.poll(() => ouvert(page)).toBe(4);
  await expect(page.locator("nav.tabs .near")).toHaveCount(0);
  await posee(page, 4);
  // Un geste interrompu n'ouvre rien, et la pastille revient.
  await page.mouse.move(z.x, z.y);
  await page.mouse.down();
  await page.mouse.move(a.x, a.y, { steps: 8 });
  await page.locator("nav.tabs").dispatchEvent("pointercancel", { isPrimary: true, bubbles: true });
  await page.mouse.up();
  expect(await ouvert(page)).toBe(4);
  await posee(page, 4);
});

test("verre : pas de pastille sur une fiche ; dans la musique, elle suit ses onglets", async ({ page }, info) => {
  await ouvrir(page, info, "musique");
  await choisir(page, "tinted");
  const i = await ouvert(page);
  expect(i).toBeGreaterThan(0);
  await posee(page, i);
  await onglet(page, i === 3 ? 2 : 3).click();
  await posee(page, i === 3 ? 2 : 3);
  await go(page, { name: "calendar" });
  await expect.poll(() => ouvert(page)).toBe(-1);
  await expect(page.locator(".tabs .spot")).toHaveClass(/gone/);
});

test("verre : les noms des onglets se lisent sur un fond blanc comme sur un fond noir", async ({ page }, info) => {
  await ouvrir(page, info, "vide&admin");
  for (const style of ["clear", "tinted"]) {
    await choisir(page, style);
    await expect.poll(() => page.locator(".tabs .pane").evaluate((e) => getComputedStyle(e).backdropFilter)).toMatch(style === "clear" ? /-2"/ : /-5"/);
    for (const fond of ["#fff", "#000", "#ff0"]) {
      await page.evaluate((f) => {
        let d = document.querySelector<HTMLElement>("#fond-essai");
        if (!d) {
          d = document.createElement("div");
          d.id = "fond-essai";
          document.querySelector("nav.tabs")!.before(d);
        }
        d.style.cssText = `position:fixed;inset:0;z-index:29;background:${f}`;
      }, fond);
      const b = await boite(page, "nav.tabs");
      // Au bout de la barre, sans texte : le fond seul.
      const [r, g, bl] = (await colonne(page, b.x + b.width - 12, b.y + b.height / 2, 1))[0].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      const contraste = 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * bl + 0.05);
      expect(contraste, `${style} sur ${fond}`).toBeGreaterThan(4.5);
    }
  }
});

test("verre : sans déformation possible (iPhone), un flou la remplace ; animations réduites, la pastille se pose d'un coup", async ({ page }, info) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile/15E148" }));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await ouvrir(page, info, "vide&admin");
  await choisir(page, "clear");
  const filtre = await page.locator(".tabs .pane").evaluate((e) => getComputedStyle(e).backdropFilter);
  expect(filtre).toContain("blur");
  expect(filtre).not.toContain("url");
  await page.evaluate(() => {
    const w = window as unknown as { __vue: boolean };
    new MutationObserver(() => { if (document.querySelector(".tabs .lens.on")) w.__vue = true; }).observe(document.querySelector("nav.tabs")!, { subtree: true, attributes: true });
  });
  await onglet(page, 2).click();
  await posee(page, 2);
  expect(await page.evaluate(() => (window as unknown as { __vue?: boolean }).__vue ?? false)).toBe(false);
});
