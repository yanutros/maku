// Fiche d'une playlist : sur téléphone, des lignes aérées (la pochette, le titre et dessous l'artiste et l'album),
// sans colonnes ; à l'ordinateur, le tableau garde ses colonnes Titre, Album et durée.
import { expect, test, type Page } from "@playwright/test";
import { appareil, navigation, ouvrir } from "./outils";

async function playlist(page: Page) {
  await navigation(page);
  await page.getByRole("tab", { name: "Playlists" }).click();
  await page.locator("[data-key] .meta").first().click();
  await expect(page.locator(".tracks .row:not(.header)").first()).toBeVisible();
}

test("téléphone : les titres d'une playlist sont aérés, le titre puis l'artiste et l'album dessous", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "téléphone");
  await ouvrir(page, info, "musique");
  await playlist(page);
  const lignes = page.locator(".tracks .row:not(.header)");
  const ligne = lignes.nth(1);
  // Ni en-tête de colonnes, ni numéro, ni colonne Album, ni durée.
  await expect(page.locator(".tracks .row.header")).toBeHidden();
  await expect(ligne.locator(".num")).toBeHidden();
  await expect(ligne.locator(".album")).toBeHidden();
  await expect(ligne.locator(".dur")).toBeHidden();
  // La pochette, grande, au bord de la page ; le titre en entier à côté, l'artiste et l'album sur la ligne dessous.
  const b = async (sel: string) => (await ligne.locator(sel).boundingBox())!;
  const [l, img, t, a, dots] = [(await ligne.boundingBox())!, await b("img"), await b(".t"), await b(".a"), await b(".dots")];
  expect(img.width).toBe(52);
  expect(img.height).toBe(52);
  const liste = (await page.locator(".tracks").boundingBox())!;
  expect(Math.abs(img.x - liste.x)).toBeLessThan(1);
  // Le cadre de la ligne (touchée, ou en cours de lecture) déborde de 8 px de chaque côté : il ne s'arrête pas pile
  // sur la pochette, ni sur le bouton « ⋮ », et reste dans l'écran.
  expect(Math.round(img.x - l.x)).toBe(8);
  expect(Math.round(l.x + l.width - (dots.x + dots.width))).toBe(8);
  expect(l.x).toBeGreaterThanOrEqual(0);
  expect(l.x + l.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(t.x).toBeGreaterThanOrEqual(img.x + img.width + 12);
  expect(a.y).toBeGreaterThanOrEqual(t.y + t.height);
  expect(Math.abs(a.x - t.x)).toBeLessThan(1);
  await expect(ligne.locator(".a")).toHaveText("Les Nuits PastelLumières de Juin");
  await expect(ligne.locator(".alb")).toBeVisible();
  expect(await ligne.locator(".alb").evaluate((e) => getComputedStyle(e, "::before").content)).toBe('"·"');
  expect(await ligne.locator(".t").evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  // Le texte va jusqu'au menu « ⋮ », qui reste à l'écran et visible.
  const bouton = await b("button.track");
  expect(dots.x - (bouton.x + bouton.width)).toBeLessThan(1);
  expect(bouton.width).toBeGreaterThan(page.viewportSize()!.width * 0.8);
  expect(dots.x + dots.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(await ligne.locator(".dots").evaluate((e) => getComputedStyle(e).opacity)).toBe("1");
  // Des lignes aérées : 68 px chacune (52 avant), et un texte plus grand.
  expect(l.height).toBeGreaterThanOrEqual(68);
  const suivante = (await lignes.nth(2).boundingBox())!;
  expect(suivante.y - l.y).toBeGreaterThanOrEqual(68);
  expect(await ligne.locator(".t").evaluate((e) => getComputedStyle(e).fontSize)).toBe("16px");
  expect(await ligne.locator(".a").evaluate((e) => getComputedStyle(e).fontSize)).toBe("14px");
  // La page ne défile pas de côté.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  // Le titre en cours prend la couleur du thème : plus de numéro pour le signaler. (La démo ne joue pas les
  // titres de la liste : on marque la ligne comme le fait la lecture.)
  await ligne.locator("button.track").evaluate((e) => e.classList.add("playing"));
  const accent = await page.evaluate(() => { const e = document.body.appendChild(document.createElement("i")); e.style.color = "var(--accent)"; const c = getComputedStyle(e).color; e.remove(); return c; });
  await expect(ligne.locator(".t")).toHaveCSS("color", accent);
});

test("ordinateur : la playlist garde ses colonnes Titre, Album et durée", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "safari", "tableau : ordinateur");
  await ouvrir(page, info, "musique");
  await playlist(page);
  const ligne = page.locator(".tracks .row:not(.header)").nth(1);
  await expect(page.locator(".tracks .row.header")).toBeVisible();
  await expect(ligne.locator(".num")).toBeVisible();
  await expect(ligne.locator(".album")).toHaveText("Lumières de Juin");
  await expect(ligne.locator(".dur")).toBeVisible();
  // L'album n'est pas répété sous le titre : il a sa colonne.
  await expect(ligne.locator(".alb")).toBeHidden();
  expect((await ligne.locator("img").boundingBox())!.width).toBe(40);
});

