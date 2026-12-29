// Touche Retour de la télécommande, comme dans Plex : page précédente à l'endroit quitté ; sur une page de
// premier niveau, le menu de gauche, puis l'accueil.
import { expect, test } from "@playwright/test";
import { appareil, ouvrir, retour, touche } from "./outils";

const dansLeMenu = (page: import("@playwright/test").Page) => page.evaluate(() => !!document.activeElement?.closest("aside"));

test("TV : Retour depuis une saison revient sur cette saison dans la série, puis à l'accueil, puis au menu", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "serie");
  const saison = page.locator(".seasons .grid [data-key]").nth(1);
  const cle = await saison.getAttribute("data-key");
  await saison.click();
  await expect(page.locator(".episodes")).toBeVisible();

  await retour(page);
  await expect(page.locator(".seasons")).toBeVisible();
  await expect.poll(() => page.evaluate(() => (document.activeElement?.closest("[data-key]") as HTMLElement | null)?.dataset.key)).toBe(cle);

  // La série avait été ouverte depuis l'accueil : Retour y ramène.
  await retour(page);
  await expect(page.locator(".seasons")).toHaveCount(0);
  await expect(page.locator("aside [data-nav-home]")).toHaveAttribute("aria-current", "page");
  // Sur l'accueil, Retour passe la sélection au menu de gauche au lieu de quitter.
  await touche(page, "ArrowDown");
  expect(await dansLeMenu(page)).toBe(false);
  await retour(page);
  await expect(page.locator("aside [data-nav-home]")).toBeFocused();
});

test("TV : une bibliothèque ouverte depuis le menu : Retour passe au menu, puis à l'accueil", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "vide");
  const films = page.locator("aside nav .item", { hasText: "Films" });
  await films.focus();
  await touche(page, "Enter");
  await expect(films).toHaveAttribute("aria-current", "page");
  await touche(page, "ArrowRight");
  expect(await dansLeMenu(page)).toBe(false);

  await retour(page);
  await expect(films).toBeFocused();

  await retour(page);
  await expect(page.locator("aside [data-nav-home]")).toHaveAttribute("aria-current", "page");
  await expect(page.locator("aside [data-nav-home]")).toBeFocused();
});

test("TV : deux Retour rapides depuis une fiche ouverte de l'accueil : la sélection reste au menu", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "vide");
  // Une jaquette de l'accueil, ouverte avec OK : au retour, l'accueil la sélectionnera de nouveau.
  await touche(page, "ArrowRight");
  await touche(page, "Enter");
  await expect(page.locator("aside [data-nav-home]")).not.toHaveAttribute("aria-current", "page");
  // L'accueil met du temps à se remettre en place (comme sur un téléviseur) : ses jaquettes arrivent après 1,5 s.
  await page.evaluate(() => {
    const keep = Element.prototype.querySelectorAll;
    // L'heure de la page est figée par les tests (`ouvrir`) : `Date.now()` n'avancerait jamais, et les jaquettes
    // n'arriveraient pas du tout. Le temps écoulé, lui, avance.
    const until = performance.now() + 1500;
    Element.prototype.querySelectorAll = function (this: Element, sel: string) {
      return performance.now() < until && (sel === "[data-key]" || sel === "[data-cell]") ? keep.call(this, ":not(*)") : keep.call(this, sel);
    } as typeof Element.prototype.querySelectorAll;
  });
  await page.goBack();
  await page.goBack();
  await expect(page.locator("aside [data-nav-home]")).toBeFocused();
  await page.waitForTimeout(2500);
  await expect(page.locator("aside [data-nav-home]")).toBeFocused();
});

/** Pages quittées loin de leur début, puis retrouvées : ce qu'on y ouvre, et les flèches qui mènent à la case. */
const PAGES: { nom: string; vue: Record<string, unknown>; case_: string; bas: number; droite: number; oubliee?: boolean }[] = [
  { nom: "films", vue: { name: "section", key: "1", title: "Films", kind: "movie", tab: "library" }, case_: ".tv-grid .cell", bas: 3, droite: 2 },
  { nom: "séries", vue: { name: "section", key: "2", title: "Séries TV", kind: "show", tab: "library" }, case_: ".tv-grid .cell", bas: 3, droite: 2 },
  { nom: "catégories", vue: { name: "section", key: "1", title: "Films", kind: "movie", tab: "categories" }, case_: ".tv-grid .cell", bas: 3, droite: 1 },
  { nom: "rangées recommandées", vue: { name: "section", key: "1", title: "Films", kind: "movie" }, case_: "[data-cell]", bas: 2, droite: 3 },
  { nom: "styles de musique", vue: { name: "section", key: "3", title: "Musique", kind: "artist", musicTab: "styles" }, case_: ".tv-grid .cell", bas: 3, droite: 1 },
  { nom: "Découvrir", vue: { name: "discover" }, case_: "[data-cell]", bas: 2, droite: 3 },
  { nom: "acteur", vue: { name: "person", id: "1", personName: "Acteur", photo: null }, case_: ".tv-grid .cell", bas: 2, droite: 2 },
  { nom: "fiche de Seerr", vue: { name: "seerr", mediaType: "movie", tmdbId: 500 }, case_: "main .content button", bas: 3, droite: 2 },
];

