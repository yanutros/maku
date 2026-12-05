// « Rechercher des sous-titres » pendant la lecture, comme dans Plex : une langue, le texte cherché (le nom du fichier),
// les résultats du fournisseur du serveur avec leurs téléchargements ; le sous-titre choisi est ajouté au titre sur le
// serveur, puis la vidéo repart au même endroit avec lui.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir, touche } from "./outils";

/** Note les lectures relancées (`play`), les choix de piste retenus (`remember_track`) et les commandes du lecteur. */
async function noterAppels(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> }; appels: { cmd: string; args: unknown }[] };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.appels = [];
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      if (c === "play" || c === "remember_track" || c === "player_command") w.appels.push({ cmd: c, args: a });
      return invoke(c, a, o);
    };
  });
  return () => page.evaluate(() => (window as unknown as { appels: { cmd: string; args: Record<string, unknown> }[] }).appels);
}

const recherches = (page: Page) => page.evaluate(() => (window as unknown as { __subSearch?: Record<string, unknown>[] }).__subSearch ?? []);
const ajouts = (page: Page) => page.evaluate(() => (window as unknown as { __subAdd?: Record<string, unknown>[] }).__subAdd ?? []);

/** Ouvre le menu des sous-titres du lecteur (droit de chercher déjà connu). */
async function menuSousTitres(page: Page) {
  await expect.poll(() => page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player.subSearch)).not.toBeNull();
  await page.locator('.overlay .pill[aria-label="Sous-titres"]').first().click();
}

test("lecteur : chercher des sous-titres dans une autre langue, les ajouter et les afficher", async ({ page }, info) => {
  test.skip(appareil(info) === "tv" || appareil(info) === "safari", "à la souris et au doigt ; la télécommande a son test");
  await ouvrir(page, info, "lecteur");
  const appels = await noterAppels(page);
  const cle = await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player.ratingKey);
  await menuSousTitres(page);
  await page.locator(".overlay .menu button", { hasText: "Rechercher des sous-titres…" }).click();
  const panneau = page.getByRole("dialog", { name: "Rechercher des sous-titres" });
  await expect(panneau).toBeVisible();
  // Le nom du fichier proposé, et une première recherche en français (la langue de l'interface).
  await expect(panneau.locator('input[type="search"]')).toHaveValue("La.Derniere.Orbite.2026.1080p.WEB-DL.mkv");
  await expect(panneau.locator(".result")).toHaveCount(3);
  expect(await recherches(page)).toEqual([{ ratingKey: cle, mediaIndex: 0, language: "fr", query: "La.Derniere.Orbite.2026.1080p.WEB-DL.mkv" }]);
  // Comme Plex : le nom, « Français (SRT OpenSubtitles) » et le nombre de téléchargements.
  await expect(panneau.locator(".result").first()).toContainText("La.Derniere.Orbite.2026.1080p.WEB-DL.fr");
  await expect(panneau.locator(".result").first()).toContainText("Français (SRT OpenSubtitles)");
  await expect(panneau.locator(".result .downloads").first()).toHaveText(/2\s?496/);
  // Le portugais, pour un proche : nouvelle recherche dans cette langue.
  await panneau.locator(".lang select").selectOption("pt");
  await expect(panneau.locator(".result").first()).toContainText("Portugais (SRT OpenSubtitles)");
  expect((await recherches(page))[1]).toMatchObject({ language: "pt" });
  // Le texte modifié sert à la recherche suivante.
  await panneau.locator('input[type="search"]').fill("La Dernière Orbite");
  await panneau.locator('input[type="search"]').press("Enter");
  await expect.poll(async () => (await recherches(page)).length).toBe(3);
  expect((await recherches(page))[2]).toMatchObject({ language: "pt", query: "La Dernière Orbite" });
  // Une lettre ou une espace tapée dans le champ ne commande pas le film (« k » et Espace : pause, « f » : plein écran).
  await panneau.locator('input[type="search"]').press("k");
  await panneau.locator('input[type="search"]').press(" ");
  expect((await appels()).filter((a) => a.cmd === "player_command")).toEqual([]);
  // Choisir un résultat : ajouté au titre sur le serveur, la vidéo repart avec cette piste, au même endroit.
  await panneau.locator(".result").first().click();
  await expect(panneau).toBeHidden();
  await expect(page.getByText("Sous-titres ajoutés")).toBeVisible();
  expect(await ajouts(page)).toEqual([{ ratingKey: cle, mediaIndex: 0, id: "/demo/sous-titres/pt/0" }]);
  await expect.poll(async () => (await appels()).find((a) => a.cmd === "play")?.args).toMatchObject({ ratingKey: cle, subtitleStream: 50, startMs: (41 * 60 + 12) * 1000 });
  // Retenu comme un choix fait dans le menu : la langue reviendra à la lecture suivante.
  expect((await appels()).find((a) => a.cmd === "remember_track")?.args).toEqual({ ratingKey: cle, kind: "subtitle", stream: 50, lang: null });
});

