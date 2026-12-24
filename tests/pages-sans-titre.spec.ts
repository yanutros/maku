// Découvrir, Dashboard, Réglages serveur, Demandes, Livres (administration), Réglages, Statistiques : la page ne
// répète pas son nom, déjà dans le menu. À l'ordinateur ses onglets sont au pied de son bandeau, sans barre du haut
// (sauf Découvrir, où l'on cherche) ; au téléphone son nom s'écrit dans l'en-tête, à la place de « MAKU ».
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

const go = (page: Page, vue: unknown) => page.evaluate(async (v) => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go(v), vue);

const PAGES = [
  { nom: "Dashboard", vue: { name: "admin", page: "dashboard" }, onglets: ["Tableau de bord", "Utilisateurs"] },
  { nom: "Réglages serveur", vue: { name: "admin", page: "settings" }, onglets: ["Général", "Réseau"] },
  { nom: "Demandes", vue: { name: "admin", page: "requests" }, onglets: ["En attente (2)", "En cours", "Disponibles", "Toutes", "Signalements"] },
  { nom: "Livres", vue: { name: "admin", page: "books" }, onglets: [] },
  { nom: "Découvrir", vue: { name: "discover" }, onglets: [] },
  { nom: "Réglages", vue: { name: "settings" }, onglets: ["Compte", "Lecteur", "Interface", "Services"] },
  { nom: "Mes statistiques", vue: { name: "stats" }, onglets: [] },
] as const;

/** Les onglets au pied de leur bandeau, le trait de l'onglet ouvert compris. */
const cale = async (page: Page, nom: string) => {
  const ecarts = await page.locator("main > .content .banner-tabs").evaluate((barre) => {
    const bandeau = barre.closest(".banner, .hero")!.getBoundingClientRect();
    const b = barre.getBoundingClientRect();
    const ouvert = barre.querySelector("[aria-selected=true]")!;
    return { bas: bandeau.bottom - b.bottom, gauche: b.left - bandeau.left, droite: bandeau.right - b.right, trait: b.bottom - ouvert.getBoundingClientRect().bottom, couleur: getComputedStyle(ouvert, "::after").backgroundColor !== getComputedStyle(barre.querySelector("[aria-selected=false]")!, "::after").backgroundColor };
  });
  expect(Math.max(Math.abs(ecarts.bas), Math.abs(ecarts.gauche), Math.abs(ecarts.droite), Math.abs(ecarts.trait)), `${nom} ${JSON.stringify(ecarts)}`).toBeLessThan(2.1);
  await expect.poll(() => page.locator("main > .content .banner-tabs [aria-selected=true]").evaluate((e) => getComputedStyle(e, "::after").backgroundColor), { message: nom }).toBe("rgb(229, 160, 13)");
};

