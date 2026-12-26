// Menu « ⋮ » de la musique : supprimer un morceau, un album ou une playlist, et accorder l'accès à une playlist Plex.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

type Spy = { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> }; demandes: [string, unknown][] };
const SUIVIES = ["delete_title", "share_playlist", "unshare_playlist"];

/** Ouvre une playlist ou un album de la démo, et note ce qui est demandé au moteur. */
async function ouvre(page: Page, quoi: "playlist" | "album") {
  const titre = await page.evaluate(async ([quoi, suivies]) => {
    const w = window as unknown as Spy;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.demandes = [];
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      if (suivies.includes(c)) w.demandes.push([c, a]);
      return invoke(c, a, o);
    };
    const nav = await import("/src/lib/nav.svelte.ts");
    const { api } = await import("/src/lib/api.ts");
    nav.go({ name: "library", key: "3", title: "Musique", kind: "artist" } as never);
    const it = quoi === "playlist" ? (await api.playlists("3"))[0] : (await api.sectionItems("3", 0, 5, 9)).items.find((i) => i.kind === "album")!;
    nav.go({ name: "item", ratingKey: it.ratingKey });
    return it.title;
  }, [quoi, SUIVIES] as const);
  await expect(page.locator(".tracks .row:not(.header)").first()).toBeVisible();
  return titre;
}
const demandes = (page: Page) => page.evaluate(() => (window as unknown as Spy).demandes);
const lignes = (page: Page) => page.locator(".tracks .row:not(.header)");
const menu = (page: Page) => page.getByRole("menu").getByRole("menuitem");
const menuDeLaPage = (page: Page) => page.locator(".detail .actions .round-more").click();
const confirmation = (page: Page) => page.getByRole("alertdialog");

test("supprimer un morceau : confirmé, puis sa ligne part ; Annuler, Échap et un clic à côté ne suppriment rien", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de suppression à la télécommande");
  await ouvrir(page, info, "musique&admin");
  await ouvre(page, "album");
  const nombre = await lignes(page).count();
  const noms = await lignes(page).locator(".t").allTextContents();
  const ouvrirFenetre = async () => {
    await lignes(page).first().hover();
    await lignes(page).first().locator(".dots").click();
    await expect(menu(page).last()).toHaveText("Supprimer");
    await menu(page).last().click();
    await expect(confirmation(page)).toContainText("effacé du disque du serveur");
  };
  await ouvrirFenetre();
  await expect(confirmation(page).getByRole("button", { name: "Annuler" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(confirmation(page)).toHaveCount(0);
  await ouvrirFenetre();
  await page.keyboard.press("Escape");
  await expect(confirmation(page)).toHaveCount(0);
  await ouvrirFenetre();
  await page.mouse.click(5, 5);
  await expect(confirmation(page)).toHaveCount(0);
  expect(await demandes(page)).toEqual([]);

  await ouvrirFenetre();
  await confirmation(page).getByRole("button", { name: "Supprimer" }).click();
  await expect(lignes(page)).toHaveCount(nombre - 1);
  expect(await lignes(page).locator(".t").allTextContents()).toEqual(noms.slice(1));
  expect((await demandes(page)).map(([c]) => c)).toEqual(["delete_title"]);
});

for (const [quoi, phrase] of [["album", "Tous les fichiers de"], ["playlist", "Ses titres restent dans ta bibliothèque"]] as const) {
  test(`supprimer ${quoi} depuis sa page ramène à la page d'avant`, async ({ page }, info) => {
    test.skip(appareil(info) === "tv", "pas de suppression à la télécommande");
    await ouvrir(page, info, "musique&admin");
    const titre = await ouvre(page, quoi);
    await menuDeLaPage(page);
    await menu(page).last().click();
    await expect(confirmation(page)).toContainText(phrase);
    await expect(confirmation(page)).toContainText(titre);
    await confirmation(page).getByRole("button", { name: "Supprimer" }).click();
    await expect(confirmation(page)).toHaveCount(0);
    await expect(page.locator(".page.detail")).toHaveCount(0);
    await expect.poll(() => page.evaluate(async () => (await import("/src/lib/nav.svelte.ts")).nav.view.name)).toBe("library");
    expect((await demandes(page)).length).toBe(1);
  });
}

test("le serveur refuse : la fenêtre reste et dit pourquoi", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même code partout");
  await ouvrir(page, info, "musique&admin&suppression-refusee");
  await ouvre(page, "album");
  await menuDeLaPage(page);
  await menu(page).last().click();
  await confirmation(page).getByRole("button", { name: "Supprimer" }).click();
  await expect(confirmation(page)).toContainText("Le serveur interdit de supprimer des fichiers.");
  await expect(confirmation(page).getByRole("button", { name: "Annuler" })).toBeEnabled();
  await expect(page.locator(".page.detail")).toBeVisible();
});

test("qui voit quoi : fichiers à l'administrateur, playlists à leur propriétaire, partage au propriétaire d'un Plex", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même code partout");
  await ouvrir(page, info, "musique");
  const droits = await page.evaluate(async () => {
    const { nav } = await import("/src/lib/nav.svelte.ts");
    const { deletable, shareable } = await import("/src/lib/titleAdmin.ts");
    const it = (kind: string, origin?: object, ratingKey = "1") => ({ kind, ratingKey, origin }) as never;
    const vu = () => ["track", "album", "playlist", "artist", "movie"].map((k) => `${+deletable(it(k))}${+shareable(it(k))}`).join(" ");
    const out: Record<string, unknown> = {};
    const etat = (nom: string, s: object) => {
      Object.assign(nav, { admin: false, jellyfinAdmin: false, serverKind: "plex", serverBrand: "Plex", ...s });
      out[nom] = vu();
    };
    etat("ami", {});
    etat("proprietaire", { admin: true });
    out.mix = `${+deletable(it("playlist", undefined, "mix:1"))}${+shareable(it("playlist", undefined, "mix:1"))}`;
    // Mode unifié : le serveur du titre décide, pas le serveur en cours.
    out.autre = `${+deletable(it("album", { kind: "plex", manage: false }))}${+shareable(it("playlist", { kind: "plex", manage: false }))}`;
    etat("jellyfin", { serverKind: "jellyfin", serverBrand: "Jellyfin" });
    etat("jellyfinAdmin", { serverKind: "jellyfin", serverBrand: "Jellyfin", jellyfinAdmin: true });
    out.sien = `${+deletable(it("album", { kind: "plex", manage: true }))}${+shareable(it("playlist", { kind: "plex", manage: true }))}`;
    return out;
  });
  expect(droits).toEqual({
    ami: "00 00 10 00 00",
    proprietaire: "10 10 11 00 00",
    mix: "00",
    autre: "00",
    jellyfin: "00 00 10 00 00",
    jellyfinAdmin: "10 10 10 00 00",
    sien: "11",
  });
});

