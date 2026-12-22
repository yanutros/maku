// Découvrir, Dashboard, Réglages serveur, Demandes, Livres (administration), Réglages, Statistiques : la page ne
// répète pas son nom, déjà dans le menu. À l'ordinateur ses onglets montent dans la barre du haut, comme ceux des
// bibliothèques, sans retour ni recherche (sauf Découvrir, où l'on cherche) ; au téléphone son nom s'écrit dans l'en-tête, à la place de « MAKU ».
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

const go = (page: Page, vue: unknown) => page.evaluate(async (v) => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go(v), vue);

/** Allure d'une barre d'onglets : son cadre, son onglet ouvert et un onglet fermé. */
const allure = (page: Page) =>
  page.locator("main > header .tabs").evaluate((barre) => {
    const lire = (e: Element | null, cles: string[]) => (e ? cles.map((c) => getComputedStyle(e).getPropertyValue(c)).join(" | ") : "absent");
    const bouton = ["height", "padding", "border-radius", "font-size", "font-weight", "color", "background-color"];
    return [
      lire(barre, ["height", "padding", "gap", "border", "border-radius", "background-color", "backdrop-filter", "margin"]),
      lire(barre.querySelector("[aria-selected=true]"), bouton),
      lire(barre.querySelector("[aria-selected=false]"), bouton),
    ];
  });

const PAGES = [
  { nom: "Dashboard", vue: { name: "admin", page: "dashboard" }, onglets: ["Tableau de bord", "Utilisateurs"] },
  { nom: "Réglages serveur", vue: { name: "admin", page: "settings" }, onglets: ["Général", "Réseau"] },
  { nom: "Demandes", vue: { name: "admin", page: "requests" }, onglets: ["En attente (2)", "En cours", "Disponibles", "Toutes", "Signalements"] },
  { nom: "Livres", vue: { name: "admin", page: "books" }, onglets: [] },
  { nom: "Découvrir", vue: { name: "discover" }, onglets: [] },
  { nom: "Réglages", vue: { name: "settings" }, onglets: ["Compte", "Lecteur", "Interface", "Services"] },
  { nom: "Mes statistiques", vue: { name: "stats" }, onglets: [] },
] as const;

test("ordinateur : ces pages ne répètent pas leur nom, leurs onglets sont dans la barre du haut", async ({ page }, info) => {
  const a = appareil(info);
  test.skip(a !== "pc" && a !== "safari", "barre du haut : ordinateur");
  // Sept pages à la suite : plus de 30 s dans Safari quand la machine est chargée.
  test.slow();
  // Assez large pour les cinq onglets des Demandes avec la police, plus large, des machines de test Linux : sur une
  // fenêtre étroite, les onglets passent sous la recherche (c'est voulu, voir App.svelte).
  await page.setViewportSize({ width: 1400, height: 800 });
  // L'allure de référence : les onglets d'une bibliothèque de films.
  await ouvrir(page, info, "films");
  await expect(page.locator("main > header .tabs")).toHaveCount(1);
  const reference = await allure(page);

  await ouvrir(page, info, "demandes-admin&admin");
  for (const { nom, vue, onglets } of PAGES) {
    await go(page, vue);
    // (Le pointeur quitte la barre : un onglet survolé change de couleur.)
    await page.mouse.move(600, 500);
    await expect(page.locator("main > .content .page")).toBeVisible();
    // Ni grand titre de page, ni titre qui reprend le nom tout en haut.
    await expect(page.locator("main > .content .page-title"), nom).toHaveCount(0);
    const barre = page.locator("main > header .tabs");
    // Le retour et la recherche : dans Découvrir seulement.
    const cherche = nom === "Découvrir" ? 1 : 0;
    await expect(page.locator("main > header .search"), nom).toHaveCount(cherche);
    await expect(page.locator("main > header").getByRole("button", { name: "Retour", includeHidden: true }), nom).toHaveCount(cherche);
    if (!onglets.length) {
      // Pas d'onglets : rien dans la barre du haut, pas même un cadre vide, et la page garde sa place.
      await expect(barre, nom).toHaveCount(0);
      await expect(page.locator("#topbar-slot > *"), nom).toHaveCount(0);
      await expect(page.locator("main > .content")).not.toHaveClass(/tabbed/);
      // Une barre vide s'efface : la page commence en haut de la fenêtre.
      if (cherche) await expect(page.locator("main > header")).toBeVisible();
      else await expect(page.locator("main > header")).toBeHidden();
      if (nom === "Livres") expect((await page.locator("main > .content .page > *:visible").first().boundingBox())!.y).toBeLessThan(40);
      continue;
    }
    await expect(barre, nom).toHaveCount(1);
    await expect(barre.locator("[role=tab]")).toHaveText([...onglets]);
    // Plus aucune barre d'onglets dans la page elle-même.
    await expect(page.locator("main > .content .page > .tabs, main > .content .desk-head .tabs"), nom).toHaveCount(0);
    // À la hauteur qu'aurait la recherche, leur bord droit sur celui du contenu (40 px de marge).
    const mesures = async () => ({
      o: (await barre.boundingBox())!,
      p: (await page.locator("main > .content .page").boundingBox())!,
    });
    await expect.poll(async () => { const { o } = await mesures(); return Math.abs(o.y - 14) + Math.abs(o.height - 40); }, { message: nom }).toBeLessThan(1);
    const { o, p } = await mesures();
    expect(Math.abs(o.x + o.width - (p.x + p.width - 40)), nom).toBeLessThan(1);
    // La même allure que les onglets des bibliothèques.
    expect(await allure(page), nom).toEqual(reference);
    // La page commence juste sous la barre.
    await expect.poll(async () => Math.round((await page.locator("main > .content .page > *:visible").first().boundingBox())!.y), { message: nom }).toBe(76);
    // Un onglet s'ouvre toujours d'un clic.
    await barre.locator("[role=tab]").nth(1).click();
    await expect(barre.locator("[role=tab]").nth(1)).toHaveAttribute("aria-selected", "true");
  }

  // Découvrir : la première rangée monte à la place du titre.
  await go(page, { name: "discover" });
  const rangee = page.locator("main > .content .discover h2").first();
  await expect(rangee).toBeVisible();
  const y = (await rangee.boundingBox())!.y;
  expect(y).toBeGreaterThanOrEqual(72);
  expect(y).toBeLessThan(90);

  // Fenêtre étroite : les sept onglets d'un serveur complet tiennent dans la page, sans la recouvrir.
  await page.setViewportSize({ width: 900, height: 700 });
  await go(page, { name: "settings" });
  const barre = page.locator("main > header .tabs");
  await expect(barre).toHaveCount(1);
  await expect.poll(async () => { const b = (await barre.boundingBox())!; return b.x + b.width; }).toBeLessThanOrEqual(900 - 40 + 1);
  const tete = (await page.locator("main > header").boundingBox())!;
  await expect.poll(async () => (await page.locator("main > .content .page > *:visible").first().boundingBox())!.y).toBeGreaterThanOrEqual(tete.y + tete.height - 14 + 8);
});