test("ordinateur : ces pages ne répètent pas leur nom, leurs onglets sont au pied du bandeau", async ({ page }, info) => {
  const a = appareil(info);
  test.skip(a !== "pc" && a !== "safari", "barre du haut : ordinateur");
  // Sept pages à la suite : plus de 30 s dans Safari quand la machine est chargée.
  test.slow();
  await page.setViewportSize({ width: 1400, height: 800 });
  await ouvrir(page, info, "demandes-admin&admin");
  for (const { nom, vue, onglets } of PAGES) {
    await go(page, vue);
    await expect(page.locator("main > .content .page")).toBeVisible();
    // Ni grand titre de page, ni titre qui reprend le nom tout en haut.
    await expect(page.locator("main > .content .page-title"), nom).toHaveCount(0);
    // Rien dans la barre du haut, pas même un cadre vide.
    await expect(page.locator("main > header .tabs, #topbar-slot > *"), nom).toHaveCount(0);
    // Le retour et la recherche : dans Découvrir seulement.
    const cherche = nom === "Découvrir" ? 1 : 0;
    await expect(page.locator("main > header .search"), nom).toHaveCount(cherche);
    await expect(page.locator("main > header").getByRole("button", { name: "Retour", includeHidden: true }), nom).toHaveCount(cherche);
    // Une barre vide s'efface : la page commence en haut de la fenêtre.
    await expect(page.locator("main > .content")).not.toHaveClass(/tabbed/);
    if (cherche) await expect(page.locator("main > header")).toBeVisible();
    else await expect(page.locator("main > header")).toBeHidden();
    const premier = page.locator("main > .content .page > *:visible").first();
    if (onglets.length || nom === "Livres") expect((await premier.boundingBox())!.y, nom).toBeLessThan(40);
    const barre = page.locator("main > .content .banner-tabs");
    if (!onglets.length) {
      await expect(barre, nom).toHaveCount(0);
      continue;
    }
    await expect(barre, nom).toHaveCount(1);
    await expect(barre.locator("[role=tab]")).toHaveText([...onglets]);
    // D'un bord à l'autre du bandeau (ou du profil), tout en bas ; le trait sous l'onglet ouvert n'est pas rogné.
    await cale(page, nom);
    // Un onglet s'ouvre toujours d'un clic.
    await barre.locator("[role=tab]").nth(1).click();
    await expect(barre.locator("[role=tab]").nth(1)).toHaveAttribute("aria-selected", "true");
    await cale(page, nom);
  }

  // Découvrir : la première rangée monte à la place du titre.
  await go(page, { name: "discover" });
  const rangee = page.locator("main > .content .discover h2").first();
  await expect(rangee).toBeVisible();
  const y = (await rangee.boundingBox())!.y;
  expect(y).toBeGreaterThanOrEqual(72);
  expect(y).toBeLessThan(90);

  // Fenêtre étroite : les sept onglets d'un serveur complet passent à la ligne, dans le bandeau.
  await page.setViewportSize({ width: 800, height: 700 });
  await go(page, { name: "admin", page: "settings" });
  const barre = page.locator("main > .content .banner-tabs");
  await expect(barre).toHaveCount(1);
  const bord = (await barre.boundingBox())!;
  for (const o of await barre.locator("[role=tab]").all()) { const b = (await o.boundingBox())!; expect(b.x + b.width).toBeLessThanOrEqual(bord.x + bord.width); }
  expect(await page.locator("main > .content").evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
});

test("ordinateur : au clavier, la sélection reste sur les onglets quand le bandeau change", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "ordinateur");
  await ouvrir(page, info, "reglages&admin");
  const onglet = (name: string) => page.locator(".banner-tabs").getByRole("tab", { name });
  // Les onglets ne bougent pas de côté d'un bandeau à l'autre.
  const x = async () => (await onglet("Compte").boundingBox())!.x;
  const avant = await x();
  await onglet("Lecteur").focus();
  await page.keyboard.press("Enter");
  await expect(onglet("Lecteur")).toHaveAttribute("aria-selected", "true");
  await expect(onglet("Lecteur")).toBeFocused();
  expect(Math.abs((await x()) - avant)).toBeLessThan(1);
  await onglet("Compte").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".hero")).toBeVisible();
  await expect(onglet("Compte")).toBeFocused();
});

test("ordinateur : l'historique des lectures garde son retour vers le tableau de bord, sans recherche", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "ordinateur");
  await ouvrir(page, info, "demandes-admin&admin");
  await go(page, { name: "admin", page: "dashboard" });
  await go(page, { name: "history", period: "month" });
  await expect(page.locator("main > header .search")).toHaveCount(0);
  await page.locator("main > header").getByRole("button", { name: "Retour" }).click();
  await expect(page.locator(".banner-tabs [role=tab]").first()).toHaveText("Tableau de bord");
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
    // Administration : le bandeau et ses onglets ouvrent la page, juste sous l'en-tête.
    if (onglets.length && (vue as { name: string }).name === "admin") {
      const tete = (await page.locator(".phone-header").boundingBox())!;
      const bande = (await page.locator(".banner:has(.banner-tabs)").boundingBox())!;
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
