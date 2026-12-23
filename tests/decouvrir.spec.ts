import { expect, test, type Page } from "@playwright/test";
import { ouvrir, retour, touche } from "./outils";

type Appel = { mediaType: string; page: number; sort: string; genre: number | null; company: number | null; from: string | null; to: string | null; rating: number | null; runtimeMin: number | null; runtimeMax: number | null; language: string | null; provider: number | null; region: string | null };
const appels = (page: Page): Promise<Appel[]> => page.evaluate(() => (window as unknown as { __seerrDiscover?: Appel[] }).__seerrDiscover ?? []);
const dernier = async (page: Page) => (await appels(page)).at(-1)!;
const cartes = (page: Page) => page.locator(".browse .grid > *:not(.skeleton)");
const filtres = (page: Page) => page.getByRole("button", { name: "Filtres" });
const choisir = (page: Page, nom: string, valeur: string) => page.getByRole("combobox", { name: nom }).selectOption(valeur);

test.describe("Découvrir : genres, studios et « Tout voir »", () => {
  test("les rangées suivent celles des films, puis celles des séries", async ({ page }, info) => {
    test.skip(info.project.name === "tv");
    await ouvrir(page, info, "decouvrir");
    await expect(page.getByRole("heading", { name: "Diffuseurs" })).toBeAttached();
    expect(await page.locator(".discover h2").allTextContents()).toEqual([
      "Demandes récentes", "Ta liste de suivi", "Tendances", "Films populaires", "Films à venir", "Films par genre", "Studios",
      "Séries populaires", "Séries à venir", "Séries par genre", "Diffuseurs",
    ]);
    // Un studio sans logo garde son nom.
    await expect(page.getByRole("button", { name: "Maison Verte" }).first()).toHaveText("Maison Verte");
  });

  test("un logo carré tient au milieu de sa carte", async ({ page }, info) => {
    await ouvrir(page, info, "decouvrir");
    const carte = page.locator("button[aria-label='Films du Phare']").first();
    await expect(carte.locator("img")).toBeAttached();
    const [dessus, dessous, haut] = await carte.evaluate((c) => {
      const b = c.getBoundingClientRect();
      const img = c.querySelector("img")!;
      const i = img.getBoundingClientRect();
      const s = getComputedStyle(img);
      return [i.top + parseFloat(s.paddingTop) - b.top, b.bottom - i.bottom + parseFloat(s.paddingBottom), b.height];
    });
    expect(dessus).toBeGreaterThan(haut * 0.15);
    expect(Math.abs(dessus - dessous)).toBeLessThan(3);
  });

  test("survol d'un titre : deux lignes de résumé au plus", async ({ page }, info) => {
    test.skip(info.project.name !== "pc");
    await ouvrir(page, info, "decouvrir");
    const resume = page.locator(".discover .overview").first();
    await resume.evaluate((e) => (e.textContent = "Un résumé bien trop long pour une jaquette. ".repeat(8)));
    const lignes = await resume.evaluate((e) => Math.round(e.clientHeight / parseFloat(getComputedStyle(e).lineHeight)));
    expect(lignes).toBe(2);
  });

  test("« Tout voir » ouvre toutes les séries", async ({ page }, info) => {
    test.skip(info.project.name === "tv");
    await ouvrir(page, info, "decouvrir");
    await page.getByRole("button", { name: "Tout voir : Séries populaires" }).click();
    await expect(page.locator(".browse h1")).toHaveText("Séries");
    expect(await dernier(page)).toMatchObject({ mediaType: "tv", genre: null, from: null, to: null });
  });

  test("« Tout voir » des films à venir : à partir d'aujourd'hui", async ({ page }, info) => {
    test.skip(info.project.name === "tv");
    await ouvrir(page, info, "decouvrir");
    await page.getByRole("button", { name: "Tout voir : Films à venir" }).click();
    await expect(page.locator(".browse h1")).toHaveText("Films");
    const venir = await dernier(page);
    expect(venir.from).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect([venir.mediaType, venir.to]).toEqual(["movie", null]);
  });

  test("un genre ouvre ses titres", async ({ page }, info) => {
    test.skip(info.project.name === "tv");
    await ouvrir(page, info, "decouvrir");
    await page.locator("section", { has: page.getByRole("heading", { name: "Films par genre" }) }).getByRole("button", { name: /^Aventure/ }).click();
    await expect(page.locator(".browse h1")).toHaveText("FilmsAventure");
    expect((await dernier(page)).genre).toBe(3);
  });

  test("un diffuseur ouvre ses titres, compté comme un filtre", async ({ page }, info) => {
    test.skip(info.project.name === "tv");
    await ouvrir(page, info, "decouvrir");
    await page.locator("section", { has: page.getByRole("heading", { name: "Diffuseurs" }) }).getByRole("button", { name: "Films du Phare" }).click();
    await expect(page.locator(".browse h1")).toHaveText("Films du Phare");
    expect(await dernier(page)).toMatchObject({ mediaType: "tv", company: 3 });
    await expect(filtres(page).locator(".count")).toHaveText("1");
  });

  test("Seerr injoignable : les genres et les studios ne sont pas demandés", async ({ page }, info) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __demoHooks: object; __tuiles: number };
      w.__tuiles = 0;
      const compte = { error: () => (w.__tuiles++, "non") };
      w.__demoHooks = { seerr_slider: { error: "Seerr injoignable" }, seerr_discover_genres: compte, seerr_discover_companies: compte };
    });
    await ouvrir(page, info, "decouvrir");
    await expect(page.getByText("Seerr injoignable")).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __tuiles: number }).__tuiles)).toBe(0);
  });

  test("une fiche mène aux titres du même genre et du même studio", async ({ page }, info) => {
    await ouvrir(page, info, "seerr");
    await expect(page.getByText("Studio Fictif").first()).toBeAttached();
    const genre = page.getByRole("button", { name: "Aventure", exact: true });
    // Au téléviseur, du texte : pas un arrêt de plus pour la télécommande.
    if (info.project.name === "tv") return expect(genre).toHaveCount(0);
    await genre.click();
    await expect(page.locator(".browse h1")).toHaveText(/Aventure$/);
    await retour(page);
    await page.getByRole("button", { name: "Coproduction du Lac" }).click();
    await expect(page.locator(".browse h1")).toHaveText("Coproduction du Lac");
    // Absent de la liste de Seerr, ce studio y est quand même choisi.
    await filtres(page).click();
    await expect(page.getByRole("combobox", { name: /Studio|Diffuseur/ })).toHaveValue("90");
  });
});

