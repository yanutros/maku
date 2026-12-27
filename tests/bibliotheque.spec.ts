// Onglet Bibliothèque des films et des séries : filtre (« Tout », non vus, genre…) et tri, comme dans Plex.
import { expect, test } from "@playwright/test";
import { appareil, ouvrir, selectionVisible, touche } from "./outils";

test("bibliothèque : « Continuer à regarder » ouvre la page, en grandes cartes", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "le téléviseur a ses propres rangées");
  await ouvrir(page, info, "films");
  await expect(page.locator("h2").first()).toHaveText("Continuer à regarder");
  await expect(page.locator("section", { hasText: "Continuer à regarder" }).first().locator(".wide").first()).toBeAttached();
});

test("bibliothèque : filtrer les non vus, choisir un genre, trier par année", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "mêmes menus partout ; le téléviseur a son propre test");
  await ouvrir(page, info, "films");
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  // Le nombre de titres n'est plus affiché ; la grille le porte.
  const nombre = page.locator(".grid");
  await expect(nombre).toHaveAttribute("data-total", "24");

  await page.getByRole("button", { name: "Tout" }).click();
  await page.getByRole("menuitemradio", { name: "Non vu" }).click();
  await expect(nombre).toHaveAttribute("data-total", "20");
  await expect(page.getByRole("button", { name: "Non vu" })).toBeVisible();

  await page.getByRole("button", { name: "Non vu" }).click();
  await page.getByRole("menuitem", { name: "Genre" }).click();
  await page.getByRole("menuitemradio", { name: "Drame" }).click();
  await expect(page.getByText("Genre : Drame")).toBeVisible();

  await page.getByRole("button", { name: "Par Titre" }).click();
  await page.getByRole("menuitemradio", { name: "Année" }).click();
  await expect(page.getByRole("button", { name: "Par Année" })).toBeVisible();
  // (La démo répète sa liste : la première moitié suffit.)
  const années = await page.locator(".grid .sub").allTextContents();
  const nombres = années.slice(0, années.length / 2).map(Number);
  expect(nombres).toEqual([...nombres].sort((a, b) => b - a));

  // Le choix est gardé pour la visite suivante (le rechargement des tests efface le stockage : on le lit).
  const gardé = await page.evaluate(() => JSON.parse(localStorage.getItem("maku.libraryView") ?? "{}")["plex:demo/1"]);
  expect(gardé).toMatchObject({ flag: "unwatched", sort: "year", desc: true, value: { field: "genre", id: "Drame" } });
});

test("bibliothèque TV : haut depuis la grille mène au filtre, le menu se parcourt à la télécommande", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "navigation à la télécommande");
  await ouvrir(page, info, "films");
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  await page.locator("[data-index='0']").focus();
  await touche(page, "ArrowUp");
  await expect(page.locator(":focus")).toHaveText(/Par Titre/);
  await touche(page, "ArrowLeft");
  await expect(page.locator(":focus")).toHaveText(/Tout/);
  // Haut depuis la barre : retour à l'onglet actif (il était devenu inatteignable).
  await touche(page, "ArrowUp");
  await expect(page.locator(":focus")).toHaveText("Bibliothèque");
  // Bas : droit aux jaquettes ; haut ramène au filtre et au tri.
  await touche(page, "ArrowDown");
  await expect(page.locator(":focus")).toHaveAttribute("data-index", "0");
  await touche(page, "ArrowUp");
  await expect(page.locator(":focus")).toHaveText(/Tout|Par Titre/);
  if (!/Tout/.test((await page.locator(":focus").textContent()) ?? "")) await touche(page, "ArrowLeft");
  await expect(page.locator(":focus")).toHaveText(/Tout/);
  await touche(page, "Enter");
  await touche(page, "ArrowDown");
  await expect(page.locator(":focus")).toHaveText("Non vu");
  await touche(page, "Enter");
  await expect(page.getByRole("button", { name: "Non vu" })).toBeFocused();
  await expect(page.getByText("20 titres")).toBeVisible();
});

