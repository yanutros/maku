// Demandes Seerr : la fenêtre de demande s'atteint et se valide à la télécommande.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir, touche } from "./outils";

test("TV : la fenêtre de demande prend la sélection, la page derrière ne bouge plus", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande : téléviseur");
  await ouvrir(page, info, "seerr");
  const demander = page.locator(".detail .btn.big").filter({ hasText: /Demander/ }).first();
  await demander.focus();
  await touche(page, "Enter");
  const fenetre = page.getByRole("dialog");
  await expect(fenetre).toBeVisible();
  // La sélection est dans la fenêtre, sur « Envoyer la demande »…
  await expect(fenetre.locator(":focus")).toHaveCount(1);
  // … et y reste quand on se déplace (elle ne repart pas parcourir la page derrière).
  for (const dir of ["ArrowUp", "ArrowLeft", "ArrowDown", "ArrowRight"] as const) {
    await touche(page, dir);
    await expect(fenetre.locator(":focus")).toHaveCount(1);
  }
});

type Media = { tmdbId: number; mediaType: string; title: string };
type Envoi = { mediaType: string; seasons: number[] | null; options: { serverId: number | null; profileId: number | null; rootFolder: string | null } | null };

/** Ouvre la fenêtre de demande du premier film (ou de la première série) des tendances. */
async function demander(page: Page, type: "movie" | "tv") {
  await page.evaluate(async (type) => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => Promise<Media[]> } };
    const media = (await w.__TAURI_INTERNALS__.invoke("seerr_trending", { page: 1 })).find((m) => m.mediaType === type)!;
    const nav = await import("/src/lib/nav.svelte.ts" as string);
    nav.nav.requesting = { ...media, status: 0 };
  }, type);
  const fenetre = page.locator(".dialog[role=dialog]");
  await expect(fenetre).toBeVisible();
  return fenetre;
}

/** Envoie la demande ouverte et rend ce que Seerr a reçu. */
async function envoyer(page: Page) {
  await page.getByRole("button", { name: "Envoyer la demande" }).click();
  await expect(page.locator(".dialog[role=dialog]")).toHaveCount(0);
  return page.evaluate(() => (window as unknown as { __seerrRequests: Envoi[] }).__seerrRequests.at(-1)!);
}

test("demande : avec le droit aux options avancées, le profil de qualité et le dossier se choisissent ; seul ce qui change est envoyé", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de liste déroulante au téléviseur");
  await ouvrir(page, info, "decouvrir&avance");
  let fenetre = await demander(page, "movie");
  await expect(fenetre.getByText("Options avancées")).toBeVisible();
  const profil = fenetre.getByLabel("Profil de qualité");
  const dossier = fenetre.getByLabel("Dossier racine");
  // Un seul serveur hors 4K : rien à choisir, la liste n'est pas montrée. Les autres partent du choix de Seerr.
  await expect(fenetre.getByLabel("Serveur de destination")).toHaveCount(0);
  await expect(profil.locator("option")).toHaveText(["HD 1080p (par défaut)", "Ultra HD", "Tout"]);
  await expect(profil.locator("option:checked")).toHaveText("HD 1080p (par défaut)");
  await expect(dossier.locator("option")).toHaveCount(2);
  await expect(dossier.locator("option:checked")).toContainText("/data/films (");
  // Rien de changé : la demande part comme avant, Seerr range seul.
  expect((await envoyer(page)).options).toBeNull();

  fenetre = await demander(page, "movie");
  await profil.selectOption({ label: "Ultra HD" });
  expect((await envoyer(page)).options).toEqual({ serverId: null, profileId: 2, rootFolder: null });

  // Une série : les saisons et les options partent ensemble ; un profil remis sur le choix par défaut n'est pas envoyé.
  fenetre = await demander(page, "tv");
  await profil.selectOption({ label: "Tout" });
  await profil.selectOption({ label: "HD 1080p (par défaut)" });
  await dossier.selectOption({ index: 1 });
  const serie = await envoyer(page);
  expect(serie.seasons?.length).toBeGreaterThan(0);
  expect(serie.options).toEqual({ serverId: null, profileId: null, rootFolder: "/data/series-animation" });
});

test("demande : un second serveur se choisit, son profil par défaut remplace celui du premier ; les serveurs 4K ne sont pas proposés", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de liste déroulante au téléviseur");
  await ouvrir(page, info, "decouvrir&avance&animes");
  const fenetre = await demander(page, "movie");
  const serveur = fenetre.getByLabel("Serveur de destination");
  await expect(serveur.locator("option")).toHaveText(["Radarr animés", "Radarr (par défaut)"]);
  await expect(serveur.locator("option:checked")).toHaveText("Radarr (par défaut)");
  await serveur.selectOption({ label: "Radarr animés" });
  await expect(fenetre.getByLabel("Profil de qualité").locator("option:checked")).toHaveText("Tout (par défaut)");
  expect((await envoyer(page)).options).toEqual({ serverId: 2, profileId: null, rootFolder: null });
});

test("demande : sans le droit, ou sans rien à choisir, la fenêtre reste celle d'avant", async ({ page }, info) => {
  const tv = appareil(info) === "tv";
  for (const options of ["", "&avance&simple", ...(tv ? ["&avance"] : [])]) {
    await ouvrir(page, info, "decouvrir" + options);
    // Les serveurs de Seerr ont répondu (ou n'ont pas été demandés) avant de regarder la fenêtre.
    const fenetre = await demander(page, "movie");
    await page.waitForTimeout(300);
    await expect(fenetre.getByText("Options avancées")).toHaveCount(0);
    await expect(fenetre.locator("select")).toHaveCount(0);
    if (!tv) expect((await envoyer(page)).options).toBeNull();
  }
});

test("demande : si Seerr ne donne pas ses profils, la demande part quand même, sans options", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même fenêtre sur tous les appareils");
  await ouvrir(page, info, "decouvrir&avance&animes");
  const erreurs: string[] = [];
  page.on("pageerror", (e) => erreurs.push(String(e)));
  const fenetre = await demander(page, "movie");
  await expect(fenetre.getByLabel("Profil de qualité")).toBeVisible();
  // Le second serveur ne donne pas ses profils : ceux du premier ne restent pas affichés, rien ne bloque, aucune erreur.
  await page.evaluate(() => ((window as unknown as { __demoHooks: object }).__demoHooks = { seerr_arr_options: { error: "Radarr ne répond pas" } }));
  await fenetre.getByLabel("Serveur de destination").selectOption({ label: "Radarr animés" });
  await expect(fenetre.getByLabel("Profil de qualité")).toHaveCount(0);
  await expect(fenetre.getByText("Radarr ne répond pas")).toHaveCount(0);
  expect((await envoyer(page)).options).toEqual({ serverId: 2, profileId: null, rootFolder: null });
  expect(erreurs).toEqual([]);
});
