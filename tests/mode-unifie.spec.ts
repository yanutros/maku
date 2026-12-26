// Mode unifié (Réglages › Compte) : tous les serveurs réunis, et le choix du serveur de lecture sur une fiche.
// Serveurs inventés de la démo (`&unifie`) : Maison, Chez Camille, Salon, et Chalet qui ne répond pas.
import { expect, test, type Page } from "@playwright/test";
import { appareil, deplier, ouvrir } from "./outils";

/** Les demandes du mode unifié (et de lecture) envoyées à Maku, dans l'ordre. */
const demandes = (page: Page, commande: string) =>
  page.evaluate((c) => ((window as any).__unifie ?? []).filter(([cmd]: [string]) => cmd === c).map(([, a]: [string, unknown]) => a), commande);

const carte = (page: Page) => page.locator(".line", { hasText: "Mode unifié" }).first();
const serveurs = (page: Page) => page.locator(".unified li");

test("désactivé tant qu'on ne l'a pas demandé, puis activé depuis le compte", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "au clic : ordinateur, téléphone");
  await ouvrir(page, info, "reglages");
  await expect(carte(page)).toBeVisible();
  await expect(carte(page).locator(".top .switch")).not.toBeChecked();
  await expect(serveurs(page)).toHaveCount(0);
  await expect(page.getByText("Serveurs de médias")).toBeVisible();

  await carte(page).locator(".top .switch").click();
  await expect(serveurs(page)).toHaveCount(4);
  expect(await demandes(page, "unified_set")).toEqual([{ enabled: true }]);
  // Le choix entre Plex et Jellyfin n'a plus de sens ici ; le serveur du compte devient le « principal ».
  await expect(page.getByText("Serveurs de médias")).toHaveCount(0);
  // Au téléphone, une icône et son nom : le libellé prendrait la place des boutons.
  await expect(page.locator(".chip")).toHaveText(appareil(info) === "telephone" ? "Maison" : "Serveur principal : Maison");

  await carte(page).locator(".top .switch").click();
  await expect(serveurs(page)).toHaveCount(0);
  await expect(page.getByText("Serveurs de médias")).toBeVisible();
});

test("un refus remet l'interrupteur comme il était", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "au clic : ordinateur, téléphone");
  await page.addInitScript(() => ((window as any).__demoHooks = { unified_set: { error: "Aucun serveur" } }));
  await ouvrir(page, info, "reglages");
  await carte(page).locator(".top .switch").click();
  await expect(page.getByText("Aucun serveur")).toBeVisible();
  await expect(carte(page).locator(".top .switch")).not.toBeChecked();
});

test("les serveurs : état de chacun, ordre de préférence, mise de côté", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "au clic : ordinateur, téléphone");
  await ouvrir(page, info, "reglages&unifie");
  await expect(serveurs(page)).toHaveCount(4);
  await expect(serveurs(page).nth(0)).toContainText("Plex · à toi · disponible");
  await expect(serveurs(page).nth(1)).toContainText("Plex · partagé par Camille · disponible");
  await expect(serveurs(page).nth(3)).toContainText("Emby · ne répond pas");
  // Ouvrir la page appelle chaque serveur : l'état affiché est celui du moment.
  expect(await demandes(page, "unified_status")).toContainEqual({ check: true });

  await page.getByRole("button", { name: "Monter Chez Camille" }).click();
  await expect(serveurs(page).nth(0)).toContainText("Chez Camille");
  await expect(serveurs(page).nth(0)).toContainText("Préféré");
  expect((await demandes(page, "unified_order"))[0].keys).toEqual(["plex:camille", "plex:maison", "jellyfin:salon", "emby:chalet"]);

  // Laissé de côté, le premier n'est plus le préféré : le suivant prend sa place.
  await page.getByRole("checkbox", { name: "Inclure Chez Camille" }).click();
  await expect(serveurs(page).nth(0)).toContainText("laissé de côté");
  await expect(serveurs(page).nth(1)).toContainText("Préféré");
  expect(await demandes(page, "unified_include")).toEqual([{ key: "plex:camille", on: false }]);
  // Le dernier serveur retenu ne se retire pas.
  await page.getByRole("checkbox", { name: "Inclure Salon" }).click();
  await page.getByRole("checkbox", { name: "Inclure Chalet" }).click();
  await expect(page.getByRole("checkbox", { name: "Inclure Maison" })).toBeDisabled();
});

test("un serveur Jellyfin ou Emby rejoint les autres", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "au clic : ordinateur, téléphone");
  await ouvrir(page, info, "reglages&unifie");
  await page.getByRole("button", { name: "Ajouter un serveur Jellyfin ou Emby" }).click();
  await page.getByRole("textbox", { name: "Adresse du serveur" }).fill("http://grenier.test:8096");
  await page.getByRole("textbox", { name: "Nom d'utilisateur" }).fill("essai");
  await page.locator(".unified form .primary").click();
  await expect(serveurs(page)).toHaveCount(5);
  await expect(serveurs(page).nth(4)).toContainText("Grenier");
  await expect(page.locator(".unified form")).toHaveCount(0);
});