test("bibliothèque : nouvelle collection intelligente (administrateur, ordinateur), avec un aperçu dans la grille", async ({ page }, info) => {
  await ouvrir(page, info, "films&admin");
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  const bouton = page.getByRole("button", { name: "Collection", exact: true });
  if (appareil(info) === "tv" || appareil(info) === "telephone") {
    // Réservé à l'ordinateur.
    await expect(page.locator(".bar .pick").first()).toBeVisible();
    await expect(bouton).toHaveCount(0);
    return;
  }
  await bouton.click();
  await page.getByRole("menuitem", { name: "Nouvelle collection intelligente" }).click();
  await expect(page.getByRole("button", { name: "Créer la collection" })).toBeDisabled();
  await page.getByRole("textbox", { name: "Valeur" }).fill("or");
  await page.getByRole("button", { name: "Aperçu" }).click();
  await expect(page.locator(".grid")).toHaveAttribute("data-total", "6");
  await expect(page.locator(".bar .pick").first()).toHaveText(/Aperçu de la collection/);
  await page.getByRole("textbox", { name: "Nom de la collection" }).fill("Orbites");
  await expect(page.getByRole("button", { name: "Créer la collection" })).toBeEnabled();
  // Fermer le panneau retire l'aperçu.
  await page.getByRole("button", { name: "Fermer" }).click();
  await expect(page.locator(".grid")).toHaveAttribute("data-total", "24");
});

test("bibliothèque : ranger les titres affichés dans une collection ordinaire (administrateur, ordinateur)", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "réservé à l'ordinateur (vérifié dans le test précédent)");
  await ouvrir(page, info, "films&admin");
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  await page.getByRole("button", { name: "Tout" }).click();
  await page.getByRole("menuitemradio", { name: "Non vu" }).click();
  await expect(page.locator(".grid")).toHaveAttribute("data-total", "20");
  await page.getByRole("button", { name: "Collection", exact: true }).click();
  await page.getByRole("menuitem", { name: /Ajouter à une collection/ }).click();
  const fenêtre = page.getByRole("dialog");
  await expect(fenêtre.getByRole("heading")).toHaveText("Ajouter 20 titres à la collection");
  // Les collections intelligentes se remplissent seules : seules les ordinaires sont proposées.
  await expect(fenêtre.getByText("Soirées d'été")).toBeVisible();
  await expect(fenêtre.getByText("Science-fiction")).toHaveCount(0);
  await fenêtre.getByText("Soirées d'été").click();
  await expect(page.getByText("20 titres ajoutés à « Soirées d'été »")).toBeVisible();
});

test("bibliothèque TV : appuis rapides vers le bas, la grille glisse en continu jusqu'à la case visée", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "navigation à la télécommande");
  await ouvrir(page, info, "films");
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  await page.locator("[data-index='0']").focus();
  // Relevé du défilement à chaque image pendant une rafale d'appuis (un toutes les 50 ms, comme une flèche maintenue).
  await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".content")!;
    const w = window as unknown as { __pos: number[] };
    w.__pos = [];
    const t0 = performance.now();
    const loop = () => {
      w.__pos.push(el.scrollTop);
      if (performance.now() - t0 < 1500) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(50);
  }
  await page.waitForTimeout(1500);
  const pos = await page.evaluate(() => (window as unknown as { __pos: number[] }).__pos);
  // Jamais de recul (une animation relancée repartait de sa position de départ).
  for (let i = 1; i < pos.length; i++) expect(pos[i]).toBeGreaterThanOrEqual(pos[i - 1] - 1);
  expect(pos[pos.length - 1]).toBeGreaterThan(0);
  const box = await page.locator(":focus").boundingBox();
  const vh = page.viewportSize()!.height;
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(vh);
});

