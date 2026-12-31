// Fiches : fond jusqu'au bord gauche (menu plié, déplié), navigation série → saison → épisode, sélection visible.
import { expect, test } from "@playwright/test";
import { appareil, ecart, ouvrir, pixel, retour, selectionVisible, touche } from "./outils";

const FOND = { r: 0x14, g: 0x15, b: 0x18 };

test("le fond d'une fiche va jusqu'au bord gauche de l'écran", { tag: "@images" }, async ({ page }, info) => {
  test.skip(appareil(info) === "telephone", "pas de menu à gauche sur téléphone");
  await ouvrir(page, info, "fiche");
  await expect(page.locator(".content > .backdrop img")).toBeVisible();
  await page.waitForTimeout(1400); // fin du fondu d'arrivée de l'image
  await expect(page).toHaveScreenshot("fiche.png");
  // Tout à gauche, sous le menu : l'image, pas le fond uni de l'application.
  const bord = await pixel(page, 3, 120);
  expect(ecart(bord, FOND), "le fond de la fiche s'arrête avant le bord gauche").toBeGreaterThan(12);
});

test("TV : le fond reste au bord quand le menu se déplie puis se replie", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "menu qui se déplie : téléviseur");
  await ouvrir(page, info, "fiche");
  await page.waitForTimeout(1400);
  const avant = await pixel(page, 3, 120);
  await touche(page, "ArrowLeft", 3); // jusqu'au menu, qui se déplie
  await expect(page.locator(".shell")).not.toHaveClass(/collapsed/);
  await page.waitForTimeout(400);
  expect(ecart(await pixel(page, 3, 120), FOND), "fond noir sous le menu déplié").toBeGreaterThan(12);
  await touche(page, "ArrowRight"); // retour dans la page : le menu se replie
  // Pendant le repli (0,25 s) : jamais le fond uni.
  for (let i = 0; i < 4; i++) {
    expect(ecart(await pixel(page, 3, 120), FOND), "fond noir pendant le repli du menu").toBeGreaterThan(12);
    await page.waitForTimeout(70);
  }
  await page.waitForTimeout(300);
  expect(ecart(await pixel(page, 3, 120), avant)).toBeLessThan(30);
});

test("série → saison : les épisodes de haut en bas, l'épisode à reprendre en avant, retour à la série", async ({ page }, info) => {
  await ouvrir(page, info, "serie");
  await page.getByText("Saison 2", { exact: true }).first().click();
  // Tous les épisodes, chacun avec son titre et son résumé ; celui à reprendre mis en avant, et repris
  // par le bouton principal.
  await expect(page.locator(".episode").first()).toBeVisible();
  await expect(page.locator(".episode.target")).toHaveCount(1);
  await expect(page.locator(".episode.target .ep-title")).toContainText("Aurore");
  await expect(page.locator(".actions .btn.primary")).toContainText(/S2 · E4/);
  if (appareil(info) === "tv") {
    // Télécommande : les saisons en onglets, puis la série.
    const tabs = page.getByRole("tablist");
    await expect(tabs.getByRole("tab", { name: "Saison 2" })).toHaveAttribute("aria-selected", "true");
    await tabs.getByRole("tab", { name: "Saison 1" }).click();
    await expect(tabs.getByRole("tab", { name: "Saison 1" })).toHaveAttribute("aria-selected", "true");
    await tabs.getByRole("tab", { name: "Série" }).click();
  } else {
    // Souris et doigt : pas d'onglets, le logo de la série y ramène.
    await expect(page.getByRole("tablist")).toHaveCount(0);
    await page.locator(".show-logo").click();
  }
  await expect(page.getByText("Saison 1", { exact: true }).first()).toBeVisible();
});

test("TV : une saison s'ouvre sur l'épisode à reprendre, les onglets sont au-dessus", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande : téléviseur");
  await ouvrir(page, info, "serie");
  await page.getByRole("button", { name: /Saison 2/ }).first().focus();
  await touche(page, "Enter");
  // La sélection arrive sur la vignette de l'épisode à reprendre, pas sur le bouton du haut.
  await expect(page.locator(".episode.target .thumb")).toBeFocused();
  await touche(page, "ArrowDown");
  await expect(page.locator(".episode.target + .episode .thumb")).toBeFocused();
  // En remontant : les boutons de la saison, puis les onglets, sur la saison ouverte.
  for (let i = 0; i < 8 && !(await page.evaluate(() => document.activeElement?.getAttribute("role") === "tab")); i++) {
    await touche(page, "ArrowUp");
  }
  await expect(page.getByRole("tab", { name: "Saison 2" })).toBeFocused();
});

