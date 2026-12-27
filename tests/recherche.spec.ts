// Recherche : les résultats rangés par type, une rangée chacun (et pas de rangée vide).
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir, touche } from "./outils";

test("recherche : une rangée Films, une rangée Séries, pas de rangée Musique sans musique", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même page partout ; la saisie se fait ici dans le champ du haut");
  await ouvrir(page, info, "vide");
  const champ = page.getByPlaceholder(/Rechercher un film/);
  await champ.fill("le"); // (la recherche part à partir de deux lettres)
  const titres = page.locator("section h2");
  await expect(titres.filter({ hasText: /^Films$/ }).first()).toBeVisible();
  await expect(titres.filter({ hasText: /^Séries$/ }).first()).toBeVisible();
  await expect(titres.filter({ hasText: /^Musique$/ })).toHaveCount(0);
});

test("TV : la recherche reste en revenant sur sa page, et OK sur le champ le vide pour en taper une nouvelle", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur : le champ s'ouvre avec OK");
  await ouvrir(page, info, "vide");
  const rechercher = page.locator("aside nav .item", { hasText: "Rechercher" });
  await rechercher.focus();
  await touche(page, "Enter");
  const champ = page.getByPlaceholder(/Rechercher un film/);
  await expect(champ).toBeFocused();
  // OK ouvre le champ (clavier de la TV), puis la saisie.
  await touche(page, "Enter");
  await champ.pressSequentially("le");
  const films = page.locator("section h2").filter({ hasText: /^Films$/ }).first();
  await expect(films).toBeVisible();

  // On consulte un résultat : le champ garde la recherche.
  await touche(page, "ArrowDown");
  await expect(champ).not.toBeFocused();
  await expect(champ).toHaveValue("le");

  // De retour sur le champ, OK le vide ; les résultats restent jusqu'à la nouvelle saisie.
  await champ.focus();
  await touche(page, "Enter");
  await expect(champ).toHaveValue("");
  await expect(films).toBeVisible();
  await champ.pressSequentially("ma");
  await expect(champ).toHaveValue("ma");
});

type Spy = { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> }; calls: [string, Record<string, unknown>][] };
/** Note chaque commande envoyée au moteur, avec ses arguments ; Seerr rend un film et une série absents, et un film
 *  déjà disponible. */
async function espionner(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as Spy;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.calls = [];
    w.__TAURI_INTERNALS__.invoke = async (c, a, o) => {
      w.calls.push([c, (a ?? {}) as Record<string, unknown>]);
      const r = await invoke(c, a, o);
      if (c !== "seerr_search") return r;
      const un = (r as Record<string, unknown>[])[0];
      return [
        { ...un, tmdbId: 901, mediaType: "movie", title: "Film absent", status: 1 },
        { ...un, tmdbId: 902, mediaType: "tv", title: "Série absente", status: 1 },
        { ...un, tmdbId: 903, mediaType: "movie", title: "Film disponible", status: 5 },
      ];
    };
  });
}
const appels = (page: Page, cmd: string) =>
  page.evaluate((cmd) => (window as unknown as Spy).calls.filter(([c]) => c === cmd).map(([, a]) => a), cmd);
const champ = (page: Page) => page.locator('main > header input[type="search"]');
const menu = (page: Page, nom: string) => page.locator("aside nav .item", { hasText: nom }).first();
const rangees = (page: Page) => page.locator("main section h2");

