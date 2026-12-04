// Admin › Utilisateurs d'un serveur Jellyfin ou Emby : chaque compte et son droit de télécharger pour la lecture
// hors ligne, changé aussitôt sur le serveur.
import { expect, type Page, test } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

// L'administration n'existe pas sur téléviseur.
test.beforeEach(({}, info) => test.skip(appareil(info) === "tv"));

async function utilisateurs(page: Page, info: Parameters<typeof ouvrir>[1], options = "") {
  await ouvrir(page, info, `vide&admin&plugin${options}`);
  if (appareil(info) === "telephone") {
    await page.locator("nav.tabs button", { hasText: "Bibliothèques" }).click();
    await page.locator("button.library", { hasText: "Dashboard" }).click();
  } else {
    await page.locator("button.item", { hasText: "Dashboard" }).click();
  }
  await page.getByRole("tab", { name: "Utilisateurs" }).click();
}

const changements = (page: Page) => page.evaluate(() => (window as unknown as { __jellyfinDownloads: unknown[] }).__jellyfinDownloads);

test("Jellyfin : l'administrateur autorise ou non chaque compte à télécharger", async ({ page }, info) => {
  await utilisateurs(page, info);
  await expect(page.getByText("3 comptes")).toBeVisible();
  // Le bandeau parle des comptes du serveur, pas des amis d'un partage Plex.
  await expect(page.getByText("Les comptes du serveur, et leur droit de télécharger")).toBeVisible();
  await expect(page.getByText("Les amis avec qui le serveur est partagé")).toHaveCount(0);
  await expect(page.locator(".line", { hasText: "Inès" })).toContainText("désactivé");
  await expect(page.locator(".line", { hasText: "Camille" })).toContainText("Administrateur");

  const leo = page.getByRole("checkbox", { name: "Autoriser les téléchargements : Léo" });
  const camille = page.getByRole("checkbox", { name: "Autoriser les téléchargements : Camille" });
  await expect(leo).not.toBeChecked();
  await expect(camille).toBeChecked();

  await leo.click();
  await expect(leo).toBeChecked();
  await expect(page.getByText("Enregistré")).toBeVisible();
  await camille.click();
  await expect(camille).not.toBeChecked();
  expect(await changements(page)).toEqual([
    { userId: "u2", allowed: true },
    { userId: "u1", allowed: false },
  ]);

  // Rien ne déborde de l'écran, même sur téléphone.
  expect(await page.locator(".content").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

test("Jellyfin : un changement refusé par le serveur remet l'interrupteur comme avant", async ({ page }, info) => {
  await utilisateurs(page, info, "&droits-hs");
  const leo = page.getByRole("checkbox", { name: "Autoriser les téléchargements : Léo" });
  await leo.click();
  await expect(page.getByText("Le serveur a refusé le changement")).toBeVisible();
  await expect(leo).not.toBeChecked();
  await expect(leo).toBeEnabled();
});

test("Jellyfin : un refus après un changement accepté revient au dernier état enregistré", async ({ page }, info) => {
  await utilisateurs(page, info);
  const leo = page.getByRole("checkbox", { name: "Autoriser les téléchargements : Léo" });
  await leo.click();
  await expect(page.getByText("Enregistré")).toBeVisible();
  await page.evaluate(() => ((window as { __refuserDroits?: boolean }).__refuserDroits = true));
  await leo.click();
  await expect(page.getByText("Le serveur a refusé le changement")).toBeVisible();
  await expect(leo).toBeChecked();
});

test("Plex : l'onglet Utilisateurs reste celui des partages Plex", async ({ page }, info) => {
  await ouvrir(page, info, "vide&admin");
  if (appareil(info) === "telephone") {
    await page.locator("nav.tabs button", { hasText: "Bibliothèques" }).click();
    await page.locator("button.library", { hasText: "Dashboard" }).click();
  } else {
    await page.locator("button.item", { hasText: "Dashboard" }).click();
  }
  await page.getByRole("tab", { name: "Utilisateurs" }).click();
  await expect(page.getByRole("button", { name: "Inviter" })).toBeVisible();
  await expect(page.getByText("tableau de bord du serveur")).toHaveCount(0);
  await expect(page.getByText("Les amis avec qui le serveur est partagé")).toBeVisible();
});
