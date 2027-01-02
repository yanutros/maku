// Plusieurs comptes Jellyfin ou Emby gardés : l'écran de choix, comme celui des serveurs Plex.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil } from "./outils";

async function ouvrir(page: Page, info: TestInfo, options: string) {
  const device = { tv: "&device=tv", telephone: "&device=phone" }[appareil(info) as string] ?? "";
  await page.goto(`/?demo=vide&deconnecte${options}${device}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 20_000 });
}

const titre = (page: Page) => page.getByRole("heading", { level: 1 });
const ronds = (page: Page) => page.locator(".profile");
const rond = (page: Page, nom: string) => page.locator(".profile", { hasText: nom });
const repris = (page: Page) => page.evaluate(() => (window as unknown as { __resumed?: string }).__resumed);

test("changer de serveur depuis Jellyfin : droit au choix du compte, chacun avec son serveur", async ({ page }, info) => {
  await ouvrir(page, info, "&comptes&dernier=jellyfin&premier");
  await expect(titre(page)).toHaveText("Choisis un compte Jellyfin");
  // Par ordre alphabétique ; « Noé », gardé sans son nom par une version précédente, le reçoit de son serveur.
  await expect(page.locator(".profile .name")).toHaveText(["Camille", "Léo", "Noé", "Zoé", "Ajouter un compte"]);
  await expect(rond(page, "Camille")).toContainText("Maison");
  await expect(rond(page, "Zoé")).toContainText("À reconnecter");
  // Le compte Emby n'est pas mêlé à ceux de Jellyfin. Rien ne dépasse de l'écran en largeur.
  const dehors = await page.evaluate(() => [...document.querySelectorAll(".picker button")].filter((b) => { const r = b.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth; }).length);
  expect(dehors).toBe(0);
  // « Ajouter » n'est pas seul sur sa ligne : cinq ronds par ligne sur ordinateur, deux au téléphone.
  const lignes = await ronds(page).evaluateAll((l) => new Set(l.map((e) => Math.round(e.getBoundingClientRect().top))).size);
  expect(lignes).toBe(appareil(info) === "telephone" ? 3 : 1);
  if (appareil(info) === "tv") await expect(rond(page, "Camille")).toBeFocused();
  await rond(page, "Camille").click();
  await expect(titre(page).filter({ hasText: "Choisis" })).toHaveCount(0);
  expect(await repris(page)).toBe("jellyfin:maison#1");
});

test("l'écran des services dit combien de comptes sont gardés, et mène à leur choix", async ({ page }, info) => {
  await ouvrir(page, info, "&comptes&dernier=plex");
  const jellyfin = page.locator(".server-btn.jellyfin");
  await expect(jellyfin).toContainText("4 comptes");
  // « Autre compte » reste à côté d'Emby, qui n'en a qu'un ; pour Jellyfin, il est sur l'écran de choix.
  await expect(page.getByRole("button", { name: /^Autre compte/ })).toHaveCount(1);
  await jellyfin.click();
  await expect(titre(page)).toHaveText("Choisis un compte Jellyfin");
  await page.getByRole("button", { name: "Autre service" }).click();
  await expect(page.locator(".server-btn")).toHaveCount(3);
});

test("session fermée : il ne reste que le mot de passe à saisir ; serveur éteint : les autres comptes restent", async ({ page }, info) => {
  await ouvrir(page, info, "&comptes&dernier=jellyfin");
  await rond(page, "Noé").click();
  await expect(page.getByText("Le serveur ne répond pas.")).toBeVisible();
  await expect(ronds(page)).toHaveCount(5);
  for (const [nom, adresse] of [["Zoé", "http://bureau.lan:8096"], ["Léo", "http://maison.lan:8096"]]) {
    await rond(page, nom).click();
    await expect(page.getByLabel("Adresse du serveur Jellyfin")).toHaveValue(adresse);
    await expect(page.getByLabel("Identifiant")).toHaveValue(nom);
    // « Léo » : le serveur vient de refuser sa session, et Maku le dit.
    await expect(page.getByText("Ta session Jellyfin a expiré")).toHaveCount(nom === "Léo" ? 1 : 0);
    await page.getByRole("button", { name: "Retour" }).click();
    await expect(titre(page)).toHaveText("Choisis un compte Jellyfin");
  }
});

test("ajouter un compte : un formulaire vide, et Retour ramène aux comptes", async ({ page }, info) => {
  await ouvrir(page, info, "&comptes&dernier=jellyfin");
  await rond(page, "Ajouter un compte").click();
  // Plusieurs serveurs connus : aucun n'est proposé d'office.
  await expect(page.getByLabel("Adresse du serveur Jellyfin")).toHaveValue("");
  await expect(page.getByLabel("Identifiant")).toHaveValue("");
  await page.getByRole("button", { name: "Retour" }).click();
  await expect(ronds(page)).toHaveCount(5);
});

test("gérer les comptes : retirer demande une confirmation ; à un seul, retour aux services", async ({ page }, info) => {
  await ouvrir(page, info, "&comptes&dernier=jellyfin");
  await page.getByRole("button", { name: "Gérer les comptes" }).click();
  await expect(rond(page, "Ajouter un compte")).toHaveCount(0);
  await rond(page, "Léo").click();
  await expect(rond(page, "Léo")).toContainText("Retirer de l'appareil ?");
  // Un autre compte : la confirmation passe à lui, rien n'est retiré.
  await rond(page, "Camille").click();
  await expect(rond(page, "Léo")).toContainText("Maison");
  await expect(ronds(page)).toHaveCount(4);
  await page.getByRole("button", { name: "Terminé" }).click();
  await page.getByRole("button", { name: "Gérer les comptes" }).click();
  await expect(rond(page, "Camille")).toContainText("Maison");
  for (const nom of ["Léo", "Noé", "Zoé"]) {
    await rond(page, nom).click();
    await rond(page, nom).click();
    await expect(rond(page, nom)).toHaveCount(0);
  }
  await expect(page.locator(".server-btn.jellyfin")).toContainText("Camille");
  // Aucun compte n'a été ouvert en chemin.
  expect(await repris(page)).toBeUndefined();
});

/** Maku ouvert sur le compte Jellyfin de Camille, avec d'autres comptes gardés. */
async function lancer(page: Page, info: TestInfo, options = "") {
  const device = { tv: "&device=tv", telephone: "&device=phone" }[appareil(info) as string] ?? "";
  await page.goto(`/?demo=vide&jellyfin&comptes${options}${device}`);
}

const choix = (page: Page) => page.getByRole("heading", { level: 1, name: "Qui regarde ?" });

test("au lancement, plusieurs comptes : « Qui regarde ? » ; le sien s'ouvre sans rien redemander au serveur", async ({ page }, info) => {
  await lancer(page, info);
  await expect(choix(page)).toBeVisible({ timeout: 20_000 });
  // Pas d'annulation : il faut choisir. Télé : la sélection part du dernier compte utilisé.
  await expect(page.getByRole("button", { name: "Annuler" })).toHaveCount(0);
  if (appareil(info) === "tv") await expect(rond(page, "Camille")).toBeFocused();
  await rond(page, "Camille").click();
  await expect(choix(page)).toHaveCount(0);
  await expect(page.locator(".app")).toBeVisible();
  expect(await repris(page)).toBeUndefined();
});

test("au lancement, l'autre compte s'ouvre à sa place ; « Autre service » mène aux trois services", async ({ page }, info) => {
  await lancer(page, info, "&quatre");
  await rond(page, "Anna").click();
  await expect(page.locator(".app")).toBeVisible();
  expect(await repris(page)).toBe("jellyfin:maison#6");
  await lancer(page, info);
  await page.getByRole("button", { name: "Autre service" }).click();
  await expect(page.locator(".server-btn")).toHaveCount(3);
  // Revenir à Jellyfin : plus aucun compte n'est ouvert, celui de Camille se rouvre vraiment.
  await page.locator(".server-btn.jellyfin").click();
  await expect(titre(page)).toHaveText("Choisis un compte Jellyfin");
  await rond(page, "Camille").click();
  await expect(page.locator(".app")).toBeVisible();
  expect(await repris(page)).toBe("jellyfin:maison#1");
});

test("connexion automatique, ou un seul compte : rien n'est demandé au lancement", async ({ page }, info) => {
  await lancer(page, info, "&auto");
  await expect(page.locator(".app")).toBeVisible({ timeout: 20_000 });
  await expect(choix(page)).toHaveCount(0);
  await page.goto("/?demo=vide&jellyfin&souvenir");
  await expect(page.locator(".app")).toBeVisible();
  await expect(choix(page)).toHaveCount(0);
  await expect(page.locator("aside").getByTitle("Changer d'utilisateur")).toHaveCount(0);
});

test("en cours de route : le menu (ou les Réglages, au téléphone) ouvre « Qui regarde ? », et Annuler revient", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "télé : Réglages › Changer de serveur");
  await lancer(page, info, "&auto&quatre");
  await expect(page.locator(".app")).toBeVisible({ timeout: 20_000 });
  const ouvrirChoix = async () => {
    if (appareil(info) === "telephone") await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "settings", page: "account" }));
    await page.getByRole("button", { name: "Changer d'utilisateur" }).first().click();
    await expect(choix(page)).toBeVisible();
  };
  await ouvrirChoix();
  await page.getByRole("button", { name: "Annuler" }).click();
  await expect(page.locator(".app")).toBeVisible();
  await ouvrirChoix();
  await rond(page, "Anna").click();
  await expect(page.locator(".app")).toBeVisible();
  expect(await repris(page)).toBe("jellyfin:maison#6");
  // Le nouveau compte repart de l'accueil.
  expect(await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).nav.view.name)).toBe("home");
});
