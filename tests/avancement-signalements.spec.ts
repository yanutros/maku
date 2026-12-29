// Avancement d'une demande (ce que Radarr ou Sonarr télécharge, par Seerr) et « Signaler un problème ».
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir, touche } from "./outils";

type Telechargement = { id: string; season: number | null; episode: number | null; is4k: boolean; size: number; sizeLeft: number; status: string; eta: string | null };
const un = (d: Partial<Telechargement>): Telechargement => ({ id: "a", season: null, episode: null, is4k: false, size: 1000, sizeLeft: 400, status: "downloading", eta: null, ...d });
const dans = (min: number) => new Date(Date.parse("2026-11-08T20:00:00+01:00") + min * 60_000).toISOString();

const resume = (page: Page, list: Telechargement[]) =>
  page.evaluate(async (list) => (await import("/src/lib/progress.svelte.ts" as string)).progressOf(list), list);

/** Maku revient à l'écran : l'avancement est relu sans attendre les 30 secondes. */
const revenir = (page: Page) => page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));

const affiche = (page: Page, titre: string) => page.locator(".card").filter({ hasText: titre }).first();

/** Ouvre une vue de Maku (fiche de Seerr, page Admin…). */
const aller = (page: Page, vue: object) =>
  page.evaluate(async (vue) => (await import("/src/lib/nav.svelte.ts" as string)).go(vue), vue);

test("avancement : pourcentage, temps restant et états", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "calcul, le même partout");
  await ouvrir(page, info, "decouvrir");
  expect(await resume(page, [])).toBeNull();
  expect(await resume(page, [un({ eta: dans(12) })])).toMatchObject({ state: "downloading", percent: 60, leftMs: 12 * 60_000, done: 600, total: 1000 });
  // Jamais 100 % avant la fin ; tout reçu, il reste à ranger le fichier.
  expect(await resume(page, [un({ sizeLeft: 1 })])).toMatchObject({ state: "downloading", percent: 99 });
  expect(await resume(page, [un({ sizeLeft: 0 })])).toMatchObject({ state: "importing", percent: 100, leftMs: null });
  // Une saison complète : un seul téléchargement, répété pour chaque épisode.
  const saison = [1, 2, 3].map((episode) => un({ id: "pack", season: 1, episode, eta: dans(30) }));
  expect(await resume(page, saison)).toMatchObject({ percent: 60, total: 1000, episodes: [{ episode: 1 }, { episode: 2 }, { episode: 3 }] });
  // Un épisode attend encore : la fin de l'ensemble n'est pas connue, on ne l'invente pas.
  const attente = await resume(page, [un({ eta: dans(6) }), un({ id: "b", sizeLeft: 1000, status: "queued" })]);
  expect(attente).toMatchObject({ state: "downloading", percent: 30, leftMs: null });
  // Le plus long des deux, sinon.
  expect(await resume(page, [un({ eta: dans(6) }), un({ id: "b", eta: dans(40) })])).toMatchObject({ leftMs: 40 * 60_000 });
  // Heure estimée déjà passée, taille inconnue, pause, téléchargement bloqué.
  expect(await resume(page, [un({ eta: dans(-5) })])).toMatchObject({ leftMs: null });
  expect(await resume(page, [un({ size: 0, sizeLeft: 0, status: "queued" })])).toMatchObject({ state: "queued", percent: 0 });
  expect(await resume(page, [un({ status: "paused" })])).toMatchObject({ state: "paused" });
  expect(await resume(page, [un({ status: "warning" })])).toMatchObject({ state: "blocked" });
});

