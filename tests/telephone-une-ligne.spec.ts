// Téléphone : ce qui tient sur une ligne y reste. Sur une fiche, « Lire » et les petits boutons ; dans les demandes,
// l'état en pastille et les quatre gestes ; sur une affiche à demander, une seule pastille entière ; dans les
// réglages, l'interrupteur à droite de son libellé ; au tableau de bord, l'appareil et le bouton d'arrêt ; dans les
// stats, les trois chiffres du haut.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { appareil, deplier, ouvrir } from "./outils";

type Boite = { x: number; y: number; w: number; h: number; r: number; b: number; cy: number };

/** Les boîtes des éléments visibles, arrondies au pixel. */
const boites = (loc: Locator): Promise<Boite[]> =>
  loc.evaluateAll((els) =>
    els
      .map((el) => el.getBoundingClientRect())
      .filter((b) => b.width > 0 && b.height > 0)
      .map((b) => ({ x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), r: Math.round(b.right), b: Math.round(b.bottom), cy: Math.round(b.top + b.height / 2) })),
  );

const nav = (page: Page, code: string) =>
  page.evaluate(async (code) => {
    const nav = await import("/src/lib/nav.svelte.ts");
    return new Function("nav", code)(nav);
  }, code);

const largeur = (page: Page) => page.evaluate(() => innerWidth);

test("téléphone : sur une fiche, « Lire » et les petits boutons sont sur une ligne", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "téléphone");
  await ouvrir(page, info, "fiche");
  const [lire] = await boites(page.locator(".actions .btn.primary"));
  const petits = await boites(page.locator(".actions .side .btn"));
  expect(petits.length).toBeGreaterThanOrEqual(3);
  // Une seule ligne : tous les boutons au même niveau, « Lire » à gauche et plus large que les autres réunis.
  expect(new Set([lire, ...petits].map((b) => b.cy)).size).toBe(1);
  expect(lire.r).toBeLessThan(petits[0].x);
  expect(lire.w).toBeGreaterThan(150);
  // La rangée va d'un bord à l'autre de la fiche, sans dépasser de l'écran.
  const [rangee] = await boites(page.locator(".actions"));
  expect(lire.x).toBe(rangee.x);
  expect(petits.at(-1)!.r).toBe(rangee.r);
  expect(rangee.r).toBeLessThanOrEqual(await largeur(page));
  // Les petits boutons gardent leur taille de bouton rond, à 10 px l'un de l'autre.
  expect(petits.slice(1).map((b, i) => b.x - petits[i].r)).toEqual(petits.slice(1).map(() => 10));
  expect(new Set(petits.map((b) => `${b.w}x${b.h}`))).toEqual(new Set(["44x44"]));
});