// Fiches d'une playlist, d'un album et d'un artiste : au téléphone, tous les boutons tiennent sur une ligne. « Lire »
// garde son nom ; les autres ne montrent que leur icône, à la taille du bouton « ⋮ ».
for (const [onglet, options, noms] of [
  ["Playlists", "musique&android", ["Lire", "Aléatoire", "Télécharger", "Modifier les informations", "Plus d'actions"]],
  ["Albums", "musique&android&admin", ["Lire", "Aléatoire", "Télécharger", "Modifier les informations", "Plus d'actions"]],
  ["Artistes", "musique&admin", ["Lire", "Aléatoire", "Radio", "Modifier les informations", "Plus d'actions"]],
] as const) {
  test(`téléphone : les boutons de la fiche (${onglet}) sur une seule ligne, en icônes à côté de « Lire »`, async ({ page }, info) => {
    test.skip(appareil(info) !== "telephone", "téléphone");
    await ouvrir(page, info, options);
    await navigation(page);
    if (onglet !== "Playlists") await page.getByRole("tab", { name: "Bibliothèque" }).click();
    await page.getByRole("tab", { name: onglet }).click();
    await page.locator("[data-key] .meta").first().click();
    const boutons = page.locator(".actions button:not(.scrim)");
    await expect(boutons).toHaveCount(noms.length);
    // Chacun garde son nom pour les lecteurs d'écran.
    for (const [i, nom] of noms.entries()) await expect(boutons.nth(i)).toHaveAccessibleName(nom);
    const boites = await boutons.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, texte: (e as HTMLElement).innerText.trim() }; }));
    // Une seule ligne, dans l'écran, sans chevauchement.
    expect(new Set(boites.map((b) => Math.round(b.y))).size).toBe(1);
    const page_ = (await page.locator("main .page").first().boundingBox())!;
    expect(boites[0].x).toBeGreaterThanOrEqual(page_.x);
    const dernier = boites[boites.length - 1];
    expect(dernier.x + dernier.w).toBeLessThanOrEqual(page.viewportSize()!.width - 16 + 0.5);
    for (let i = 1; i < boites.length; i++) expect(boites[i].x).toBeGreaterThanOrEqual(boites[i - 1].x + boites[i - 1].w + 6);
    // « Lire » : son nom, et toute la place libre. Les autres : des carrés de 44 px sans texte, tous pareils.
    expect(boites[0].texte).toBe("Lire");
    expect(boites[0].w).toBeGreaterThanOrEqual(120);
    for (const b of boites.slice(1)) {
      expect(b.texte).toBe("");
      expect(Math.round(b.w)).toBe(44);
      expect(Math.round(b.h)).toBe(44);
    }
    expect(Math.round(boites[0].h)).toBe(44);
    const rayons = await boutons.evaluateAll((els) => els.slice(1).map((e) => getComputedStyle(e).borderRadius));
    expect(new Set(rayons).size).toBe(1);
    // Le bouton de lecture posé sur la pochette est entier : dans le coin d'une pochette carrée, au centre de la
    // photo ronde d'un artiste (son coin est hors du rond, qui le rognait).
    const pochette = (await page.locator(".head .cover").boundingBox())!;
    const rond = (await page.locator(".cover-play span").boundingBox())!;
    const [cx, cy] = [rond.x + rond.width / 2, rond.y + rond.height / 2];
    if (onglet === "Artistes") {
      expect(Math.abs(cx - (pochette.x + pochette.width / 2))).toBeLessThan(1);
      expect(Math.abs(cy - (pochette.y + pochette.height / 2))).toBeLessThan(1);
    } else {
      expect(Math.round(pochette.x + pochette.width - (rond.x + rond.width))).toBe(12);
      expect(Math.round(pochette.y + pochette.height - (rond.y + rond.height))).toBe(12);
    }
    // La ligne va jusqu'au bord droit de la page : rien ne flotte.
    expect(Math.abs(dernier.x + dernier.w - (page.viewportSize()!.width - 16))).toBeLessThan(1);
  });
}