test("avancement : sur les affiches de Découvrir, puis tenu à jour jusqu'à l'arrivée du titre", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "rangées de la télé à part");
  await ouvrir(page, info, "decouvrir&avancement");
  const film = affiche(page, "Mécanique Céleste");
  await expect(film.locator(".status")).toHaveText(/^62\s%$/);
  await expect(film.locator(".arriving")).toContainText("Encore 12 min");
  await expect(film.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "62");
  // Une série : le nombre d'épisodes, sans heure tant que l'un d'eux attend.
  await expect(affiche(page, "Archipel").locator(".arriving")).toHaveText("3 épisodes");
  // Les autres affiches ne changent pas.
  await expect(affiche(page, "Ondes Courtes").locator(".status")).toHaveText("Demandé");
  await expect(affiche(page, "Ondes Courtes").getByRole("progressbar")).toHaveCount(0);

  await revenir(page);
  await expect(film.locator(".status")).toHaveText(/^81\s%$/);
  await revenir(page);
  await expect(film.locator(".status")).toHaveText("Disponible");
  await expect(film.getByRole("progressbar")).toHaveCount(0);
  // Seuls les deux titres qui se téléchargent sont redemandés à Seerr ; arrivés, plus rien ne l'est.
  await revenir(page);
  await page.waitForTimeout(300);
  const demandes = await page.evaluate(() => (window as unknown as { __seerrProgress: number[] }).__seerrProgress);
  expect([...demandes].sort()).toEqual([501, 501, 505, 505]);
});

test("avancement : sur la fiche, la taille, l'heure prévue et chaque épisode", async ({ page }, info) => {
  await ouvrir(page, info, "decouvrir&avancement");
  await aller(page, { name: "seerr", mediaType: "movie", tmdbId: 505 });
  const boite = page.locator("section.box");
  await expect(boite).toContainText(/Téléchargement 62\s%/);
  await expect(boite).toContainText("Prêt vers 20:12 · Encore 12 min");
  await expect(boite).toContainText(/5,1\sGo sur 8,2\sGo/);
  await expect(boite.locator("li")).toHaveCount(0);

  await aller(page, { name: "seerr", mediaType: "tv", tmdbId: 501 });
  await expect(boite).toContainText(/3 épisodes en téléchargement, 35\s%/);
  if (appareil(info) === "tv") {
    await expect(boite.locator("li")).toHaveCount(0);
  } else {
    // Dans l'ordre des épisodes, pas celui de Sonarr.
    await expect(boite.locator("li")).toHaveText([/S2.*E4.*80\s% · Encore 6 min/, /S2.*E5.*25\s% · Encore 40 min/, /S2.*E6.*En file d'attente/]);
  }
  const deborde = await page.locator(".content").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(deborde).toBeLessThanOrEqual(0);

  // Un titre qui ne se télécharge pas n'a pas d'encadré.
  await aller(page, { name: "seerr", mediaType: "movie", tmdbId: 508 });
  await expect(page.locator("h1")).toContainText("Ondes Courtes");
  await expect(boite).toHaveCount(0);
});

test("avancement : dans Admin › Demandes, pour les demandes validées", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de gestion des demandes au téléviseur");
  await ouvrir(page, info, "demandes-admin&admin&avancement");
  await page.getByRole("tab", { name: "Toutes" }).click();
  const carte = (titre: string) => page.locator("article.req").filter({ hasText: titre });
  await expect(carte("Mécanique Céleste").locator(".progress")).toHaveText(/62\s% · Encore 12 min/);
  await expect(page.locator("article.req .progress")).toHaveCount(1);
  // Une demande ne montre que sa version (4K ou non) et ses saisons.
  const demande = await page.evaluate(async () => {
    const { requestProgress } = await import("/src/lib/progress.svelte.ts" as string);
    const d = (season: number, is4k: boolean, sizeLeft: number) => ({ id: `${season}${is4k}`, season, episode: 1, is4k, size: 100, sizeLeft, status: "downloading", eta: null });
    const r = { status: 2, is4k: false, seasons: [2], media: { downloads: [d(1, false, 90), d(2, false, 50), d(2, true, 10)] } };
    return [requestProgress(r).percent, requestProgress({ ...r, is4k: true }).percent, requestProgress({ ...r, seasons: [3] }), requestProgress({ ...r, status: 1 })];
  });
  expect(demande).toEqual([50, 90, null, null]);
});

test("avancement TV : la rangée dit où en est le titre", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "decouvrir&avancement");
  const carte = page.locator(".tv-rows section").first().getByRole("button", { name: "Mécanique Céleste" });
  await expect(carte.locator(".progress > div")).toHaveAttribute("style", /62%/);
  await carte.focus();
  await expect(page.locator(".spotlight .line")).toContainText(/Téléchargement 62\s%.*Encore 12 min/);
});