test("téléphone : quand ils ne tiennent pas à côté de « Lire », les petits boutons passent tous dessous", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "téléphone");
  // Un téléphone étroit, un libellé long (« Reprendre S1 · E4 ») et un bouton de plus (Télécharger).
  await page.setViewportSize({ width: 320, height: 800 });
  await ouvrir(page, info, "serie&android");
  const [lire] = await boites(page.locator(".actions .btn.primary"));
  const petits = await boites(page.locator(".actions .side").locator(".btn.round, .trailer"));
  expect(petits.length).toBeGreaterThanOrEqual(4);
  const [rangee] = await boites(page.locator(".actions"));
  // « Lire » prend toute la largeur ; dessous, les petits boutons restent ensemble sur une ligne, jamais un seul.
  expect([lire.x, lire.r]).toEqual([rangee.x, rangee.r]);
  expect(new Set(petits.map((b) => b.cy)).size).toBe(1);
  expect(petits[0].y).toBeGreaterThanOrEqual(lire.b);
  expect(petits.at(-1)!.r).toBeLessThanOrEqual(await largeur(page));
  // Le libellé de « Lire » n'est pas coupé.
  expect(await page.locator(".actions .btn.primary").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

for (const width of [412, 375, 340]) {
  test(`téléphone (${width} px) : un libellé long à côté des petits boutons, ou tous les petits boutons dessous`, async ({ page }, info) => {
    test.skip(appareil(info) !== "telephone", "téléphone");
    await page.setViewportSize({ width, height: 800 });
    await ouvrir(page, info, "serie");
    const [lire] = await boites(page.locator(".actions .btn.primary"));
    const petits = await boites(page.locator(".actions .side .btn"));
    const [rangee] = await boites(page.locator(".actions"));
    expect(petits.length).toBe(3);
    // Selon la police de l'appareil, « Reprendre S1 · E4 » tient ou non à côté des trois boutons. Dans les deux cas :
    // les petits boutons restent ensemble, le libellé est entier, rien ne dépasse.
    expect(new Set(petits.map((b) => b.cy)).size).toBe(1);
    expect(await page.locator(".actions .btn.primary").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(lire.x).toBe(rangee.x);
    expect(petits.at(-1)!.r).toBeLessThanOrEqual(rangee.r);
    if (petits[0].cy === lire.cy) expect(lire.r).toBeLessThan(petits[0].x);
    else expect([lire.r, petits[0].y >= lire.b]).toEqual([rangee.r, true]);
    // Marges du bouton réduites, pour que le libellé tienne plus souvent sur la ligne.
    expect(await page.locator(".actions .btn.primary").evaluate((el) => getComputedStyle(el).paddingLeft + " " + getComputedStyle(el).paddingRight)).toBe("16px 16px");
  });
}

test("téléphone : une collection, sans petits boutons, garde « Lire » sur toute la largeur", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "téléphone");
  await ouvrir(page, info, "films");
  await page.getByRole("tab", { name: "Collections" }).or(page.getByRole("button", { name: "Collections" })).first().click();
  await page.getByText("Soirées d'été").first().click();
  await expect(page.locator(".actions")).toBeVisible();
  // Le groupe vide ne prend aucune place dans la rangée.
  expect(await boites(page.locator(".actions .side"))).toEqual([]);
  expect(await page.locator(".actions .side").evaluate((el) => getComputedStyle(el).display)).toBe("none");
  const [rangee] = await boites(page.locator(".actions"));
  const lire = await boites(page.locator(".actions .btn.primary"));
  expect(lire.length).toBe(1);
  expect([lire[0].x, lire[0].r]).toEqual([rangee.x, rangee.r]);
});

test("ordinateur et télé : les boutons d'une fiche gardent leur rangée", async ({ page }, info) => {
  test.skip(appareil(info) === "telephone", "ordinateur et télé");
  await ouvrir(page, info, "fiche");
  // Le groupe des petits boutons n'a pas de boîte : chaque bouton reste un élément de la rangée, à 12 px du voisin.
  expect(await page.locator(".actions .side").evaluate((el) => getComputedStyle(el).display)).toBe("contents");
  const tous = await boites(page.locator(".actions > .btn, .actions .side > .btn"));
  expect(tous.length).toBeGreaterThanOrEqual(3);
  expect(new Set(tous.map((b) => b.cy)).size).toBe(1);
  expect(tous.slice(1).map((b, i) => b.x - tous[i].r)).toEqual(tous.slice(1).map(() => 12));
});