test("collection : ordre personnalisé en glissant les jaquettes, conversion d'une intelligente (administrateur, ordinateur)", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "réservé à l'ordinateur");
  await ouvrir(page, info, "films&admin");
  await page.getByRole("tab", { name: "Collections" }).click();
  await page.locator(".card", { hasText: "Soirées d'été" }).locator(".open").click();
  // Les réglages sont derrière la roue dentée.
  await expect(page.locator(".order")).toHaveCount(0);
  await page.getByRole("button", { name: "Réglages de la collection" }).click();
  await expect(page.locator(".order")).toBeVisible();
  await page.locator(".settings-backdrop").click({ position: { x: 5, y: 5 } });
  const titres = page.locator(".grid .title");
  const avant = await titres.allTextContents();
  await page.locator(".sortable .slot").nth(0).dragTo(page.locator(".sortable .slot").nth(2));
  await expect(titres.nth(2)).toHaveText(avant[0]);

  // Une collection intelligente : pas d'ordre à la main, mais la conversion (confirmée par un second clic).
  await page.goBack();
  await page.locator(".card", { hasText: "Science-fiction" }).locator(".open").click();
  await page.getByRole("button", { name: "Réglages de la collection" }).click();
  await expect(page.locator(".order")).toHaveCount(0);
  await page.getByRole("button", { name: "Convertir en collection ordinaire" }).click();
  await expect(page.getByRole("button", { name: "Cliquer à nouveau pour confirmer" })).toBeVisible();
  await page.getByRole("button", { name: "Cliquer à nouveau pour confirmer" }).click();
  await expect(page.getByText("Collection convertie")).toBeVisible();
  // Retour ne ramène pas à l'ancienne collection (supprimée) : on revient à la liste des collections.
  await page.goBack();
  await expect(page.getByRole("tab", { name: "Collections" })).toHaveAttribute("aria-selected", "true");
});

// Plex donne le décompte par lettre ; avec Jellyfin et Emby, Maku le tire de la liste (démo : `&plugin`, `&emby`).
const SERVEURS = [
  ["Plex", "films"],
  ["Jellyfin", "films&plugin"],
  ["Emby", "films&emby"],
] as const;