test("ordinateur et télé : « Lire » garde son nom, les autres boutons sont ronds, à icône seule", async ({ page }, info) => {
  test.skip(appareil(info) === "telephone", "vérifié plus haut");
  await ouvrir(page, info, appareil(info) === "tv" ? "musique" : "musique&ordinateur");
  // À la télé, la lecture en plein écran est posée devant la page.
  await page.evaluate(async () => {
    (await import("/src/lib/player.svelte.ts")).player.expanded = false;
    const { api } = await import("/src/lib/api.ts");
    (await import("/src/lib/nav.svelte.ts")).go({ name: "item", ratingKey: (await api.playlists("3"))[0].ratingKey });
  });
  await expect(page.locator(".actions > .btn.primary")).toHaveText("Lire");
  const ronds = page.locator(".actions .btn:not(.primary)");
  await expect(ronds.first()).toHaveAccessibleName("Aléatoire");
  // Modifier demande un clavier : pas à la télé.
  await expect(page.locator(".actions").getByRole("button", { name: "Modifier les informations" })).toHaveCount(appareil(info) === "tv" ? 0 : 1);
  if (appareil(info) !== "tv") await expect(page.locator(".actions").getByRole("button", { name: "Télécharger" })).toBeVisible();
  for (const b of await ronds.evaluateAll((els) => els.map((e) => ({ w: (e as HTMLElement).offsetWidth, h: (e as HTMLElement).offsetHeight, rayon: getComputedStyle(e).borderRadius, texte: (e as HTMLElement).innerText.trim(), bulle: (e as HTMLElement).title }))))
    expect(b).toEqual({ w: 44, h: 44, rayon: "50%", texte: "", bulle: expect.stringMatching(/./) });
});

test("ordinateur : la colonne Album son en-tête", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "safari", "ordinateur");
  // Playlist : l'en-tête « Album » est au-dessus de sa colonne, dans l'écriture des autres en-têtes.
  await ouvrir(page, info, "musique");
  await playlist(page);
  const entete = page.locator(".tracks .row.header .album");
  await expect(entete).toHaveText("Album");
  const colonne = (await page.locator(".tracks .row:not(.header) .album").first().boundingBox())!;
  expect(Math.abs((await entete.boundingBox())!.x - colonne.x)).toBeLessThan(1);
  const ecriture = (sel: string) => page.locator(sel).first().evaluate((e) => { const c = getComputedStyle(e); return `${c.color} ${c.fontSize}`; });
  expect(await ecriture(".tracks .row.header .album")).toBe(await ecriture(".tracks .row.header .track > span:nth-child(2)"));
});
