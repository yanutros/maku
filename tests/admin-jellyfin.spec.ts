// Catégorie Admin d'un serveur Jellyfin ou Emby : réservée au compte administrateur du serveur, partout sauf au
// téléviseur. Le Dashboard y montre les lectures en cours (arrêt, message), le serveur (actualiser, redémarrer et
// éteindre après confirmation), ses titres, l'activité, les alertes et les chemins ; les onglets Utilisateurs et
// Tâches planifiées suivent. Les Réglages serveur, propres à Plex, n'y sont pas.
import { expect, type Page, test } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

type Info = Parameters<typeof ouvrir>[1];

const appels = (page: Page) => page.evaluate(() => (window as unknown as { __jellyfinAdmin: unknown[] }).__jellyfinAdmin);

/** Ouvre Admin › Dashboard (menu de gauche, ou onglet Bibliothèques du téléphone). */
async function dashboard(page: Page, info: Info, options: string) {
  await ouvrir(page, info, `vide${options}`);
  if (appareil(info) === "telephone") {
    await page.locator("nav.tabs button", { hasText: "Bibliothèques" }).click();
    await page.locator("button.library", { hasText: "Dashboard" }).click();
  } else {
    await page.locator("button.item", { hasText: "Dashboard" }).click();
  }
  await expect(page.locator("h1")).toHaveText("Dashboard");
}

test("Jellyfin : la catégorie Admin pour l'administrateur, avec le Dashboard seul (pas les Réglages serveur de Plex)", async ({ page }, info) => {
  await ouvrir(page, info, "vide&plugin&admin");
  if (appareil(info) === "tv") {
    await page.waitForTimeout(500);
    await expect(page.locator("button.item", { hasText: "Dashboard" })).toHaveCount(0);
    return;
  }
  if (appareil(info) === "telephone") {
    await page.locator("nav.tabs button", { hasText: "Bibliothèques" }).click();
    await expect(page.locator("button.library", { hasText: "Dashboard" })).toBeVisible();
    await expect(page.locator("button.library", { hasText: "Réglages serveur" })).toHaveCount(0);
    return;
  }
  await expect(page.locator(".group", { hasText: "Admin" })).toBeVisible();
  await expect(page.locator("button.item", { hasText: "Dashboard" })).toBeVisible();
  await expect(page.locator("button.item", { hasText: "Réglages serveur" })).toHaveCount(0);
});

test("Jellyfin : un simple membre ne voit pas la catégorie Admin", async ({ page }, info) => {
  await ouvrir(page, info, "vide&plugin");
  await expect(page.locator("main")).toBeAttached();
  await page.waitForTimeout(500);
  await expect(page.locator("button.item", { hasText: "Dashboard" })).toHaveCount(0);
  if (appareil(info) === "telephone") {
    await page.locator("nav.tabs button", { hasText: "Bibliothèques" }).click();
    await expect(page.locator("button.library").first()).toBeVisible();
    await expect(page.locator("button.library", { hasText: "Dashboard" })).toHaveCount(0);
  }
});