test.describe("Grille de Découvrir", () => {
  test("tri et filtres, comptés et effacés", async ({ page }, info) => {
    test.skip(info.project.name === "tv");
    await ouvrir(page, info, "grille");
    await expect(cartes(page).first()).toBeVisible();
    expect(await dernier(page)).toMatchObject({ sort: "popularity", to: null, language: null, region: null });
    await choisir(page, "Trier par", "newest");
    // Plus récents : jusqu'à aujourd'hui, et non les annonces lointaines.
    await expect.poll(async () => (await dernier(page)).to).toMatch(/^\d{4}-\d\d-\d\d$/);
    await expect(filtres(page).locator(".count")).toHaveCount(0);

    await filtres(page).click();
    await choisir(page, "Genre", "7");
    await choisir(page, "Année", "1980s");
    await choisir(page, "Note", "6");
    await choisir(page, "Durée", "medium");
    await choisir(page, "Langue d'origine", "ja");
    await choisir(page, "Disponible sur", "2");
    await expect.poll(() => dernier(page)).toMatchObject({
      sort: "newest", genre: 7, from: "1980-01-01", to: "1989-12-31", rating: 6, runtimeMin: 90, runtimeMax: 120, language: "ja", provider: 2, region: "FR",
    });
    await expect(filtres(page).locator(".count")).toHaveText("6");
    await page.getByRole("button", { name: "Tout effacer" }).click();
    await expect.poll(() => dernier(page)).toMatchObject({ sort: "newest", genre: null, from: null, rating: null, runtimeMin: null, language: null, provider: null, region: null });
    await expect(filtres(page).locator(".count")).toHaveCount(0);
  });

  test("aucun titre : le dire", async ({ page }, info) => {
    test.skip(info.project.name === "tv");
    await ouvrir(page, info, "grille");
    await filtres(page).click();
    await choisir(page, "Année", "old");
    await choisir(page, "Note", "8");
    await choisir(page, "Genre", "2");
    await expect(page.getByText("Aucun titre ne correspond à ces choix.")).toBeVisible();
  });

  test("toutes les pages se chargent en défilant, sans titre en double", async ({ page }, info) => {
    test.skip(info.project.name === "tv");
    await ouvrir(page, info, "grille");
    await expect(cartes(page).first()).toBeVisible();
    await expect(async () => {
      await page.locator(".content").evaluate((e) => (e.scrollTop = e.scrollHeight));
      expect(await cartes(page).count()).toBe(46);
    }).toPass();
    expect((await appels(page)).map((a) => a.page)).toEqual([1, 2, 3]);
  });

  test("arrivé en bas pendant la lecture, la suite se charge quand même", async ({ page }, info) => {
    test.skip(info.project.name === "tv");
    await page.addInitScript(() => {
      (window as unknown as { __demoHooks: object }).__demoHooks = { seerr_discover: { delay: 500 } };
    });
    await ouvrir(page, info, "grille");
    await expect(cartes(page).first()).toBeVisible();
    // Tenu en bas à chaque image : le repère ne quitte jamais l'écran, comme avec un défilement rapide.
    await page.evaluate(() => {
      const bas = () => {
        const c = document.querySelector(".content")!;
        c.scrollTop = c.scrollHeight;
        requestAnimationFrame(bas);
      };
      bas();
    });
    await expect(cartes(page)).toHaveCount(46);
  });

  test("tout est déjà là : la recherche s'arrête après 15 pages", async ({ page }, info) => {
    test.skip(info.project.name === "tv");
    await ouvrir(page, info, "grille&toutvu");
    await expect(page.getByRole("button", { name: "Masquer ce que j'ai" })).toHaveAttribute("aria-pressed", "false");
    await page.getByRole("button", { name: "Masquer ce que j'ai" }).click();
    await expect(page.getByRole("button", { name: "Afficher plus" })).toBeVisible();
    const lues = (await appels(page)).length;
    expect(lues).toBeLessThan(40);
    await page.waitForTimeout(800);
    expect((await appels(page)).length).toBe(lues);
  });

  test("arrêtée à la limite, un signal « bas de page » en retard ne la relance pas", async ({ page }, info) => {
    test.skip(info.project.name === "tv");
    // Ordinateur lent : le navigateur signale le bas de page 700 ms après coup.
    await page.addInitScript(() => {
      const Vrai = window.IntersectionObserver;
      window.IntersectionObserver = class extends Vrai {
        constructor(cb: IntersectionObserverCallback, o?: IntersectionObserverInit) {
          super((e, obs) => void setTimeout(() => cb(e, obs), 700), o);
        }
      };
    });
    await ouvrir(page, info, "grille&toutvu");
    await page.getByRole("button", { name: "Masquer ce que j'ai" }).click();
    await expect(page.getByRole("button", { name: "Afficher plus" })).toBeVisible();
    const lues = (await appels(page)).length;
    await page.waitForTimeout(1500);
    expect((await appels(page)).length).toBe(lues);
    // Le bouton, lui, relance.
    await page.getByRole("button", { name: "Afficher plus" }).click();
    await expect.poll(async () => (await appels(page)).length).toBeGreaterThan(lues);
  });

  test("« Masquer ce que j'ai » ne laisse que ce qui est à demander, et s'en souvient", async ({ page }, info) => {
    const tv = info.project.name === "tv";
    await ouvrir(page, info, "grille");
    const bouton = page.getByRole("button", { name: "Masquer ce que j'ai" });
    const eus = page.locator("[aria-label='Le Cercle de Craie'], .grid").getByText("Le Cercle de Craie");
    await expect(eus.first()).toBeVisible();
    await expect(bouton).toHaveAttribute("aria-pressed", "false");
    if (tv) {
      await touche(page, "ArrowUp");
      for (let i = 0; i < 4; i++) await touche(page, "ArrowRight");
      await expect(bouton).toBeFocused();
      await touche(page, "Enter");
    } else await bouton.click();
    await expect(bouton).toHaveAttribute("aria-pressed", "true");
    // Disponible (Le Cercle de Craie), déjà demandé (Ondes Courtes) : masqués.
    for (const titre of ["Le Cercle de Craie", "Ondes Courtes"]) await expect(page.locator(".browse").getByText(titre)).toHaveCount(0);
    await expect(page.locator(".browse").getByText("Eclipse Totale").first()).toBeVisible();
    await ouvrir(page, info, "grille");
    await expect(bouton).toHaveAttribute("aria-pressed", "true");
  });

  test("retour d'une fiche : même tri, mêmes titres, même endroit", async ({ page }, info) => {
    test.skip(info.project.name === "tv");
    await ouvrir(page, info, "grille");
    await choisir(page, "Trier par", "title");
    await expect(async () => {
      await page.locator(".content").evaluate((e) => (e.scrollTop = e.scrollHeight));
      expect(await cartes(page).count()).toBe(46);
    }).toPass();
    // Celui qu'on ouvre est à l'écran : la page ne bouge plus d'ici au clic.
    await cartes(page).last().locator("a, button").first().hover();
    const avant = await page.locator(".content").evaluate((e) => e.scrollTop);
    await cartes(page).last().locator("a, button").first().click();
    await expect(page.locator(".browse")).toHaveCount(0);
    await retour(page);
    await expect(cartes(page)).toHaveCount(46);
    await expect(page.getByRole("combobox", { name: "Trier par" })).toHaveValue("title");
    await expect.poll(async () => Math.abs((await page.locator(".content").evaluate((e) => e.scrollTop)) - avant)).toBeLessThan(60);
  });

  test("téléphone : le panneau des filtres couvre les onglets, et Retour le ferme", async ({ page }, info) => {
    test.skip(info.project.name !== "telephone");
    await ouvrir(page, info, "grille");
    await filtres(page).click();
    const panneau = page.getByRole("group", { name: "Filtres" });
    await expect(panneau).toBeVisible();
    await expect.poll(() => panneau.evaluate((e) => Math.round(e.getBoundingClientRect().bottom) - innerHeight)).toBe(0);
    expect(await panneau.evaluate((e) => e.contains(document.elementFromPoint(innerWidth / 2, innerHeight - 6)))).toBe(true);
    await page.goBack();
    await expect(panneau).toHaveCount(0);
    await expect(page.locator(".browse")).toBeVisible();
  });
});