test("ordinateur : l'historique des lectures garde son retour vers le tableau de bord, sans recherche", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "ordinateur");
  await ouvrir(page, info, "demandes-admin&admin");
  await go(page, { name: "admin", page: "dashboard" });
  await go(page, { name: "history", period: "month" });
  await expect(page.locator("main > header .search")).toHaveCount(0);
  await page.locator("main > header").getByRole("button", { name: "Retour" }).click();
  await expect(page.locator("main > header .tabs [role=tab]").first()).toHaveText("Tableau de bord");
});

test("téléphone : le nom de ces pages s'écrit dans l'en-tête, comme « MAKU », et plus dans la page", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "téléphone");
  await ouvrir(page, info, "demandes-admin&admin");
  await go(page, { name: "home" });
  const marque = page.locator(".phone-header .brand .wordmark");
  const ecriture = () => marque.evaluate((e) => { const c = getComputedStyle(e); return [c.fontFamily, c.color, c.textTransform, c.fontSize].join(" | "); });
  await expect(marque).toHaveText("MAKU");
  const maku = await ecriture();
  expect(maku).toContain("Bebas Neue");

  for (const { nom, vue, onglets } of [...PAGES, { nom: "Bibliothèques", vue: { name: "libraries" }, onglets: [] }]) {
    await go(page, vue);
    await expect(marque, nom).toHaveText(nom);
    expect(await ecriture(), nom).toBe(maku);
    await expect(page.locator("main > .content .page-title"), nom).toHaveCount(0);
    await expect(page.locator("main > .content h1", { hasText: new RegExp(`^\\s*${nom}\\s*$`) }), nom).toHaveCount(0);
    // Le nom tient dans l'en-tête, avec la loupe à l'écran.
    const loupe = (await page.locator(".phone-header .icon-btn").last().boundingBox())!;
    expect(loupe.x + loupe.width, nom).toBeLessThanOrEqual(page.viewportSize()!.width);
    expect(await marque.evaluate((e) => e.scrollWidth <= e.clientWidth), nom).toBe(true);
    // Administration : la bande d'onglets ouvre la page, juste sous l'en-tête.
    if (onglets.length && (vue as { name: string }).name === "admin") {
      const tete = (await page.locator(".phone-header").boundingBox())!;
      const bande = (await page.locator(".admin-tabs").boundingBox())!;
      expect(bande.y - (tete.y + tete.height), nom).toBeLessThan(20);
      expect(bande.y, nom).toBeGreaterThanOrEqual(tete.y + tete.height - 1);
    }
  }
  // L'accueil garde le nom de Maku.
  await go(page, { name: "home" });
  await expect(marque).toHaveText("MAKU");
});

test("téléviseur : les Réglages s'ouvrent sur leurs onglets, sans titre", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "reglages");
  await expect(page.locator(".settings .tabs [role=tab]")).toHaveText(["Compte", "Lecteur", "Interface", "Services"]);
  await expect(page.locator(".settings .page-title")).toHaveCount(0);
  await expect(page.locator(".settings .desk-head > :first-child")).toHaveClass(/tabs/);
});

test("statistiques : l'écran de connexion à Tracearr n'affiche pas de titre de page non plus", async ({ page }, info) => {
  await ouvrir(page, info, "vide&tracearrlogin");
  await go(page, { name: "stats" });
  await expect(page.getByRole("button", { name: "Se connecter avec Plex" })).toBeVisible();
  await expect(page.locator("main > .content .page-title")).toHaveCount(0);
  await expect(page.locator("main > .content h1")).toHaveCount(0);
});