for (const [serveur, vue] of SERVEURS) {
  test(`bibliothèque (${serveur}) : bandeau des lettres par ordre de titre (ordinateur), absent sur téléphone`, async ({ page }, info) => {
    test.skip(appareil(info) === "tv", "le téléviseur a son propre test, à la télécommande");
    await ouvrir(page, info, vue);
    await page.getByRole("tab", { name: "Bibliothèque" }).first().click();
    const lettres = page.locator(".letters button");
    if (appareil(info) === "telephone") {
      await expect(page.locator(".grid, [data-key]").first()).toBeVisible();
      await page.waitForTimeout(500);
      await expect(lettres).toHaveCount(0);
      return;
    }
    await expect(lettres).toHaveCount(27);
    // Les lettres allumées sont celles des titres de la bibliothèque, et seulement elles.
    const titres = await page.locator(".grid .title").allTextContents();
    const lettre = (t: string) => {
      const c = t.normalize("NFD").replace(/[̀-ͯ]/g, "").charAt(0).toUpperCase();
      return c >= "A" && c <= "Z" ? c : "#";
    };
    const attendues = [...new Set(titres.map(lettre))].sort((x, y) => (x === "#" ? -1 : y === "#" ? 1 : x.localeCompare(y)));
    await expect(page.locator(".letters button:not(:disabled)")).toHaveText(attendues);
    // Une lettre amène son premier titre en haut de la page (une lettre du milieu : la démo est courte, la page ne
    // défile pas assez pour remonter les dernières).
    const milieu = attendues[Math.floor(attendues.length / 2)];
    await expect(page.locator(".content")).toHaveJSProperty("scrollTop", 0);
    await page.locator(".letters").getByRole("button", { name: milieu, exact: true }).click();
    const premier = page.locator(".grid .card").filter({ has: page.locator(".title", { hasText: new RegExp(`^${milieu}`, "i") }) }).first();
    await expect.poll(async () => (await premier.boundingBox())?.y ?? -1, { timeout: 3000 }).toBeLessThan(200);
    await expect.poll(async () => (await premier.boundingBox())?.y ?? -1).toBeGreaterThan(0);
    // Les lettres suivent le filtre : sans les titres vus, plus de « C » (« Cendres d'Été » est vu).
    await page.getByRole("button", { name: "Tout" }).click();
    await page.getByRole("menuitemradio", { name: "Non vu" }).click();
    await expect(page.locator(".letters button:not(:disabled)")).toHaveText(attendues.filter((l) => l !== "C"));
    // Par année, pas de bandeau : les lettres ne suivent plus l'ordre de la liste.
    await page.getByRole("button", { name: "Par Titre" }).click();
    await page.getByRole("menuitemradio", { name: "Année" }).click();
    await expect(lettres).toHaveCount(0);
  });

  test(`bibliothèque TV (${serveur}) : bandeau des lettres à la télécommande, à droite de la grille`, async ({ page }, info) => {
    test.skip(appareil(info) !== "tv", "navigation à la télécommande");
    // La page telle qu'un téléviseur Full HD la montre (1280 × 720) : le bandeau y prend presque toute la hauteur.
    await page.setViewportSize({ width: 1280, height: 720 });
    await ouvrir(page, info, vue);
    await page.getByRole("tab", { name: "Bibliothèque" }).click();
    const focus = page.locator(":focus");
    await expect(page.locator(".letters button:not(:disabled)")).toHaveText(["C", "H", "L", "M", "N", "O", "S"]);
    // Le bandeau ne couvre pas la dernière colonne de la grille.
    const bandeau = (await page.locator(".letters").boundingBox())!;
    const dernière = (await page.locator("[data-index='5'] .img").boundingBox())!;
    expect(dernière.x + dernière.width).toBeLessThan(bandeau.x);

    // Démo, par titre, six colonnes : C C H H L L / L L L L L L / L L L L M M / N N O O S S.
    await page.locator("[data-index='0']").focus();
    await touche(page, "ArrowRight", 5);
    await expect(focus).toHaveAttribute("data-index", "5");
    // Droite depuis la dernière colonne : la lettre de la jaquette quittée.
    await touche(page, "ArrowRight");
    await expect(focus).toHaveText("L");
    // Haut et bas passent d'une lettre allumée à l'autre, sans sortir du bandeau (ni à droite), et sans que la
    // navigation de la page s'en mêle (elle ferait défiler la grille vers une jaquette).
    const défilement = () => page.locator(".content").evaluate((el) => el.scrollTop);
    const avant = await défilement();
    await touche(page, "ArrowDown");
    await expect(focus).toHaveText("M");
    await touche(page, "ArrowUp", 3);
    await expect(focus).toHaveText("C");
    await touche(page, "ArrowUp");
    await expect(focus).toHaveText("C");
    await touche(page, "ArrowRight");
    await expect(focus).toHaveText("C");
    expect(await défilement()).toBe(avant);
    // Gauche revient à la jaquette quittée.
    await touche(page, "ArrowLeft");
    await expect(focus).toHaveAttribute("data-index", "5");
    // OK sur une lettre : la sélection va sur son premier titre, d'où l'on parcourt la grille.
    await touche(page, "ArrowRight");
    await touche(page, "ArrowDown", 2);
    await expect(focus).toHaveText("N");
    await touche(page, "Enter");
    await expect(focus).toHaveAttribute("data-index", "18");
    await expect(focus).toHaveAttribute("aria-label", "Néon Tokyo");
    await selectionVisible(page);
    await touche(page, "ArrowRight");
    await expect(focus).toHaveAttribute("data-index", "19");
    await touche(page, "ArrowRight", 4);
    await expect(focus).toHaveAttribute("data-index", "23");
    await touche(page, "ArrowRight");
    await expect(focus).toHaveText("S");

    // Les flèches de la page ne l'atteignent jamais : haut depuis la première rangée mène au filtre, pas aux
    // premières lettres, pourtant plus proches.
    await touche(page, "ArrowLeft");
    await touche(page, "ArrowUp", 3);
    await expect(focus).toHaveAttribute("data-index", "5");
    await touche(page, "ArrowUp");
    await expect(page.locator(".letters :focus")).toHaveCount(0);
    await expect(page.locator("[data-grid-bar] :focus")).toHaveCount(1);

    // Ligne incomplète (non vus : 20 titres, sans « C ») : droite depuis la dernière jaquette mène aussi au bandeau.
    await page.getByRole("button", { name: "Tout" }).click();
    await page.getByRole("menuitemradio", { name: "Non vu" }).click();
    await expect(page.locator(".letters button:not(:disabled)")).toHaveText(["H", "L", "M", "N", "O", "S"]);
    await page.locator("[data-index='19']").focus();
    await touche(page, "ArrowRight");
    await expect(focus).toHaveText("S");

    // Par année, plus de bandeau : droite depuis la dernière colonne passe à la ligne suivante, comme avant.
    await page.getByRole("button", { name: "Par Titre" }).click();
    await page.getByRole("menuitemradio", { name: "Année" }).click();
    await expect(page.locator(".letters")).toHaveCount(0);
    await page.locator("[data-index='5']").focus();
    await touche(page, "ArrowRight");
    await expect(focus).toHaveAttribute("data-index", "6");
  });
}

