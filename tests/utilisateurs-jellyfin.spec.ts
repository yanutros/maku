// Admin › Utilisateurs d'un serveur Jellyfin ou Emby : la fiche de chaque compte, ses bibliothèques, ses livres et
// son droit de télécharger pour la lecture hors ligne, changés aussitôt sur le serveur.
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

/** Ouvre la fiche d'un compte (au téléphone, elle remplace la liste ; Retour y ramène). */
async function fiche(page: Page, info: Parameters<typeof ouvrir>[1], nom: string) {
  const retour = page.locator(".detail .head").getByRole("button", { name: "Retour" });
  if (appareil(info) === "telephone" && (await retour.isVisible())) await retour.click();
  await page.locator(".users .list").getByRole("button", { name: new RegExp(nom) }).click();
  await expect(page.locator(".detail").getByRole("heading", { name: nom })).toBeVisible();
}
const telecharger = (page: Page) => page.getByRole("checkbox", { name: /Autoriser les téléchargements/ });

test("Jellyfin : l'administrateur autorise ou non chaque compte à télécharger", async ({ page }, info) => {
  await utilisateurs(page, info);
  await expect(page.getByText("3 comptes")).toBeVisible();
  await expect(page.locator(".user", { hasText: "Inès" })).toContainText("désactivé");
  await expect(page.locator(".user", { hasText: "Camille" })).toContainText("Administrateur");

  await fiche(page, info, "Léo");
  await expect(telecharger(page)).not.toBeChecked();
  await telecharger(page).click();
  await expect(telecharger(page)).toBeChecked();
  await expect(page.getByText("Enregistré")).toBeVisible();
  await fiche(page, info, "Camille");
  await expect(telecharger(page)).toBeChecked();
  await telecharger(page).click();
  await expect(telecharger(page)).not.toBeChecked();
  expect(await changements(page)).toEqual([
    { userId: "u2", allowed: true },
    { userId: "u1", allowed: false },
  ]);

  // Rien ne déborde de l'écran, même sur téléphone.
  expect(await page.locator(".content").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

test("Jellyfin : les bibliothèques d'un compte, une à une ou toutes", async ({ page }, info) => {
  await utilisateurs(page, info);
  await fiche(page, info, "Léo");
  const biblis = page.getByRole("group", { name: "Bibliothèques de Léo" });
  const toutes = biblis.getByRole("checkbox", { name: /Toutes les bibliothèques/ });
  await expect(biblis.getByRole("checkbox", { name: "Films" })).toBeChecked();
  await expect(biblis.getByRole("checkbox", { name: "Musique" })).not.toBeChecked();
  await biblis.getByRole("checkbox", { name: "Films" }).click();
  await expect(biblis.getByRole("checkbox", { name: "Films" })).not.toBeChecked();
  await expect(page.locator(".user", { hasText: "Léo" })).toContainText("1 bibliothèque");
  await expect(toutes).toBeEnabled();
  await toutes.click();
  await expect(biblis.getByRole("checkbox", { name: "Musique" })).toBeChecked();
  // Tout était ouvert : en fermer une laisse les autres.
  await expect(toutes).toBeEnabled();
  await biblis.getByRole("checkbox", { name: "Musique" }).click();
  await expect(toutes).not.toBeChecked();
  await expect(biblis.getByRole("checkbox", { name: "Films" })).toBeChecked();
  expect(await changements(page)).toEqual([
    { userId: "u2", all: false, libraries: ["f2"] },
    { userId: "u2", all: true, libraries: ["f1", "f2", "f3"] },
    { userId: "u2", all: false, libraries: ["f1", "f2"] },
  ]);
  // Refusé : l'interrupteur et le résumé reviennent.
  await page.evaluate(() => ((window as { __refuserDroits?: boolean }).__refuserDroits = true));
  await biblis.getByRole("checkbox", { name: "Films" }).click();
  await expect(page.getByText("Le serveur a refusé le changement")).toBeVisible();
  await expect(biblis.getByRole("checkbox", { name: "Films" })).toBeChecked();
});

test("Jellyfin : les livres Kavita sont dans la fiche ; l'administrateur n'a rien à régler", async ({ page }, info) => {
  await utilisateurs(page, info, "&kavitarelay");
  await fiche(page, info, "Camille");
  await expect(page.getByText("Lit avec le compte administrateur de Kavita")).toBeVisible();
  await fiche(page, info, "Léo");
  const livres = page.getByRole("group", { name: "Bibliothèques Kavita de Léo" });
  // L'identifiant du relais (« jellyfin:U2 ») est retrouvé, un seul Léo dans la liste.
  await expect(page.locator(".user", { hasText: "Léo" })).toHaveCount(1);
  await livres.getByRole("checkbox", { name: /Romans/ }).click();
  await expect(page.getByText("Compte Kavita : Léo")).toBeVisible();
  const accords = await page.evaluate(() => (window as unknown as { __kavitaGrants: { id: string; libraries: number[] }[] }).__kavitaGrants.map((g) => [g.id, g.libraries]));
  expect(accords).toContainEqual(["jellyfin:U2", [2]]);
});

test("Jellyfin : un changement refusé par le serveur remet l'interrupteur comme avant", async ({ page }, info) => {
  await utilisateurs(page, info, "&droits-hs");
  await fiche(page, info, "Léo");
  await telecharger(page).click();
  await expect(page.getByText("Le serveur a refusé le changement")).toBeVisible();
  await expect(telecharger(page)).not.toBeChecked();
  await expect(telecharger(page)).toBeEnabled();
});

test("Jellyfin : un refus après un changement accepté revient au dernier état enregistré", async ({ page }, info) => {
  await utilisateurs(page, info);
  await fiche(page, info, "Léo");
  await telecharger(page).click();
  await expect(page.getByText("Enregistré")).toBeVisible();
  await page.evaluate(() => ((window as { __refuserDroits?: boolean }).__refuserDroits = true));
  await telecharger(page).click();
  await expect(page.getByText("Le serveur a refusé le changement")).toBeVisible();
  await expect(telecharger(page)).toBeChecked();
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
});
