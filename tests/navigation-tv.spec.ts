import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, deplier, ouvrir as ouvrirDemo, retour, selectionVisible, touche } from "./outils";

// Téléviseur : parcours à la télécommande relevés sur un vrai appareil (voir lib/spatial.ts). La sélection ne se perd
// pas, ne saute pas de ligne, et ne part au menu de gauche que par la gauche.

test.beforeEach(async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await page.setViewportSize({ width: 1280, height: 720 });
});

const onglet = (page: Page, nom: string) => page.locator('main [role="tab"]', { hasText: nom }).first();
const choisie = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent?.trim() ?? "");
const dansLeMenu = (page: Page) => page.evaluate(() => !!document.activeElement?.closest("aside"));

/** La démo sur une vue, sans la musique qu'elle lance (son lecteur couvre la page). */
async function ouvrir(page: Page, info: TestInfo, vue: string) {
  await ouvrirDemo(page, info, vue);
  await arreter(page);
  await expect(page.locator(".tv-np")).toHaveCount(0);
}

/** Bibliothèque de musique ouverte sur un onglet. */
async function musique(page: Page, info: TestInfo, nom: string) {
  await ouvrir(page, info, "musique");
  await onglet(page, nom).click();
  await expect(page.locator(".tv-grid .cell").first()).toBeVisible();
}

const arreter = (page: Page) =>
  page.evaluate(async (m) => (await import(/* @vite-ignore */ m)).stop(), "/src/lib/player.svelte.ts");

/** Un morceau en cours, le lecteur replié dans son coin. */
async function lancer(page: Page) {
  await page.evaluate(async (m) => {
    const p = await import(/* @vite-ignore */ m);
    await p.playMusic("9001", {});
    p.player.expanded = false;
  }, "/src/lib/player.svelte.ts");
  await expect(page.locator(".tv-mini")).toBeVisible();
}

async function artiste(page: Page, info: TestInfo) {
  await ouvrir(page, info, "ecoute");
  await page.locator("main button.artist").first().click();
  await expect(page.locator(".popular .main").first()).toBeVisible();
}

for (const nom of ["Playlists", "Artistes", "Albums"]) {
  test(`télé, musique : au retour d'une fiche, la liste « ${nom} » est là, sur la case quittée`, async ({ page }, info) => {
    await musique(page, info, nom === "Playlists" ? nom : "Bibliothèque");
    if (nom !== "Playlists") {
      await page.locator(".shelves button", { hasText: nom }).click();
      await expect(page.locator(".shelves button", { hasText: nom })).toHaveAttribute("aria-selected", "true");
    }
    const cases = page.locator(".tv-grid .cell");
    // Les deux premières « playlists » sont des actions (tout écouter, mélanger trois playlists).
    const une = cases.nth(nom === "Playlists" ? 3 : 2);
    await une.focus();
    const titre = (await choisie(page))!;
    const nombre = await cases.count();
    await page.keyboard.press("Enter");
    await expect(page.locator(".page.detail")).toBeVisible();
    await retour(page);
    await expect(cases).toHaveCount(nombre);
    await expect.poll(() => choisie(page)).toBe(titre);
    await selectionVisible(page);
  });
}

test("télé : un album et un artiste s'ouvrent sur « Lire », pas sur une étoile ni sur un lien", async ({ page }, info) => {
  await ouvrir(page, info, "ecoute");
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await expect(page.locator(".actions .primary")).toBeFocused();
  await page.locator("main button.artist").first().focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".popular .main").first()).toBeVisible();
  await expect(page.locator(".actions .primary")).toBeFocused();
});

test("télé : « Plus d'actions » prend la sélection sur sa première action, et la rend à son bouton", async ({ page }, info) => {
  await artiste(page, info);
  const plus = page.locator(".round-more");
  await plus.focus();
  await page.keyboard.down("Enter");
  await expect(page.locator(".tv-menu[role=menu]")).toBeVisible();
  // Tant qu'OK est enfoncé, la touche, répétée, ne valide pas la première action.
  await page.waitForTimeout(300);
  await page.keyboard.down("Enter");
  await expect(page.locator(".tv-menu[role=menu]")).toBeVisible();
  await page.keyboard.up("Enter");
  await expect(page.locator(".tv-menu [role=menuitem]").first()).toBeFocused();
  await retour(page);
  await expect(page.locator(".tv-menu[role=menu]")).toHaveCount(0);
  await expect(plus).toBeFocused();
});