test("dans une bibliothèque de films : ses films, et ceux à demander ; le menu Rechercher cherche partout", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "la barre du haut d'une bibliothèque n'existe que sur ordinateur");
  await ouvrir(page, info, "vide");
  await espionner(page);
  await menu(page, "Films").click();
  await expect(champ(page)).toHaveAttribute("placeholder", "Rechercher dans Films…");
  await champ(page).pressSequentially("le");
  await expect(page.getByText("Dans Films", { exact: true })).toBeVisible();
  // Une rangée pour la bibliothèque, une pour Seerr : que des films.
  await expect(rangees(page)).toHaveText(["Films", "Films"]);
  await expect(page.locator(".title", { hasText: "Film absent" })).toBeVisible();
  await expect(page.locator(".title", { hasText: "Série absente" })).toHaveCount(0);
  expect(await appels(page, "plex_search")).toEqual([]);
  expect(await appels(page, "plex_search_section")).toEqual([{ key: "1", kind: "movie", query: "le" }]);
  // Le menu garde la bibliothèque allumée, et la saisie continue dans la même.
  await expect(menu(page, "Films")).toHaveAttribute("aria-current", "page");
  await expect(menu(page, "Rechercher")).not.toHaveAttribute("aria-current");
  await champ(page).pressSequentially("s");
  await expect.poll(() => appels(page, "plex_search_section")).toHaveLength(2);

  // « Chercher partout » : juste à droite du champ, à la même hauteur et sur la même ligne.
  const [zone, bouton] = [(await page.locator("main > header .search").boundingBox())!, (await page.getByRole("button", { name: "Chercher partout" }).boundingBox())!];
  expect([bouton.y, bouton.height]).toEqual([zone.y, zone.height]);
  expect(bouton.x - (zone.x + zone.width)).toBe(12);

  // Il garde le texte ; retour revient à la bibliothèque.
  await page.getByRole("button", { name: "Chercher partout" }).click();
  await expect(page.getByText("Dans ta bibliothèque")).toBeVisible();
  await expect(champ(page)).toHaveValue("les");
  await expect(page.locator(".title", { hasText: "Série absente" })).toBeVisible();
  expect(await appels(page, "plex_search")).toEqual([{ query: "les" }]);
  await expect(menu(page, "Rechercher")).toHaveAttribute("aria-current", "page");

  // Une autre bibliothèque : le champ est vide et cherche chez elle.
  await menu(page, "Séries TV").click();
  await expect(champ(page)).toHaveValue("");
  await expect(champ(page)).toHaveAttribute("placeholder", "Rechercher dans Séries TV…");
  await champ(page).pressSequentially("le");
  await expect(rangees(page)).toHaveText(["Séries", "Séries"]);
  await expect(page.locator(".title", { hasText: "Série absente" })).toBeVisible();
  await expect(page.locator(".title", { hasText: "Film absent" })).toHaveCount(0);

  // Le menu Rechercher : vide, et partout.
  await menu(page, "Rechercher").click();
  await expect(champ(page)).toHaveValue("");
  await expect(champ(page)).toHaveAttribute("placeholder", /Rechercher un film/);
  await champ(page).pressSequentially("le");
  await expect(rangees(page).filter({ hasText: /^Séries$/ }).first()).toBeVisible();
  await expect(rangees(page).filter({ hasText: /^Films$/ }).first()).toBeVisible();
});

test("dans la musique : artistes, albums et morceaux, sans rien de Seerr", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "la barre du haut d'une bibliothèque n'existe que sur ordinateur");
  await ouvrir(page, info, "vide");
  await espionner(page);
  await menu(page, "Musique").click();
  await champ(page).pressSequentially("es");
  await expect(rangees(page)).toHaveText(["Artistes", "Albums", "Morceaux"]);
  await expect(page.getByText("Demande-le")).toHaveCount(0);
  // Pas de « ⋮ » sur les résultats ; le clic droit ouvre le même menu.
  const cartes = page.locator("main section .card");
  await expect(cartes.locator(".play").first()).toBeAttached();
  await expect(cartes.locator(".more")).toHaveCount(0);
  await cartes.first().click({ button: "right" });
  await expect(page.locator(".menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".menu")).toHaveCount(0);
  expect(await appels(page, "seerr_search")).toEqual([]);
  // D'une fiche, retour retrouve la recherche dans la bibliothèque, texte compris.
  await page.locator("main section .card .meta").first().click();
  await expect(page.locator(".page.detail")).toBeVisible();
  await page.getByRole("button", { name: "Retour" }).first().click();
  await expect(page.getByText("Dans Musique", { exact: true })).toBeVisible();
  await expect(champ(page)).toHaveValue("es");
});

test("dans la musique, « Apparaît dans » : les playlists d'un morceau, même sans autre résultat", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "la barre du haut d'une bibliothèque n'existe que sur ordinateur");
  await ouvrir(page, info, "vide");
  await espionner(page);
  await menu(page, "Musique").click();
  await champ(page).fill("lueur");
  await expect(rangees(page)).toHaveText(["Morceaux", "Apparaît dans"]);
  expect((await appels(page, "plex_playlists_with")).at(-1)).toMatchObject({ key: "3", query: "lueur" });
  const rangee = page.locator("main section").filter({ hasText: "Apparaît dans" });
  await rangee.locator(".card .meta").first().click();
  await expect(page.locator(".page.detail")).toBeVisible();
  // Rien nulle part : la phrase habituelle, sans rangée vide.
  await champ(page).fill("zzz");
  await expect(page.getByText("Aucun résultat pour « zzz ».")).toBeVisible();
  await expect(rangees(page)).toHaveCount(0);
  // Partout ou chez les films : aucune playlist demandée.
  const avant = (await appels(page, "plex_playlists_with")).length;
  await menu(page, "Films").click();
  await champ(page).fill("es");
  await expect(page.getByText("Dans Films", { exact: true })).toBeVisible();
  expect((await appels(page, "plex_playlists_with")).length).toBe(avant);
});