test("accorder l'accès : cocher, décocher, puis Enregistrer n'envoie que ce qui change", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de partage à la télécommande");
  await ouvrir(page, info, "musique&admin");
  const titre = await ouvre(page, "playlist");
  await menuDeLaPage(page);
  await expect(menu(page)).toContainText(["Modifier…", "Accorder l'accès…", "Supprimer"]);
  await menu(page).filter({ hasText: "Accorder l'accès…" }).click();
  const fenetre = page.getByRole("dialog", { name: "Accorder l'accès" });
  await expect(fenetre).toContainText(titre);
  const personnes = fenetre.getByRole("checkbox");
  await expect(personnes).toHaveCount(3);
  await expect(personnes.nth(0)).toBeChecked();
  const enregistrer = fenetre.getByRole("button", { name: "Enregistrer" });
  await expect(enregistrer).toBeDisabled();
  // Cochée puis décochée : rien à enregistrer.
  await personnes.nth(1).click();
  await expect(personnes.nth(1)).toBeChecked();
  await expect(enregistrer).toBeEnabled();
  await personnes.nth(1).click();
  await expect(enregistrer).toBeDisabled();
  await personnes.nth(0).click();
  await personnes.nth(2).click();
  expect(await demandes(page)).toEqual([]);
  await enregistrer.click();
  await expect(fenetre).toHaveCount(0);
  const cle = await page.evaluate(async () => ((await import("/src/lib/nav.svelte.ts")).nav.view as { ratingKey: string }).ratingKey);
  expect(await demandes(page)).toEqual([
    ["unshare_playlist", { playlist: cle, shareId: 501 }],
    ["share_playlist", { playlist: cle, userId: 103, who: null }],
  ]);
  // Rouverte : l'invité en tête, son invitation en attente ; Retour ou Échap la ferme.
  await menuDeLaPage(page);
  await menu(page).filter({ hasText: "Accorder l'accès…" }).click();
  await expect(personnes.first()).toContainText("invitation en attente");
  await expect(personnes.first()).toBeChecked();
  await expect(personnes.nth(1)).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(fenetre).toHaveCount(0);
});

test("accorder l'accès par e-mail ou nom d'utilisateur ; un refus reste affiché", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même code partout");
  await ouvrir(page, info, "musique&admin");
  await ouvre(page, "playlist");
  await menuDeLaPage(page);
  await menu(page).filter({ hasText: "Accorder l'accès…" }).click();
  const fenetre = page.getByRole("dialog", { name: "Accorder l'accès" });
  const champ = fenetre.getByLabel("E-mail ou nom d'utilisateur Plex");
  const inviter = fenetre.getByRole("button", { name: "Inviter" });
  await expect(inviter).toBeDisabled();
  await champ.fill("inconnu");
  await inviter.click();
  await expect(fenetre).toContainText("Compte introuvable");
  await champ.fill("  ami@exemple.fr ");
  await champ.press("Enter");
  await expect(fenetre).toHaveCount(0);
  await expect(page.getByText("Invitation envoyée à ami@exemple.fr")).toBeVisible();
  expect((await demandes(page)).at(-1)![1]).toMatchObject({ userId: null, who: "ami@exemple.fr" });
});
