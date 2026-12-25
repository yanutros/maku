// Premiers pas : sans Seerr ni Tracearr, Découvrir et les Statistiques expliquent quoi faire au lieu d'une erreur ;
// l'administrateur est accueilli à sa première connexion, selon ce que Maku trouve sur son serveur.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, ouvrir, retour } from "./outils";

const page_ = async (page: Page, info: TestInfo, nom: "Découvrir" | "Mes statistiques", options: string) => {
  await ouvrir(page, info, `vide&sansservices${options}`);
  const telephone = appareil(info) === "telephone";
  const bouton = telephone ? page.locator("nav.tabs button", { hasText: nom === "Découvrir" ? nom : "Stats" }) : page.locator(`[title="${nom}"]`);
  // Téléviseur : au clavier de la télécommande, comme tout le menu.
  if (appareil(info) === "tv") {
    await bouton.focus();
    await page.keyboard.press("Enter");
  } else await bouton.click();
};

/** Première connexion : le compte Plex gardé, depuis l'écran de connexion. */
async function connexion(page: Page, info: TestInfo, options = "") {
  const device = { tv: "&device=tv", telephone: "&device=phone" }[appareil(info) as string] ?? "";
  await page.goto(`/?demo=vide&sansservices&deconnecte&souvenir&premier${options}${device}`);
  const plex = page.locator(".server-btn.plex");
  await plex.waitFor({ timeout: 20_000 });
  await plex.focus();
  await page.keyboard.press("Enter");
  await page.locator("main").waitFor();
}

test("sans Seerr, un utilisateur sait à qui s'adresser", async ({ page }, info) => {
  await page_(page, info, "Découvrir", "");
  const bloc = page.locator('.setup[data-step="user"]');
  await expect(bloc).toContainText("Demande une invitation à son administrateur");
  await expect(bloc.getByRole("button")).toHaveCount(1);
  await expect(page.getByText("Voir le guide")).toHaveCount(0);
  await bloc.getByRole("button", { name: "J'ai une invitation" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByPlaceholder("https://seerr.mondomaine.fr")).toHaveCount(1);
  await expect(page.locator(".settings")).toBeVisible();
});

test("sans Tracearr, un administrateur est orienté vers le guide", async ({ page }, info) => {
  await page_(page, info, "Mes statistiques", "&admin");
  const bloc = page.locator('.setup[data-step="install"]');
  await expect(bloc).toContainText("Maku Server");
  await expect(bloc.getByRole("button", { name: "J'ai déjà l'adresse" })).toBeVisible();
  // Au téléviseur, sans navigateur : un QR code.
  const tv = appareil(info) === "tv";
  await expect(bloc.locator("svg.qr")).toHaveCount(tv ? 1 : 0);
  await expect(bloc.getByRole("button", { name: "Voir le guide" })).toHaveCount(tv ? 0 : 1);
});

test("Maku Server trouvé : il reste à se connecter, ou à y ajouter le service", async ({ page }, info) => {
  await page_(page, info, "Découvrir", "&relay");
  await expect(page.locator('.setup[data-step="signin"]')).toContainText("il ne reste qu'à te connecter");
  await page_(page, info, "Découvrir", "&relaisvide&admin");
  await expect(page.locator('.setup[data-step="add"]')).toContainText("Seerr n'y est pas encore relié");
  await page_(page, info, "Découvrir", "&jellyfin&admin");
  await expect(page.locator('.setup[data-step="install"]')).toContainText("plugin Maku pour Jellyfin");
});

test("sans Seerr, la recherche n'affiche pas d'erreur", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "la recherche s'y saisit au clavier de la télé");
  await ouvrir(page, info, "vide&sansservices");
  if (appareil(info) === "telephone") await page.getByRole("button", { name: "Rechercher" }).click();
  await page.locator('header input[type="search"]').fill("station");
  await expect(page.getByText("Dans ta bibliothèque")).toBeVisible();
  await expect(page.getByText(/Pas dans la bibliothèque/)).toHaveCount(0);
  await expect(page.getByText(/Seerr/)).toHaveCount(0);
});

test("première connexion d'un administrateur, Maku Server trouvé : Réglages, Interface", async ({ page }, info) => {
  await connexion(page, info, "&admin&relay");
  await expect(page.locator(".welcome")).toContainText("Ton serveur est prêt pour Maku");
  await expect(page.getByRole("radiogroup", { name: "Couleur" })).toBeVisible();
  await page.locator(".welcome").getByRole("button", { name: "C'est bon" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".welcome")).toHaveCount(0);
});

test("première connexion d'un administrateur, rien trouvé : le guide, une seule fois", async ({ page }, info) => {
  await connexion(page, info, "&admin");
  const fenetre = page.getByRole("dialog", { name: "Va plus loin avec Maku" });
  await expect(fenetre).toContainText("Maku Server");
  // Entière à l'écran, et un bouton déjà sélectionné.
  const b = (await fenetre.boundingBox())!;
  const vue = page.viewportSize()!;
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.y + b.height).toBeLessThanOrEqual(vue.height);
  expect(await fenetre.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  if (appareil(info) === "tv") await retour(page);
  else await fenetre.getByRole("button", { name: "Plus tard" }).click();
  await expect(fenetre).toHaveCount(0);
  await connexion(page, info, "&admin");
  await page.waitForTimeout(800);
  await expect(fenetre).toHaveCount(0);
});

test("première connexion d'un simple utilisateur : l'accueil, sans fenêtre", async ({ page }, info) => {
  await connexion(page, info);
  await page.waitForTimeout(800);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".settings")).toHaveCount(0);
});