test("collections : l'onglet n'apparaît que si la bibliothèque en a", async ({ page }, info) => {
  await ouvrir(page, info, "films");
  await expect(page.getByRole("tab", { name: "Collections" }).first()).toBeVisible();
  await ouvrir(page, info, "films&nocollections");
  // Les autres onglets sont là ; Collections ne vient pas, même une fois la liste reçue.
  await expect(page.getByRole("tab", { name: "Catégories" }).first()).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByRole("tab", { name: "Collections" })).toHaveCount(0);
});

test("collections : bandeau des lettres sur ordinateur (lettres sans collection éteintes), absent sur TV et téléphone", async ({ page }, info) => {
  await ouvrir(page, info, "films");
  await page.getByRole("tab", { name: "Collections" }).first().click();
  const lettres = page.locator(".letters button");
  if (appareil(info) === "tv" || appareil(info) === "telephone") {
    await expect(page.locator(".grid, [data-key]").first()).toBeVisible();
    await expect(lettres).toHaveCount(0);
    return;
  }
  await expect(lettres).toHaveCount(27);
  // Démo : « Science-fiction » et « Soirées d'été », toutes deux en S.
  await expect(page.locator(".letters button:not(:disabled)")).toHaveText(["S"]);
});

// Mesuré sur un téléviseur : quand la sélection fait apparaître une transformation sur une jaquette qui n'en avait
// pas, le navigateur refait la mise en page de toute la grille à chaque flèche. Les jaquettes en ont donc une,
// neutre, au repos ; et la case par défaut de la page n'est notée que sur une case.
test("bibliothèque TV : une flèche ne touche que la case quittée et la case visée", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "navigation à la télécommande");
  await ouvrir(page, info, "films");
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  await page.locator("[data-index='0']").focus();
  const sansTransformation = (selecteur: string) =>
    page.evaluate((s) => [...document.querySelectorAll(s)].filter((el) => getComputedStyle(el).transform === "none").length, selecteur);
  expect(await page.locator(".tv-grid .cell").count()).toBeGreaterThan(6);
  expect(await sansTransformation(".tv-grid .cell .img")).toBe(0);
  // La jaquette sélectionnée grossit toujours.
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector(".tv-grid .cell:focus .img")!).transform)).toBe("matrix(1.05, 0, 0, 1.05, 0, 0)");

  const parDefaut = () => page.evaluate(() => [...document.querySelectorAll(".tv-grid [data-nav-default]")].map((el) => (el as HTMLElement).dataset.index));
  expect(await parDefaut()).toEqual(["0"]);
  await touche(page, "ArrowRight");
  expect(await parDefaut()).toEqual(["1"]);
  // Après un tri, la case à cet indice n'est plus la même jaquette : la marque la suit.
  await page.getByRole("button", { name: "Par Titre" }).click();
  await page.getByRole("menuitemradio", { name: "Année" }).click();
  await expect(page.getByRole("button", { name: "Par Année" })).toBeVisible();
  await expect.poll(parDefaut).toEqual(["1"]);
});

