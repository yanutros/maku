// Premiers pas : sans Seerr ni Tracearr, Découvrir et les Statistiques expliquent quoi faire au lieu d'une erreur ;
// l'administrateur est accueilli à sa première connexion, selon ce que Maku trouve sur son serveur.
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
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

/** Première connexion : un compte gardé (Plex, sinon `serveur`), depuis l'écran de connexion. */
async function connexion(page: Page, info: TestInfo, options = "", serveur = "plex") {
  const device = { tv: "&device=tv", telephone: "&device=phone" }[appareil(info) as string] ?? "";
  await page.goto(`/?demo=vide&sansservices&deconnecte&souvenir&premier${options}${device}`);
  const bouton = page.locator(`.server-btn.${serveur}`);
  await bouton.waitFor({ timeout: 20_000 });
  await bouton.focus();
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
  await expect(bloc.getByRole("button", { name: "Maku Server est déjà installé" })).toBeVisible();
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
  await expect(page.locator(".welcome p.muted")).toHaveText("Maku Server est trouvé. Choisis tes couleurs et ton accueil.");
  // Au téléviseur, les couleurs ont leur page, juste sous la carte.
  if (appareil(info) === "tv") await expect(page.locator(".sub-row", { hasText: "Apparence" })).toBeVisible();
  else await expect(page.getByRole("radiogroup", { name: "Couleur" })).toBeVisible();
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

/** L'adresse de Maku Server, saisie puis envoyée. À la télé, le champ s'ouvre avec OK. */
async function adresse(page: Page, info: TestInfo, url: string) {
  const champ = page.getByLabel("Adresse de Maku Server");
  await champ.focus();
  if (appareil(info) === "tv") await page.keyboard.press("Enter");
  await champ.fill(url);
  await page.getByRole("button", { name: "Relier" }).click();
}

/** Au clavier : à la télé, la page se décale quand le menu se replie, un clic tomberait à côté. */
async function dejaInstalle(page: Page) {
  await page.getByRole("button", { name: "Maku Server est déjà installé" }).focus();
  await page.keyboard.press("Enter");
}

test("Maku Server déjà installé ailleurs : son adresse suffit", async ({ page }, info) => {
  await connexion(page, info, "&admin");
  const fenetre = page.getByRole("dialog", { name: "Va plus loin avec Maku" });
  await fenetre.getByRole("button", { name: "Maku Server est déjà installé" }).click();
  await adresse(page, info, "https://rien.exemple.fr");
  await expect(fenetre).toContainText("Aucun Maku Server ne répond à cette adresse");
  await adresse(page, info, "https://autre.exemple.fr");
  await expect(fenetre).toContainText("relié à un autre serveur");
  await adresse(page, info, "maku.exemple.fr");
  await expect(fenetre).toHaveCount(0);
  // La suite est celle d'un relais trouvé tout seul : Réglages, Interface, avec Seerr relié.
  await expect(page.locator(".welcome li").first()).toContainText("Connecté");
  await expect(page.locator(".welcome li").last()).toContainText("À connecter");
});

test("avec Emby, l'adresse donnée reste connue et Seerr attend la connexion", async ({ page }, info) => {
  await connexion(page, info, "&admin", "emby");
  await dejaInstalle(page);
  await adresse(page, info, "https://maku.exemple.fr");
  await expect(page.locator(".welcome")).toBeVisible();
  // Maku cherche de nouveau à l'adresse du serveur, sans rien y trouver : l'adresse donnée compte toujours.
  await page.waitForTimeout(600);
  await expect(page.locator(".welcome li").first()).toContainText("À connecter");
});

test("depuis Découvrir, l'adresse de Maku Server ouvre la page", async ({ page }, info) => {
  await page_(page, info, "Découvrir", "&admin");
  await dejaInstalle(page);
  // Tout est centré sous le titre : boutons et lien compris.
  const milieu = (l: Locator) => l.evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(); return b.x + b.width / 2; });
  const titre = await milieu(page.locator(".setup h1, .setup h2").first());
  for (const bloc of [".actions", ".other", "form p"]) expect(Math.abs((await milieu(page.locator(`.setup ${bloc}`).first())) - titre)).toBeLessThan(3);
  // Le lien s'éclaire quand on le vise (au clavier ou à la télécommande, quand il est sélectionné).
  const lien = page.getByRole("button", { name: "Je n'ai que l'adresse" });
  const couleur = () => lien.evaluate((e) => getComputedStyle(e).color);
  const repos = await couleur();
  if (["tv", "telephone"].includes(appareil(info))) await page.keyboard.press("ArrowDown").then(() => lien.focus());
  else await lien.hover();
  await expect.poll(couleur).not.toBe(repos);
  await adresse(page, info, "https://maku.exemple.fr");
  await expect(page.locator(".setup")).toHaveCount(0);
  // Avec Jellyfin, il reste à se connecter à Seerr.
  await page_(page, info, "Découvrir", "&admin&jellyfin");
  await dejaInstalle(page);
  await adresse(page, info, "https://maku.exemple.fr");
  await expect(page.locator('.setup[data-step="signin"]')).toBeVisible();
});

test("première connexion d'un simple utilisateur : l'accueil, sans fenêtre", async ({ page }, info) => {
  await connexion(page, info);
  await page.waitForTimeout(800);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".settings")).toHaveCount(0);
});
