// Petits défauts : un rechargement raté ne remplace pas la page affichée, la tête de lecture tenue ne saute pas, et
// ce que Maku garde par bibliothèque ou par fiche ne passe pas d'un serveur ou d'un profil à l'autre.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir, retour } from "./outils";

type Invoke = (cmd: string, args?: unknown) => Promise<unknown>;
const invoke = <T>(page: Page, cmd: string, args: unknown = {}) =>
  page.evaluate(([cmd, args]) => (window as unknown as { __TAURI_INTERNALS__: { invoke: Invoke } }).__TAURI_INTERNALS__.invoke(cmd as string, args), [cmd, args]) as Promise<T>;

/** Événement du Rust (fin d'une lecture, position de mpv…). */
const evenement = (page: Page, event: string, payload: unknown) => invoke(page, "plugin:event|emit", { event, payload });

/** Le serveur met `delay` ms à répondre à `cmd`, ou échoue avec `error`. */
const serveur = (page: Page, cmd: string, hook: { delay?: number; error?: string } | null) =>
  page.evaluate(
    ([cmd, hook]) => {
      const w = window as unknown as { __demoHooks?: Record<string, unknown> };
      const hooks = { ...w.__demoHooks };
      if (hook) hooks[cmd as string] = hook;
      else delete hooks[cmd as string];
      w.__demoHooks = hooks;
    },
    [cmd, hook] as const,
  );

const module = <T>(page: Page, path: string, code: string, arg: unknown = null) =>
  page.evaluate(
    async ([path, code, arg]) => {
      const m = await import(/* @vite-ignore */ path as string);
      return new Function("m", "arg", code as string)(m, arg);
    },
    [path, code, arg],
  ) as Promise<T>;

test("accueil : un rechargement raté après une lecture garde la page, avec un message", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même page sur tous les appareils");
  await ouvrir(page, info, "vide");
  const cartes = page.locator("main .card");
  await expect(cartes.first()).toBeVisible();
  const avant = await cartes.count();
  // Fin d'une lecture, alors que le serveur ne répond plus.
  await serveur(page, "plex_home", { error: "error sending request for url (http://serveur.example:32400/hubs)" });
  await evenement(page, "player-stopped", "x");
  await expect(page.locator(".toasts .toast")).toHaveCount(1);
  // L'accueil est toujours là, entier : pas de carte d'erreur à sa place.
  expect(await cartes.count()).toBe(avant);
  await expect(page.locator("main .notice.error, main .error-card")).toHaveCount(0);
  // Le serveur revenu, un nouveau rechargement passe sans rien laisser derrière.
  await serveur(page, "plex_home", null);
  await evenement(page, "player-stopped", "x");
  await page.waitForTimeout(400);
  expect(await cartes.count()).toBe(avant);
});

test("fiche : un rechargement raté après une lecture garde la fiche, avec un message", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même page sur tous les appareils");
  await ouvrir(page, info, "fiche");
  const fiche = page.locator(".page.detail");
  await expect(fiche).toBeVisible();
  const titre = await fiche.locator("h1").first().textContent();
  await serveur(page, "plex_metadata", { error: "error sending request for url (http://serveur.example:32400/library/metadata/1)" });
  await evenement(page, "player-stopped", "x");
  await expect(page.locator(".toasts .toast")).toHaveCount(1);
  await expect(fiche).toBeVisible();
  expect(await fiche.locator("h1").first().textContent()).toBe(titre);
});

test("lecteur : la tête de lecture tenue ne revient pas à la position de la lecture", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "barre de progression à la souris");
  await ouvrir(page, info, "lecteur");
  const position = () => module<number>(page, "/src/lib/player.svelte.ts", "return m.player.position;");
  // Sans rien tenir, la position suit la lecture.
  await evenement(page, "player-prop", { name: "time-pos", data: 100 });
  await expect.poll(position).toBe(100);
  // On tient la tête de lecture à 1 000 s : la lecture, qui continue, ne la ramène pas.
  const barre = page.locator(".overlay .bar, .overlay .seek, .overlay [role=slider]").first();
  await barre.dispatchEvent("pointerdown", { pointerId: 1, clientX: 400, clientY: 700, bubbles: true }).catch(() => {});
  await module(page, "/src/lib/player.svelte.ts", "m.player.scrubbing = true; m.player.position = 1000;");
  await evenement(page, "player-prop", { name: "time-pos", data: 101 });
  await evenement(page, "player-prop", { name: "time-pos", data: 102 });
  await page.waitForTimeout(200);
  expect(await position()).toBe(1000);
  // Relâchée : la position suit de nouveau la lecture.
  await module(page, "/src/lib/player.svelte.ts", "m.player.scrubbing = false;");
  await evenement(page, "player-prop", { name: "time-pos", data: 1001 });
  await expect.poll(position).toBe(1001);
});

