// Bibliothèque musicale : l'onglet Bibliothèque réunit les morceaux, les artistes et les albums, choisis dans une
// seconde barre de la même allure que les onglets.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

/** La bibliothèque musicale, sans écoute en cours : à la télé, le lecteur de la démo couvrirait la page. */
async function musique(page: Page, info: TestInfo) {
  await ouvrir(page, info, "vide");
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "section", key: "3", title: "Musique", kind: "artist" }));
  await expect(page.getByRole("tab", { name: "Recommandé" })).toBeVisible();
}

type Appel = { ratingKey: string; keys: string[] | null; start: string | null };

/** Retient les écoutes lancées ; avec `nombre`, la bibliothèque compte autant de morceaux. */
async function espionner(page: Page, nombre = 0, chevauchement = 0) {
  await page.evaluate(
    ({ nombre, chevauchement }) => {
      const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: Record<string, unknown>, o: unknown) => Promise<unknown> }; ecoutes: unknown[]; pages: number[] };
      const invoke = w.__TAURI_INTERNALS__.invoke;
      w.ecoutes = [];
      w.pages = [];
      w.__TAURI_INTERNALS__.invoke = async (c, a, o) => {
        if (c === "play_music" || c === "music_queue") w.ecoutes.push({ ratingKey: a.ratingKey, keys: a.keys, start: a.start });
        const r = await invoke(c, a, o);
        if (!nombre || c !== "plex_section_items" || a.kind !== 10 || a.sort) return r;
        const modele = (r as { items: object[] }).items[0] ?? (w as unknown as { modele: object }).modele;
        (w as unknown as { modele: object }).modele = modele;
        const start = Number(a.start);
        w.pages.push(start);
        // Serveurs mêlés (mode unifié) : le début d'une page peut redire la fin de la précédente.
        const decalage = start ? chevauchement : 0;
        const items = Array.from({ length: Math.max(0, Math.min(Number(a.size), nombre - start)) }, (_, i) => start + i - decalage);
        return { items: items.map((n) => ({ ...modele, ratingKey: `m${n}`, title: `Morceau ${n}` })), total: nombre };
      };
    },
    { nombre, chevauchement },
  );
}

const ecoutes = (page: Page) => page.evaluate(() => (window as unknown as { ecoutes: Appel[] }).ecoutes);

test("Bibliothèque : morceaux, artistes et albums dans une seconde barre", async ({ page }, info) => {
  const a = appareil(info);
  await musique(page, info);
  const barre = page.getByRole("tablist", { name: "Bibliothèque" });
  await expect(barre).toHaveCount(0);
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  await expect(barre.getByRole("tab")).toHaveText(["Morceaux", "Artistes", "Albums"]);
  await expect(barre.locator("[aria-selected=true]")).toHaveText("Morceaux");
  const cases = page.locator("main .content [data-key]");
  await expect(cases.first()).toBeVisible();
  if (a !== "tv") await expect(page.locator(".track .album").first()).toHaveText(/\S/);

  await barre.getByRole("tab", { name: "Artistes" }).click();
  await expect(barre.locator("[aria-selected=true]")).toHaveText("Artistes");
  await expect(page.locator(a === "tv" ? ".tv-grid.round" : ".card.round").first()).toBeVisible();
  await barre.getByRole("tab", { name: "Albums" }).click();
  await expect(page.locator(a === "tv" ? ".tv-grid.round" : ".card.round")).toHaveCount(0);
  await expect(page.locator(a === "tv" ? ".tv-grid.square" : ".card.square").first()).toBeVisible();

  // Le choix tient quand on passe par un autre onglet, où la barre n'a rien à faire.
  await page.getByRole("tab", { name: "Playlists" }).click();
  await expect(barre).toHaveCount(0);
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  await expect(barre.locator("[aria-selected=true]")).toHaveText("Albums");
  const deborde = await page.locator(".content").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(deborde).toBeLessThanOrEqual(0);
});

test("ordinateur : la seconde barre est à la place d'« Écouter tout », de la même allure que les onglets", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "safari", "barre du haut : ordinateur");
  await page.setViewportSize({ width: 1700, height: 800 });
  await musique(page, info);
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  const seconde = page.locator("#topbar-tools .tabs");
  const onglets = page.locator("#topbar-slot .tabs");
  const boite = async (s: string) => (await page.locator(s).boundingBox())!;
  await expect.poll(async () => Math.round((await boite("#topbar-tools .tabs")).x - (await boite("main > header .search")).x - (await boite("main > header .search")).width)).toBe(12);
  const [r, s, o] = [await boite("main > header .search"), await boite("#topbar-tools .tabs"), await boite("#topbar-slot .tabs")];
  expect(Math.abs(s.y - r.y) + Math.abs(s.height - r.height)).toBeLessThan(1);
  expect(s.x + s.width).toBeLessThanOrEqual(o.x - 12);
  const allure = (l: typeof seconde) =>
    l.evaluate((b) =>
      [b, b.querySelector("[aria-selected=true]")!, b.querySelector("[aria-selected=false]")!].map((e) => {
        const c = getComputedStyle(e);
        return [c.height, c.padding, c.border, c.borderRadius, c.backgroundColor, c.color, c.fontSize, c.fontWeight].join(" | ");
      }),
    );
  await page.mouse.move(600, 500);
  await expect.poll(() => allure(seconde)).toEqual(await allure(onglets));
});

