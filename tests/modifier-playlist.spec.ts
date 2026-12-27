// Modifier une playlist, comme dans Plex : son titre, son résumé et sa pochette, depuis sa page ou son menu « ⋮ ». Elle
// appartient au compte qui l'a faite : pas besoin d'être administrateur.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

type Spy = { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> }; appels: [string, Record<string, unknown>][]; refuser?: boolean };

/** Note les modifications demandées au moteur, puis ouvre la page d'une playlist de la démo. */
async function playlist(page: Page, etat: Record<string, unknown> = {}) {
  await page.evaluate(async (etat) => {
    const w = window as unknown as Spy;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.appels = [];
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      if (/^(edit_playlist|set_playlist_cover|upload_playlist_cover|plex_edit|plex_set_image|plex_upload_image)$/.test(c)) {
        w.appels.push([c, a as Record<string, unknown>]);
        if (w.refuser) return Promise.reject("Accès refusé");
      }
      return invoke(c, a, o);
    };
    const { nav, go } = await import("/src/lib/nav.svelte.ts");
    const { api } = await import("/src/lib/api.ts");
    Object.assign(nav, etat);
    // À la télé, la lecture en plein écran est posée devant la page.
    (await import("/src/lib/player.svelte.ts")).player.expanded = false;
    go({ name: "item", ratingKey: (await api.playlists("3"))[0].ratingKey });
  }, etat);
  await expect(page.getByRole("heading", { name: "Chill du dimanche" })).toBeVisible();
}
const appels = (page: Page) => page.evaluate(() => (window as unknown as Spy).appels);
const fenetre = (page: Page) => page.getByRole("dialog", { name: /^Modifier / });
const modifier = (page: Page) => page.locator(".actions").getByRole("button", { name: "Modifier" });
const pochette = (page: Page) => page.locator(".cover img, .art img").first().getAttribute("src");

/** À la télé, un champ ne s'écrit qu'après OK (le clavier ne s'ouvre pas en passant dessus). */
async function ecrire(page: Page, tele: boolean, nom: string, texte: string) {
  const champ = fenetre(page).getByLabel(nom);
  if (tele) {
    await champ.focus();
    await page.keyboard.press("Enter");
  }
  await champ.fill(texte);
  await expect(champ).toHaveValue(texte);
}

test("titre et résumé, sans être administrateur", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de formulaire à remplir au téléviseur");
  await ouvrir(page, info, "musique");
  await playlist(page, { admin: false });
  await modifier(page).click();
  const f = fenetre(page);
  await expect(f.getByLabel("Titre")).toHaveValue("Chill du dimanche");
  // Au téléphone, les champs ont toute la largeur : les catégories sont au-dessus.
  if (appareil(info) === "telephone") {
    const [cadre, champ] = [(await f.boundingBox())!, (await f.getByLabel("Titre").boundingBox())!];
    expect(champ.width).toBeGreaterThan(cadre.width * 0.8);
  }
  // Ni cadenas (aucun agent n'écrit dans une playlist), ni genres, ni fond d'écran.
  await expect(f.locator(".lock")).toHaveCount(0);
  await expect(f.locator(".tabs button")).toHaveText(["Général", "Pochette"].map((x) => new RegExp(x)));
  await ecrire(page, appareil(info) === "tv", "Titre", "Dimanche calme");
  await ecrire(page, appareil(info) === "tv", "Résumé", "Pour se réveiller doucement.");
  await f.getByRole("button", { name: "Enregistrer" }).click();
  await expect(f).toBeHidden();
  await expect(page.getByRole("heading", { name: "Dimanche calme" })).toBeVisible();
  await expect(page.getByText("Pour se réveiller doucement.")).toBeVisible();
  const faits = await appels(page);
  expect(faits.map(([c, a]) => [c, a.title, a.summary])).toEqual([["edit_playlist", "Dimanche calme", "Pour se réveiller doucement."]]);
});

test("seul ce qui change part au serveur", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même règle partout");
  await ouvrir(page, info, "musique");
  await playlist(page);
  await modifier(page).click();
  await fenetre(page).getByLabel("Résumé").fill("Doux");
  await fenetre(page).getByRole("button", { name: "Enregistrer" }).click();
  await expect(fenetre(page)).toBeHidden();
  expect((await appels(page)).map(([c, a]) => [c, a.title, a.summary])).toEqual([["edit_playlist", null, "Doux"]]);
});