test("« Apparaît dans » seule, en retard ou refusée", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "la barre du haut d'une bibliothèque n'existe que sur ordinateur");
  const vide = page.getByText("Aucun résultat pour", { exact: false });
  // Un artiste de compilation : aucune page à son nom, mais une playlist.
  await ouvrir(page, info, "vide");
  await menu(page, "Musique").click();
  await champ(page).fill("invités");
  await expect(rangees(page)).toHaveText(["Apparaît dans"]);
  await expect(vide).toHaveCount(0);
  // Les playlists se font attendre : « Aucun résultat » ne s'affiche pas trop tôt.
  await ouvrir(page, info, "vide&playlists=lentes");
  await menu(page, "Musique").click();
  await champ(page).fill("zzz");
  await expect(page.getByText("Recherche…", { exact: true })).toBeVisible();
  await expect(vide).toHaveCount(0);
  await expect(vide).toBeVisible();
  // Le serveur les refuse : le reste s'affiche, et la recherche se termine.
  await ouvrir(page, info, "vide&playlists=hs");
  await menu(page, "Musique").click();
  await champ(page).fill("lueur");
  await expect(rangees(page)).toHaveText(["Morceaux"]);
  await champ(page).fill("zzz");
  await expect(vide).toBeVisible();
});

test("de fiche en fiche, la recherche reste dans la bibliothèque d'où l'on vient", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "la barre du haut n'existe que sur ordinateur");
  await ouvrir(page, info, "vide");
  await espionner(page);
  const fiche = page.locator(".page.detail");
  await menu(page, "Musique").click();
  await page.locator(".card:has(.sub .link) .title").first().click();
  await expect(fiche).toBeVisible();
  await expect(champ(page)).toHaveAttribute("placeholder", "Rechercher dans Musique…");
  // Une deuxième fiche depuis la première, puis la recherche : que de la musique.
  await page.locator(".info > .artist").click();
  await expect(page.locator(".detail .eyebrow").first()).toHaveText("Artiste");
  await expect(champ(page)).toHaveAttribute("placeholder", "Rechercher dans Musique…");
  await champ(page).pressSequentially("es");
  await expect(page.getByText("Dans Musique", { exact: true })).toBeVisible();
  expect(await appels(page, "plex_search")).toEqual([]);
  expect(await appels(page, "seerr_search")).toEqual([]);

  // Une série, de sa bibliothèque.
  await menu(page, "Séries TV").click();
  await page.locator("main .card .meta").first().click();
  await expect(fiche).toBeVisible();
  await expect(champ(page)).toHaveAttribute("placeholder", "Rechercher dans Séries TV…");
  // Depuis l'accueil, une fiche cherche partout.
  await menu(page, "Accueil").click();
  await page.locator("main .card .meta").first().click();
  await expect(fiche).toBeVisible();
  await expect(champ(page)).toHaveAttribute("placeholder", "Rechercher un film, une série, un artiste…");
});

test("fiche ouverte depuis la musique en cours : partout si l'on était chez les films, la musique si l'on y était", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "la barre du haut n'existe que sur ordinateur");
  await ouvrir(page, info, "musique");
  const titre = page.locator(".dock .title .link");
  await titre.click();
  await expect(page.locator(".detail .eyebrow").first()).toHaveText("Album");
  await expect(champ(page)).toHaveAttribute("placeholder", "Rechercher dans Musique…");
  await menu(page, "Films").click();
  await expect(champ(page)).toHaveAttribute("placeholder", "Rechercher dans Films…");
  await titre.click();
  await expect(page.locator(".detail .eyebrow").first()).toHaveText("Album");
  await expect(champ(page)).toHaveAttribute("placeholder", "Rechercher un film, une série, un artiste…");
});