test("bibliothèque : le filtre et le tri sont gardés par serveur, pas seulement par numéro de bibliothèque", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même règle sur tous les appareils");
  await ouvrir(page, info, "vide");
  const resultat = await module<Record<string, unknown>>(
    page,
    "/src/lib/libraryView.svelte.ts",
    `
    const nav = arg;
    const tri = { flag: null, value: null, sort: "year", desc: true };
    return (async () => {
      const { nav } = await import("/src/lib/nav.svelte.ts");
      const out = {};
      // Un choix gardé avant ce rangement, sous le seul numéro de la bibliothèque.
      localStorage.setItem("maku.libraryView", JSON.stringify({ "2": { flag: "unwatched", value: null, sort: null, desc: false } }));
      nav.serverId = "plex:a";
      m.saveView("1", tri);
      out.aSurA = m.loadView("1").sort;
      // Il revient au premier serveur qui ouvre la bibliothèque…
      out.ancienSurA = m.loadView("2").flag;
      nav.serverId = "plex:b";
      // … et à lui seul : l'autre serveur, qui a aussi une bibliothèque « 1 » et « 2 », part de zéro.
      out.aSurB = m.loadView("1").sort;
      out.ancienSurB = m.loadView("2").flag;
      m.saveView("1", { ...tri, sort: "title", desc: false });
      nav.serverId = "plex:a";
      out.aApresB = m.loadView("1").sort;
      out.cles = Object.keys(JSON.parse(localStorage.getItem("maku.libraryView"))).sort();
      nav.serverId = "plex:demo";
      return out;
    })();
    `,
  );
  expect(resultat).toEqual({
    aSurA: "year",
    ancienSurA: "unwatched",
    aSurB: null,
    ancienSurB: null,
    aApresB: "year",
    cles: ["plex:a/1", "plex:a/2", "plex:b/1"],
  });
});

test("fiche gardée en mémoire : oubliée quand le serveur ou le profil change", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même règle sur tous les appareils");
  await ouvrir(page, info, "fiche");
  const fiche = page.locator(".page.detail");
  await expect(fiche).toBeVisible();
  const cle = await module<string>(page, "/src/lib/nav.svelte.ts", "return m.nav.view.ratingKey;");
  const aller = (vue: object) => module(page, "/src/lib/nav.svelte.ts", "m.go(arg);", vue);
  // Le serveur met 1,5 s à redonner la fiche : seule la mémoire peut l'afficher tout de suite.
  await serveur(page, "plex_metadata", { delay: 1500 });
  await aller({ name: "home" });
  await aller({ name: "item", ratingKey: cle });
  await expect(fiche, "fiche gardée en mémoire au retour").toBeVisible({ timeout: 500 });
  // Changement de profil ou de serveur : la même fiche, redemandée, n'est plus affichée depuis la mémoire.
  await aller({ name: "home" });
  await module(page, "/src/lib/nav.svelte.ts", "m.scopeChanged();");
  await aller({ name: "item", ratingKey: cle });
  await page.waitForTimeout(400);
  await expect(fiche).toHaveCount(0);
  await expect(fiche).toBeVisible({ timeout: 4000 });
});