test("fiche d'un film : le serveur se choisit, et c'est lui qu'on lit", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "liste déroulante : ordinateur, téléphone");
  await ouvrir(page, info, "fiche&unifie");
  const choix = page.getByRole("combobox", { name: "Serveur" });
  await expect(choix.locator("option")).toHaveText(["Maison · 4K", "Chez Camille · 1080p", "Chalet · 720p · ne répond pas"]);
  await expect(page.getByText("4K (HEVC)")).toBeVisible();
  await choix.selectOption({ label: "Chez Camille · 1080p" });
  // Les pistes et la qualité sont celles du fichier choisi ; le choix reste affiché.
  await expect(page.getByText("1080p (H264)")).toBeVisible();
  await expect(choix.locator("option:checked")).toHaveText("Chez Camille · 1080p");
  expect(await demandes(page, "title_sources"), "la liste des serveurs ne se redemande pas").toHaveLength(1);
  await page.getByRole("button", { name: /^(Lire|Reprendre)/ }).first().click();
  await expect.poll(async () => (await demandes(page, "play"))[0]?.ratingKey ?? "").toMatch(/@camille$/);
});

test("fiche d'une série : le serveur se choisit aussi", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "liste déroulante : ordinateur, téléphone");
  await ouvrir(page, info, "serie&unifie");
  const choix = page.getByRole("combobox", { name: "Serveur" });
  await expect(choix.locator("option").first()).toHaveText("Maison · 16 épisodes");
  await choix.selectOption({ label: "Chez Camille · 20 épisodes" });
  await expect(choix.locator("option:checked")).toHaveText("Chez Camille · 20 épisodes");
});

test("un film qui n'est que chez quelqu'un d'autre le dit, et ne se modifie pas", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "au clic : ordinateur, téléphone");
  await ouvrir(page, info, "fiche&unifie");
  await expect(page.getByRole("button", { name: "Modifier les informations" }), "le sien se modifie").toHaveCount(1);
  await page.evaluate(async () => {
    const { go } = await import("/src/lib/nav.svelte.ts" as string);
    const { api } = await import("/src/lib/api.ts" as string);
    const { items } = await api.sectionItems("1", 0, 100);
    go({ name: "item", ratingKey: items.find((i: any) => i.origin.name === "Chez Camille").ratingKey });
  });
  await expect(page.locator(".track", { hasText: "Chez Camille" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Serveur" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Modifier les informations" })).toHaveCount(0);
});

test("saison : un épisode pris sur un autre serveur porte son nom", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "au clic : ordinateur, téléphone");
  await ouvrir(page, info, "serie&unifie");
  await page.getByText("Saison 1", { exact: true }).first().click();
  const noms = page.locator(".episodes .from");
  await expect(noms.first()).toHaveText("Chez Camille");
  const total = await page.locator(".episodes > *").count();
  expect(await noms.count(), "ceux de la saison elle-même ne disent rien").toBeLessThan(total);
});

test("un serveur revient : les bibliothèques sont relues, sans quitter l'accueil", async ({ page }, info) => {
  await ouvrir(page, info, "vide&unifie");
  const avant = (await demandes(page, "plex_sections")).length;
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: "unified-changed", payload: null }));
  await expect.poll(async () => (await demandes(page, "plex_sections")).length).toBeGreaterThan(avant);
});

test("l'accueil a son ordre par défaut, et garde celui qu'on choisit sans toucher à l'autre mode", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "au clic : ordinateur, téléphone");
  const avant = JSON.stringify([{ id: "trending", on: true }, { id: "continue", on: false }]);
  await ouvrir(page, info, "vide&unifie");
  await page.evaluate((r) => localStorage.setItem("maku.home", r), avant);
  const reglages = async () => {
    await page.evaluate(async () => (await import("/src/lib/nav.svelte.ts" as string)).go({ name: "settings", page: "interface" }));
    await deplier(page, "Accueil");
    await expect(page.locator(".row-line")).toHaveCount(6);
    return page.locator(".row-line").evaluateAll((l) => l.map((r) => `${r.querySelector("input")!.checked ? "+" : "-"} ${r.querySelector("span")!.textContent}`));
  };
  const defaut = ["+ Continuer à regarder", "- Ajouts récents", "+ Ajouts récents · Films", "+ Ajouts récents · Séries TV", "+ Tendances à demander", "- Ajouts récents · Musique"];
  expect(await reglages()).toEqual(defaut);

  // La musique monte d'un rang : c'est gardé à l'ouverture suivante (`ouvrir` viderait les préférences).
  await page.locator(".row-line").nth(5).getByRole("button", { name: "Monter" }).click();
  const garde = await page.evaluate(() => ({ ici: localStorage.getItem("maku.home.unified"), ailleurs: localStorage.getItem("maku.home") }));
  expect(JSON.parse(garde.ici!).map((r: { id: string }) => r.id)).toEqual(["continue", "recent", "lib:1", "lib:2", "lib:3", "trending"]);
  expect(garde.ailleurs).toBe(avant);
  await page.addInitScript((g) => Object.entries(g).forEach(([k, v]) => localStorage.setItem(k, v)), { "maku.home.unified": garde.ici!, "maku.home": avant });
  await page.reload();
  await page.waitForLoadState("networkidle");
  expect((await reglages())[4]).toBe("- Ajouts récents · Musique");
  // « Rétablir l'accueil » revient à l'ordre du mode unifié.
  const retablir = page.getByRole("button", { name: "Rétablir l'accueil" });
  await retablir.click();
  // Au téléphone, c'est une icône : un second toucher confirme.
  if (appareil(info) === "telephone") await retablir.click();
  expect(await reglages()).toEqual(defaut);
});

test("sans le mode unifié, la fiche ne parle pas de serveur", async ({ page }, info) => {
  await ouvrir(page, info, "fiche");
  await expect(page.locator("main")).toContainText("Les Échos du Nord");
  await expect(page.getByRole("combobox", { name: "Serveur" })).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__unifie?.length ?? 0)).toBe(0);
});