test("Morceaux : un morceau lancé enchaîne sur les suivants de la liste", async ({ page }, info) => {
  await musique(page, info);
  await espionner(page, 200);
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  // 100 : il n'en reste que 20 de chargés après lui, la page suivante est attendue avant de lancer.
  await page.locator("[data-key=m100]").locator(appareil(info) === "tv" ? "xpath=." : ".main").click();
  await expect.poll(async () => (await ecoutes(page)).length).toBe(1);
  const [e] = await ecoutes(page);
  expect(e.start).toBe("m100");
  expect(e.keys).toEqual(Array.from({ length: 50 }, (_, i) => `m${100 + i}`));
});

test("Morceaux : un titre rendu deux fois n'apparaît qu'une fois, et la liste va jusqu'au bout", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même liste partout");
  const erreurs: string[] = [];
  page.on("pageerror", (e) => erreurs.push(e.message));
  await musique(page, info);
  await espionner(page, 300, 5);
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  const lignes = page.locator(".track");
  await expect(lignes).toHaveCount(120);
  await expect(async () => {
    await page.locator(".content").evaluate((e) => e.scrollTo(0, e.scrollHeight));
    await expect(lignes).toHaveCount(295, { timeout: 300 });
  }).toPass();
  expect(await page.evaluate(() => (window as unknown as { pages: number[] }).pages)).toEqual([0, 120, 240]);
  expect(erreurs).toEqual([]);
});

test("Morceaux : le menu, et l'album du morceau", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "au téléviseur, le menu s'ouvre par un appui long");
  await musique(page, info);
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  const ligne = page.locator(".track").first();
  await ligne.getByRole("button", { name: "Plus d'actions" }).click();
  await expect(page.getByRole("menuitem").first()).toBeVisible();
  await page.keyboard.press("Escape");
  if (appareil(info) === "telephone") return expect(ligne.locator(".album")).toBeHidden();
  const album = (await ligne.locator(".album").innerText()).trim();
  await ligne.locator(".album").click();
  await expect(page.locator("main .content h1")).toHaveText(album);
});