/** Ouvre « Signaler un problème » depuis le menu d'un titre de la bibliothèque. */
async function signaler(page: Page, info: Parameters<typeof appareil>[0], item: object) {
  await page.evaluate(
    async ({ item, tv }) => {
      const { nav } = await import("/src/lib/nav.svelte.ts" as string);
      if (tv) nav.tvMenu = { item };
      else nav.menu = { item, x: 20, y: 20 };
    },
    { item, tv: appareil(info) === "tv" },
  );
}

const EPISODE = { ratingKey: "e1", kind: "episode", title: "La Crue", showTitle: "Les Funambules", showKey: "s1", parentIndex: 1, index: 4, genres: [], watched: false, playable: true, unwatchedCount: null };

test("signaler : depuis le menu d'un épisode, avec son type et un mot", async ({ page }, info) => {
  await ouvrir(page, info, "accueil");
  await signaler(page, info, EPISODE);
  await page.getByRole("menuitem", { name: "Signaler un problème" }).click();
  const fenetre = page.getByRole("dialog", { name: "Signaler un problème" });
  await expect(fenetre).toContainText("Les Funambules");
  await expect(fenetre).toContainText(/S1.*E4/);
  const envoyer = fenetre.getByRole("button", { name: "Envoyer" });
  await expect(envoyer).toBeDisabled();
  if (appareil(info) === "tv") {
    // À la télécommande : la sélection est dans la fenêtre ; le type suffit.
    await expect(fenetre.locator(":focus")).toHaveText("Image");
    await touche(page, "ArrowRight");
    await touche(page, "Enter");
    await expect(fenetre.getByRole("textbox")).toHaveCount(0);
  } else {
    await fenetre.getByRole("radio", { name: "Son" }).click();
    await fenetre.getByRole("textbox").fill("  Coupé à 45 minutes ");
  }
  await expect(fenetre.getByRole("radio", { name: "Son" })).toHaveAttribute("aria-checked", "true");
  const deborde = await fenetre.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(deborde).toBeLessThanOrEqual(0);
  await envoyer.click();
  await expect(fenetre).toHaveCount(0);
  await expect(page.locator(".toast").filter({ hasText: "Problème signalé sur « Les Funambules »" })).toBeVisible();
  const envoi = await page.evaluate(() => (window as unknown as { __seerrIssues: unknown[] }).__seerrIssues);
  expect(envoi).toEqual([{ mediaType: "tv", tmdbId: 504, kind: 2, season: 1, episode: 4, message: appareil(info) === "tv" ? "Son" : "Coupé à 45 minutes" }]);
});

/** Un film de la bibliothèque, que la démo retrouve dans Seerr. */
const FILM = { ...EPISODE, ratingKey: "film-502", kind: "movie", title: "Le Phare", showTitle: null, showKey: null, parentIndex: null, index: null };

test("signaler : ni pour la musique, ni sans le droit de Seerr", async ({ page }, info) => {
  await ouvrir(page, info, "accueil");
  await signaler(page, info, { ...EPISODE, kind: "album", title: "Marées" });
  await expect(page.getByRole("menuitem").first()).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Signaler un problème" })).toHaveCount(0);

  await ouvrir(page, info, "decouvrir&sanssignaler");
  await signaler(page, info, EPISODE);
  await expect(page.getByRole("menuitem").first()).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Signaler un problème" })).toHaveCount(0);
});

test("signaler : pas depuis une fiche de Seerr, même disponible et avec le droit de signaler", async ({ page }, info) => {
  await ouvrir(page, info, "decouvrir&signalements");
  await aller(page, { name: "seerr", mediaType: "movie", tmdbId: 502 });
  await expect(page.locator(".detail .head .badge.ok")).toHaveText("Disponible");
  expect(await page.evaluate(async () => (await import("/src/lib/nav.svelte.ts" as string)).nav.canReport)).toBe(true);
  await expect(page.locator(".detail .head .actions")).toBeVisible();
  await expect(page.getByRole("button", { name: "Signaler un problème" })).toHaveCount(0);
});

