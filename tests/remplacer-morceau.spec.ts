// Supprimer un morceau ou un album rangé dans des playlists : elles sont nommées, et un autre fichier du même morceau
// peut y prendre sa place, avant la suppression. Démo `&doublons` : quatre morceaux rangés, et leurs doubles.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

type Spy = { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> }; ordres: string[] };

test.beforeEach(({}, info) => test.skip(appareil(info) === "tv", "pas de suppression à la télécommande"));

/** Ouvre la fenêtre de suppression du n-ième morceau de l'album, ou de l'album (0). */
async function supprimer(page: Page, info: TestInfo, n: number, options = "") {
  await ouvrir(page, info, `musique&admin&doublons${options}`);
  await page.evaluate(async (n) => {
    const w = window as unknown as Spy;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.ordres = [];
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      if (["add_to_playlist", "move_in_playlist", "remove_from_playlist", "delete_title"].includes(c)) w.ordres.push(c);
      return invoke(c, a, o);
    };
    const { nav } = await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string);
    const { api } = await import(/* @vite-ignore */ "/src/lib/api.ts" as string);
    const [chill] = await api.playlistChoices();
    const album = (await api.tracks(chill.ratingKey))[1].albumKey;
    nav.deleting = n ? (await api.tracks(album))[n - 1] : { ...(await api.metadata(album)) };
  }, n);
  await expect(fenetre(page).getByRole("status")).toHaveCount(0);
}
const fenetre = (page: Page) => page.getByRole("alertdialog");
const choix = (page: Page) => fenetre(page).getByRole("radio");
const ordres = (page: Page) => page.evaluate(() => (window as unknown as Spy).ordres);
/** Les clés des morceaux de chaque playlist, dans l'ordre. */
const contenu = (page: Page) =>
  page.evaluate(async () => {
    const { api } = await import(/* @vite-ignore */ "/src/lib/api.ts" as string);
    const out: Record<string, string[]> = {};
    for (const p of await api.playlistChoices()) out[p.title] = (await api.tracks(p.ratingKey)).map((t: { ratingKey: string }) => t.ratingKey);
    return out;
  });

test("un morceau dans deux playlists : nommées, et le meilleur double y prend sa place avant la suppression", async ({ page }, info) => {
  await supprimer(page, info, 1);
  await expect(fenetre(page).locator(".lists span")).toHaveText(["Chill du dimanche", "Route des vacances"]);
  // Deux doubles, puis « Ne pas remplacer ». Le premier, de même durée et d'aussi bonne qualité, est proposé d'office.
  await expect(choix(page)).toHaveCount(3);
  await expect(choix(page).first()).toContainText("(Remastered)");
  await expect(choix(page).first()).toBeChecked();
  await expect(choix(page).first().getByRole("img", { name: /Qualité audio : 10 sur 10/ })).toBeVisible();
  // Entrée ne supprime toujours rien.
  await expect(fenetre(page).getByRole("button", { name: "Annuler" })).toBeFocused();
  // Rien ne dépasse de l'écran.
  const cadre = (await fenetre(page).boundingBox())!;
  expect(cadre.x).toBeGreaterThanOrEqual(0);
  expect(cadre.x + cadre.width).toBeLessThanOrEqual(page.viewportSize()!.width);

  const avant = await contenu(page);
  await fenetre(page).getByRole("button", { name: "Remplacer et supprimer" }).click();
  await expect(fenetre(page)).toHaveCount(0);
  await expect(page.getByText(/supprimé et remplacé dans tes playlists/)).toBeVisible();
  const apres = await contenu(page);
  const ancien = avant["Chill du dimanche"][1];
  for (const nom of ["Chill du dimanche", "Route des vacances", "Soirée entre amis"]) expect(apres[nom], nom).toEqual(avant[nom].map((k) => (k === ancien ? "copie-1-1" : k)));
  // Le fichier part en dernier, et l'ancien ne quitte une playlist qu'une fois le nouveau en place.
  const un = ["add_to_playlist", "move_in_playlist", "remove_from_playlist"];
  expect(await ordres(page)).toEqual([...un, ...un, "delete_title"]);
});