test("la pochette : une autre au choix, ou une image de l'appareil", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de formulaire à remplir au téléviseur");
  await ouvrir(page, info, "musique");
  await playlist(page, { admin: false });
  const avant = await pochette(page);
  await modifier(page).click();
  const f = fenetre(page);
  await f.getByRole("button", { name: "Pochette" }).click();
  await expect(f.locator(".choice")).toHaveCount(2);
  // Carrée, comme une pochette.
  const boite = (await f.locator(".choice").first().boundingBox())!;
  expect(Math.abs(boite.width - boite.height)).toBeLessThan(2);
  await f.locator(".choice").nth(1).click();
  await expect(f.locator(".choice").nth(1)).toHaveClass(/selected/);
  // Fermée sans « Enregistrer » : la page montre déjà la nouvelle.
  await f.getByRole("button", { name: "Fermer" }).click();
  await expect.poll(() => pochette(page)).not.toBe(avant);
  expect((await appels(page)).map(([c]) => c)).toEqual(["set_playlist_cover"]);
  if (appareil(info) === "tv") return;
  await modifier(page).click();
  await f.getByRole("button", { name: "Pochette" }).click();
  await f.locator("input[type=file]").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
  await expect.poll(async () => (await appels(page)).length).toBe(2);
  const [commande, args] = (await appels(page))[1];
  expect([commande, String(args.data).startsWith("iVBOR")]).toEqual(["upload_playlist_cover", true]);
  await f.getByRole("button", { name: "Fermer" }).click();
  await expect.poll(() => pochette(page)).toContain("iVBOR");
});

test("le menu « ⋮ » d'une playlist la modifie aussi, sans les outils de l'administrateur", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "le téléviseur a son propre menu");
  await ouvrir(page, info, "musique");
  await playlist(page, { admin: true });
  await page.locator(".actions .round-more").click();
  await expect(page.getByRole("menuitem", { name: /Analyser|Actualiser/ })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Modifier" }).click();
  await expect(fenetre(page)).toBeVisible();
});

test("un refus du serveur est dit, et la fenêtre garde la saisie", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même règle partout");
  await ouvrir(page, info, "musique");
  await playlist(page);
  await page.evaluate(() => ((window as unknown as Spy).refuser = true));
  await modifier(page).click();
  await fenetre(page).getByLabel("Titre").fill("Autre nom");
  await fenetre(page).getByRole("button", { name: "Enregistrer" }).click();
  await expect(fenetre(page).getByText("Accès refusé")).toBeVisible();
  await expect(fenetre(page).getByLabel("Titre")).toHaveValue("Autre nom");
});

test("selon le serveur : Jellyfin laisse renommer, Emby réserve tout à l'administrateur", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même règle partout");
  await ouvrir(page, info, "musique&membre");
  await playlist(page, { admin: false, serverKind: "jellyfin", serverBrand: "Jellyfin" });
  await modifier(page).click();
  await expect(fenetre(page).getByLabel("Titre")).toBeVisible();
  await expect(fenetre(page).getByLabel("Résumé")).toHaveCount(0);
  await expect(fenetre(page).locator(".tabs button")).toHaveCount(1);
  await fenetre(page).getByRole("button", { name: "Fermer" }).click();
  const emby = (admin: boolean) =>
    page.evaluate(async (admin) => Object.assign((await import("/src/lib/nav.svelte.ts")).nav, { serverBrand: "Emby", jellyfinAdmin: admin }), admin).then(() => undefined);
  await emby(false);
  await expect(modifier(page)).toHaveCount(0);
  await emby(true);
  await expect(modifier(page)).toBeVisible();
});

test("un album reste à l'administrateur, un Mix of Three ne se modifie pas", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même règle partout");
  await ouvrir(page, info, "musique");
  const regle = await page.evaluate(async () => {
    const { nav } = await import("/src/lib/nav.svelte.ts");
    const { editable } = await import("/src/lib/unified.ts");
    const pour = (kind: string, ratingKey = "9") => editable({ kind, ratingKey, origin: null } as never);
    nav.admin = false;
    const membre = [pour("album"), pour("playlist"), pour("playlist", "mix:1")];
    nav.admin = true;
    return [membre, [pour("album"), pour("playlist"), pour("playlist", "mix:1")]];
  });
  expect(regle).toEqual([[false, true, false], [true, true, false]]);
});
