// Téléchargements sur ordinateur (Windows, Linux, macOS) : le bouton Télécharger sur les fiches, la page
// Téléchargements dans le menu, et la lecture des fichiers de l'appareil par mpv, sans le serveur.
import { expect, type Page, test } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

// Ordinateur : fenêtre large (moteur de Chrome ou de Safari) ; le téléphone et le téléviseur ont leurs propres tests.
test.beforeEach(({}, info) => test.skip(appareil(info) !== "pc" && appareil(info) !== "safari"));

const demandes = (page: Page) => page.evaluate(() => (window as unknown as { __offlinePlays: unknown[] }).__offlinePlays);

test("ordinateur : la page Téléchargements est dans le menu, et mpv lit le film de l'appareil", async ({ page }, info) => {
  await ouvrir(page, info, "telechargements&ordinateur");
  await expect(page.locator("h1")).toHaveText("Téléchargements");
  await expect(page.locator("button.item", { hasText: "Téléchargements" })).toBeVisible();

  await page.getByRole("button", { name: "Lire Le Phare" }).click();
  await expect.poll(() => demandes(page)).toEqual([{ id: "film-1" }]);
  await expect(page.locator(".player-overlay, .overlay").first()).toBeAttached();
});

test("ordinateur : une playlist téléchargée se lit dans l'ordre, à partir du titre choisi", async ({ page }, info) => {
  await ouvrir(page, info, "telechargements&ordinateur");
  const playlist = page.locator(".groups .group").filter({ hasText: "Sur la route" });
  await playlist.locator(".group-toggle").click();
  await playlist.locator(".row").nth(2).getByRole("button", { name: "Lire Titre 3" }).click();
  const ids = Array.from({ length: 24 }, (_, i) => `pl-${i}`);
  await expect.poll(() => demandes(page)).toEqual([{ ids, index: 2 }]);
  // Toute la playlist, depuis le début.
  await playlist.getByRole("button", { name: "Lire Sur la route" }).click();
  await expect.poll(() => demandes(page)).toEqual([{ ids, index: 2 }, { ids, index: 0 }]);
});

test("ordinateur sans réseau : l'accueil mène aux téléchargements, toujours lisibles", async ({ page }, info) => {
  // Serveur injoignable (train, avion) dès le démarrage.
  await page.addInitScript(() => {
    (window as unknown as { __demoHooks: unknown }).__demoHooks = { plex_home: { error: "Serveur injoignable" } };
  });
  await ouvrir(page, info, "accueil&ordinateur");
  await page.getByRole("button", { name: "Mes téléchargements" }).click();
  await expect(page.locator("h1")).toHaveText("Téléchargements");
  await page.getByRole("button", { name: "Lire Le Phare" }).click();
  await expect.poll(() => demandes(page)).toEqual([{ id: "film-1" }]);
});

test("téléchargements : le dossier d'une saison montre la jaquette de la série, chaque épisode sa propre image", async ({ page }, info) => {
  await ouvrir(page, info, "telechargements&ordinateur&affiches");
  const saison = page.locator(".groups .group").filter({ hasText: "Les Marées · Saison 1" });
  await expect(saison.locator(".group-art img")).toHaveAttribute("src", /cover-show-1\.jpg$/);
  await saison.locator(".group-toggle").click();
  const images = await saison.locator(".row .art img").evaluateAll((els) => els.map((el) => decodeURIComponent((el as HTMLImageElement).src).split("/").pop()));
  expect(images).toEqual(Array.from({ length: 6 }, (_, i) => `ep-1-${i}.jpg`));
});