test("télé : le lecteur de musique refermé, la sélection revient au titre lancé", async ({ page }, info) => {
  await artiste(page, info);
  const titre = page.locator(".popular .main").nth(3);
  await titre.focus();
  await touche(page, "Enter");
  await expect(page.locator(".tv-np")).toBeVisible();
  await retour(page);
  await expect(page.locator(".tv-np")).toHaveCount(0);
  await expect(titre).toBeFocused();
  await selectionVisible(page);
});

for (const vue of ["accueil", "stats", "decouvrir"]) {
  test(`télé, ${vue} : haut depuis la première ligne n'ouvre pas le menu de gauche`, async ({ page }, info) => {
    await ouvrir(page, info, vue);
    await page.locator("aside [aria-current=page]").focus();
    await touche(page, "ArrowRight");
    expect(await dansLeMenu(page)).toBe(false);
    await touche(page, "ArrowUp", 4);
    expect(await dansLeMenu(page)).toBe(false);
    await touche(page, "ArrowLeft");
    expect(await dansLeMenu(page)).toBe(true);
  });
}

test("télé, artiste : haut passe par la rangée de « Lire », et les cadres suivent la ligne entière", async ({ page }, info) => {
  await artiste(page, info);
  await page.locator(".popular .main").nth(1).focus();
  const cadre = await page.locator(".popular .track").nth(1).evaluate((el) => [getComputedStyle(el).outlineStyle, getComputedStyle(el.querySelector(".main")!).outlineStyle]);
  expect(cadre).toEqual(["solid", "none"]);
  await touche(page, "ArrowUp");
  await expect(page.locator(".popular .main").first()).toBeFocused();
  await touche(page, "ArrowUp");
  expect(await page.evaluate(() => !!document.activeElement?.closest(".actions"))).toBe(true);
  for (const sel of ["main .actions .round-more"]) await expect(page.locator(sel).first()).not.toHaveCSS("border-radius", "0px");
});

test("télé, artiste : « Afficher plus » mène au premier titre ajouté, « Afficher moins » reste à l'écran", async ({ page }, info) => {
  await artiste(page, info);
  const avant = await page.locator(".popular .main").count();
  const bouton = page.locator(".fold-list");
  await bouton.focus();
  await touche(page, "Enter");
  await expect(page.locator(".popular .main").nth(avant)).toBeFocused();
  await selectionVisible(page);
  await bouton.focus();
  await touche(page, "Enter", 1);
  await page.waitForTimeout(400);
  await expect(bouton).toBeFocused();
  await selectionVisible(page);
});

test("télé, Réglages : du menu, on arrive sur l'onglet ; gauche et droite restent sur la ligne", async ({ page }, info) => {
  await ouvrir(page, info, "accueil");
  await page.locator("aside button[data-auto]", { hasText: "Réglages" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".settings-tabs")).toBeVisible();
  await touche(page, "ArrowRight");
  await expect(onglet(page, "Compte")).toBeFocused();
  const ecarts: string[] = [];
  for (const nom of ["Compte", "Lecteur", "Interface"]) {
    await onglet(page, nom).click();
    await page.waitForTimeout(400);
    const n = await page.locator(".settings .panel .switch:visible, .settings .panel .btn:visible:enabled").count();
    for (let i = 0; i < n; i++) {
      for (const sens of ["ArrowLeft", "ArrowRight"] as const) {
        const un = page.locator(".settings .panel .switch:visible, .settings .panel .btn:visible:enabled").nth(i);
        await un.focus();
        const saut = await un.evaluate((el, key) => {
          const carte = el.closest(".card");
          const a = el.getBoundingClientRect();
          el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
          const ici = document.activeElement!;
          const b = ici.getBoundingClientRect();
          // Dans la même carte seulement : une carte posée à côté a ses propres lignes.
          return ici.closest(".card") === carte && (b.top >= a.bottom || b.bottom <= a.top);
        }, sens);
        if (saut) ecarts.push(`${nom} ${i} ${sens}`);
      }
    }
  }
  expect(ecarts).toEqual([]);
});

