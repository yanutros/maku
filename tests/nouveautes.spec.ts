// Un titre arrive sur le serveur (téléchargement, analyse) : la page affichée le montre d'elle-même, sans qu'on la quitte.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

const aller = (page: Page, vue: Record<string, unknown>) => page.evaluate(async (v) => (await import("/src/lib/nav.svelte.ts" as string)).go(v), vue);
const section = (key: string, title: string, kind: string, plus: object = {}) => ({ name: "section", key, title, kind, ...plus });
const FILMS = section("1", "Films", "movie", { tab: "library" });

type Fenetre = { __marque: number; __marques: Record<string, string>; __ajout: string | null; __lues: string[]; __TAURI_INTERNALS__: { invoke: (c: string, a?: Record<string, unknown>) => Promise<unknown> } };

/** Le serveur de la démo, où `__ajout` met un titre de plus en tête des listes ; ses demandes sont notées. */
async function serveur(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as Fenetre;
    const vrai = w.__TAURI_INTERNALS__.invoke;
    w.__lues = [];
    w.__marques = {};
    const neuf = <T extends object>(liste: T[]) => (w.__ajout && liste.length ? [{ ...liste[0], ratingKey: "neuf", title: w.__ajout }, ...liste] : liste);
    w.__TAURI_INTERNALS__.invoke = async (c, a) => {
      w.__lues.push(c);
      if (c === "library_marks") return { ...((await vrai(c, a)) as object), ...w.__marques };
      if (c === "plex_section_items") {
        const { start, size, ...reste } = a as { start: number; size: number };
        const tout = neuf(((await vrai(c, { ...reste, start: 0, size: 9999 })) as { items: object[] }).items);
        return { items: tout.slice(start, start + size), total: tout.length };
      }
      if (c === "plex_home") {
        const accueil = (await vrai(c, a)) as { recentlyAdded: object[] };
        return { ...accueil, recentlyAdded: neuf(accueil.recentlyAdded) };
      }
      return vrai(c, a);
    };
  });
}

/** Le titre arrive dans la bibliothèque `cle`. */
const ajouter = (page: Page, titre: string, cle = "1") =>
  page.evaluate(([titre, cle]) => {
    const w = window as unknown as Fenetre;
    w.__ajout = titre;
    w.__marques = { ...w.__marques, [cle]: `${titre} ${cle}` };
    w.__lues = [];
  }, [titre, cle]);
/** Au retour dans Maku, le serveur est interrogé tout de suite : les tests n'attendent pas la prochaine fois. */
const interroger = (page: Page) => page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));
const lues = (page: Page) => page.evaluate(() => (window as unknown as Fenetre).__lues);
/** Les marques de départ sont connues. */
async function pret(page: Page) {
  await interroger(page);
  await expect.poll(() => lues(page)).toContain("library_marks");
  await page.waitForTimeout(400);
}

test("films : un film arrive, sans rien toucher ; la page n'a pas bougé", async ({ page }, info) => {
  test.skip(appareil(info) === "tv");
  await ouvrir(page, info, "vide");
  await serveur(page);
  await aller(page, FILMS);
  const cartes = page.locator("main .card[data-key]");
  await expect(cartes.first()).toBeVisible();
  await pret(page);
  const avant = await cartes.count();
  await ajouter(page, "Le Phare Neuf");
  // De lui-même : dix secondes au plus.
  await expect(page.locator("main .card", { hasText: "Le Phare Neuf" })).toBeVisible({ timeout: 13_000 });
  await expect(cartes).toHaveCount(avant + 1);
  expect(await page.locator(".content").evaluate((e) => e.scrollTop)).toBe(0);
});

test("accueil et morceaux : le nouveau titre apparaît aussi", async ({ page }, info) => {
  await ouvrir(page, info, "vide");
  await serveur(page);
  await aller(page, { name: "home" });
  await pret(page);
  await ajouter(page, "La Digue Neuve", "2");
  await interroger(page);
  await expect(page.locator('main [data-key="neuf"]').first()).toBeAttached();
  if (appareil(info) === "tv") return;
  await page.evaluate(() => ((window as unknown as Fenetre).__ajout = null));
  await aller(page, section("3", "Musique", "artist", { musicTab: "library", musicShelf: "tracks" }));
  const morceaux = page.locator("main .track[data-key]");
  await expect(morceaux.first()).toBeVisible();
  await page.waitForTimeout(500);
  const avant = await morceaux.count();
  await ajouter(page, "Refrain Neuf", "3");
  await interroger(page);
  await expect(morceaux.first()).toContainText("Refrain Neuf");
  await expect(morceaux).toHaveCount(avant + 1);
});