test("TV : en descendant une fiche, la sélection reste entière à l'écran", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande : téléviseur");
  await ouvrir(page, info, "fiche");
  for (let i = 0; i < 6; i++) {
    await touche(page, "ArrowDown");
    await selectionVisible(page);
  }
});

test("TV : un seul cadre de sélection, de la couleur du thème", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande : téléviseur");
  await ouvrir(page, info, "vide");
  await touche(page, "ArrowDown");
  const { cadre, accent } = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    const probe = document.createElement("span");
    probe.style.color = "var(--accent)";
    document.body.append(probe);
    const accent = getComputedStyle(probe).color;
    probe.remove();
    return { cadre: getComputedStyle(el).outlineColor, accent };
  });
  expect(cadre, "cadre de sélection blanc au lieu de la couleur du thème").toBe(accent);
});

test("TV : après la lecture d'un épisode lancé depuis sa vignette, la sélection revient sur cette vignette", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande : téléviseur");
  await ouvrir(page, info, "serie");
  await page.getByRole("button", { name: /Saison 2/ }).first().focus();
  await touche(page, "Enter");
  await expect(page.locator(".episode.target .thumb")).toBeFocused();
  // L'épisode suivant, lancé depuis sa vignette.
  await touche(page, "ArrowDown");
  const vignette = page.locator(".episode.target + .episode .thumb");
  await expect(vignette).toBeFocused();
  const lance = await vignette.getAttribute("data-key");
  await touche(page, "Enter");
  await expect(page.locator(".overlay")).toBeVisible();
  // Fin de la lecture (Retour efface les commandes, le suivant quitte) : retour sur la fiche, sur la même vignette, à l'écran.
  await retour(page);
  await retour(page);
  await expect(page.locator(".overlay")).toHaveCount(0);
  await expect(page.locator(`[data-key="${lance}"]`)).toBeFocused();
  await selectionVisible(page);
  // Et les flèches repartent de là, sans remonter au bouton « Lire ».
  await touche(page, "ArrowDown");
  await expect(page.locator(`.episode:has([data-key="${lance}"]) + .episode .thumb`)).toBeFocused();
});

test("TV : OK maintenu sur la vignette d'un épisode ouvre son menu (vu / non vu)", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande : téléviseur");
  await ouvrir(page, info, "serie");
  await page.getByRole("button", { name: /Saison 2/ }).first().focus();
  await touche(page, "Enter");
  const vignette = page.locator(".episode.target .thumb");
  await expect(vignette).toBeFocused();
  const episode = page.locator(".episode.target");
  await expect(episode.locator(".badge.ok")).toHaveCount(0);
  // OK maintenu : le menu de l'épisode, sans lancer la lecture.
  await page.keyboard.down("Enter");
  await page.waitForTimeout(800);
  await page.keyboard.up("Enter");
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect(page.locator(".overlay")).toHaveCount(0);
  await menu.getByRole("menuitem", { name: "Marquer comme vu" }).click();
  await expect(menu).toHaveCount(0);
  await expect(episode.locator(".badge.ok")).toBeVisible();
  // Un appui bref, lui, lance toujours l'épisode.
  await vignette.focus();
  await touche(page, "Enter");
  await expect(page.locator(".overlay")).toBeVisible();
});