test.describe("tableau de bord", () => {
  test.beforeEach(({}, info) => test.skip(appareil(info) === "tv", "pas d'administration au téléviseur"));

  test("Jellyfin : le serveur, ses titres, l'activité, les alertes et les chemins avec l'espace disque", async ({ page }, info) => {
    // Assez haut et large pour tout voir d'un coup, tuiles sur deux colonnes.
    if (appareil(info) === "pc") await page.setViewportSize({ width: 1500, height: 2000 });
    await dashboard(page, info, "&plugin&admin");
    await expect(page.getByRole("tab", { name: "Tableau de bord" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab", { name: "Utilisateurs" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Tâches planifiées" })).toBeVisible();
    // Le bandeau parle du tableau de bord de ce serveur, pas des statistiques de Plex.
    await expect(page.getByText("l'activité et les alertes du serveur")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Débit" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Bibliothèques" })).toHaveCount(0);

    await expect(page.locator(".facts")).toContainText("Maison");
    await expect(page.locator(".facts")).toContainText("Jellyfin 10.11.4");
    const counts = page.locator(".counts .count");
    await expect(counts).toHaveCount(5);
    await expect(counts.filter({ hasText: "Films" })).toContainText(/\d/);
    await expect(counts.filter({ hasText: "Chansons" })).toBeVisible();

    const activite = page.getByRole("list", { name: "Activité" });
    await expect(activite.locator("li")).toHaveCount(2);
    await expect(activite).toContainText("Camille s'est connectée depuis Maku");
    const alertes = page.getByRole("list", { name: "Alertes" });
    await expect(alertes).toContainText("Jellyfin doit redémarrer");
    await expect(alertes).toContainText("Extension Sous-titres installée");
    await expect(alertes.locator("li.failed")).toContainText("Échec");

    await expect(page.getByRole("heading", { name: "Chemins" })).toBeVisible();
    const cache = page.locator(".path", { hasText: "/cache/transcodes" });
    await expect(cache).toContainText("Transcodages");
    await expect(cache.getByRole("meter")).toBeVisible();
    await expect(cache).toContainText("utilisés sur");

    // Les lectures en cours restent en tête, comme avec Plex.
    await expect(page.locator(".session")).toHaveCount(2);
    expect(await page.locator(".content").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    if (appareil(info) === "pc") await page.screenshot({ path: "test-results/dashboard-jellyfin.png", fullPage: true });
  });

  test("Emby : le nom d'Emby, une mise à jour annoncée, les chemins sans espace disque", async ({ page }, info) => {
    await dashboard(page, info, "&emby&admin");
    await expect(page.locator(".facts")).toContainText("Emby 4.9.1.80");
    await expect(page.getByRole("list", { name: "Alertes" })).toContainText("Emby : une nouvelle version est disponible.");
    await expect(page.getByRole("list", { name: "Alertes" })).not.toContainText("doit redémarrer");
    await expect(page.locator(".path", { hasText: "/config/log" })).toContainText("Journaux");
    await expect(page.getByRole("meter")).toHaveCount(0);
  });

  test("Jellyfin : actualiser toutes les médiathèques, redémarrer et éteindre après confirmation", async ({ page }, info) => {
    await dashboard(page, info, "&plugin&admin");
    await page.getByRole("button", { name: "Actualiser toutes les médiathèques" }).click();
    await expect(page.getByText("Actualisation des médiathèques lancée")).toBeVisible();

    // Redémarrer : rien ne part avant la confirmation ; Annuler ne fait rien.
    await page.getByRole("button", { name: "Redémarrer", exact: true }).click();
    const fenetre = page.getByRole("dialog", { name: "Redémarrer Jellyfin ?" });
    await expect(fenetre).toContainText("Les lectures en cours sont coupées");
    expect(await appels(page)).toEqual([{ action: "refresh_libraries" }]);
    await fenetre.getByRole("button", { name: "Annuler" }).click();
    await expect(fenetre).toHaveCount(0);
    await page.getByRole("button", { name: "Redémarrer", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Redémarrer" }).click();
    await expect(page.getByText("Jellyfin redémarre")).toBeVisible();

    await page.getByRole("button", { name: "Éteindre", exact: true }).click();
    const eteindre = page.getByRole("dialog", { name: "Éteindre Jellyfin ?" });
    await expect(eteindre).toContainText("Maku ne peut pas le rallumer");
    await eteindre.getByRole("button", { name: "Éteindre" }).click();
    await expect(page.getByText("Jellyfin s'éteint")).toBeVisible();
    expect(await appels(page)).toEqual([{ action: "refresh_libraries" }, { action: "restart" }, { action: "shutdown" }]);
  });

  test("Jellyfin : envoyer un message sans arrêter, puis arrêter une lecture avec un message", async ({ page }, info) => {
    await dashboard(page, info, "&plugin&admin");
    const hugo = page.locator(".session", { hasText: "Hugo" });
    await expect(hugo.locator(".chip", { hasText: "Lecture directe" })).toBeVisible();
    await hugo.getByRole("button", { name: "Envoyer un message" }).click();
    const fenetre = page.getByRole("dialog", { name: "Message pour Hugo" });
    await expect(fenetre).toContainText("sans arrêter la lecture");
    const envoyer = fenetre.getByRole("button", { name: "Envoyer", exact: true });
    // Pas de message vide.
    await expect(envoyer).toBeDisabled();
    await fenetre.locator("textarea").fill("Pause dans 10 minutes");
    await envoyer.click();
    await expect(page.getByText("Message envoyé à Hugo")).toBeVisible();

    await hugo.getByRole("button", { name: "Arrêter la lecture" }).click();
    const arret = page.getByRole("dialog");
    await expect(arret).toContainText("Arrêter la lecture de Hugo ?");
    await arret.locator("textarea").fill("Le serveur redémarre");
    await arret.getByRole("button", { name: "Arrêter", exact: true }).click();
    await expect(page.getByText("Lecture de Hugo arrêtée")).toBeVisible();
    expect(await appels(page)).toEqual([
      { message: "demo1", text: "Pause dans 10 minutes" },
      { stop: "demo1", reason: "Le serveur redémarre" },
    ]);
  });

  test("Plex : pas de bouton « Envoyer un message » sur une lecture en cours", async ({ page }, info) => {
    await dashboard(page, info, "&admin");
    await expect(page.locator(".session").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Envoyer un message" })).toHaveCount(0);
  });

  test("Jellyfin : les tâches planifiées, leur dernière exécution, et en lancer une", async ({ page }, info) => {
    await dashboard(page, info, "&plugin&admin");
    await page.getByRole("tab", { name: "Tâches planifiées" }).click();
    await expect(page.getByText("Les tâches planifiées du serveur")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Médiathèque" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Maintenance" })).toBeVisible();
    const cache = page.locator(".task", { hasText: "Nettoyer le cache" });
    await expect(cache.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "42");
    await expect(cache.getByRole("button", { name: "Lancer : Nettoyer le cache" })).toBeDisabled();
    await expect(page.locator(".task", { hasText: "Télécharger les sous-titres" })).toContainText("Échec");

    const scan = page.locator(".task", { hasText: "Analyser la médiathèque" });
    await expect(scan).toContainText("Terminée il y a 3 heures");
    await scan.getByRole("button", { name: "Lancer : Analyser la médiathèque" }).click();
    await expect(page.getByText("« Analyser la médiathèque » lancée")).toBeVisible();
    await expect(scan.getByRole("progressbar")).toBeVisible();
    expect(await appels(page)).toEqual([{ run: "t-scan" }]);
    expect(await page.locator(".content").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });

  test("Emby : l'onglet Utilisateurs reste celui des comptes du serveur", async ({ page }, info) => {
    await dashboard(page, info, "&emby&admin");
    await page.getByRole("tab", { name: "Utilisateurs" }).click();
    await expect(page.getByText("3 comptes")).toBeVisible();
  });
});