for (const width of [375, 340]) {
  test(`téléphone (${width} px) : une demande a son état en pastille et ses quatre gestes sur une ligne`, async ({ page }, info) => {
    test.skip(appareil(info) !== "telephone", "téléphone");
    await page.setViewportSize({ width, height: 800 });
    await ouvrir(page, info, "demandes-admin&admin");
    const carte = page.locator(".req", { hasText: "Ondes Courtes" }).first();
    await expect(carte).toBeVisible();
    const [boite] = await boites(carte);
    const gestes = await boites(carte.locator(".actions .btn"));
    // Approuver, Refuser, Modifier, Supprimer : une seule ligne, dans la carte.
    expect(gestes.length).toBe(4);
    expect(new Set(gestes.map((b) => b.y)).size).toBe(1);
    expect(gestes.at(-1)!.r).toBeLessThanOrEqual(boite.r);
    // Refuser, Modifier et Supprimer : l'icône seule, ronde, mais toujours nommés pour un lecteur d'écran.
    expect(gestes.slice(1).map((b) => [b.w, b.h])).toEqual([[36, 36], [36, 36], [36, 36]]);
    await expect(carte.getByRole("button", { name: "Refuser" })).toBeVisible();
    await expect(carte.getByRole("button", { name: "Modifier" })).toBeVisible();
    await expect(carte.getByRole("button", { name: "Supprimer" })).toBeVisible();
    // Un seul bouton porte du texte, en entier.
    expect(await carte.locator(".actions .btn").evaluateAll((els) => els.map((el) => (el.textContent ?? "").trim() !== ""))).toEqual([true, false, false, false]);
    expect(await carte.locator(".actions .btn").first().evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    // L'état : une pastille dans le coin de la carte, au niveau de la première ligne, sans recouvrir le texte.
    const [etat] = await boites(carte.locator(".state"));
    const [titre] = await boites(carte.locator(".title"));
    const mots = await boites(carte.locator(".kicker > *"));
    expect(etat.h).toBe(22);
    expect(etat.w).toBeLessThan(110);
    expect(etat.b).toBeLessThanOrEqual(titre.y);
    expect(etat.r).toBeGreaterThan(boite.r - 20);
    expect(Math.max(...mots.map((b) => b.r))).toBeLessThanOrEqual(etat.x);
    expect(etat.b).toBeLessThan(gestes[0].y);
    // L'état et les gestes restent au-dessus de l'image de fond de la carte, comme le texte.
    expect(await carte.locator(".state, .actions, .info").evaluateAll((els) => els.map((el) => getComputedStyle(el).zIndex))).toEqual(["1", "1", "1"]);
  });
}

test("ordinateur : une demande a son état et ses boutons sur une même ligne, à droite", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "ordinateur");
  await ouvrir(page, info, "demandes-admin&admin");
  const carte = page.locator(".req", { hasText: "Ondes Courtes" }).first();
  const [etat] = await boites(carte.locator(".state"));
  const gestes = await boites(carte.locator(".actions .btn"));
  // L'état a la hauteur des boutons et la largeur de son texte, juste à leur gauche.
  expect(etat.h).toBe(36);
  expect(etat.w).toBeLessThan(140);
  expect(gestes.map((b) => b.y)).toEqual(gestes.map(() => etat.y));
  expect(etat.r).toBeLessThanOrEqual(gestes[0].x);
  // Fenêtre moyenne : la ligne se replie sans sortir de la carte, le titre reste lisible.
  await page.setViewportSize({ width: 900, height: 800 });
  const [boite] = await boites(carte);
  const [titre] = await boites(carte.locator(".title"));
  expect((await boites(carte.locator(".actions .btn"))).at(-1)!.r).toBeLessThanOrEqual(boite.r);
  expect(titre.w).toBeGreaterThan(100);
  // Un seul bouton avec du texte : les autres sont des icônes rondes, nommées en infobulle.
  const boutons = await carte.locator(".actions .btn").evaluateAll((els) => els.map((el) => ({ texte: (el.textContent ?? "").trim(), bulle: el.getAttribute("title") ?? "", l: el.getBoundingClientRect().width, h: el.getBoundingClientRect().height })));
  expect(boutons.map((b) => b.texte !== "")).toEqual([true, false, false, false]);
  expect(boutons.slice(1).map((b) => b.bulle)).toEqual(["Refuser", "Modifier", "Supprimer"]);
  for (const b of boutons.slice(1)) expect(b.l).toBe(b.h);
});

test("téléphone : une affiche à demander n'a qu'une pastille, entière", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "téléphone");
  await ouvrir(page, info, "decouvrir");
  const avec = page.locator(".card:has(.status)");
  const sans = page.locator(".card:has(.type):not(:has(.status))");
  await expect(avec.first()).toBeVisible();
  await expect(sans.first()).toBeVisible();
  // Avec un statut : il s'affiche en entier, et le genre de titre s'écrit après l'année, sous le titre.
  const etats = await avec.locator(".status").evaluateAll((els) => els.slice(0, 6).map((el) => ({ texte: el.textContent, coupe: el.scrollWidth > el.clientWidth })));
  expect(etats.filter((e) => e.coupe)).toEqual([]);
  expect(etats.map((e) => e.texte)).toContain("Disponible");
  expect(await avec.locator(".type").evaluateAll((els) => els.filter((el) => getComputedStyle(el).display !== "none").length)).toBe(0);
  expect(await avec.first().locator(".sub").evaluate((el) => (el as HTMLElement).innerText)).toMatch(/^\d{4} · (Film|Série)$/);
  // Sans statut : la pastille du genre reste sur l'affiche, et la ligne du dessous ne le répète pas.
  await expect(sans.first().locator(".type")).toBeVisible();
  expect(await sans.first().locator(".sub").evaluate((el) => (el as HTMLElement).innerText)).toMatch(/^\d{4}$/);
});