test("lecteur : sans le droit d'ajouter des sous-titres, pas de recherche", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même menu partout");
  await ouvrir(page, info, "lecteur&sans-ajout");
  await expect.poll(() => page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player.subSearch)).not.toBeNull();
  await page.locator('.overlay .pill[aria-label="Sous-titres"]').first().click();
  await expect(page.locator(".overlay .menu button", { hasText: "Aucun" })).toBeVisible();
  await expect(page.locator(".overlay .menu button", { hasText: "Rechercher des sous-titres" })).toHaveCount(0);
});

test("lecteur : vidéo convertie par le serveur, la recherche est aussi au bout des pistes du serveur", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même menu partout");
  await ouvrir(page, info, "lecteur");
  await page.evaluate(async () => {
    const { player } = await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string);
    player.transcoded = true;
    player.serverSubs = [{ id: 3, label: "Français (SRT)", selected: false }];
  });
  await menuSousTitres(page);
  await expect(page.locator(".overlay .menu button", { hasText: "Français (SRT)" })).toBeVisible();
  await page.locator(".overlay .menu button", { hasText: "Rechercher des sous-titres…" }).click();
  await expect(page.getByRole("dialog", { name: "Rechercher des sous-titres" })).toBeVisible();
});

test("lecteur : Jellyfin et Emby cherchent d'après la fiche, sans champ de texte", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même panneau partout");
  await ouvrir(page, info, "lecteur&emby");
  await menuSousTitres(page);
  await page.locator(".overlay .menu button", { hasText: "Rechercher des sous-titres…" }).click();
  const panneau = page.getByRole("dialog", { name: "Rechercher des sous-titres" });
  await expect(panneau.locator(".result")).toHaveCount(3);
  await expect(panneau.locator('input[type="search"]')).toHaveCount(0);
  expect((await recherches(page))[0]).toMatchObject({ language: "fr", query: null });
  // Échap referme la recherche, sans quitter le film.
  await page.keyboard.press("Escape");
  await expect(panneau).toBeHidden();
  await expect(page.locator(".overlay")).toBeVisible();
});

test("téléviseur : la recherche de sous-titres se fait à la télécommande", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  await ouvrir(page, info, "lecteur");
  const appels = await noterAppels(page);
  await expect.poll(() => page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player.subSearch)).not.toBeNull();
  // Le menu des sous-titres, puis « Rechercher des sous-titres… », tout en bas.
  await page.locator('.overlay .pill[aria-label="Sous-titres"]').first().focus();
  await touche(page, "Enter");
  const entree = page.locator(".overlay .menu button", { hasText: "Rechercher des sous-titres…" });
  await entree.focus();
  // Même forme que les pistes au-dessus (le cadre de la sélection suit les coins du bouton) : arrondie partout.
  const forme = (el: Element) => {
    const s = getComputedStyle(el);
    return [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomRightRadius, s.borderBottomLeftRadius, s.borderTopWidth];
  };
  const piste = await entree.locator("xpath=preceding-sibling::button[1]").evaluate(forme);
  expect(piste[0]).not.toBe("0px");
  expect(await entree.evaluate(forme)).toEqual(piste);
  await touche(page, "Enter");
  const panneau = page.getByRole("dialog", { name: "Rechercher des sous-titres" });
  await expect(panneau).toBeVisible();
  // Panneau à droite, comme Plex ; la sélection part de la langue.
  const boite = await panneau.boundingBox();
  expect(boite!.x).toBeGreaterThan(1920 / 2);
  await expect(panneau.locator(".lang button")).toBeFocused();
  // La liste des langues s'ouvre sous le champ : le portugais, choisi à la télécommande.
  await touche(page, "Enter");
  const portugais = panneau.getByRole("option", { name: "Portugais", exact: true });
  for (let i = 0; i < 60 && !(await portugais.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("ArrowDown");
  // Loin dans la liste, la sélection reste à l'écran : la liste défile avec elle, sans sortir du panneau.
  const visible = () =>
    portugais.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const liste = el.closest("[role=listbox]")!.getBoundingClientRect();
      const cadre = el.closest("[role=dialog]")!.getBoundingClientRect();
      return r.top >= liste.top && r.bottom <= liste.bottom && liste.bottom <= cadre.bottom && r.bottom <= innerHeight;
    });
  await expect.poll(visible).toBe(true);
  await touche(page, "Enter");
  await expect(panneau.locator(".result").first()).toContainText("Portugais (SRT OpenSubtitles)");
  // Bas jusqu'aux résultats, OK sur le premier.
  for (let i = 0; i < 4 && !(await panneau.locator(".result").first().evaluate((el) => el === document.activeElement)); i++) await touche(page, "ArrowDown");
  await expect(panneau.locator(".result").first()).toBeFocused();
  await touche(page, "Enter");
  await expect(panneau).toBeHidden();
  await expect.poll(async () => (await appels()).find((a) => a.cmd === "play")?.args).toMatchObject({ subtitleStream: 50 });
});

test("téléviseur : Retour referme la recherche de sous-titres, le film continue", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  await ouvrir(page, info, "lecteur");
  await menuSousTitres(page);
  await page.locator(".overlay .menu button", { hasText: "Rechercher des sous-titres…" }).click();
  const panneau = page.getByRole("dialog", { name: "Rechercher des sous-titres" });
  await expect(panneau).toBeVisible();
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).nav.closePlayerMenu?.());
  await expect(panneau).toBeHidden();
  expect(await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player.active)).toBe(true);
});