test("téléphone : un épisode a son résumé sous la vignette, sur toute la largeur, et son titre sans numéro à côté", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "liste d'épisodes à la télécommande");
  await ouvrir(page, info, "serie");
  await page.getByText("Saison 2", { exact: true }).first().click();
  const episode = page.locator(".episode.target");
  await expect(episode.locator(".ep-title")).toContainText("Aurore");
  const boite = async (sel: string) => (await episode.locator(sel).first().boundingBox())!;
  const [ligne, vignette, titre, infos, resume] = [(await episode.boundingBox())!, await boite(".thumb"), await boite(".ep-title"), await boite(".ep-meta"), await boite(".ep-summary")];
  if (appareil(info) !== "telephone") {
    // Ailleurs : tout à droite de la vignette, le numéro devant le titre.
    await expect(episode.locator(".ep-num")).toBeVisible();
    expect(resume.x).toBeGreaterThan(vignette.x + vignette.width);
    expect(resume.x).toBe(titre.x);
    return;
  }
  // Le résumé : sous la vignette, du bord gauche de la vignette au bord droit de la ligne.
  expect(resume.y).toBeGreaterThanOrEqual(vignette.y + vignette.height + 6);
  expect(resume.y).toBeLessThan(vignette.y + vignette.height + 16);
  expect(resume.x).toBe(vignette.x);
  expect(Math.abs(resume.x + resume.width - (ligne.x + ligne.width - (vignette.x - ligne.x)))).toBeLessThan(1);
  // Le titre puis les informations à droite de la vignette, ensemble à mi-hauteur.
  expect(titre.x).toBeGreaterThan(vignette.x + vignette.width);
  expect(infos.x).toBe(titre.x);
  expect(infos.y).toBeGreaterThanOrEqual(titre.y + titre.height);
  expect(infos.y - (titre.y + titre.height)).toBeLessThan(8);
  expect(Math.abs((titre.y + infos.y + infos.height) / 2 - (vignette.y + vignette.height / 2))).toBeLessThan(3);
  // Le numéro est sur la vignette (« E4 »), pas devant le titre.
  await expect(episode.locator(".ep-num")).toBeHidden();
  await expect(episode.locator(".ep-badge")).toHaveText("E4");

  // Un titre long : deux lignes qui partent du même bord, sans rien pousser sous la vignette ; plus long encore, il est coupé.
  const ecrire = (texte: string) =>
    episode.locator(".ep-title").evaluate((e, x) => {
      for (const n of e.childNodes) if (n.nodeType === 3 && n.textContent!.trim()) n.textContent = ` ${x} `;
    }, texte);
  await ecrire("Elle tient bon comme un vieux chêne, capitaine");
  const long = await boite(".ep-title");
  expect(long.x).toBe(titre.x);
  expect(long.height).toBeCloseTo(titre.height * 2, 0);
  expect(long.y).toBeGreaterThanOrEqual(vignette.y);
  expect((await boite(".ep-summary")).y).toBeGreaterThanOrEqual(vignette.y + vignette.height + 6);
  await ecrire("Un titre interminable, ".repeat(8));
  expect((await boite(".ep-title")).height).toBe(long.height);
  expect(await episode.locator(".ep-title").evaluate((e) => getComputedStyle(e).overflowY)).toBe("hidden");

  // Un épisode vu : « Vu » à la suite du titre, sur sa ligne.
  const vu = page.locator(".episode").first();
  const [t, b] = [(await vu.locator(".ep-title").boundingBox())!, (await vu.locator(".ep-title .badge").boundingBox())!];
  expect(t.height).toBe(titre.height);
  expect(b.y).toBeGreaterThanOrEqual(t.y);
  expect(b.y + b.height).toBeLessThanOrEqual(t.y + t.height);
  const fin = await vu.locator(".ep-title").evaluate((e) => {
    const r = document.createRange();
    r.selectNodeContents([...e.childNodes].find((n) => n.nodeType === 3 && n.textContent!.trim())!);
    return r.getBoundingClientRect().right;
  });
  expect(b.x - fin).toBeGreaterThanOrEqual(6);
  // Le résumé : trois lignes au plus.
  const uneLigne = parseFloat(await vu.locator(".ep-summary").evaluate((e) => getComputedStyle(e).lineHeight));
  await vu.locator(".ep-summary").evaluate((e) => (e.textContent = "Une phrase assez longue pour remplir la largeur d'un téléphone. ".repeat(10)));
  expect((await vu.locator(".ep-summary").boundingBox())!.height).toBeCloseTo(uneLigne * 3, 0);
});