test("ordinateur : une affiche à demander garde ses deux pastilles", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "ordinateur");
  await ouvrir(page, info, "decouvrir");
  const avec = page.locator(".card:has(.status)").first();
  await expect(avec.locator(".type")).toBeVisible();
  expect(await avec.locator(".sub").evaluate((el) => (el as HTMLElement).innerText)).toMatch(/^\d{4}$/);
});

test("téléphone : dans les réglages, l'interrupteur d'une note est à droite de son libellé", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "téléphone");
  // 375 px : à côté de la pastille du site, il ne restait pas la place de l'interrupteur.
  await page.setViewportSize({ width: 375, height: 800 });
  await ouvrir(page, info, "reglages-interface");
  await deplier(page, "Notes des films et séries");
  const lignes = page.locator(".settings label.line:has(.rating-logo)");
  await lignes.first().scrollIntoViewIfNeeded();
  // Toutes les boîtes d'un coup : mesurées l'une après l'autre, elles se décalent si la page bouge encore.
  const mesures = await lignes.evaluateAll((els) =>
    els.map((el) => {
      const [ligne, texte, bouton] = [el, el.querySelector(".line-text")!, el.querySelector(".switch")!].map((e) => e.getBoundingClientRect());
      return { ecart: bouton.left - texte.right, hauteur: Math.abs(bouton.top + bouton.height / 2 - ligne.top - ligne.height / 2), marge: ligne.right - bouton.right, texte: texte.width };
    }),
  );
  expect(mesures.length).toBeGreaterThanOrEqual(4);
  for (const [i, m] of mesures.entries()) {
    // Sur la même ligne que le texte, à sa droite, dans la carte.
    expect(m.ecart, `ligne ${i}`).toBeGreaterThanOrEqual(0);
    expect(m.hauteur, `ligne ${i}`).toBeLessThanOrEqual(1);
    expect(m.marge, `ligne ${i}`).toBeGreaterThanOrEqual(0);
    // Le libellé garde de la place : il se replie au lieu d'être écrasé.
    expect(m.texte, `ligne ${i}`).toBeGreaterThan(150);
  }
});

for (const [width, vue, boutons] of [
  [375, "vide&admin", 1],
  [340, "vide&admin", 1],
  [520, "vide&admin", 1],
  // Jellyfin : un bouton « Message » en plus de l'arrêt.
  [375, "vide&plugin&admin", 2],
  [340, "vide&plugin&admin", 2],
] as const) {
  test(`téléphone (${width} px, ${vue}) : au tableau de bord, une lecture tient à côté de sa jaquette, boutons dans le coin`, async ({ page }, info) => {
    test.skip(appareil(info) !== "telephone", "téléphone");
    await page.setViewportSize({ width, height: 800 });
    await ouvrir(page, info, vue);
    await nav(page, `nav.go({ name: "admin", page: "dashboard" });`);
    await expect(page.locator(".session").first()).toBeVisible();
    const cartes = await page.locator(".session").count();
    expect(cartes).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < cartes; i++) await lecture(page, page.locator(".session").nth(i), boutons);
  });
}

