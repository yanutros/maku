// Windows : Maku dessine la barre de sa fenêtre, transparente. Trois boutons dans le coin, le reste déplace la fenêtre, et
// la page laisse sa hauteur libre (WindowBar.svelte). La démo est sous Windows avec `&ordinateur`.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

const barre = (page: Page) => page.locator(".win-bar");
const HAUTEUR = 28;
type Espion = { ordres: string[]; __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> } };
/** Note les ordres donnés à la fenêtre. `plein` : elle se dit en plein écran. */
const ecouter = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as Espion & { plein?: boolean };
    const vrai = w.__TAURI_INTERNALS__.invoke;
    w.ordres = [];
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      if (/^plugin:window\|(minimize|toggle_maximize|close|start_dragging)$/.test(c)) w.ordres.push(c.split("|")[1]);
      if (c === "plugin:window|is_fullscreen" && w.plein) return Promise.resolve(true);
      return vrai(c, a, o);
    };
  });
const ordres = (page: Page) => page.evaluate(() => (window as unknown as Espion).ordres);

test.beforeEach(({}, info) => test.skip(appareil(info) !== "pc", "ordinateur"));

test("ailleurs que sous Windows, le système garde sa barre et la page commence en haut", async ({ page }, info) => {
  for (const vue of ["accueil", "accueil&linux"]) {
    await ouvrir(page, info, vue);
    await expect(barre(page)).toHaveCount(0);
    expect((await page.locator("aside").boundingBox())!.y).toBeLessThan(HAUTEUR);
  }
});

test("les trois boutons commandent la fenêtre, jusque dans le coin ; agrandie, elle se rétablit", async ({ page }, info) => {
  await ouvrir(page, info, "accueil&ordinateur");
  await ecouter(page);
  await barre(page).getByRole("button", { name: "Réduire" }).click();
  await barre(page).getByRole("button", { name: "Agrandir" }).click();
  await barre(page).getByRole("button", { name: "Rétablir" }).click();
  await expect(barre(page).getByRole("button", { name: "Agrandir" })).toBeVisible();
  // La souris poussée au bout de l'écran.
  await page.mouse.click(page.viewportSize()!.width - 1, 0);
  expect(await ordres(page)).toEqual(["minimize", "toggle_maximize", "toggle_maximize", "close"]);
  // Ni logo, ni nom, ni fond.
  await expect(barre(page)).toHaveText("");
  await expect(barre(page)).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
});

test("la barre déplace la fenêtre et l'agrandit au double-clic ; ni ses boutons, ni la page", async ({ page }, info) => {
  await ouvrir(page, info, "accueil&ordinateur");
  await ecouter(page);
  const glisser = async (x: number, y: number, dx = 30, dy = 20) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 3 });
    await page.mouse.up();
  };
  await glisser(600, 300);
  // Un clic, même si la main tremble un peu.
  await glisser(600, 10, 2, 1);
  await glisser(page.viewportSize()!.width - 60, 10, 0, 40);
  expect(await ordres(page)).toEqual([]);
  await glisser(600, 10);
  expect(await ordres(page)).toEqual(["start_dragging"]);
  await page.mouse.dblclick(600, 10);
  expect(await ordres(page)).toEqual(["start_dragging", "toggle_maximize"]);
});

test("rien ne passe sous la barre, page par page", async ({ page }, info) => {
  test.setTimeout(120_000);
  const libre = async (quoi: string) => {
    const dessous = await page.evaluate((h) => {
      const b = document.querySelector(".win-bar")!;
      return [...document.querySelectorAll<HTMLElement>("button, a, input, h1, h2, h3")]
        // Le menu de gauche monte exprès jusqu'en haut (voir plus bas).
        .filter((e) => !b.contains(e) && !e.closest("aside") && e.checkVisibility({ visibilityProperty: true }))
        .filter((e) => {
          const r = e.getBoundingClientRect();
          return r.width > 0 && r.bottom > 0 && r.top < h;
        })
        .map((e) => e.outerHTML.slice(0, 90));
    }, HAUTEUR);
    expect(dessous, quoi).toEqual([]);
  };
  await page.setViewportSize({ width: 960, height: 700 });
  for (const vue of ["accueil", "films", "musique", "ecoute", "fiche", "calendrier", "reglages", "demandes-admin&admin", "stats&tracearr", "lecteur"]) {
    await ouvrir(page, info, `${vue}&ordinateur`);
    await expect(barre(page)).toBeVisible();
    await libre(vue);
  }
  await ouvrir(page, info, "accueil&kavita&ordinateur");
  await page.locator("aside").getByRole("button", { name: "Mangas", exact: true }).click();
  await page.getByText("Le Gardien des Marées").first().click();
  await page.getByRole("button", { name: "Continuer" }).click();
  await page.locator(".rb-top").waitFor();
  await page.waitForTimeout(400);
  await libre("livre");
});