// Mesuré sur un téléviseur : demandé en priorité et à la taille de l'écran, le fond arrive presque deux fois plus
// vite après la fiche, pour la même image à l'écran.
test("le fond d'une fiche est demandé en priorité, à la taille que l'écran peut montrer", async ({ page }, info) => {
  await ouvrir(page, info, "fiche");
  const fond = page.locator(".content > .backdrop img");
  await expect(fond).toHaveAttribute("fetchpriority", "high");
  const choix = await page.evaluate(async () => {
    const { heroBackdrop } = await import("/src/lib/heroArt.ts");
    const item = { backdropHd: "grand", backdrop1080: "ecran" };
    return {
      // Téléviseur : 1280 × 720 points, soit 1920 × 1080 à l'écran.
      tele: heroBackdrop(item, 1280, 720, 1.5),
      fenetre1080: heroBackdrop(item, 1920, 1080, 1),
      // Plus de 1920 points de large à l'écran : la grande taille.
      fenetre1440: heroBackdrop(item, 2560, 1440, 1),
      ordinateurRetina: heroBackdrop(item, 1440, 900, 2),
      // Téléphone tenu droit : l'image, rognée sur les côtés, est plus large que l'écran.
      telephone: heroBackdrop(item, 412, 915, 2.625),
      fenetreHaute: heroBackdrop(item, 1000, 2000, 1),
      // Un serveur qui ne donne que la grande taille.
      sansEcran: heroBackdrop({ backdropHd: "grand", backdrop1080: null }, 1280, 720, 1.5),
      rien: heroBackdrop({ backdropHd: null, backdrop1080: null }, 1280, 720, 1.5),
      ici: heroBackdrop(item),
    };
  });
  expect(choix).toMatchObject({ tele: "ecran", fenetre1080: "ecran", fenetre1440: "grand", ordinateurRetina: "grand", telephone: "grand", fenetreHaute: "grand", sansEcran: "grand", rien: null });
  // La fiche affichée suit ce choix (dans la démonstration, la taille « écran » porte le fragment #1080).
  const src = (await fond.getAttribute("src")) ?? "";
  expect(src.endsWith("#1080")).toBe(choix.ici === "ecran");
  await expect.poll(() => fond.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  // Téléviseur 1080p (valeurs relevées sur un vrai) : la page de 1280 points est mise à l'échelle d'un écran de
  // 960 points à la densité 2, soit 1,5 point d'écran par point de page ; ailleurs, la densité de l'écran.
  const densite = await page.evaluate(async () => {
    const { heroBackdrop, screenDensity } = await import("/src/lib/heroArt.ts");
    Object.defineProperty(window, "devicePixelRatio", { value: 2, configurable: true });
    Object.defineProperty(window.screen, "width", { value: window.innerWidth * 0.75, configurable: true });
    return { tele: screenDensity(true), ailleurs: screenDensity(false), fiche: heroBackdrop({ backdropHd: "grand", backdrop1080: "ecran" }, 1280, 720) };
  });
  expect(densite.tele).toBeCloseTo(1.5, 5);
  expect(densite.ailleurs).toBe(2);
  // Sans indication, la fiche compte avec cette densité-là : sur le téléviseur, 1920 points, et non 2560.
  expect(densite.fiche).toBe(appareil(info) === "tv" ? "ecran" : "grand");
});

test("fiche : seul le début de la distribution et des titres similaires est construit, la suite quand on entre dans la rangée", async ({ page }, info) => {
  // `&longue` : trente acteurs et trente titres similaires.
  await ouvrir(page, info, "fiche&longue");
  const tv = appareil(info) === "tv";
  const debut = tv ? 8 : 12;
  const acteurs = page.locator(".cast .person");
  const similaires = page.locator(".entered .scroller .card");
  await expect(acteurs).toHaveCount(debut);
  await expect(similaires).toHaveCount(debut);
  // Sans y entrer, rien de plus n'est construit.
  await page.waitForTimeout(400);
  expect([await acteurs.count(), await similaires.count()]).toEqual([debut, debut]);

  // Entrer dans une rangée : sélection à la télécommande, souris à l'ordinateur, défilement au doigt.
  const entrer = async (rangee: string, element: string) => {
    if (tv) await page.locator(`${rangee} ${element}`).first().focus();
    else if (appareil(info) === "telephone") await page.locator(rangee).evaluate((el) => el.scrollBy({ left: 120 }));
    else await page.locator(`${rangee} ${element}`).first().hover();
  };
  await entrer(".cast", ".person");
  await expect(acteurs).toHaveCount(30);
  // L'autre rangée n'a pas bougé.
  await expect(similaires).toHaveCount(debut);
  await entrer(".entered .scroller", tv ? ".card .open" : ".card");
  await expect(similaires).toHaveCount(30);

  // Retour sur la fiche déjà vue : tout est là d'emblée, pour que la sélection retrouve sa place.
  // Un titre similaire s'ouvre : sa fiche, neuve, n'a que son début.
  await similaires.nth(20).locator(".open").evaluate((el: HTMLElement) => el.click());
  await expect(acteurs).toHaveCount(debut);
  await expect(similaires).toHaveCount(debut);
  // Dès sa première image : le plus petit nombre d'acteurs et de jaquettes vu à partir du retour est noté.
  await page.evaluate(() => {
    const vu = ((window as unknown as { __rangees: number[] }).__rangees = [Infinity, Infinity]);
    const compter = () => {
      const n = [document.querySelectorAll(".cast .person").length, document.querySelectorAll(".entered .scroller .card").length];
      // La fiche quittée (douze au plus) ne compte pas : seule la fiche retrouvée a ses trente titres.
      if (!document.querySelector('[data-key="similaire-29"]') && n[1] <= 12) return;
      n.forEach((v, i) => (vu[i] = Math.min(vu[i], v)));
    };
    new MutationObserver(compter).observe(document.body, { childList: true, subtree: true });
  });
  await retour(page);
  await expect(similaires).toHaveCount(30);
  await expect(acteurs).toHaveCount(30);
  expect(await page.evaluate(() => (window as unknown as { __rangees: number[] }).__rangees)).toEqual([30, 30]);
});