test("accueil gardé en mémoire : affiché aussitôt au retour d'une fiche, puis remis à jour ; oublié quand le serveur change", async ({ page }, info) => {
  await ouvrir(page, info, "vide");
  const attente = page.locator(".hero-skeleton");
  const accueil = await invoke<{ onDeck: { title: string; ratingKey: string }[]; recentlyAdded: { ratingKey: string }[] }>(page, "plex_home");
  // Les titres à suivre : cinq à la première visite (cartes de la télé, fonds du bandeau ailleurs).
  const suivre =
    appareil(info) === "tv"
      ? page.locator(accueil.onDeck.map((i) => `main [data-key="${i.ratingKey}"]`).join(", "))
      : page.locator(".hero .slide-bg");
  await expect(suivre).toHaveCount(5);
  // Le dernier ajout de la première bibliothèque, dans sa rangée de l'accueil.
  const ajouts = await invoke<{ items: { ratingKey: string }[] }>(page, "plex_section_items", { key: "1", start: 0, size: 24, sort: "addedAt:desc" });
  const ajout = page.locator(`main [data-key="${ajouts.items[0].ratingKey}"]`);
  await expect(ajout).toHaveCount(1);
  // Un titre de la rangée des tendances (Seerr).
  const tendances = await invoke<{ title: string; status: number; mediaType: string; tmdbId: number }[]>(page, "seerr_trending");
  const demandable = tendances.find((m) => m.status !== 5)!;
  const tendance =
    appareil(info) === "tv"
      ? page.locator(`main [data-key="${demandable.mediaType}${demandable.tmdbId}"]`)
      : page.locator("main").getByText(demandable.title, { exact: true }).first();
  await expect(tendance).toBeAttached();
  const aller = (vue: object) => module(page, "/src/lib/nav.svelte.ts", "m.go(arg);", vue);
  const revenir = () => retour(page);
  const fiche = { name: "item", ratingKey: accueil.recentlyAdded[0].ratingKey };
  await aller(fiche);
  await expect(suivre).toHaveCount(0);
  await expect(ajout).toHaveCount(0);
  // Le serveur met 3 s à redonner l'accueil, qui a changé entre-temps : seule la mémoire peut l'afficher tout de suite.
  for (const cmd of ["plex_home", "plex_section_items", "seerr_trending"]) await serveur(page, cmd, { delay: 3000 });
  await page.evaluate(() => ((window as unknown as { __accueilSuivant: boolean }).__accueilSuivant = true));
  await revenir();
  await expect(suivre, "accueil gardé en mémoire au retour").toHaveCount(5, { timeout: 1500 });
  await expect(ajout).toHaveCount(1, { timeout: 1000 });
  await expect(tendance).toBeAttached({ timeout: 1000 });
  await expect(attente).toHaveCount(0);
  // … puis la réponse du serveur le remplace : le titre fini n'y est plus.
  await expect(suivre).toHaveCount(4, { timeout: 6000 });
  await expect(ajout).toHaveCount(0, { timeout: 6000 });
  // Changement de profil ou de serveur : l'accueil n'est plus affiché depuis la mémoire.
  await aller(fiche);
  await module(page, "/src/lib/nav.svelte.ts", "m.scopeChanged();");
  await revenir();
  await expect(attente).toBeAttached({ timeout: 1500 });
  await expect(attente).toHaveCount(0, { timeout: 6000 });
});

test("accueil : un rechargement qui redonne le même contenu ne redessine rien", async ({ page }, info) => {
  await ouvrir(page, info, "vide");
  await expect(page.locator("main [data-key]").first()).toBeAttached();
  await page.waitForTimeout(800);
  await page.evaluate(() => {
    const w = window as unknown as { __redessine: number; __cartes: number };
    w.__redessine = w.__cartes = 0;
    new MutationObserver((l) => {
      w.__redessine += l.length;
      // Une carte dont le titre a été remplacé, même par un titre identique, voit ses repères réécrits.
      w.__cartes += l.filter((r) => r.attributeName === "data-menu" || r.attributeName === "data-cell").length;
    }).observe(document.querySelector("main")!, { childList: true, subtree: true, attributes: true, characterData: true });
  });
  // Fin d'une lecture : l'accueil est redemandé au serveur, qui répond la même chose.
  await evenement(page, "player-stopped", null);
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => (window as unknown as { __redessine: number }).__redessine)).toBe(0);
  // Retour d'une fiche : l'accueil sort de la mémoire, puis le serveur redonne la même chose, rangées et tendances
  // comprises. Le bandeau et les rangées s'installent, mais aucune carte n'est refaite.
  await module(page, "/src/lib/nav.svelte.ts", "m.go(arg);", { name: "item", ratingKey: "m7" });
  await expect(page.locator("main [data-key]").first()).toBeAttached();
  for (const cmd of ["plex_home", "plex_section_items", "seerr_trending"]) await serveur(page, cmd, { delay: 2000 });
  await retour(page);
  // La télé finit de poser ses rangées ; les réponses du serveur arrivent ensuite.
  await page.waitForTimeout(700);
  await page.evaluate(() => ((window as unknown as { __cartes: number }).__cartes = 0));
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => (window as unknown as { __cartes: number }).__cartes)).toBe(0);
  // Le contenu a changé : l'accueil suit.
  await page.evaluate(() => ((window as unknown as { __accueilSuivant: boolean }).__accueilSuivant = true));
  for (const cmd of ["plex_home", "plex_section_items", "seerr_trending"]) await serveur(page, cmd, null);
  await page.evaluate(() => ((window as unknown as { __redessine: number }).__redessine = 0));
  await evenement(page, "player-stopped", null);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __redessine: number }).__redessine)).toBeGreaterThan(0);
});