async function lecture(page: Page, carte: Locator, boutons: number) {
  const [boite] = await boites(carte);
  const [affiche] = await boites(carte.locator(".poster"));
  const [qui] = await boites(carte.locator(".who"));
  const [nom] = await boites(carte.locator(".who span"));
  const [titre] = await boites(carte.locator(".title"));
  const [infos] = await boites(carte.locator(".meta"));
  const pied = await boites(carte.locator(".foot .btn"));
  expect(pied.length).toBe(boutons);
  const arret = pied.at(-1)!;
  // Jaquette étroite (affiche ou pochette carrée) à 12 px du bord ; tout le texte à côté d'elle.
  expect(affiche.w).toBe(64);
  expect(Math.round(affiche.x - boite.x)).toBe(13);
  expect(Math.round(qui.x - affiche.r)).toBe(12);
  expect([titre.x, infos.x]).toEqual([qui.x, qui.x]);
  // Les boutons : des icônes de 36 px, nommées, dans le coin en haut à droite ; le nom s'arrête avant eux.
  expect(pied.map((b) => [b.w, b.h])).toEqual(pied.map(() => [36, 36]));
  await expect(carte.getByRole("button", { name: "Arrêter la lecture" })).toBeVisible();
  await expect(carte.locator(".foot .btn").first()).toHaveText("");
  expect(Math.round(boite.r - arret.r)).toBe(13);
  expect(pied.map((b) => Math.round(b.y - boite.y))).toEqual(pied.map(() => 13));
  if (boutons === 2) expect(Math.round(pied[1].x - pied[0].r)).toBe(8);
  expect(nom.r).toBeLessThanOrEqual(pied[0].x - 8);
  expect(Math.abs(nom.cy - arret.cy)).toBeLessThanOrEqual(1);
  // Un nom long : coupé à 8 px des boutons, sur une ligne, l'avatar entier.
  const span = carte.locator(".who span");
  const court = await span.textContent();
  await span.evaluate((e) => (e.textContent = "Un nom d'utilisateur vraiment beaucoup trop long pour la carte"));
  const [long] = await boites(span);
  expect(Math.round(pied[0].x - long.r)).toBe(8);
  expect(long.h).toBe(nom.h);
  expect(await span.evaluate((e) => [getComputedStyle(e).textOverflow, e.scrollWidth > e.clientWidth])).toEqual(["ellipsis", true]);
  if (await carte.locator(".avatar").count()) expect((await boites(carte.locator(".avatar")))[0].w).toBe(20);
  await span.evaluate((e, t) => (e.textContent = t), court);
  // Le titre passe sous les boutons, sur toute la largeur ; les informations restent dans la carte.
  expect(titre.y).toBeGreaterThanOrEqual(arret.b);
  expect(infos.r).toBeLessThanOrEqual(boite.r - 12);
  expect(infos.b).toBeLessThanOrEqual(boite.b - 12);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test("téléphone : dans les stats, le temps d'écran sur toute la largeur et les deux autres chiffres côte à côte", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "téléphone");
  await ouvrir(page, info, "stats");
  const [grille] = await boites(page.locator(".kpis"));
  const cartes = await boites(page.locator(".kpi"));
  expect(cartes.length).toBe(3);
  expect([cartes[0].x, cartes[0].r]).toEqual([grille.x, grille.r]);
  expect(cartes[1].y).toBe(cartes[2].y);
  expect(cartes[1].y).toBeGreaterThanOrEqual(cartes[0].b);
  expect(cartes[1].r).toBeLessThan(cartes[2].x);
  expect(cartes[2].r).toBe(grille.r);
  // Cartes resserrées : 10 px entre elles, 20 px sous les onglets (eux-mêmes à 12 px de la période), chiffres de 32 px à 16 px du bord.
  expect(cartes[2].x - cartes[1].r).toBe(10);
  expect(cartes[1].y - cartes[0].b).toBe(10);
  const [phrase] = await boites(page.locator(".hero-body .eyebrow"));
  const [onglets] = await boites(page.locator(".hero-body .choices"));
  expect(onglets.y - phrase.b).toBe(12);
  expect(grille.y - onglets.b).toBe(20);
  const [chiffre] = await boites(page.locator(".kpi-value").first());
  const [haut] = await boites(page.locator(".kpi-top").first());
  expect([chiffre.h, chiffre.x - cartes[0].x, chiffre.y - haut.b, haut.y - cartes[0].y]).toEqual([32, 17, 10, 15]);
  // Aucun chiffre ni libellé ne déborde de sa carte.
  expect(await page.locator(".kpi-value, .kpi-top").evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).length)).toBe(0);
  // Les trois chiffres tiennent en deux rangées : moins de 280 px de haut (trois cartes empilées en prenaient 420).
  expect(grille.h).toBeLessThan(280);
});