test.describe("Découvrir au téléviseur", () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== "tv"));

  test("« Tout voir » au bout de la rangée, genres et studios à la télécommande", async ({ page }, info) => {
    await ouvrir(page, info, "decouvrir");
    const choisie = page.locator(".tv-rows .card:focus");
    await expect(choisie).toBeVisible();
    for (let i = 0; i < 3; i++) await touche(page, "ArrowDown");
    await expect(page.locator("section.active h2")).toHaveText("Films populaires");
    for (let i = 0; i < 12; i++) await touche(page, "ArrowRight");
    await expect(choisie).toHaveText("Tout voir");
    for (let i = 0; i < 2; i++) await touche(page, "ArrowDown");
    await expect(page.locator("section.active h2")).toHaveText("Films par genre");
    await expect(choisie).toHaveAttribute("aria-label", "Action");
    // Le cadre de la sélection tient dans la rangée.
    const [cadre, rangee] = await choisie.evaluate((e) => [e.getBoundingClientRect().left - 6, e.closest(".viewport")!.getBoundingClientRect().left]);
    expect(cadre).toBeGreaterThanOrEqual(rangee);
    await touche(page, "ArrowDown");
    await expect(page.locator("section.active h2")).toHaveText("Studios");
    await touche(page, "ArrowRight");
    await touche(page, "Enter");
    await expect(page.locator(".browse h1")).toHaveText("Production Imaginaire");
    expect(await dernier(page)).toMatchObject({ mediaType: "movie", company: 2 });
  });

  test("genres trop longs à venir : la page s'affiche sans eux", async ({ page }, info) => {
    await page.addInitScript(() => {
      (window as unknown as { __demoHooks: object }).__demoHooks = { seerr_discover_genres: { delay: 60_000 } };
    });
    await ouvrir(page, info, "decouvrir");
    await expect(page.locator(".tv-rows")).toBeVisible({ timeout: 15_000 });
    expect(await page.locator(".tv-rows h2").allTextContents()).not.toContain("Films par genre");
    expect(await page.locator(".tv-rows h2").allTextContents()).toContain("Studios");
  });

  test("les choix restent au-dessus de la grille", async ({ page }, info) => {
    await ouvrir(page, info, "grille");
    await expect(page.locator(".tv-grid .cell:focus, .cell:focus")).toBeVisible();
    await touche(page, "ArrowUp");
    await expect(page.locator(".tv-bar :focus")).toHaveCount(1);
    await touche(page, "Enter");
    await touche(page, "ArrowDown");
    await touche(page, "Enter");
    await expect.poll(async () => (await dernier(page)).sort).toBe("newest");
  });
});
