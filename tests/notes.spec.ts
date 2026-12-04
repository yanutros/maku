// Notes de version : les anciennes versions se lisent dans Maku, dépliées sur place, avec les nouveautés en vert
// et les corrections en orange. Sur téléviseur, pas de lien vers GitHub (pas forcément de navigateur).
import { expect, test } from "@playwright/test";
import { appareil, ouvrir, selectionVisible, touche } from "./outils";

const VERT = "rgb(76, 195, 138)";
const ORANGE = "rgb(255, 154, 60)";

test("notes de version : les anciennes versions se déplient sans quitter Maku", async ({ page }, info) => {
  await ouvrir(page, info, "notes");
  const fenetre = page.getByRole("dialog");
  await expect(fenetre.getByRole("heading", { name: "Notes de version" })).toBeVisible();
  await expect(fenetre.getByText("Maku 1.4.0")).toBeVisible();

  // La version installée : ses rubriques en couleur, sans la liste des paquets.
  const notes = fenetre.locator(".current > h4");
  await expect(notes).toHaveText(["Nouveautés", "Corrections"]);
  await expect(notes.nth(0)).toHaveCSS("color", VERT);
  await expect(notes.nth(1)).toHaveCSS("color", ORANGE);
  await expect(fenetre.getByText("Maku_x64-setup.exe")).toHaveCount(0);

  // Les versions plus anciennes seulement (ni elle-même, ni une plus récente), repliées.
  const lignes = fenetre.locator(".release-row");
  await expect(fenetre.getByRole("heading", { name: "Versions antérieures" })).toBeVisible();
  await expect(lignes).toHaveCount(2);
  await expect(lignes.nth(0)).toContainText("v1.3.1");
  await expect(lignes.nth(0)).toContainText("2 modifications");
  await expect(lignes.nth(1)).toContainText("v1.3.0");
  await expect(lignes.nth(1)).toContainText("3 modifications");
  await expect(fenetre.getByText("Les sous-titres reviennent après une pause.")).toHaveCount(0);

  // Dépliée : ses notes, rubrique et puces en orange pour des corrections ; repliée au second appui.
  await lignes.nth(0).click();
  await expect(lignes.nth(0)).toHaveAttribute("aria-expanded", "true");
  const ancienne = fenetre.locator(".release-notes");
  await expect(ancienne.getByText("Les sous-titres reviennent après une pause.")).toBeVisible();
  await expect(ancienne.locator("h4")).toHaveCSS("color", ORANGE);
  expect(await ancienne.locator("li").first().evaluate((li) => getComputedStyle(li, "::marker").color)).toBe(ORANGE);
  await lignes.nth(0).click();
  await expect(ancienne).toHaveCount(0);

  // Nouveautés et améliorations en vert, sécurité à part.
  await lignes.nth(1).click();
  await expect(ancienne.locator("h4")).toHaveText(["Nouveautés", "Améliorations", "Sécurité"]);
  await expect(ancienne.locator("h4").nth(1)).toHaveCSS("color", VERT);
  await expect(ancienne.locator("h4").nth(2)).not.toHaveCSS("color", VERT);
  await expect(ancienne.locator("h4").nth(2)).not.toHaveCSS("color", ORANGE);

  // Toutes les versions sur GitHub : sur ordinateur et téléphone, pas sur téléviseur.
  await expect(fenetre.getByRole("button", { name: "Toutes les versions" })).toHaveCount(appareil(info) === "tv" ? 0 : 1);
});

test("TV : l'historique se parcourt à la télécommande", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande : téléviseur");
  await ouvrir(page, info, "notes");
  const fenetre = page.getByRole("dialog");
  await expect(fenetre.locator("footer .btn.primary")).toBeFocused();
  // Haut : la dernière version de la liste, puis celle du dessus ; OK la déplie.
  await touche(page, "ArrowUp");
  await expect(fenetre.locator(".release-row").nth(1)).toBeFocused();
  await touche(page, "ArrowUp");
  await expect(fenetre.locator(".release-row").nth(0)).toBeFocused();
  await touche(page, "Enter");
  await expect(fenetre.getByText("Le volume est gardé d'un épisode à l'autre.")).toBeVisible();
  await selectionVisible(page);
  // Bas : ses notes, puis la version suivante.
  await touche(page, "ArrowDown");
  await expect(fenetre.locator(".release-notes")).toBeFocused();
  await touche(page, "ArrowDown");
  await expect(fenetre.locator(".release-row").nth(1)).toBeFocused();
  await selectionVisible(page);

  // La dernière version dépliée se lit jusqu'au bout, puis haut remonte jusqu'aux notes du début.
  await touche(page, "Enter");
  await touche(page, "ArrowDown");
  await expect(fenetre.locator(".release-notes").nth(1)).toBeFocused();
  await aLEcran(fenetre.getByText("Jetons chiffrés sur le disque."));
  await touche(page, "ArrowUp", 4);
  await expect(fenetre.locator(".current")).toBeFocused();
  await aLEcran(fenetre.getByText("Bandes-annonces"));
});

/** Le texte se voit dans la partie qui défile de la fenêtre (pas caché au-dessus ou en dessous). */
async function aLEcran(texte: import("@playwright/test").Locator) {
  const [r, zone] = await Promise.all([texte.boundingBox(), texte.page().locator(".notes").boundingBox()]);
  expect(r!.y).toBeGreaterThanOrEqual(zone!.y);
  expect(r!.y + r!.height).toBeLessThanOrEqual(zone!.y + zone!.height);
}

test("ordinateur : les textes des notes ne prennent pas la sélection", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "télécommande : téléviseur");
  await ouvrir(page, info, "notes");
  const fenetre = page.getByRole("dialog");
  await fenetre.locator(".release-row").first().click();
  await expect(fenetre.locator(".current, .release-notes").first()).toBeVisible();
  for (const bloc of await fenetre.locator(".current, .release-notes").all()) await expect(bloc).not.toHaveAttribute("tabindex");
});

test("GitHub ne répond pas : les notes de la version installée restent lisibles", async ({ page }, info) => {
  await ouvrir(page, info, "notes&historique-hs");
  const fenetre = page.getByRole("dialog");
  await expect(fenetre.getByText("La recherche garde le texte tapé.")).toBeVisible();
  await expect(fenetre.getByText("Les versions antérieures n'ont pas pu être chargées.")).toBeVisible();
  await expect(fenetre.locator(".release-row")).toHaveCount(0);
});

test.describe("en anglais", () => {
  test.use({ locale: "en-US" });

  test("les rubriques anglaises sont colorées aussi", async ({ page }, info) => {
    test.skip(appareil(info) !== "pc", "même rendu partout");
    await ouvrir(page, info, "notes");
    const fenetre = page.getByRole("dialog");
    await expect(fenetre.locator(".current > h4")).toHaveText(["New", "Fixes"]);
    await expect(fenetre.locator(".current > h4").nth(1)).toHaveCSS("color", ORANGE);
    await fenetre.locator(".release-row").first().click();
    await expect(fenetre.getByText("Subtitles come back after a pause.")).toBeVisible();
    await expect(fenetre.locator(".release-row").first()).toContainText("2 changes");
  });
});
