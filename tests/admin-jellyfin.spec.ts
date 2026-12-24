// Catégorie Admin d'un serveur Jellyfin ou Emby : réservée au compte administrateur du serveur, partout sauf au
// téléviseur. Le Dashboard y montre les lectures en cours (arrêt, message), le serveur (actualiser, redémarrer et
// éteindre après confirmation), ses titres, l'activité, les alertes et les chemins ; les onglets Utilisateurs et
// Tâches planifiées suivent. Les Réglages serveur, propres à Plex, n'y sont pas.
import { expect, type Page, test } from "@playwright/test";
import { appareil, pageOuverte, ouvrir } from "./outils";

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
  await pageOuverte(page, info, "Dashboard");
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
    await expect(page.locator(".banner h2")).toHaveText("Tableau de bord");
    // Le bandeau parle du tableau de bord de ce serveur, pas des statistiques de Plex (au téléphone, sans phrase).
    if (appareil(info) === "telephone") await expect(page.locator(".banner p")).toHaveCount(0);
    else await expect(page.getByText("l'activité et les alertes du serveur")).toBeVisible();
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
    await expect(hugo.locator(".meta span").last()).toContainText("Direct");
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
    await expect(page.locator(".banner h2")).toHaveText("Tâches planifiées");
    if (appareil(info) !== "telephone") await expect(page.getByText("Les tâches planifiées du serveur")).toBeVisible();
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

