// Téléphone, bibliothèque musicale : ses onglets (Recommandé, Bibliothèque, Playlists, Styles) sont dans la barre du bas,
// à la place des rubriques ; l'accueil y reste pour en sortir. Le haut de la page est libre.
import { expect, test } from "@playwright/test";
import { appareil, navigation, ouvrir } from "./outils";

test("téléphone : les onglets de la musique remplacent les rubriques dans la barre du bas", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "barre du bas du téléphone");
  await ouvrir(page, info, "musique");
  await navigation(page);
  const barre = page.locator("nav.tabs");
  await expect(barre).toHaveCount(1);
  await expect(barre.locator("button span")).toHaveText(["Accueil", "Recommandé", "Bibliothèque", "Playlists", "Styles"]);
  // Chaque bouton a son dessin, tous différents, et tient dans l'écran sans être coupé.
  const dessins = await barre.locator("button svg path").evaluateAll((l) => l.map((p) => p.getAttribute("d")));
  expect(new Set(dessins).size).toBe(5);
  const largeur = page.viewportSize()!.width;
  for (const b of await barre.locator("button").all()) {
    const r = (await b.boundingBox())!;
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(largeur + 0.5);
    // Avec une police plus large que prévu (elle dépend du système), le nom est coupé net dans sa case.
    expect(await b.locator("span").evaluate((e) => [getComputedStyle(e).overflowX, getComputedStyle(e).textOverflow, e.getBoundingClientRect().width <= e.parentElement!.clientWidth].join(" "))).toBe("hidden ellipsis true");
  }
  // Plus d'onglets en haut de la page : le contenu commence juste sous l'en-tête.
  await expect(page.locator("main .content [role=tablist]")).toHaveCount(0);
  await expect(page.getByText("Titres du moment")).toBeVisible();
  const entete = (await page.locator(".phone-header").boundingBox())!;
  const premier = (await page.locator("main .content .page > :first-child").boundingBox())!;
  expect(premier.y - (entete.y + entete.height)).toBeLessThan(24);

  // L'onglet ouvert est marqué, et la page suit.
  const ouvert = barre.locator("button.active");
  await expect(ouvert).toHaveText("Recommandé");
  await barre.getByRole("tab", { name: "Bibliothèque" }).click();
  await expect(ouvert).toHaveCount(1);
  await expect(ouvert).toHaveText("Bibliothèque");
  await expect(page.getByText("Titres du moment")).toHaveCount(0);
  await barre.getByRole("tab", { name: "Playlists" }).click();
  await expect(ouvert).toHaveText("Playlists");
  await expect(page.locator(".mix-bar")).toBeVisible();
  // « Écouter tout » et « Mix of Three » remplissent la ligne à parts égales, sur tous les écrans.
  for (const l of [360, 412, 480]) {
    await page.setViewportSize({ width: l, height: 800 });
    const [g, d] = await Promise.all((await page.locator(".mix-bar .btn").all()).map(async (b) => (await b.boundingBox())!));
    const cartes = (await page.locator(".mix-bar").boundingBox())!;
    expect(g.y).toBe(d.y);
    expect(Math.abs(g.width - d.width)).toBeLessThanOrEqual(1);
    expect(g.x).toBeCloseTo(cartes.x, 0);
    expect(d.x + d.width).toBeCloseTo(cartes.x + cartes.width, 0);
    expect(cartes.width).toBeGreaterThan(l - 40);
    for (const b of await page.locator(".mix-bar .btn").all()) expect(await b.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  }

  // « Accueil » sort de la bibliothèque : la barre retrouve ses rubriques.
  await barre.locator("button", { hasText: "Accueil" }).click();
  await expect(barre.locator("button span")).toHaveText(["Accueil", "Biblio", "Découvrir", "Stats", "Réglages"]);
  await expect(barre.locator("button.active")).toHaveText("Accueil");
});

test("téléphone : les autres bibliothèques gardent les rubriques en bas et leurs onglets en haut", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "barre du bas du téléphone");
  await ouvrir(page, info, "films");
  await expect(page.locator("nav.tabs button.active")).toHaveText("Biblio");
  await expect(page.locator("nav.tabs button")).toHaveCount(5);
  await expect(page.locator("main .content [role=tablist]")).toBeVisible();
});

test("ordinateur : les onglets de la musique restent sur la ligne de la recherche", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "safari", "barre du haut de l'ordinateur");
  await ouvrir(page, info, "musique");
  await expect(page.locator("#topbar-slot [role=tab]")).toHaveText(["Recommandé", "Bibliothèque", "Playlists", "Styles"]);
  await expect(page.locator("nav.tabs")).toHaveCount(0);
});

test("titres du moment : au téléphone, ni flèches ni « ⋮ », l'album d'un toucher et le menu à l'appui long", async ({ page }, info) => {
  const telephone = appareil(info) === "telephone";
  test.skip(appareil(info) === "tv", "le téléviseur a ses rangées");
  await ouvrir(page, info, "musique");
  const bloc = page.locator("main section", { has: page.locator(".columns .track") });
  const ligne = bloc.locator(".track").first();
  await expect(ligne).toBeVisible();
  await expect(bloc.locator(".arrows button")).toHaveCount(telephone ? 0 : 2);
  await expect(ligne.locator(".dots")).toHaveCount(telephone ? 0 : 1);
  await expect(ligne.locator(".album")).toHaveCount(1);
  if (!telephone) return;
  // Le même titre que les rangées voisines.
  const styles = await page.locator("main .content section h2").evaluateAll((els) => els.map((e) => { const s = getComputedStyle(e); return `${s.fontSize} ${s.fontWeight}`; }));
  expect(styles.length).toBeGreaterThan(2);
  expect(new Set(styles).size, styles.join(", ")).toBe(1);
  // Les colonnes défilent au doigt.
  expect(await bloc.locator(".columns").evaluate((e) => e.scrollWidth > e.clientWidth && getComputedStyle(e).overflowX === "auto")).toBe(true);
  // Appui long (Android l'annonce ainsi) : le menu du titre.
  await ligne.locator(".text").dispatchEvent("contextmenu", { clientX: 100, clientY: 400 });
  await expect(page.getByRole("menuitem").first()).toBeVisible();
  await page.locator(".backdrop").first().click({ position: { x: 5, y: 5 } });
  await expect(page.getByRole("menuitem")).toHaveCount(0);
  // « › » : l'album.
  await ligne.locator(".album").click();
  await expect(bloc).toHaveCount(0);
  await expect(page.locator(".tracks").first()).toBeVisible();
});