test("signaler : avec les signalements déjà faits sur le titre et leurs réponses", async ({ page }, info) => {
  await ouvrir(page, info, "accueil&signalements");
  await signaler(page, info, FILM);
  await page.getByRole("menuitem", { name: "Signaler un problème" }).click();
  const fenetre = page.getByRole("dialog", { name: "Signaler un problème" });
  await expect(fenetre.getByText("Déjà signalé")).toBeVisible();
  await expect(fenetre.locator("article.issue")).toHaveCount(1);
  await expect(fenetre.locator("article.issue")).toContainText("Le son se coupe au milieu du film.");
  // À la télécommande, la sélection est sur le premier type, pas sur « Clore » du signalement au-dessus.
  if (appareil(info) === "tv") await expect(fenetre.locator(":focus")).toHaveText("Image");
  await page.keyboard.press("Escape");
  await expect(fenetre).toHaveCount(0);
});

test("signalements : l'administrateur modifie ses réponses, et supprime une réponse ou tout le signalement", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de gestion des demandes au téléviseur");
  await ouvrir(page, info, "demandes-admin&admin&signalements");
  await page.getByRole("tab", { name: "Signalements (2)" }).click();
  const cartes = page.locator("article.issue");
  const carte = cartes.filter({ hasText: "Les Funambules" });
  const reponse = carte.getByRole("textbox", { name: "Répondre" });
  const modifier = carte.getByRole("button", { name: "Modifier le message" });
  // Seerr ne laisse pas changer le texte d'un autre ; et le message du signalement ne part qu'avec lui.
  await expect(carte.locator(".comment")).toHaveCount(1);
  await expect(modifier).toHaveCount(0);
  await expect(carte.getByRole("button", { name: "Supprimer la réponse" })).toHaveCount(0);

  await reponse.fill("Je regarde ce soir");
  await carte.getByRole("button", { name: "Répondre" }).click();
  await expect(modifier).toHaveCount(1);
  // Une réponse commencée survit à la modification d'un message.
  await reponse.fill("Brouillon");
  await modifier.click();
  const texte = carte.getByRole("textbox", { name: "Modifier le message" });
  await expect(texte).toHaveValue("Je regarde ce soir");
  const enregistrer = carte.getByRole("button", { name: "Enregistrer" });
  await expect(enregistrer).toBeDisabled();
  await texte.fill("  ");
  await expect(enregistrer).toBeDisabled();
  await texte.fill("Je regarde demain ");
  await enregistrer.click();
  await expect(carte.locator(".comment p")).toHaveText(["Les sous-titres ont trois secondes de retard.", "Je regarde demain"]);
  // (toHaveText ignore les blancs du bord : l'espace tapé en trop n'est pas envoyé.)
  expect(await carte.locator(".comment p").last().textContent()).toBe("Je regarde demain");
  await expect(texte).toHaveCount(0);
  await expect(reponse).toHaveValue("Brouillon");

  // Supprimer demande une confirmation, que l'on peut annuler.
  await carte.getByRole("button", { name: "Supprimer la réponse" }).click();
  await expect(carte.getByText("Supprimer la réponse ?")).toBeVisible();
  await carte.getByRole("button", { name: "Annuler" }).click();
  await expect(carte.locator(".comment")).toHaveCount(2);
  await carte.getByRole("button", { name: "Supprimer la réponse" }).click();
  await carte.getByRole("button", { name: "Supprimer", exact: true }).click();
  await expect(carte.locator(".comment")).toHaveCount(1);

  await carte.getByRole("button", { name: "Supprimer le signalement" }).click();
  await expect(carte.getByText("Supprimer le signalement et ses réponses ?")).toBeVisible();
  const deborde = await page.locator(".content").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(deborde).toBeLessThanOrEqual(0);
  await carte.getByRole("button", { name: "Supprimer", exact: true }).click();
  await expect(cartes).toHaveCount(1);
  await expect(carte).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Signalements (1)" })).toBeVisible();
});