for (const [vue, de, vers] of [["films", "Recommandé", "Bibliothèque"], ["musique", "Bibliothèque", "Playlists"], ["reglages", "Compte", "Lecteur"]]) {
  test(`télé, ${vue} : onglet puis bas aussitôt entre dans le nouvel onglet`, async ({ page }, info) => {
    await ouvrir(page, info, vue === "reglages" ? "accueil" : vue);
      if (vue === "reglages") await page.locator("aside button[data-auto]", { hasText: "Réglages" }).click();
    await onglet(page, de).click();
    await onglet(page, de).focus();
    await page.waitForTimeout(500);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    await expect(onglet(page, vers)).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest("main") && !document.activeElement.closest('[role="tablist"]:not(.shelves)'))).toBe(true);
    const la = await choisie(page);
    // La page ne change plus sous la sélection.
    await page.waitForTimeout(700);
    expect(await choisie(page)).toBe(la);
    await selectionVisible(page);
  });
}

test("télé, musique en cours : la dernière ligne d'une grille ou d'un album se voit en entier, bas entre dans le petit lecteur", async ({ page }, info) => {
  const cachee = () =>
    page.evaluate(() => {
      const [r, m] = [document.activeElement!, document.querySelector(".tv-mini")!].map((e) => e.getBoundingClientRect());
      return r.right > m.left && r.bottom > m.top;
    });
  const mini = page.locator(".tv-mini [data-mini-default]");
  await ouvrir(page, info, "films");
  await onglet(page, "Bibliothèque").click();
  await lancer(page);
  await page.locator(".tv-grid .cell").first().focus();
  for (let i = 0; i < 40 && !(await mini.evaluate((el) => el === document.activeElement)); i++) {
    await touche(page, "ArrowDown");
    if (!(await page.evaluate(() => !!document.activeElement?.closest(".tv-mini")))) expect(await cachee(), `ligne ${i}`).toBe(false);
  }
  await expect(mini).toBeFocused();
  await ouvrir(page, info, "ecoute");
  await lancer(page);
  const derniere = page.locator(".tracks button.track").last();
  await page.locator(".tracks button.track").first().focus();
  for (let i = 0; i < 40 && !(await derniere.evaluate((el) => el === document.activeElement)); i++) await touche(page, "ArrowDown");
  await expect(derniere).toBeFocused();
  expect(await cachee()).toBe(false);
  await touche(page, "ArrowDown");
  await expect(mini).toBeFocused();
});

test("télé, recherche : une demande annulée rend la sélection à son bouton", async ({ page }, info) => {
  await ouvrir(page, info, "accueil");
  await page.evaluate(async (m) => (await import(/* @vite-ignore */ m)).go({ name: "search", query: "a" }), "/src/lib/nav.svelte.ts");
  const demander = page.locator("main button", { hasText: "Demander" }).first();
  await demander.focus();
  await touche(page, "Enter");
  await expect(page.locator("[role=dialog]")).toBeVisible();
  await retour(page);
  await expect(page.locator("[role=dialog]")).toHaveCount(0);
  await expect(demander).toBeFocused();
});

test("télé, Réglages : une rangée de l'accueil déplacée garde la sélection, même en bout de liste", async ({ page }, info) => {
  await ouvrir(page, info, "accueil");
  await page.locator("aside button[data-auto]", { hasText: "Réglages" }).click();
  await onglet(page, "Interface").click();
  await deplier(page, "Accueil");
  const lignes = page.locator(".row-line");
  const n = await lignes.count();
  await lignes.nth(n - 2).locator("button.tool").last().focus();
  await touche(page, "Enter");
  await expect(lignes.last().locator("button.tool").first()).toBeFocused();
  await touche(page, "Enter");
  await expect(lignes.nth(n - 2).locator("button.tool").first()).toBeFocused();
});

test("télé : au bout d'une page, la flèche ne va nulle part et n'est pas laissée à Android, qui sauterait au menu", async ({ page }, info) => {
  await ouvrir(page, info, "accueil");
  await page.locator("aside button[data-auto]", { hasText: "Réglages" }).click();
  await onglet(page, "Lecteur").click();
  const dernier = page.locator(".settings .panel :is(button, select, input):visible:enabled").last();
  await dernier.focus();
  const laissee = await dernier.evaluate((el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })));
  expect(laissee).toBe(false);
  await expect(dernier).toBeFocused();
});
