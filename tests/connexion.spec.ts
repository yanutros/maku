// Écran de connexion : le mur d'affiches (ordinateur, tablette, télé) ou la carte du téléphone, le choix du serveur,
// les comptes gardés, puis le formulaire ou le code.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil } from "./outils";

async function connexion(page: Page, info: TestInfo, options = "") {
  const device = { tv: "&device=tv", telephone: "&device=phone" }[appareil(info) as string] ?? "";
  await page.goto(`/?demo=vide&deconnecte${options}${device}`);
  // Le premier chargement compile l'application : il peut dépasser les 5 s habituelles.
  await expect(page.getByRole("heading", { level: 1, name: "Maku" })).toBeVisible({ timeout: 20_000 });
}

const serveur = (page: Page, nom: string) => page.locator(".server-btn", { hasText: nom });

/** Rien ne dépasse de l'écran en largeur, et chaque bouton est entier. */
async function dansLEcran(page: Page) {
  const dehors = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".panel button, .panel input, .panel .code span, .panel h2")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight;
      })
      .map((el) => el.outerHTML.slice(0, 90)),
  );
  expect(dehors).toEqual([]);
}

test("connexion : le mur d'affiches partout, sauf au téléphone qui a sa carte", async ({ page }, info) => {
  await connexion(page, info);
  const telephone = appareil(info) === "telephone";
  await expect(page.locator(".wall")).toHaveCount(telephone ? 0 : 1);
  // Le soleil et le nom de Maku, sur tous les appareils.
  await expect(page.locator(".brand .name > *")).toHaveCount(2);
  await expect(page.getByRole("heading", { name: "Bienvenue sur Maku" })).toBeVisible();
  // Sans compte gardé : trois choix égaux, et pas de bouton « Autre compte ».
  await expect(page.locator(".server-btn")).toHaveCount(3);
  await expect(page.locator(".server-btn.known")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Autre compte/ })).toHaveCount(0);
  await dansLEcran(page);
});

test("connexion : les comptes gardés sont nommés, et chacun peut être changé", async ({ page }, info) => {
  await connexion(page, info, "&souvenir");
  await expect(page.locator(".server-btn.known")).toContainText("Plex");
  // Pas de mot d'accueil : seul le nom de Maku sert de titre.
  await expect(page.getByRole("heading")).toHaveCount(1);
  await expect(serveur(page, "Jellyfin")).toContainText("Camille");
  await expect(serveur(page, "Emby")).toContainText("Léo");
  await dansLEcran(page);
  // Télé : la sélection part du compte mis en avant.
  if (appareil(info) === "tv") await expect(page.locator(".server-btn.known")).toBeFocused();
  // Un autre compte Emby : le formulaire, avec l'adresse déjà remplie.
  await page.getByRole("button", { name: "Autre compte · Emby" }).click();
  await expect(page.getByLabel("Adresse du serveur Emby")).toHaveValue("http://emby.lan:8096");
  await expect(page.getByRole("button", { name: "Avec Quick Connect" })).toHaveCount(0);
  await dansLEcran(page);
  await page.getByRole("button", { name: "Retour" }).click();
  await expect(page.locator(".server-btn")).toHaveCount(3);
});

test("connexion : le code de Plex et celui de Quick Connect tiennent à l'écran", async ({ page }, info) => {
  await connexion(page, info);
  await serveur(page, "Plex").click();
  // Télé : pas de navigateur, le code tout de suite.
  if (appareil(info) !== "tv") await page.getByRole("button", { name: /plex\.tv\/link/ }).click();
  await expect(page.locator(".code span")).toHaveText(["K", "7", "P", "D"]);
  await dansLEcran(page);
  await page.getByRole("button", { name: "Retour" }).click();
  await serveur(page, "Jellyfin").click();
  const quick = page.getByRole("button", { name: "Avec Quick Connect" });
  await expect(quick).toBeDisabled();
  const adresse = page.getByLabel("Adresse du serveur Jellyfin");
  if (appareil(info) === "tv") {
    // À la télécommande, OK rend le champ modifiable.
    await adresse.focus();
    await page.keyboard.press("Enter");
    await expect(adresse).toBeEditable();
  }
  await adresse.fill("http://jellyfin.lan:8096");
  await quick.click();
  await expect(page.locator(".code span")).toHaveCount(6);
  await dansLEcran(page);
});

test("connexion : le dernier serveur quitté est mis en avant, à ses couleurs", async ({ page }, info) => {
  const fonds = new Set<string>();
  for (const [dernier, nom] of [["plex", "Plex"], ["jellyfin", "Jellyfin"], ["emby", "Emby"]]) {
    await connexion(page, info, `&souvenir&dernier=${dernier}`);
    const bouton = page.locator(".server-btn.known");
    await expect(bouton).toHaveCount(1);
    await expect(bouton).toContainText(nom);
    fonds.add(await bouton.evaluate((el) => getComputedStyle(el).background));
  }
  expect(fonds.size).toBe(3);
  // Son compte n'est plus gardé : personne n'est mis en avant.
  await connexion(page, info, "&dernier=emby");
  await expect(page.locator(".server-btn")).toHaveCount(3);
  await expect(page.locator(".server-btn.known")).toHaveCount(0);
});

test("connexion : au téléphone, la carte au milieu et le nom à mi-chemin du haut", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "téléphone seulement");
  await connexion(page, info, "&souvenir");
  const r = await page.evaluate(() => {
    const [nom, carte] = [".brand", ".panel"].map((s) => document.querySelector(s)!.getBoundingClientRect());
    return { carte: (carte.top + carte.bottom - innerHeight) / 2, nom: (nom.top + nom.bottom - carte.top) / 2 };
  });
  expect(Math.abs(r.carte)).toBeLessThan(3);
  expect(Math.abs(r.nom)).toBeLessThan(3);
});

/** Le nom de Maku en haut, le panneau dessous, tous deux au milieu de l'écran. */
async function centre(page: Page) {
  const r = await page.evaluate(() => {
    const [nom, panneau] = [".brand .name", ".panel"].map((s) => document.querySelector(s)!.getBoundingClientRect());
    const milieu = (b: DOMRect) => Math.abs((b.left + b.right) / 2 - innerWidth / 2);
    return { nom: milieu(nom), panneau: milieu(panneau), dessous: panneau.top - nom.bottom, haut: nom.top };
  });
  expect(r.nom).toBeLessThan(2);
  expect(r.panneau).toBeLessThan(2);
  expect(r.dessous).toBeGreaterThan(0);
  expect(r.haut).toBeGreaterThanOrEqual(0);
}

test("connexion : le nom de Maku au-dessus du panneau, au milieu de l'écran", async ({ page }, info) => {
  await connexion(page, info, "&souvenir");
  await centre(page);
  await page.getByRole("button", { name: "Autre compte · Jellyfin" }).click();
  await centre(page);
  await dansLEcran(page);
  if (appareil(info) !== "pc") return;
  // Une tablette debout.
  await page.setViewportSize({ width: 820, height: 1180 });
  await connexion(page, info, "&souvenir&device=tablet");
  await centre(page);
  await dansLEcran(page);
});