test("accueil TV : les jaquettes des rangées ont elles aussi une transformation neutre au repos", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "navigation à la télécommande");
  await ouvrir(page, info, "accueil");
  await expect(page.locator(".tv-rows .card").first()).toBeVisible();
  const cartes = await page.evaluate(() => [...document.querySelectorAll(".tv-rows .card")].map((el) => getComputedStyle(el).transform));
  expect(cartes.length).toBeGreaterThan(6);
  expect(cartes.filter((t) => t === "none")).toEqual([]);
  // La jaquette sélectionnée passe devant ses voisines, qui ont maintenant chacune leur propre plan.
  await page.locator(".tv-rows .card").first().focus();
  expect(await page.evaluate(() => getComputedStyle(document.querySelector(".tv-rows .card:focus")!).zIndex)).toBe("1");
});

// Mesuré sur un téléviseur : dans une seule grille, le dessin d'une flèche grandit avec le nombre de jaquettes
// chargées (30 ms à 840), même sans défilement. Les cases sont donc rangées par blocs de quatre lignes, que le
// navigateur ignore hors de l'écran.
test("bibliothèque TV : les cases sont rangées par blocs de quatre lignes, sans rien changer à la grille", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "grille des téléviseurs");
  // `&longue` : une bibliothèque de films assez longue pour plusieurs blocs.
  await ouvrir(page, info, "films&longue");
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  await page.locator("[data-index='0']").focus();
  const etat = await page.evaluate(() => {
    const blocs = [...document.querySelectorAll<HTMLElement>(".tv-grid .block")];
    const cases = [...document.querySelectorAll<HTMLElement>(".tv-grid .cell")];
    const style = getComputedStyle(blocs[0]);
    return {
      blocs: blocs.map((b) => b.children.length),
      total: cases.length,
      // Les cases se suivent d'un bloc à l'autre, sans trou ni doublon.
      indices: cases.every((c, i) => c.dataset.index === String(i)),
      colonnes: style.gridTemplateColumns.split(" ").length,
      ignore: style.contentVisibility,
      // Hauteur estimée d'après le nombre de lignes, tant que le bloc n'a pas été dessiné.
      lignes: blocs.map((b) => b.style.getPropertyValue("--rows")),
      estimees: blocs.map((b) => getComputedStyle(b).containIntrinsicHeight),
      // Même colonne, à la même abscisse, dans le premier et le deuxième bloc.
      alignes: blocs.length > 1 && Math.abs(blocs[0].children[2].getBoundingClientRect().left - blocs[1].children[2].getBoundingClientRect().left) < 0.5,
    };
  });
  expect(etat.total).toBe(64);
  expect(etat.blocs).toEqual([24, 24, 16]);
  expect(etat.lignes).toEqual(["4", "4", "3"]);
  // 304 px par ligne, moins l'écart après la dernière : sans cette estimation, un bloc hors de l'écran n'aurait
  // aucune hauteur et la page sauterait.
  expect(etat.estimees).toEqual(["auto 1212px", "auto 1212px", "auto 908px"]);
  expect(etat.colonnes).toBe(6);
  expect(etat.ignore).toBe("auto");
  expect(etat.indices).toBe(true);
  expect(etat.alignes).toBe(true);
  // Quatre lignes de six par bloc ; le dernier a ce qui reste, et annonce son nombre de lignes.
  expect(etat.blocs.slice(0, -1).every((n) => n === 24)).toBe(true);
  expect(etat.blocs.reduce((a, b) => a + b, 0)).toBe(etat.total);
  expect(etat.lignes.slice(0, -1).every((l) => l === "4")).toBe(true);
  expect(etat.lignes.at(-1)).toBe(String(Math.ceil(etat.blocs.at(-1)! / 6)));

  // Bas depuis la dernière ligne d'un bloc : la case du dessous, dans le bloc suivant, sans écart entre les lignes.
  await page.locator("[data-index='20']").focus();
  await touche(page, "ArrowDown");
  await expect(page.locator("[data-index='26']")).toBeFocused();
  await selectionVisible(page);
  // Relevées au même instant (la page glisse) : d'une ligne à l'autre, le même pas dans un bloc et entre deux blocs.
  const [dans, entre] = await page.evaluate(() => {
    const haut = (i: number) => document.querySelector(`[data-index='${i}']`)!.getBoundingClientRect().top;
    return [haut(20) - haut(14), haut(26) - haut(20)];
  });
  expect(Math.abs(entre - dans)).toBeLessThan(0.5);
});