test.describe("carte d'une lecture en cours", () => {
  test.beforeEach(({}, info) => test.skip(appareil(info) === "tv", "pas d'administration au téléviseur"));

  for (const [nom, options, boutons] of [["Plex", "&admin", 1], ["Jellyfin", "&plugin&admin", 2]] as const) {
    test(`${nom} : la jaquette floutée en fond, les boutons en icône dans le coin en haut à droite`, async ({ page }, info) => {
      await dashboard(page, info, options);
      const carte = page.locator(".session", { hasText: "Hugo" });
      const boite = (await carte.boundingBox())!;
      // Le fond : la jaquette de ce qui est lu, floutée, sous le contenu et coupée par la carte.
      const fond = carte.locator(".session-bg");
      const jaquette = await carte.locator(".poster img").getAttribute("src");
      expect(await fond.evaluate((e) => getComputedStyle(e).backgroundImage)).toContain(jaquette!.slice(-40));
      expect(await fond.evaluate((e) => [getComputedStyle(e).filter.includes("blur(40px)"), getComputedStyle(e).zIndex + " " + getComputedStyle(e).opacity, getComputedStyle(e.parentElement!).overflow, getComputedStyle(e.parentElement!).isolation])).toEqual([true, "-1 0.35", "hidden", "isolate"]);
      // L'icône au milieu de son bouton.
      const [b, icone] = [(await carte.locator(".btn.stop").boundingBox())!, (await carte.locator(".btn.stop svg").boundingBox())!];
      expect(Math.abs(b.x + b.width / 2 - (icone.x + icone.width / 2))).toBeLessThan(1);
      // Rien n'est caché par le fond : le titre répond au pointeur.
      const titre = (await carte.locator(".title").boundingBox())!;
      expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)!.className, [titre.x + 4, titre.y + titre.height / 2])).toContain("title");
      // Les boutons : des icônes carrées, sans texte, retrouvées par leur nom.
      const pied = carte.locator(".foot .btn");
      await expect(pied).toHaveCount(boutons);
      const arret = carte.getByRole("button", { name: "Arrêter la lecture" });
      await expect(arret).toHaveText("");
      await expect(arret).toHaveAttribute("title", "Arrêter la lecture");
      // Ni pastille ni puces : une seule ligne d'informations sous la barre,
      // l'état et le temps à gauche, l'appareil, le réseau et le mode de lecture à droite (le débit au survol).
      await expect(carte.locator(".state, .chip, .chips")).toHaveCount(0);
      await expect(carte.locator(".meta span")).toHaveText([/^En lecture · 41:0\d \/ 1:52:00$/, /^TV du salon · .+ · À distance · Direct$/]);
      await expect(carte.locator(".meta span").last()).toHaveAttribute("title", "8.2 Mb/s");
      // La jaquette : sur ordinateur, exactement la hauteur du texte (du nom de l'utilisateur à la ligne d'informations),
      // sa largeur suivant ses proportions (affiche 2:3, pochette carrée) ; sur téléphone, 64 px de large.
      for (const [qui, ratio] of [["Hugo", 1.5], ["Camille", 1]] as const) {
        const c = page.locator(".session", { hasText: qui });
        const [affiche, texte, haut, bas] = [(await c.locator(".poster").boundingBox())!, (await c.locator(".body").boundingBox())!, (await c.locator(".who").boundingBox())!, (await c.locator(".meta").boundingBox())!];
        expect(affiche.height / affiche.width).toBeCloseTo(ratio, 1);
        if (appareil(info) === "telephone") { expect(affiche.width).toBe(64); continue; }
        expect([affiche.y, affiche.height]).toEqual([texte.y, texte.height]);
        expect([haut.y, bas.y + bas.height]).toEqual([affiche.y, affiche.y + affiche.height]);
        expect(affiche.height).toBeGreaterThan(100);
      }
      await expect(page.locator(".session", { hasText: "Camille" }).locator(".meta span").first()).toHaveText(/^En pause · /);
      expect(await carte.evaluate((e) => ["title", "bar", "meta"].map((c) => { const st = getComputedStyle(e.querySelector("." + c)!); return c === "bar" ? st.height : c === "title" ? st.fontSize : st.color; }))).toEqual(["17px", "5px", "rgba(255, 255, 255, 0.6)"]);
      if (appareil(info) !== "telephone") expect(Math.round(boite.width)).toBeGreaterThanOrEqual(480);
      const cotes = await pied.evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, r: r.right, w: r.width, h: r.height }; }));
      if (appareil(info) === "telephone") return;
      // Ordinateur : dans le coin en haut à droite, à la marge de la carte ; seul le nom de l'utilisateur est à leur
      // hauteur, et il s'arrête avant eux.
      expect(cotes.map((c) => [c.w, c.h])).toEqual(cotes.map(() => [34, 34]));
      expect(Math.round(boite.x + boite.width - cotes.at(-1)!.r)).toBe(17);
      expect(cotes.map((c) => Math.round(c.y - boite.y))).toEqual(cotes.map(() => 17));
      if (boutons === 2) expect(Math.round(cotes[1].x - cotes[0].r)).toBe(8);
      const qui = (await carte.locator(".who").boundingBox())!;
      const nom = (await carte.locator(".who span").boundingBox())!;
      expect(Math.abs(nom.y + nom.height / 2 - (cotes[0].y + 17))).toBeLessThan(1);
      expect(await carte.locator(".who").evaluate((e) => parseFloat(getComputedStyle(e).paddingRight))).toBe(boutons * 42);
      // Les deux bouts de la ligne d'informations : au bord gauche du texte, et au bord droit de la carte.
      const infos = await carte.locator(".meta span").evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { x: r.x, r: r.right, y: r.y }; }));
      expect(infos[0].x).toBe(qui.x);
      expect(Math.round(boite.x + boite.width - infos[1].r)).toBe(17);
      expect(infos[0].y).toBe(infos[1].y);
      // Un nom long se coupe à 8 px des boutons.
      await carte.locator(".who span").evaluate((e) => (e.textContent = "Hugo, avec un nom d'utilisateur vraiment beaucoup trop long pour tenir dans la largeur de cette carte. ".repeat(4)));
      const long = (await carte.locator(".who span").boundingBox())!;
      expect(Math.round(cotes[0].x - (long.x + long.width))).toBe(8);
      expect(long.height).toBe(nom.height);
      // Arrêter ouvre toujours la fenêtre de confirmation.
      await arret.click();
      await expect(page.getByRole("dialog")).toContainText("Arrêter la lecture de Hugo ?");
    });
  }
});