test("le menu de gauche monte jusqu'en haut, ouvert ou replié ; son bouton répond, et la barre se glisse encore au-dessus", async ({ page }, info) => {
  await page.setViewportSize({ width: 1200, height: 500 });
  await ouvrir(page, info, "reglages&ordinateur");
  await ecouter(page);
  const menu = page.locator("aside");
  const bouton = page.locator("aside .toggle");
  const marges = async () => {
    const m = (await menu.boundingBox())!;
    return [m.y, page.viewportSize()!.height - m.y - m.height];
  };
  for (const ouvert of [true, false]) {
    // Autant de marge en haut qu'en bas, et la page reste sous la barre.
    expect(await marges(), ouvert ? "ouvert" : "replié").toEqual([10, 10]);
    expect((await page.locator(".settings .hero").boundingBox())!.y).toBeGreaterThanOrEqual(HAUTEUR);
    const b = (await bouton.boundingBox())!;
    const largeur = (await menu.boundingBox())!.width;
    // Tout en haut du bouton.
    await page.mouse.click(b.x + b.width / 2, b.y + 2);
    await expect.poll(async () => (await menu.boundingBox())!.width).not.toBe(largeur);
    await page.waitForTimeout(400);
  }
  // Le fondu de la page ne passe pas sur le menu.
  await page.locator(".content").first().evaluate((e) => (e.scrollTop = 200));
  await expect(barre(page)).toHaveClass(/veiled/);
  const [fondu, bord] = await page.evaluate(() => [parseFloat(getComputedStyle(document.querySelector(".win-bar")!, "::before").left), document.querySelector("aside")!.getBoundingClientRect().right]);
  expect(fondu).toBeGreaterThanOrEqual(bord);
  await page.mouse.move(120, 8);
  await page.mouse.down();
  await page.mouse.move(150, 12, { steps: 3 });
  await page.mouse.up();
  expect(await ordres(page)).toEqual(["start_dragging"]);
});

test("page sans barre de recherche : ce qui défile s'efface sous la barre", async ({ page }, info) => {
  await page.setViewportSize({ width: 1200, height: 500 });
  await ouvrir(page, info, "reglages&ordinateur");
  await expect(barre(page)).not.toHaveClass(/veiled/);
  await page.locator(".content").first().evaluate((e) => (e.scrollTop = 200));
  await expect(barre(page)).toHaveClass(/veiled/);
});

test("statistiques : la page s'efface dans son propre fond, pas dans celui de Maku", async ({ page }, info) => {
  await page.setViewportSize({ width: 1300, height: 640 });
  await ouvrir(page, info, "stats&tracearr&ordinateur");
  const fondu = page.locator(".backdrop-fade-top");
  // Du haut de la fenêtre à un peu sous la barre, sans toucher le bonjour ; et il y reste en faisant défiler.
  const place = () => fondu.evaluate((e) => [Math.round(e.getBoundingClientRect().top), Math.round(e.getBoundingClientRect().bottom)]);
  expect(await place()).toEqual([0, HAUTEUR + 14]);
  expect((await page.locator(".greet h1").boundingBox())!.y).toBeGreaterThanOrEqual(HAUTEUR + 14);
  await page.locator(".content").first().evaluate((e) => (e.scrollTop = 300));
  await expect.poll(place).toEqual([0, HAUTEUR + 14]);
  await expect(barre(page)).not.toHaveClass(/veiled/);
  // La même image que le fond de la page.
  const image = (s: string) => page.locator(s).evaluate((e) => (e as HTMLElement).style.backgroundImage);
  expect(await image(".backdrop-fade-top .ambient")).toBe(await image(".backdrop .ambient"));
});

test("film : la barre part avec les commandes, et revient avec elles", async ({ page }, info) => {
  await ouvrir(page, info, "lecteur&ordinateur");
  await page.evaluate(async () => {
    (await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player.paused = false;
  });
  await page.mouse.move(500, 300);
  await expect(barre(page)).toHaveCSS("opacity", "1");
  await expect(page.locator(".overlay")).toHaveClass(/hidden/, { timeout: 8000 });
  await expect(barre(page)).toHaveCSS("opacity", "0");
  await page.mouse.move(540, 320);
  await expect(barre(page)).toHaveCSS("opacity", "1");
  // La souris monte sur la barre : ni elle ni les commandes ne s'en vont aussitôt.
  await barre(page).getByRole("button", { name: "Réduire" }).hover();
  await page.waitForTimeout(300);
  await expect(page.locator(".overlay")).not.toHaveClass(/hidden/);
});

test("plein écran : plus de barre, ni sa place en haut", async ({ page }, info) => {
  await ouvrir(page, info, "lecteur&ordinateur");
  await ecouter(page);
  const retour = page.locator(".overlay .top button").first();
  const avant = (await retour.boundingBox())!.y;
  const taille = async (plein: boolean) =>
    page.evaluate(async (p) => {
      (window as unknown as { plein: boolean }).plein = p;
      await (await import(/* @vite-ignore */ "/node_modules/@tauri-apps/api/event.js" as string)).emit("tauri://resize", { width: innerWidth, height: innerHeight });
    }, plein);
  await taille(true);
  await expect(barre(page)).toHaveCount(0);
  await expect.poll(async () => (await retour.boundingBox())!.y).toBe(avant - HAUTEUR);
  await taille(false);
  await expect(barre(page)).toBeVisible();
  await expect.poll(async () => (await retour.boundingBox())!.y).toBe(avant);
});