test("une catégorie ouvre la bibliothèque avec le filtre de genre de la barre, qui se retire", async ({ page }, info) => {
  const tele = appareil(info) === "tv";
  await ouvrir(page, info, "films");
  await page.evaluate(async () => (await import("/src/lib/player.svelte.ts")).stop());
  // Un autre genre déjà gardé pour cette bibliothèque : la catégorie le remplace au lieu de s'y ajouter.
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  const choisir = async (genre: string) => {
    await page.getByRole("button", { name: "Tout" }).first().click();
    await page.getByRole("menuitem", { name: "Genre" }).click();
    await page.getByRole("menuitemradio", { name: genre }).click();
  };
  await choisir("Aventure");
  const pastille = page.locator(".bar .chip");
  await expect(pastille).toHaveText("Genre : Aventure");

  await page.getByRole("tab", { name: "Catégories" }).click();
  await page.locator("main").getByRole("button", { name: /^Drame/ }).click();
  await expect(page.getByRole("tab", { name: "Bibliothèque" })).toHaveAttribute("aria-selected", "true");
  await expect(pastille).toHaveText("Genre : Drame");
  await expect(page.getByText("Aventure", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Retirer le filtre" })).toHaveCount(1);
  const titres = page.locator(tele ? "[data-index]" : ".grid [data-key]");
  await expect(titres.first()).toBeVisible();
  const drames = await titres.count();
  // Ouvrir une catégorie ne touche pas au choix gardé.
  const garde = () => page.evaluate(() => (Object.values(JSON.parse(localStorage.getItem("maku.libraryView")!))[0] as { value: { id: string } | null }).value?.id ?? null);
  expect(await garde()).toBe("Aventure");

  // D'une fiche, on revient à la même catégorie.
  await titres.first().click();
  await expect(titres).toHaveCount(0);
  await page.goBack();
  await expect(pastille).toHaveText("Genre : Drame");
  await expect(titres).toHaveCount(drames);

  if (tele) {
    // À la télécommande : haut depuis la première jaquette, puis droite jusqu'à la croix.
    await expect(page.locator(":focus")).toHaveAttribute("data-index", "0");
    // La page rend d'abord la sélection à la jaquette quittée.
    await page.waitForTimeout(1500);
    await touche(page, "ArrowUp");
    // Au bout de la barre, droite y reste.
    await touche(page, "ArrowRight", 4);
    await expect(page.locator(":focus")).toHaveAccessibleName("Retirer le filtre");
    await touche(page, "Enter");
    await expect(page.locator(":focus")).toHaveText(/Tout/);
  } else await page.getByRole("button", { name: "Retirer le filtre" }).click();
  await expect(pastille).toHaveCount(0);
  await expect.poll(() => titres.count()).toBeGreaterThan(drames);
  expect(await garde()).toBeNull();

  // Le filtre retiré l'est aussi au retour d'une fiche.
  await titres.first().click();
  await expect(titres).toHaveCount(0);
  await page.goBack();
  await expect(titres.first()).toBeVisible();
  await expect(pastille).toHaveCount(0);
});
