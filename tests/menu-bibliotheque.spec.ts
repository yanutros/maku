// Menu « ⋮ » d'une bibliothèque, dans le menu de gauche (ordinateur) : l'entretien que l'administrateur faisait depuis
// le tableau de bord, et de quoi masquer, modifier ou supprimer la bibliothèque.
import { expect, test, type Page } from "@playwright/test";
import { appareil, deplier, ouvrir } from "./outils";

const ligne = (page: Page, titre: string) => page.locator("div.library", { hasText: titre });
const choix = (page: Page) => page.getByRole("menu").getByRole("menuitem");

async function ouvrirMenu(page: Page, titre: string) {
  await ligne(page, titre).hover();
  await ligne(page, titre).getByRole("button", { name: `Actions pour ${titre}` }).click();
  await expect(page.getByRole("menu", { name: titre })).toBeVisible();
}

test.describe("bouton ⋮ d'une bibliothèque", () => {
  test("ordinateur seulement ; visible au survol ; toutes les actions de Plex pour l'administrateur", async ({ page }, info) => {
    await ouvrir(page, info, "vide&admin");
    if (["tv", "telephone"].includes(appareil(info))) return expect(page.locator(".library .dots")).toHaveCount(0);
    const dots = ligne(page, "Films").locator(".dots");
    await expect(dots).toHaveCSS("opacity", "0");
    await ligne(page, "Films").hover();
    await expect(dots).toHaveCSS("opacity", "1");
    await expect(dots).toHaveAttribute("title", "Actions");
    await dots.click();
    await expect(choix(page)).toHaveText([
      "Masquer du menu",
      "Réorganiser",
      "Scanner les fichiers de la bibliothèque",
      "Accorder l'accès…",
      "Modifier…",
      "Actualiser toutes les métadonnées",
      "Vider la corbeille",
      "Analyser",
      "Supprimer",
    ]);
    // Échap ferme ; le clic droit ouvre le même menu, sans ouvrir la bibliothèque.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await ligne(page, "Séries TV").click({ button: "right" });
    await expect(page.getByRole("menu", { name: "Séries TV" })).toBeVisible();
  });

  test("sans droit d'administration : le menu et lui seul", async ({ page }, info) => {
    test.skip(["tv", "telephone"].includes(appareil(info)), "ordinateur");
    await ouvrir(page, info, "vide");
    await ouvrirMenu(page, "Films");
    await expect(choix(page)).toHaveText(["Masquer du menu", "Réorganiser"]);
    await choix(page).first().click();
    await expect(ligne(page, "Films")).toHaveCount(0);
    const titre = page.locator(".group.libraries");
    const avant = await titre.boundingBox();
    await ouvrirMenu(page, "Musique");
    await choix(page).nth(1).click();
    // La coche apparaît sans pousser le menu.
    await expect(page.getByRole("button", { name: "Terminer" })).toBeVisible();
    expect((await titre.boundingBox())!.height).toBe(avant!.height);
    // Pas de stylo à côté de « Bibliothèques » : seulement la coche, le temps de ranger.
    await page.getByRole("button", { name: "Terminer" }).click();
    await expect(ligne(page, "Musique")).toHaveCount(1);
    await expect(page.locator(".group .customize")).toHaveCount(0);
  });

  test("tablette : pas de bouton, le tableau de bord garde l'entretien", async ({ page }, info) => {
    test.skip(appareil(info) !== "pc", "une tablette Android imitée, une fois");
    await page.addInitScript(() => Object.defineProperty(navigator, "maxTouchPoints", { value: 5 }));
    await ouvrir(page, info, "vide&admin&android");
    await expect(ligne(page, "Films")).toHaveCount(1);
    await expect(page.locator(".library .dots")).toHaveCount(0);
    // Pas de stylo non plus : l'ordre se règle dans Réglages › Interface, et le menu suit.
    await expect(page.locator(".group .customize")).toHaveCount(0);
    const menu = page.locator("div.library .label");
    await expect(menu).toHaveText(["Films", "Séries TV", "Musique"]);
    await page.evaluate(async () => (await import("/src/lib/nav.svelte.ts" as string)).go({ name: "settings", page: "interface" }));
    await deplier(page, "Bibliothèques du menu");
    await page.getByRole("button", { name: "Descendre Films" }).click();
    await expect(menu).toHaveText(["Séries TV", "Films", "Musique"]);
    await page.getByRole("button", { name: "Masquer Musique" }).click();
    await expect(menu).toHaveText(["Séries TV", "Films"]);
    // Un seul bouton pour tout remettre, dans l'en-tête du bandeau.
    await page.getByRole("button", { name: "Réinitialiser le menu" }).click();
    await expect(menu).toHaveText(["Films", "Séries TV", "Musique"]);
    await page.locator("button.item", { hasText: "Dashboard" }).click();
    await expect(page.getByRole("button", { name: "Vider la corbeille" })).toHaveCount(3);
  });

  test("mode unifié : pas d'action sur un serveur depuis une bibliothèque qui en réunit plusieurs", async ({ page }, info) => {
    test.skip(["tv", "telephone"].includes(appareil(info)), "ordinateur");
    await ouvrir(page, info, "vide&admin&unifie");
    const premiere = page.locator("div.library").first();
    await premiere.hover();
    await premiere.locator(".dots").click();
    await expect(choix(page)).toHaveText(["Masquer du menu", "Réorganiser"]);
    await page.keyboard.press("Escape");
    // L'entretien reste alors dans le tableau de bord, bibliothèque par bibliothèque.
    await page.locator("button.item", { hasText: "Dashboard" }).click();
    await expect(page.getByRole("button", { name: "Vider la corbeille" }).first()).toBeVisible();
  });

  test("Jellyfin et Emby : ce que chaque serveur sait faire", async ({ page }, info) => {
    test.skip(["tv", "telephone"].includes(appareil(info)), "ordinateur");
    await ouvrir(page, info, "vide&admin&plugin");
    await ouvrirMenu(page, "Films");
    const communs = ["Masquer du menu", "Réorganiser", "Scanner les fichiers de la bibliothèque", "Accorder l'accès…"];
    await expect(choix(page)).toHaveText([...communs, "Modifier…", "Compléter les métadonnées", "Supprimer"]);
    await ouvrir(page, info, "vide&admin&emby");
    await ouvrirMenu(page, "Films");
    await expect(choix(page)).toHaveText([...communs, "Compléter les métadonnées"]);
  });

  test("actions : lancée tout de suite, après confirmation, ou la page des utilisateurs", async ({ page }, info) => {
    test.skip(["tv", "telephone"].includes(appareil(info)), "ordinateur");
    await ouvrir(page, info, "vide&admin");
    await ouvrirMenu(page, "Films");
    await choix(page).filter({ hasText: "Scanner" }).click();
    await expect(page.getByText(/Scan de « Films » lancé/)).toBeVisible();
    await ouvrirMenu(page, "Films");
    await choix(page).filter({ hasText: "corbeille" }).click();
    const fenetre = page.getByRole("alertdialog", { name: "Vider la corbeille" });
    await expect(fenetre).toContainText("disque du serveur est débranché");
    await expect(fenetre.getByRole("button", { name: "Annuler" })).toBeFocused();
    await fenetre.getByRole("button", { name: "Vider" }).click();
    await expect(fenetre).toHaveCount(0);
    await ouvrirMenu(page, "Films");
    await choix(page).filter({ hasText: "Accorder" }).click();
    await expect(page.getByRole("tab", { name: "Utilisateurs" })).toHaveAttribute("aria-selected", "true");
  });

  test("supprimer : rien sans confirmation ; la bibliothèque ouverte se ferme", async ({ page }, info) => {
    test.skip(["tv", "telephone"].includes(appareil(info)), "ordinateur");
    await ouvrir(page, info, "vide&admin");
    await ligne(page, "Films").locator(".item").click();
    await expect(ligne(page, "Films").locator(".item")).toHaveClass(/active/);
    const fenetre = page.getByRole("alertdialog");
    await ouvrirMenu(page, "Films");
    await choix(page).filter({ hasText: "Supprimer" }).click();
    await expect(fenetre).toContainText("Les fichiers restent sur le disque");
    await page.keyboard.press("Escape");
    await expect(fenetre).toHaveCount(0);
    await expect(ligne(page, "Films")).toHaveCount(1);
    await ouvrirMenu(page, "Films");
    await choix(page).filter({ hasText: "Supprimer" }).click();
    await fenetre.getByRole("button", { name: "Supprimer" }).click();
    await expect(ligne(page, "Films")).toHaveCount(0);
    await expect(page.locator("button.item.active")).toHaveText(/Accueil/);
  });

  test("modifier : nom, dossier choisi sur le serveur, réglages avancés", async ({ page }, info) => {
    test.skip(["tv", "telephone"].includes(appareil(info)), "ordinateur");
    await ouvrir(page, info, "vide&admin");
    await ouvrirMenu(page, "Films");
    await choix(page).filter({ hasText: "Modifier" }).click();
    const fenetre = page.getByRole("dialog", { name: "Modifier « Films »" });
    const enregistrer = fenetre.getByRole("button", { name: "Enregistrer" });
    await expect(enregistrer).toBeDisabled();
    await fenetre.getByRole("button", { name: "Ajouter un dossier" }).click();
    await expect(fenetre.getByRole("button", { name: "Choisir ce dossier" })).toBeDisabled();
    await fenetre.getByRole("button", { name: "media", exact: true }).click();
    await fenetre.getByRole("button", { name: "Archives" }).click();
    await fenetre.getByRole("button", { name: "Choisir ce dossier" }).click();
    await expect(fenetre.locator(".folders li")).toHaveText(["/media/Films", "/media/Archives"]);
    // Retirer un dossier prévient ; sans aucun dossier, rien ne s'enregistre.
    await fenetre.getByRole("button", { name: "Retirer /media/Films" }).click();
    await expect(fenetre.getByRole("status")).toContainText("quitteront la bibliothèque");
    await fenetre.getByRole("button", { name: "Retirer /media/Archives" }).click();
    await expect(enregistrer).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(fenetre).toHaveCount(0);

    await ouvrirMenu(page, "Films");
    await choix(page).filter({ hasText: "Modifier" }).click();
    // Un réglage changé puis remis : plus rien à enregistrer.
    await fenetre.getByText("Réglages avancés").click();
    const bandes = fenetre.getByRole("checkbox", { name: /bandes-annonces/ });
    await bandes.click();
    await expect(enregistrer).toBeEnabled();
    await bandes.click();
    await expect(enregistrer).toBeDisabled();
    await fenetre.getByLabel("Nom").fill("Cinéma");
    await enregistrer.click();
    await expect(ligne(page, "Cinéma")).toHaveCount(1);
  });

  test("tableau de bord : la carte Bibliothèques n'y reste que sans survol", async ({ page }, info) => {
    test.skip(appareil(info) === "tv", "pas d'administration au téléviseur");
    await ouvrir(page, info, "vide&admin");
    const telephone = appareil(info) === "telephone";
    if (telephone) {
      await page.locator("nav.tabs button", { hasText: "Biblio" }).click();
      await page.locator("button.library", { hasText: "Dashboard" }).click();
    } else await page.locator("button.item", { hasText: "Dashboard" }).click();
    await expect(page.locator(".session").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Vider la corbeille" })).toHaveCount(telephone ? 3 : 0);
  });
});

test("menu : « Mes statistiques » sous « Profil », sans le nom du service qui les fournit", async ({ page }, info) => {
  test.skip(appareil(info) === "telephone", "pas de menu à gauche");
  await ouvrir(page, info, "accueil");
  const titre = page.locator("div.group", { hasText: "Profil" });
  await expect(titre).toHaveCount(1);
  await expect(titre.locator("xpath=following-sibling::*[1]")).toHaveText(/Mes statistiques/);
  await expect(page.locator("div.group", { hasText: "Tracearr" })).toHaveCount(0);
});