type Image = { defile: number; choisi: string | null; haut: number; gauche: number };

/** Chaque appel au serveur prend `ms` de plus, comme sur un vrai réseau. */
const ralentir = (page: import("@playwright/test").Page, ms: number) =>
  page.evaluate((ms) => {
    const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke: (...a: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const vrai = tauri.invoke;
    tauri.invoke = async (...a) => {
      await new Promise((r) => setTimeout(r, ms));
      return vrai(...a);
    };
  }, ms);

for (const { nom, vue, case_, bas, droite, oubliee } of [...PAGES, { ...PAGES[0], nom: "films, page trop ancienne pour être gardée", oubliee: true }])
  test(`TV : Retour, ${nom} : la page réapparaît à la jaquette quittée, sans passer par le haut`, async ({ page }, info) => {
    test.skip(appareil(info) !== "tv", "téléviseur");
    await ouvrir(page, info, "vide");
    await page.evaluate(async (v) => (await import("/src/lib/nav.svelte.ts" as string)).go(v), vue);
    await page.locator(case_).first().waitFor();
    await page.locator(case_).first().focus();
    for (let i = 0; i < bas; i++) await touche(page, "ArrowDown");
    for (let i = 0; i < droite; i++) await touche(page, "ArrowRight");
    await page.waitForTimeout(700);

    await page.evaluate(() => {
      const w = window as unknown as { __image: () => unknown };
      w.__image = () => {
        const el = document.activeElement as HTMLElement;
        const r = el.getBoundingClientRect();
        const choisi = el.closest("main") ? (el.closest<HTMLElement>("[data-key]")?.dataset.key ?? el.textContent!.trim()) : null;
        return { defile: Math.round(document.querySelector(".content")!.scrollTop), choisi, haut: Math.round(r.top), gauche: Math.round(r.left) };
      };
    });
    const quitte = (await page.evaluate("__image()")) as Image;
    expect(quitte.choisi).toBeTruthy();
    await touche(page, "Enter");
    await page.waitForTimeout(700);
    await ralentir(page, 400);
    // Ses données sont alors redemandées au serveur : rien ne se voit avant qu'elle soit en place.
    if (oubliee) await page.evaluate(async () => (await import("/src/lib/replay.ts" as string)).forgetPages());

    // Toutes les images où la page se voit, depuis le Retour.
    const images = (await page.evaluate(async () => {
      const vues: unknown[] = [];
      await new Promise((r) => (addEventListener("popstate", r, { once: true }), history.back()));
      const fin = performance.now() + 2200;
      while (performance.now() < fin) {
        await new Promise(requestAnimationFrame);
        const content = document.querySelector(".content")!;
        if (Number(getComputedStyle(content).opacity) > 0) vues.push((window as unknown as { __image: () => unknown }).__image());
      }
      return vues;
    })) as Image[];
    expect(images.length).toBeGreaterThan(5);
    const ailleurs = images.filter(
      (i) => i.choisi !== quitte.choisi || Math.abs(i.defile - quitte.defile) > 2 || Math.abs(i.haut - quitte.haut) > 4 || Math.abs(i.gauche - quitte.gauche) > 4,
    );
    expect(ailleurs.slice(0, 3), JSON.stringify(quitte)).toEqual([]);
  });

test("TV : Retour sur des rangées : le fond de la première jaquette n'apparaît pas", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "vide");
  await page.evaluate(async (v) => (await import("/src/lib/nav.svelte.ts" as string)).go(v), { name: "section", key: "3", title: "Musique", kind: "artist" });
  await page.locator("[data-cell]").first().focus();
  await touche(page, "ArrowDown", 2);
  await touche(page, "ArrowRight", 2);
  const fond = () => page.evaluate(() => document.querySelector<HTMLElement>(".tv-ambient div")?.style.backgroundImage ?? null);
  await page.waitForTimeout(500);
  const quitte = await fond();
  expect(quitte).toBeTruthy();
  await touche(page, "Enter");
  await page.waitForTimeout(500);
  const vus = await page.evaluate(async () => {
    const vus = new Set<string>();
    await new Promise((r) => (addEventListener("popstate", r, { once: true }), history.back()));
    const fin = performance.now() + 900;
    while (performance.now() < fin) {
      await new Promise(requestAnimationFrame);
      const image = document.querySelector(".tv-rows") && document.querySelector<HTMLElement>(".tv-ambient div")?.style.backgroundImage;
      if (image) vus.add(image);
    }
    return [...vus];
  });
  expect(vus).toEqual([quitte]);
});