test("ne pas remplacer : le morceau quitte ses playlists, comme avant", async ({ page }, info) => {
  await supprimer(page, info, 1);
  await choix(page).last().click();
  await expect(choix(page).first()).not.toBeChecked();
  await fenetre(page).getByRole("button", { name: "Supprimer", exact: true }).click();
  await expect(fenetre(page)).toHaveCount(0);
  expect(await ordres(page)).toEqual(["delete_title"]);
});

test("un double de moins bonne qualité est montré, sans être choisi d'office", async ({ page }, info) => {
  await supprimer(page, info, 2);
  await expect(choix(page)).toHaveCount(2);
  await expect(choix(page).last()).toBeChecked();
  await expect(fenetre(page).getByRole("button", { name: "Supprimer", exact: true })).toBeEnabled();
});

test("la version live n'est pas proposée ; sans double, l'alerte le dit ; hors playlist, rien ne change", async ({ page }, info) => {
  await supprimer(page, info, 3);
  await expect(choix(page)).toHaveCount(2);
  await expect(fenetre(page)).not.toContainText("(Live)");
  await supprimer(page, info, 4);
  await expect(fenetre(page).locator(".lists span")).toHaveText(["Route des vacances"]);
  await expect(fenetre(page)).toContainText("il quittera ces playlists");
  await expect(choix(page)).toHaveCount(0);
  await supprimer(page, info, 5);
  await expect(fenetre(page).locator(".placed")).toHaveCount(0);
  await expect(fenetre(page).getByRole("button", { name: "Supprimer", exact: true })).toBeEnabled();
});

test("un album : chaque morceau rangé, avec son remplaçant", async ({ page }, info) => {
  await supprimer(page, info, 0);
  await expect(fenetre(page).locator("section")).toHaveCount(4);
  await expect(fenetre(page).locator(".choice.on:not(.none)")).toHaveCount(2);
  // La liste défile, les boutons restent à l'écran.
  await expect(fenetre(page).getByRole("button", { name: "Remplacer et supprimer" })).toBeInViewport({ ratio: 1 });
  await fenetre(page).getByRole("button", { name: "Remplacer et supprimer" }).click();
  await expect(fenetre(page)).toHaveCount(0);
  const apres = await contenu(page);
  expect(apres["Route des vacances"]).toEqual(["copie-3-2", "copie-1-1"]);
  expect(apres["Chill du dimanche"][1]).toBe("copie-1-1");
  expect(apres["Chill du dimanche"]).toHaveLength(3);
  expect((await ordres(page)).at(-1)).toBe("delete_title");
});

test("un remplacement refusé : rien n'est supprimé", async ({ page }, info) => {
  await supprimer(page, info, 1, "&ajout-refuse");
  const avant = await contenu(page);
  await fenetre(page).getByRole("button", { name: "Remplacer et supprimer" }).click();
  await expect(fenetre(page)).toContainText("rien n'a été supprimé");
  await expect(fenetre(page)).toContainText("Le serveur refuse l'ajout.");
  expect(await ordres(page)).toEqual(["add_to_playlist"]);
  expect(await contenu(page)).toEqual(avant);
});

test("playlists illisibles : c'est dit, et la suppression reste possible", async ({ page }, info) => {
  await page.addInitScript(() => ((window as unknown as { __demoHooks: unknown }).__demoHooks = { playlist_choices: { delay: 600, error: () => "Le serveur ne répond pas" } }));
  await ouvrir(page, info, "musique&admin&doublons");
  await page.evaluate(async () => ((await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).nav.deleting = { kind: "track", title: "Essai", ratingKey: "1" }));
  // Tant qu'on cherche, on ne peut pas supprimer sans savoir.
  await expect(fenetre(page).getByRole("status")).toContainText("Recherche dans tes playlists");
  await expect(fenetre(page).getByRole("button", { name: "Supprimer", exact: true })).toBeDisabled();
  await expect(fenetre(page)).toContainText("Playlists illisibles");
  await expect(fenetre(page).getByRole("button", { name: "Supprimer", exact: true })).toBeEnabled();
});