test("TV : la seconde barre s'ouvre par OK, entre les onglets et la grille", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  await musique(page, info);
  const actif = page.locator(":focus");
  await page.getByRole("tab", { name: "Recommandé" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Bibliothèque" })).toHaveAttribute("aria-selected", "true");
  await expect(actif).toHaveText("Bibliothèque");
  await expect(page.locator(".tv-grid .cell").first()).toBeVisible();
  const barre = page.getByRole("tablist", { name: "Bibliothèque" });
  await page.keyboard.press("ArrowDown");
  await expect(barre.locator(":focus")).toHaveCount(1);
  // Passer sur un bouton ne change pas la liste.
  await barre.getByRole("tab", { name: "Morceaux" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(actif).toHaveText("Artistes");
  await page.waitForTimeout(400);
  await expect(barre.locator("[aria-selected=true]")).toHaveText("Morceaux");
  await page.keyboard.press("Enter");
  await expect(page.locator(".tv-grid.round .cell").first()).toBeVisible();
  await expect(actif).toHaveText("Artistes");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".tv-grid .cell:focus")).toHaveCount(1);
  await page.keyboard.press("ArrowUp");
  await expect(barre.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("ArrowUp");
  await expect(actif).toHaveText("Bibliothèque");
});

/** Les titres affichés, en lignes ou en pochettes. */
const titres = (page: Page, a: string) => page.locator(a === "tv" ? ".tv-grid .cell" : ".track .t");
const lettre = (page: Page, l: string) => page.locator(".letters").getByRole("button", { name: l, exact: true });

test("bandeau des lettres : une lettre ne montre que ses titres, et reste choisie d'une liste à l'autre", async ({ page }, info) => {
  const a = appareil(info);
  test.skip(a === "tv", "à la télécommande : test suivant");
  await musique(page, info);
  await espionner(page);
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  await expect(titres(page, a)).toHaveCount(32);
  if (a === "telephone") return expect(page.locator(".letters")).toHaveCount(0);
  await expect(page.locator(".letters button")).toHaveCount(27);
  await expect(lettre(page, "X")).toBeDisabled();
  await lettre(page, "L").click();
  await expect(lettre(page, "L")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => [...new Set((await titres(page, a).allInnerTexts()).map((x) => x[0]))]).toEqual(["L"]);
  const enL = await titres(page, a).count();
  expect(enL).toBeLessThan(32);

  // Un morceau lancé enchaîne sur ceux de la même lettre.
  await page.locator(".track .main").first().click();
  await expect.poll(async () => (await ecoutes(page))[0]?.keys?.length).toBe(enL);

  // La lettre vaut aussi pour les artistes ; la fiche ouverte puis quittée, elle est toujours là.
  const barre = page.getByRole("tablist", { name: "Bibliothèque" });
  await barre.getByRole("tab", { name: "Artistes" }).click();
  const cartes = page.locator(".card.round");
  await expect(cartes).toHaveText([/Les/, /Les/, /Les/, /Les/]);
  await cartes.first().locator(".meta").click();
  await expect(page.locator(".letters")).toHaveCount(0);
  await page.goBack();
  await expect(lettre(page, "L")).toHaveAttribute("aria-pressed", "true");
  await expect(cartes).toHaveCount(4);
  // De nouveau la lettre : toute la liste.
  await lettre(page, "L").click();
  await expect(lettre(page, "L")).toHaveAttribute("aria-pressed", "false");
  await expect(cartes).toHaveCount(12);
});

test("bandeau des lettres : une lettre sans titre dans l'autre liste rend la liste entière", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même règle partout");
  await musique(page, info);
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  const barre = page.getByRole("tablist", { name: "Bibliothèque" });
  await barre.getByRole("tab", { name: "Artistes" }).click();
  await lettre(page, "K").click();
  await expect(page.locator(".card.round")).toHaveCount(2);
  await barre.getByRole("tab", { name: "Morceaux" }).click();
  await expect(titres(page, "pc")).toHaveCount(32);
  await expect(page.locator(".letters [aria-pressed=true]")).toHaveCount(0);
});

test("bandeau des lettres : lue à sa place, page par page, en plusieurs morceaux s'il le faut", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même lecture partout");
  await musique(page, info);
  await page.evaluate(() => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: Record<string, unknown>, o: unknown) => Promise<unknown> }; lus: unknown[] };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.lus = [];
    w.__TAURI_INTERNALS__.invoke = async (c, a, o) => {
      if (c === "plex_first_characters") return [{ letter: "D", size: 4000 }, { letter: "E", size: 150 }, { letter: "F", size: 700 }, { letter: "É", size: 30 }];
      const r = (await invoke(c, c === "plex_section_items" ? { ...a, start: 0, size: 1 } : a, o)) as { items: object[] };
      if (c !== "plex_section_items" || a.sort) return r;
      w.lus.push([a.start, a.size]);
      return { items: Array.from({ length: Number(a.size) }, (_, i) => ({ ...r.items[0], ratingKey: `e${Number(a.start) + i}`, title: `E ${Number(a.start) + i}` })), total: 4880 };
    };
  });
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  await expect(titres(page, "pc")).toHaveCount(120);
  await page.evaluate(() => ((window as unknown as { lus: unknown[] }).lus = []));
  await lettre(page, "E").click();
  await expect(titres(page, "pc").first()).toHaveText("E 4000");
  await expect(async () => {
    await page.locator(".content").evaluate((e) => e.scrollTo(0, e.scrollHeight));
    await expect(titres(page, "pc")).toHaveCount(180, { timeout: 300 });
  }).toPass();
  await expect(titres(page, "pc").last()).toHaveText("E 4879");
  expect(await page.evaluate(() => (window as unknown as { lus: unknown[] }).lus)).toEqual([[4000, 120], [4120, 30], [4850, 30]]);
});

test("TV : le bandeau des lettres à la télécommande", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  await musique(page, info);
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  const cases = page.locator(".tv-grid .cell");
  await expect(page.locator(".letters")).toBeVisible();
  await cases.first().focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
  const actif = page.locator(":focus");
  await expect(page.locator(".letters :focus")).toHaveCount(1);
  while ((await actif.innerText()) < "R") await page.keyboard.press("ArrowDown");
  await expect(actif).toHaveText("R");
  await page.keyboard.press("Enter");
  // La sélection va sur le premier titre de la lettre ; revenir dans le bandeau mène à la lettre choisie.
  await expect(page.locator(".tv-grid .cell:focus")).toHaveCount(1);
  await expect(lettre(page, "R")).toHaveAttribute("aria-pressed", "true");
  await expect(cases).toHaveCount(8);
  await expect(actif).toHaveAttribute("data-index", "0");
  for (let i = 1; i < 5; i++) {
    await page.keyboard.press("ArrowRight");
    await expect(actif).toHaveAttribute("data-index", String(i));
  }
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".letters :focus")).toHaveText("R");
  await page.keyboard.press("Enter");
  await expect(cases).toHaveCount(32);
});