test("bibliothèque vide : son premier film apparaît", async ({ page }, info) => {
  test.skip(appareil(info) === "tv");
  await ouvrir(page, info, "vide");
  await serveur(page);
  await page.evaluate(() => {
    const w = window as unknown as Fenetre & { __vide: boolean };
    const vrai = w.__TAURI_INTERNALS__.invoke;
    w.__vide = true;
    w.__TAURI_INTERNALS__.invoke = async (c, a) => (c === "plex_section_items" && w.__vide ? { items: [], total: 0 } : vrai(c, a));
  });
  await aller(page, FILMS);
  await pret(page);
  await expect(page.locator("main .card[data-key]")).toHaveCount(0);
  await page.evaluate(() => ((window as unknown as { __vide: boolean }).__vide = false));
  await ajouter(page, "Premier Film");
  await interroger(page);
  await expect(page.locator("main .card", { hasText: "Premier Film" })).toBeVisible();
});

test("rien de neuf, ou dans une autre bibliothèque : la page ne relit rien", async ({ page }, info) => {
  await ouvrir(page, info, "vide");
  await serveur(page);
  await aller(page, FILMS);
  await pret(page);
  // (Le retour dans Maku revérifie aussi l'adresse du serveur : seules les lectures de listes comptent.)
  const listes = async () => (await lues(page)).filter((c) => /section_items|section_hubs|collections|home/.test(c));
  await page.evaluate(() => ((window as unknown as Fenetre).__lues = []));
  await interroger(page);
  await page.waitForTimeout(500);
  expect(await lues(page)).toContain("library_marks");
  expect(await listes()).toEqual([]);
  await ajouter(page, "Ailleurs", "3");
  await interroger(page);
  await page.waitForTimeout(500);
  expect(await listes()).toEqual([]);
  // Un serveur du mode unifié revenu, ou une bibliothèque de plus : pas un changement.
  await page.evaluate(() => Object.assign((window as unknown as Fenetre).__marques, { "ami|1": "a" }));
  await interroger(page);
  await page.waitForTimeout(500);
  expect(await listes()).toEqual([]);
  await page.evaluate(() => Object.assign((window as unknown as Fenetre).__marques, { "ami|1": "b" }));
  await interroger(page);
  await expect.poll(() => lues(page)).toContain("plex_section_items");
});

test("menu ouvert : la liste attend qu'il soit refermé ; pendant un film, le serveur n'est pas interrogé", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc");
  await ouvrir(page, info, "vide");
  await serveur(page);
  await aller(page, FILMS);
  await pret(page);
  await page.locator("main .card[data-key]").nth(2).click({ button: "right" });
  await expect(page.locator("[role=menu]")).toBeVisible();
  await ajouter(page, "Film Patient");
  await interroger(page);
  await page.waitForTimeout(600);
  const neuf = page.locator("main .card", { hasText: "Film Patient" });
  await expect(neuf).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator("[role=menu]")).toHaveCount(0);
  await interroger(page);
  await expect(neuf).toBeVisible();
  await page.evaluate(async () => {
    const { player } = await import("/src/lib/player.svelte.ts" as string);
    Object.assign(player, { active: true, video: true });
    (window as unknown as Fenetre).__lues = [];
  });
  await interroger(page);
  await page.waitForTimeout(400);
  expect(await lues(page)).not.toContain("library_marks");
});

test("TV : un film arrive, la sélection reste sur sa jaquette", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv");
  await ouvrir(page, info, "vide");
  await serveur(page);
  await aller(page, FILMS);
  const cases = page.locator(".tv-grid .cell");
  await cases.nth(3).focus();
  await pret(page);
  const choisie = () => page.evaluate(() => document.activeElement?.closest<HTMLElement>("[data-key]")?.dataset.key);
  const avant = await choisie();
  expect(avant).toBeTruthy();
  await ajouter(page, "Film du Salon");
  await interroger(page);
  await expect(page.locator('.tv-grid [data-key="neuf"]')).toBeAttached();
  await page.waitForTimeout(300);
  expect(await choisie()).toBe(avant);
});