test("ordinateur : une playlist téléchargée garde la pochette de l'album de chaque titre, et son image pour son dossier", async ({ page }, info) => {
  await ouvrir(page, info, "vide&ordinateur");
  const { playlist, albums } = await page.evaluate(async () => {
    const invoke = (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__.invoke;
    const offline = await import("/src/lib/offline.svelte.ts");
    await offline.checkOfflineAllowed();
    const playlist = ((await invoke("plex_playlists", {})) as { ratingKey: string; poster: string }[])[0];
    const albums = (await invoke("music_queue", { ratingKey: playlist.ratingKey })) as { tracks: { cover: string; albumKey: string }[] };
    await offline.downloadMusic(playlist as never);
    return { playlist, albums: albums.tracks };
  });
  // Trois albums différents dans la playlist : trois pochettes, et l'image de la playlist pour chaque titre.
  expect(new Set(albums.map((t) => t.cover)).size).toBe(3);
  const images = ((await demandes(page)) as { images?: string[][] }[]).flatMap((d) => d.images ?? []);
  expect(images).toEqual(albums.map((t) => [t.cover, playlist.poster]));
});

test("téléchargements : la pochette d'un titre de musique est carrée, l'image d'un épisode en 16/9", async ({ page }, info) => {
  await ouvrir(page, info, "telechargements&ordinateur");
  const playlist = page.locator(".groups .group").filter({ hasText: "Sur la route" });
  await playlist.locator(".group-toggle").click();
  const titre = (await playlist.locator(".row .art").first().boundingBox())!;
  expect(Math.round(titre.width)).toBe(Math.round(titre.height));
  const saison = page.locator(".groups .group").filter({ hasText: "Les Marées · Saison 1" });
  await saison.locator(".group-toggle").click();
  const episode = (await saison.locator(".row .art").first().boundingBox())!;
  expect(episode.width / episode.height).toBeCloseTo(16 / 9, 1);
});

test("ordinateur : Télécharger sur la fiche d'un film, avec le choix de la qualité", async ({ page }, info) => {
  await ouvrir(page, info, "fiche&ordinateur");
  const telecharger = page.locator(".actions .download > .btn");
  await expect(telecharger).toBeVisible();
  await telecharger.click();
  await page.getByRole("menuitem", { name: /720p/ }).click();
  await expect.poll(async () => ((await demandes(page)) as { add?: string[] }[]).some((d) => d.add?.[0]?.endsWith(":720"))).toBe(true);
});

test("navigateur sans système connu : ni bouton Télécharger, ni page Téléchargements", async ({ page }, info) => {
  await ouvrir(page, info, "fiche");
  await expect(page.locator(".actions .btn.primary").first()).toBeVisible();
  await expect(page.locator(".actions .download")).toHaveCount(0);
  await expect(page.locator("button.item", { hasText: "Téléchargements" })).toHaveCount(0);
  // Ni dans le menu « ⋮ » du film.
  await page.locator(".actions").getByRole("button", { name: "Plus d'actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Lire" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Télécharger…" })).toHaveCount(0);
});

/** Ajouts demandés à l'appareil depuis l'ouverture de la page (« clé:qualité »), tous appels confondus. */
const ajouts = async (page: Page) => ((await demandes(page)) as { add?: string[] }[]).flatMap((d) => d.add ?? []);

/** Les épisodes d'une saison de la première série de la démo, et sa fiche ouverte. */
async function saison(page: Page, n: number) {
  const episodes = await page.evaluate(async (n) => {
    const invoke = (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__.invoke;
    const shows = ((await invoke("plex_search", { query: "" })) as { ratingKey: string; kind: string }[]).filter((m) => m.kind === "show");
    const seasons = (await invoke("plex_children", { ratingKey: shows[0].ratingKey })) as { ratingKey: string }[];
    const eps = (await invoke("plex_children", { ratingKey: seasons[n - 1].ratingKey })) as { ratingKey: string; watched: boolean }[];
    (await import("/src/lib/nav.svelte.ts")).go({ name: "item", ratingKey: seasons[n - 1].ratingKey });
    return eps;
  }, n);
  await expect(page.locator(".episode").first()).toBeVisible();
  return episodes;
}

test("ordinateur : Télécharger est un bouton rond, le dernier de la rangée, à droite de « ⋮ »", async ({ page }, info) => {
  await ouvrir(page, info, "fiche&ordinateur");
  const telecharger = page.getByRole("button", { name: "Télécharger", exact: true });
  await expect(telecharger).toBeVisible();
  await expect(telecharger).toHaveClass(/round/);
  await expect(telecharger).toHaveText("");
  // Dernier de la rangée, à droite des autres boutons ronds, et de leur taille.
  await expect(page.locator(".actions > :last-child")).toHaveClass(/download/);
  const plus = (await page.locator(".actions").getByRole("button", { name: "Plus d'actions" }).boundingBox())!;
  const rond = (await telecharger.boundingBox())!;
  expect(rond.x).toBeGreaterThan(plus.x + plus.width - 1);
  expect(Math.round(rond.width)).toBe(Math.round(plus.width));
  expect(Math.round(rond.height)).toBe(Math.round(plus.height));
  // Le choix de la qualité tient dans la fenêtre.
  await telecharger.click();
  const menu = (await page.locator(".download .menu").boundingBox())!;
  expect(menu.x + menu.width).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test("ordinateur : une saison entamée se télécharge sans ses épisodes déjà vus, puis le reste à la demande", async ({ page }, info) => {
  await ouvrir(page, info, "serie&ordinateur");
  const eps = await saison(page, 2);
  const vus = eps.filter((e) => e.watched).map((e) => e.ratingKey);
  const nonVus = eps.filter((e) => !e.watched).map((e) => e.ratingKey);
  expect(vus.length).toBeGreaterThan(0);

  await page.getByRole("button", { name: "Télécharger la saison" }).click();
  await expect(page.locator(".download .menu").getByText(`${eps.length} épisodes`, { exact: true })).toBeVisible();
  // « Non vus » est proposé d'abord (l'épisode en cours en fait partie).
  await expect(page.getByRole("radio", { name: `Non vus (${nonVus.length})` })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("radio", { name: `Tous (${eps.length})` })).toHaveAttribute("aria-checked", "false");
  await page.getByRole("menuitem", { name: /720p/ }).click();
  await expect.poll(() => ajouts(page)).toEqual(nonVus.map((k) => `${k}:720`));

  // L'avancement s'affiche sur le bouton ; le reste (les épisodes vus) se télécharge ensuite, sans rien choisir d'autre.
  const bouton = page.getByRole("button", { name: /Téléchargement… 0 %/ });
  await expect(bouton).toBeVisible();
  await bouton.click();
  await expect(page.getByText(`Encore ${vus.length} épisodes à télécharger`)).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(0);
  await page.getByRole("menuitem", { name: /Original/ }).click();
  await expect.poll(() => ajouts(page)).toEqual([...nonVus.map((k) => `${k}:720`), ...vus.map((k) => `${k}:original`)]);
});

test("ordinateur : toute une série, ou seulement ce qui reste à voir", async ({ page }, info) => {
  await ouvrir(page, info, "serie&ordinateur");
  await page.getByRole("button", { name: "Télécharger la série" }).click();
  // Les épisodes de chaque saison, demandés au serveur à l'ouverture.
  const tous = page.getByRole("radio", { name: /^Tous \(\d+\)$/ });
  await expect(tous).toBeVisible();
  const total = Number((await tous.textContent())!.match(/\d+/)![0]);
  const nonVus = page.getByRole("radio", { name: /^Non vus \(\d+\)$/ });
  const restants = Number((await nonVus.textContent())!.match(/\d+/)![0]);
  expect(restants).toBeLessThan(total);
  await tous.click();
  await expect(tous).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitem", { name: /1080p/ }).click();
  await expect.poll(async () => (await ajouts(page)).length).toBe(total);
  expect((await ajouts(page)).every((a) => a.endsWith(":1080"))).toBe(true);
});

test("ordinateur : un seul épisode se télécharge depuis son menu « ⋮ », puis s'y supprime", async ({ page }, info) => {
  await ouvrir(page, info, "serie&ordinateur");
  const eps = await saison(page, 1);
  const cinquieme = page.locator(".episode").nth(4);
  await cinquieme.getByRole("button", { name: "Plus d'actions" }).click();
  await page.getByRole("menuitem", { name: "Télécharger…" }).click();
  // Le même menu propose alors la qualité.
  await expect(page.getByText("Qualité du fichier sur l'appareil")).toBeVisible();
  await page.getByRole("menuitem", { name: /1080p/ }).click();
  await expect.poll(() => ajouts(page)).toEqual([`${eps[4].ratingKey}:1080`]);
  // L'image de l'épisode, et la jaquette de sa série pour son dossier.
  const { thumb, poster } = eps[4] as unknown as { thumb: string; poster: string };
  expect(thumb).not.toBe(poster);
  expect(((await demandes(page)) as { images?: string[][] }[]).flatMap((d) => d.images ?? [])).toEqual([[thumb, poster]]);
  await expect(page.locator(".menu[role=menu]")).toHaveCount(0);

  await cinquieme.getByRole("button", { name: "Plus d'actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Télécharger…" })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Supprimer le téléchargement" }).click();
  await cinquieme.getByRole("button", { name: "Plus d'actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Télécharger…" })).toBeVisible();
});

test("compte sans le droit de télécharger : aucun bouton, ni menu, ni page Téléchargements", async ({ page }, info) => {
  await ouvrir(page, info, "serie&ordinateur&sans-droit&aucun-telechargement");
  await expect(page.getByRole("button", { name: /Reprendre/ })).toBeVisible();
  // Le droit est redemandé au serveur au démarrage : on laisse à la réponse le temps d'arriver.
  await page.waitForTimeout(500);
  await expect(page.locator(".actions .download")).toHaveCount(0);
  await expect(page.locator("button.item", { hasText: "Téléchargements" })).toHaveCount(0);
  await saison(page, 2);
  await expect(page.locator(".actions .download")).toHaveCount(0);
  await page.locator(".episode").nth(4).getByRole("button", { name: "Plus d'actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Lire" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Télécharger…" })).toHaveCount(0);
});

test("droit retiré après des téléchargements : plus rien, même avec des titres sur l'appareil", async ({ page }, info) => {
  // Le droit était donné au dernier démarrage (gardé pour l'hors-ligne), le serveur répond maintenant qu'il ne l'est plus.
  await page.addInitScript(() => localStorage.setItem("maku.offlineAllowed", "1"));
  await ouvrir(page, info, "serie&ordinateur&sans-droit");
  await expect(page.getByRole("button", { name: /Reprendre/ })).toBeVisible();
  await expect(page.locator("button.item", { hasText: "Téléchargements" })).toHaveCount(0);
  await expect(page.locator(".actions .download")).toHaveCount(0);
  // La page elle-même, ouverte avant le retrait du droit, ne montre rien non plus.
  await page.evaluate(async () => (await import("/src/lib/nav.svelte.ts")).go({ name: "downloads" }));
  await expect(page.locator("h1", { hasText: "Téléchargements" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Lire Le Phare" })).toHaveCount(0);
});

test("sans réseau, sans le droit : l'accueil ne propose pas les téléchargements", async ({ page }, info) => {
  await page.addInitScript(() => {
    (window as unknown as { __demoHooks: unknown }).__demoHooks = { plex_home: { error: "Serveur injoignable" } };
  });
  await ouvrir(page, info, "accueil&ordinateur&sans-droit");
  await expect(page.getByText("Serveur injoignable")).toBeVisible();
  await expect(page.getByRole("button", { name: "Mes téléchargements" })).toHaveCount(0);
});