test("TV : Retour dans la bibliothèque : les titres gardés s'affichent sans attendre le serveur, puis se mettent à jour", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "vide");
  await page.evaluate(async (v) => (await import("/src/lib/nav.svelte.ts" as string)).go(v), PAGES[0].vue);
  await page.locator(".tv-grid .cell").first().focus();
  await touche(page, "ArrowDown");
  await touche(page, "Enter");
  await page.waitForTimeout(700);
  await ralentir(page, 1200);
  await page.evaluate(() => {
    const w = window as unknown as { __lues: string[]; __TAURI_INTERNALS__: { invoke: (...a: unknown[]) => Promise<unknown> } };
    const vrai = w.__TAURI_INTERNALS__.invoke;
    w.__lues = [];
    w.__TAURI_INTERNALS__.invoke = (...a) => (w.__lues.push(a[0] as string), vrai(...a));
  });
  await page.goBack();
  // Bien avant la réponse du serveur (1,2 s) : la liste est là, et elle lui a été redemandée.
  await expect(page.locator(".tv-grid .cell").first()).toBeVisible({ timeout: 900 });
  await expect(page.locator(".content")).not.toHaveClass(/placing/, { timeout: 900 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __lues: string[] }).__lues)).toContain("plex_section_items");
});

test("TV : Retour, le film ouvert a quitté la liste (vu, sous « Non vus ») : la sélection passe à son voisin", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "vide");
  await page.evaluate(async (v) => (await import("/src/lib/nav.svelte.ts" as string)).go(v), PAGES[0].vue);
  const cases = page.locator(".tv-grid .cell");
  await cases.first().focus();
  await touche(page, "ArrowDown");
  await touche(page, "ArrowRight");
  const cles = () => cases.evaluateAll((l) => l.map((el) => el.closest<HTMLElement>("[data-key]")!.dataset.key!));
  const choisie = () => page.evaluate(() => document.activeElement?.closest<HTMLElement>("[data-key]")?.dataset.key);
  const avant = await cles();
  const ouverte = (await choisie())!;
  await touche(page, "Enter");
  await page.waitForTimeout(500);
  await page.evaluate((cle) => {
    const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke: (...a: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const vrai = tauri.invoke;
    tauri.invoke = async (...a) => {
      if (a[0] !== "plex_section_items") return vrai(...a);
      const { start, size, ...reste } = a[1] as { start: number; size: number };
      const tout = (await vrai(a[0], { ...reste, start: 0, size: 9999 })) as { items: { ratingKey: string }[] };
      const items = tout.items.filter((i) => i.ratingKey !== cle);
      return { items: items.slice(start, start + size), total: items.length };
    };
  }, ouverte);
  await retour(page);
  await expect.poll(cles).not.toContain(ouverte);
  await expect.poll(choisie).toBe(avant[avant.indexOf(ouverte) + 1]);
});

test("TV : Retour, un titre d'avant a quitté la liste ou la rangée : la flèche part de la jaquette sélectionnée", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "vide");
  const choisie = () => page.evaluate(() => document.activeElement?.closest<HTMLElement>("[data-key]")?.dataset.key);
  for (const [vue, case_] of [
    [PAGES[0].vue, ".tv-grid .cell"],
    [PAGES[3].vue, '[data-cell^="1-"]'],
  ] as const) {
    await page.evaluate(async (v) => (await import("/src/lib/nav.svelte.ts" as string)).go(v), vue);
    const cases = page.locator(case_);
    await cases.first().waitFor();
    const cle = (n: number) => cases.nth(n).evaluate((el) => el.closest<HTMLElement>("[data-key]")!.dataset.key!);
    await cases.first().focus();
    await touche(page, "ArrowRight", 2);
    const [premiere, ouverte, voisine] = [await cle(0), await cle(2), await cle(3)];
    expect(await choisie()).toBe(ouverte);
    await touche(page, "Enter");
    await page.waitForTimeout(500);
    await page.evaluate((cle) => {
      const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke: (...a: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
      const vrai = tauri.invoke;
      const sans = <T extends { ratingKey: string }>(l: T[]) => l.filter((i) => i.ratingKey !== cle);
      tauri.invoke = async (...a) => {
        if (a[0] === "plex_section_hubs") return ((await vrai(...a)) as { items: { ratingKey: string }[] }[]).map((h) => ({ ...h, items: sans(h.items) }));
        if (a[0] !== "plex_section_items") return vrai(...a);
        const { start, size, ...reste } = a[1] as { start: number; size: number };
        const items = sans(((await vrai(a[0], { ...reste, start: 0, size: 9999 })) as { items: { ratingKey: string }[] }).items);
        return { items: items.slice(start, start + size), total: items.length };
      };
    }, premiere);
    await retour(page);
    await expect.poll(() => cle(0)).not.toBe(premiere);
    expect(await choisie()).toBe(ouverte);
    await touche(page, "ArrowRight");
    expect(await choisie()).toBe(voisine);
  }
});