test("signaler : on corrige ou retire son propre signalement, pas celui d'un autre", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "au téléviseur, on n'écrit pas");
  await ouvrir(page, info, "accueil&signalements");
  const ouvrirFenetre = async () => {
    await signaler(page, info, FILM);
    await page.getByRole("menuitem", { name: "Signaler un problème" }).click();
  };
  await ouvrirFenetre();
  const fenetre = page.getByRole("dialog", { name: "Signaler un problème" });
  const cartes = fenetre.locator("article.issue");
  await expect(cartes).toHaveCount(1);
  await expect(fenetre.getByRole("button", { name: /Modifier le message|Supprimer/ })).toHaveCount(0);
  await fenetre.getByRole("radio", { name: "Image" }).click();
  await fenetre.locator("#report-message").fill("Trop sombre");
  await fenetre.getByRole("button", { name: "Envoyer" }).click();
  await expect(fenetre).toHaveCount(0);

  await ouvrirFenetre();
  const mien = cartes.filter({ hasText: "Camille" });
  await mien.getByRole("button", { name: "Modifier le message" }).click();
  const texte = mien.getByRole("textbox", { name: "Modifier le message" });
  await expect(texte).toBeFocused();
  // Échap abandonne la modification, pas la fenêtre.
  await texte.fill("Non");
  await page.keyboard.press("Escape");
  await expect(texte).toHaveCount(0);
  await expect(fenetre).toBeVisible();
  await expect(mien.locator(".comment p")).toHaveText("Trop sombre");
  await mien.getByRole("button", { name: "Modifier le message" }).click();
  await texte.fill("Trop sombre à la fin");
  await mien.getByRole("button", { name: "Enregistrer" }).click();
  await expect(mien.locator(".comment p")).toHaveText("Trop sombre à la fin");
  await mien.getByRole("button", { name: "Supprimer le signalement" }).click();
  await mien.getByRole("button", { name: "Supprimer", exact: true }).click();
  await expect(cartes).toHaveCount(1);
  await expect(fenetre).toBeVisible();
});

test("signalements : l'administrateur répond, clôt et rouvre", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de gestion des demandes au téléviseur");
  await ouvrir(page, info, "demandes-admin&admin&signalements");
  // La pastille du menu compte les demandes en attente (2) et les signalements ouverts (2).
  const pastille = page.locator("button.item", { hasText: "Demandes" }).locator(".count");
  if (appareil(info) !== "telephone") {
    await expect(pastille).toHaveText("4");
    await expect(pastille).toHaveAttribute("aria-label", "2 demandes en attente, 2 signalements ouverts");
  }
  await page.getByRole("tab", { name: "Signalements (2)" }).click();
  await expect(page.locator("header.banner h2")).toHaveText("Signalements");
  const cartes = page.locator("article.issue");
  await expect(cartes).toHaveCount(2);
  const sousTitres = cartes.filter({ hasText: "Les Funambules" });
  await expect(sousTitres).toContainText("Sous-titres");
  await expect(sousTitres).toContainText(/S1.*E4/);
  await expect(sousTitres).toContainText("Léa");

  await sousTitres.getByRole("textbox").fill("Je regarde ce soir");
  await sousTitres.getByRole("button", { name: "Répondre" }).click();
  await expect(sousTitres.locator(".comment")).toHaveText([/trois secondes de retard/, /Camille.*Je regarde ce soir/]);
  await expect(sousTitres.getByRole("textbox")).toHaveValue("");

  // Un mot écrit part avec la clôture.
  await sousTitres.getByRole("textbox").fill("Corrigé");
  await sousTitres.getByRole("button", { name: "Clore" }).click();
  await expect(cartes).toHaveCount(1);
  await expect(page.getByRole("tab", { name: "Signalements (1)" })).toBeVisible();
  if (appareil(info) !== "telephone") await expect(pastille).toHaveText("3");

  await page.getByRole("button", { name: "Clos", exact: true }).click();
  await expect(cartes).toHaveCount(2);
  await expect(sousTitres.locator(".comment")).toHaveCount(3);
  await expect(sousTitres.locator(".comment").last()).toContainText("Corrigé");
  await sousTitres.getByRole("button", { name: "Rouvrir" }).click();
  await expect(page.getByRole("tab", { name: "Signalements (2)" })).toBeVisible();
  const deborde = await page.locator(".content").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(deborde).toBeLessThanOrEqual(0);
});