test("dans Découvrir : seulement Seerr, films et séries, disponibles compris", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "la barre du haut n'existe que sur ordinateur");
  await ouvrir(page, info, "vide");
  await espionner(page);
  await menu(page, "Découvrir").click();
  await expect(champ(page)).toHaveAttribute("placeholder", "Rechercher dans Découvrir…");
  await champ(page).pressSequentially("abs");
  await expect(page.getByText("Dans Découvrir", { exact: true })).toBeVisible();
  await expect(rangees(page)).toHaveText(["Films", "Séries"]);
  await expect(page.locator(".title", { hasText: "Film absent" })).toBeVisible();
  await expect(page.locator(".title", { hasText: "Série absente" })).toBeVisible();
  // Déjà là : il se voit aussi, faute de bibliothèque au-dessus.
  await expect(page.locator(".title", { hasText: "Film disponible" })).toBeVisible();
  await expect(page.getByText("Demande-le")).toHaveCount(0);
  expect(await appels(page, "plex_search")).toEqual([]);
  expect(await appels(page, "plex_search_section")).toEqual([]);
  await expect(menu(page, "Découvrir")).toHaveAttribute("aria-current", "page");
  // Retour : Découvrir, le champ vide.
  await page.locator("main > header").getByRole("button", { name: "Retour" }).click();
  await expect(page.locator(".page.discover")).toBeVisible();
  await expect(champ(page)).toHaveValue("");
});

test("dans les téléchargements : la page se filtre au fil de la saisie", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "la barre du haut n'existe que sur ordinateur");
  await ouvrir(page, info, "vide&ordinateur");
  await espionner(page);
  await menu(page, "Films").click();
  await champ(page).pressSequentially("le");
  await menu(page, "Téléchargements").click();
  // Le texte cherché ailleurs ne filtre pas la page.
  await expect(champ(page)).toHaveValue("");
  await expect(champ(page)).toHaveAttribute("placeholder", "Rechercher dans Téléchargements…");
  const film = page.getByRole("button", { name: "Lire Le Phare" });
  const dossiers = page.locator(".page.downloads .group");
  await expect(film).toBeVisible();
  await expect(dossiers).toHaveCount(3);

  // Une série, sans son accent : ses deux saisons, fermées et entières.
  await champ(page).fill("marees");
  await expect(film).toHaveCount(0);
  await expect(dossiers).toHaveCount(2);
  await expect(dossiers.locator(".list")).toHaveCount(0);
  await dossiers.first().locator(".group-toggle").click();
  await expect(dossiers.first().locator(".row")).toHaveCount(6);
  await expect(page.getByRole("button", { name: "Tout supprimer" })).toHaveCount(1);

  // Un titre de la playlist : son dossier s'ouvre sur lui seul, sans proposer de tout supprimer.
  await champ(page).fill("titre 24");
  await expect(dossiers).toHaveCount(1);
  await expect(dossiers.locator(".row strong")).toHaveText(["Titre 24"]);
  await expect(page.getByRole("button", { name: "Tout supprimer" })).toHaveCount(0);
  // Un film.
  await champ(page).fill("phare");
  await expect(film).toBeVisible();
  await expect(dossiers).toHaveCount(0);
  // Rien : la page le dit. La recherche n'est jamais partie vers le serveur.
  await champ(page).fill("zzz");
  await expect(page.getByText("Aucun résultat pour « zzz ».")).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.locator(".page.downloads")).toBeVisible();
  expect(await appels(page, "plex_search")).toEqual([]);
  await page.getByRole("button", { name: "Chercher partout" }).click();
  await expect.poll(() => appels(page, "plex_search")).toEqual([{ query: "zzz" }]);
});

test("statistiques : ni retour ni recherche, la page commence en haut", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "ordinateur");
  await ouvrir(page, info, "stats");
  await expect(page.locator(".hero h1")).toBeVisible();
  await expect(page.locator("main > header")).toBeHidden();
  // Le bonjour est à la hauteur du logo du menu.
  const milieu = async (s: string) => { const b = (await page.locator(s).first().boundingBox())!; return b.y + b.height / 2; };
  expect(Math.abs((await milieu(".hero h1")) - (await milieu("aside .wordmark")))).toBeLessThan(4);
  // Ailleurs, la barre revient.
  await menu(page, "Découvrir").click();
  await expect(champ(page)).toBeVisible();
});
