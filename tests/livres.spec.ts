// Kavita (livres, BD, mangas) : connexion dans Services, bibliothèques avec les autres (pas au téléviseur), page
// d'une série, lecteur d'images (sens de lecture, progression, chapitre suivant) et lecteur de livres EPUB.
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { appareil, deplier, navigation, ouvrir } from "./outils";

const sauvegardes = (page: Page) =>
  page.evaluate(() => (window as unknown as { __kavitaSaved: Record<string, unknown>[] }).__kavitaSaved.map((p) => ({ chapterId: p.chapterId, page: p.page })));

async function ouvrirMangas(page: Page) {
  await page.evaluate(async () => {
    const nav = await import("/src/lib/nav.svelte.ts");
    nav.go({ name: "section", key: "kavita:1", title: "Mangas", kind: "book" });
  });
  await expect(page.getByRole("radiogroup", { name: "Trier" })).toBeVisible();
}

test("les bibliothèques Kavita rejoignent les autres, sauf au téléviseur", async ({ page }, info) => {
  await ouvrir(page, info, "accueil&kavita");
  const menu = appareil(info) === "telephone" ? null : page.getByRole("navigation");
  if (appareil(info) === "tv") {
    await expect(page.getByRole("button", { name: "Films" }).first()).toBeAttached();
    await expect(page.getByRole("button", { name: "Mangas", exact: true })).toHaveCount(0);
  } else if (menu) {
    await expect(menu.getByRole("button", { name: "Mangas", exact: true })).toBeVisible();
    await expect(menu.getByRole("button", { name: "Romans", exact: true })).toBeVisible();
  }
  // Pas de rangée Kavita sur l'accueil : elles ont leur propre page.
  await expect(page.getByRole("heading", { name: /Mangas/ })).toHaveCount(0);
  const rangees = await page.evaluate(async () =>
    (await import("/src/lib/homeRows.svelte.ts")).availableRows([
      { key: "1", kind: "movie" },
      { key: "kavita:1", kind: "book" },
    ]),
  );
  expect(rangees).toContain("lib:1");
  expect(rangees).not.toContain("lib:kavita:1");
});

for (const forme of ["telephone", "tablette"] as const) {
  test(`${forme} : une bibliothèque Kavita se range et se masque dans les Réglages, comme les autres`, async ({ page }, info) => {
    test.skip(appareil(info) !== (forme === "tablette" ? "pc" : "telephone"), "une fois par forme");
    await ouvrir(page, info, `reglages-interface&kavita${forme === "tablette" ? "&device=tablet" : ""}`);
    await deplier(page, "Bibliothèques du menu");
    const noms = page.locator(".libs .lib-name");
    // À la suite de celles du serveur vidéo, avec leur icône de livre.
    await expect(noms.filter({ hasText: /^BD$/ })).toBeVisible();
    expect((await noms.allTextContents()).slice(-3)).toEqual(["Mangas", "Romans", "BD"]);
    const mangas = page.locator(".libs .lib").filter({ has: page.getByText("Mangas", { exact: true }) });
    const films = page.locator(".libs .lib").first();
    expect(await mangas.locator("svg").first().innerHTML()).not.toBe(await films.locator("svg").first().innerHTML());

    await page.getByRole("button", { name: "Masquer Mangas" }).click();
    await expect(page.getByRole("button", { name: "Afficher Mangas" })).toBeVisible();
    await page.getByRole("button", { name: "Monter BD" }).click();
    expect((await noms.allTextContents()).slice(-3)).toEqual(["Mangas", "BD", "Romans"]);

    // Le menu (l'onglet Bibliothèques au téléphone) suit : Mangas n'y est plus, BD passe avant Romans.
    if (forme === "telephone") await page.locator("nav.tabs button").nth(1).click();
    const menu = forme === "telephone" ? page.locator(".page .list").first() : page.locator("aside nav");
    await expect(menu.getByText("Romans", { exact: true })).toBeAttached();
    await expect(menu.getByText("Mangas", { exact: true })).toHaveCount(0);
    const textes = (await menu.locator("button").allTextContents()).map((s) => s.trim());
    expect(textes.indexOf("BD")).toBe(textes.indexOf("Romans") - 1);
  });
}

test("ordinateur : une bibliothèque Kavita se masque depuis son bouton ⋮, et se remet dans le menu", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "le bouton ⋮ est celui de l'ordinateur");
  await ouvrir(page, info, "accueil&kavita");
  const menu = page.getByRole("navigation");
  const mangas = menu.getByRole("button", { name: "Mangas", exact: true });
  await mangas.hover();
  await menu.getByRole("button", { name: "Actions pour Mangas" }).click();
  await page.getByRole("menuitem", { name: "Masquer du menu" }).click();
  await expect(mangas).toHaveCount(0);
  await menu.getByRole("button", { name: "Plus (1)" }).click();
  await mangas.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Remettre dans le menu" }).click();
  await expect(menu.getByRole("button", { name: /^Plus/ })).toHaveCount(0);
  await expect(mangas).toBeVisible();
});

test("téléphone : Kavita déconnecté, ses bibliothèques quittent la liste des Réglages", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "la liste du téléphone");
  await ouvrir(page, info, "reglages");
  const aller = (rubrique: string) =>
    page.evaluate(async (p) => (await import("/src/lib/nav.svelte.ts")).go({ name: "settings", page: p } as never), rubrique);
  const mangas = page.locator(".libs .lib-name").filter({ hasText: "Mangas" });
  await aller("services");
  await deplier(page, "Kavita");
  await page.getByLabel("Adresse de Kavita").fill("http://kavita.lan:5000");
  await page.getByLabel("Clé d'API Kavita").fill("une-cle-de-test");
  await page.locator("section.card", { has: page.getByLabel("Adresse de Kavita") }).getByRole("button", { name: "Connexion", exact: true }).click();
  await expect(page.getByText("Kavita connecté", { exact: true })).toBeVisible();
  await aller("interface");
  await expect(mangas).toHaveCount(1);
  await aller("services");
  await deplier(page, "Kavita");
  // Une croix : un premier appui montre son texte, le second déconnecte.
  const quitter = page.locator("section.card", { has: page.getByLabel("Adresse de Kavita") }).getByRole("button", { name: "Se déconnecter" });
  await quitter.click();
  await quitter.click();
  await expect(page.getByText("Kavita déconnecté")).toBeVisible();
  await aller("interface");
  await expect(mangas).toHaveCount(0);
});

test("téléviseur : pas de Kavita non plus dans la liste des bibliothèques des Réglages", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "le téléviseur n'a pas les livres");
  await ouvrir(page, info, "reglages-interface&kavita");
  await deplier(page, "Bibliothèques du menu");
  await expect(page.locator(".libs .lib").first()).toBeAttached();
  await expect(page.locator(".libs .lib-name").filter({ hasText: "Mangas" })).toHaveCount(0);
});

/** Ouvre la série de mangas entamée à sa page de reprise (la 6e). */
async function ouvrirManga(page: Page, info: TestInfo) {
  await ouvrir(page, info, "accueil&kavita");
  await ouvrirMangas(page);
  await page.getByRole("button", { name: "Le Gardien des Marées" }).first().click();
  await page.getByRole("button", { name: "Continuer" }).click();
  const lecteur = page.getByRole("dialog");
  await expect(lecteur.getByRole("img", { name: "Page 6" })).toBeVisible();
  return lecteur;
}

/** Choisit `choix` dans le lecteur : le sens de lecture est dans la barre du haut, le reste (ajustement, pages) dans
    le panneau Affichage, ouvert au besoin. */
async function affichage(lecteur: Locator, choix: string) {
  const choixVisible = lecteur.getByRole("radio", { name: choix, exact: true });
  if (!(await choixVisible.isVisible())) await lecteur.getByRole("button", { name: "Affichage" }).click();
  await choixVisible.click();
}

const compte = (lecteur: Locator) => lecteur.getByText(/^\d+(-\d+)? \/ 20$/);
const transformation = (page: Page) => page.locator(".reader .view").evaluate((el) => getComputedStyle(el).transform);

test("série de manga : reprise à la bonne page, de droite à gauche, progression envoyée", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavita");
  await ouvrirMangas(page);
  // « Continuer la lecture » : la série entamée.
  await expect(page.getByRole("heading", { name: "Continuer la lecture" })).toBeVisible();
  await page.getByRole("button", { name: "Le Gardien des Marées" }).first().click();
  await expect(page.getByRole("heading", { name: "Le Gardien des Marées" })).toBeVisible();
  await expect(page.getByText("Volume 2")).toBeVisible();

  await page.getByRole("button", { name: "Continuer" }).click();
  const lecteur = page.getByRole("dialog");
  // Reprise à la page où on s'était arrêté (5 pages lues : la 6e).
  await expect(lecteur.getByRole("img", { name: "Page 6" })).toBeVisible();
  await lecteur.getByRole("button", { name: "Affichage" }).click();
  await expect(lecteur.getByRole("radio", { name: "Droite → gauche" })).toHaveAttribute("aria-checked", "true");
  // Une page à la fois pour la suite.
  await affichage(lecteur, "Simple");
  await page.keyboard.press("Escape");
  await expect(lecteur.getByRole("group", { name: "Affichage" })).toHaveCount(0);
  // Manga : la flèche de gauche avance.
  await page.keyboard.press("ArrowLeft");
  await expect(lecteur.getByRole("img", { name: "Page 7" })).toBeVisible();
  await expect.poll(() => sauvegardes(page)).toContainEqual({ chapterId: 1213, page: 6 });

  // Gauche à droite : retenu pour la série, la flèche de droite avance.
  // Le sens de lecture est dans la barre du haut : pas de panneau à refermer.
  await affichage(lecteur, "Gauche → droite");
  await page.keyboard.press("ArrowRight");
  await expect(lecteur.getByRole("img", { name: "Page 8" })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("maku.readerDirection") ?? "{}"))).toEqual({ "lib:1": "ltr" });

  // Dernière page, puis la suivante : chapitre fini, le chapitre suivant s'ouvre au début.
  await page.keyboard.press("End");
  await expect(lecteur.getByRole("img", { name: "Page 20" })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(lecteur.getByText("Chapitre 4")).toBeVisible();
  await expect(lecteur.getByRole("img", { name: "Page 1" })).toBeVisible();
  await expect.poll(() => sauvegardes(page)).toContainEqual({ chapterId: 1213, page: 20 });

  // Fermer : la progression du chapitre en cours part tout de suite.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await expect(lecteur).toHaveCount(0);
  // Sans attendre le délai de 800 ms des changements de page.
  await expect.poll(() => sauvegardes(page), { timeout: 400 }).toContainEqual({ chapterId: 1214, page: 1 });
});

test("page entière dans l'écran ; deux pages côte à côte sur un écran large, la double page seule", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  const lecteur = await ouvrirManga(page, info);
  const ecran = page.viewportSize()!;
  // Les pages de la démo sont bien plus hautes que l'écran : elles tiennent quand même entières.
  for (const img of await lecteur.getByRole("img").all()) {
    const r = (await img.boundingBox())!;
    expect(r.y).toBeGreaterThanOrEqual(-1);
    expect(r.y + r.height).toBeLessThanOrEqual(ecran.height + 1);
    expect(r.x + r.width).toBeLessThanOrEqual(ecran.width + 1);
  }
  if (ecran.width <= ecran.height) {
    // Écran en hauteur : une page à la fois.
    await expect(compte(lecteur)).toHaveText("6 / 20");
    await expect(lecteur.getByRole("img")).toHaveCount(1);
    return;
  }
  // Écran large : la 6e et la 7e côte à côte ; en manga, la 6e à droite.
  await expect(compte(lecteur)).toHaveText("6-7 / 20");
  const [six, sept] = [(await lecteur.getByRole("img", { name: "Page 6" }).boundingBox())!, (await lecteur.getByRole("img", { name: "Page 7" }).boundingBox())!];
  expect(sept.x).toBeLessThan(six.x);
  // La 10e est une double page : seule ; les suivantes reprennent par deux.
  await page.keyboard.press("ArrowLeft");
  await expect(compte(lecteur)).toHaveText("8-9 / 20");
  await page.keyboard.press("ArrowLeft");
  await expect(compte(lecteur)).toHaveText("10 / 20");
  await page.keyboard.press("ArrowLeft");
  await expect(compte(lecteur)).toHaveText("11-12 / 20");
  // La progression part à chaque paire (sa première page, comme Kavita).
  await expect.poll(() => sauvegardes(page)).toContainEqual({ chapterId: 1213, page: 10 });
  // « Simple » : une page à la fois, retenu pour la série.
  await affichage(lecteur, "Simple");
  await expect(compte(lecteur)).toHaveText("11 / 20");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("maku.readerLayout") ?? "{}"))).toEqual({ "lib:1": { spread: "single", fit: "screen", brightness: 100 } });
  // Appariement comme Kavita : couverture seule, double page seule, puis par deux.
  expect(await page.evaluate(async () => (await import("/src/lib/books.svelte.ts")).spreads(7, [false, false, false, true]))).toEqual([[0], [1, 2], [3], [4, 5], [6]]);
});

test("zoom : double-clic, Ctrl + molette, glisser ; zoomé, les côtés ne tournent pas la page", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  const lecteur = await ouvrirManga(page, info);
  const ecran = page.viewportSize()!;
  const avant = await compte(lecteur).textContent();
  expect(await transformation(page)).toBe("none");
  // Double-clic : zoom sur l'endroit visé, sans tourner la page.
  await page.mouse.dblclick(ecran.width * 0.4, ecran.height * 0.4);
  await expect.poll(() => transformation(page)).toMatch(/^matrix\(2\.5, 0, 0, 2\.5,/);
  await page.waitForTimeout(400);
  await expect(compte(lecteur)).toHaveText(avant!);
  // Un clic sur un côté : la page ne tourne pas.
  await page.mouse.click(ecran.width * 0.95, ecran.height * 0.5);
  await page.waitForTimeout(400);
  await expect(lecteur.getByRole("img", { name: "Page 6" })).toBeVisible();
  // Glisser déplace la page zoomée.
  const zoome = await transformation(page);
  await page.mouse.move(ecran.width * 0.5, ecran.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(ecran.width * 0.5 + 80, ecran.height * 0.5 + 60, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => transformation(page)).not.toBe(zoome);
  // Échap revient à la page entière, sans fermer le lecteur.
  await page.keyboard.press("Escape");
  await expect.poll(() => transformation(page)).toBe("none");
  await expect(lecteur).toBeVisible();
  // Ctrl + molette zoome aussi ; tourner la page revient à la page entière.
  await page.mouse.move(ecran.width * 0.5, ecran.height * 0.5);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await expect.poll(() => transformation(page)).not.toBe("none");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => transformation(page)).toBe("none");
  // (Le clic sur le côté a masqué les commandes : la page se reconnaît à son image.)
  await expect(lecteur.getByRole("img", { name: "Page 6" })).toHaveCount(0);
});

test("Largeur : une flèche pressée aussitôt après un réglage ou une page tournée n'est ni perdue, ni de trop", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  test.skip(appareil(info) === "telephone", "écran en hauteur : la page en largeur y tient déjà");
  const lecteur = await ouvrirManga(page, info);
  await lecteur.getByRole("button", { name: "Affichage" }).click();
  await expect(lecteur.getByRole("radio", { name: "Largeur", exact: true })).toBeVisible();
  const defile = () => page.locator(".reader .stage").evaluate((el) => el.scrollTop);
  // Dans la même image que le réglage : la page n'a pas encore été remise en haut.
  await lecteur.getByRole("radio", { name: "Largeur", exact: true }).evaluate((radio) => {
    (radio as HTMLElement).click();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
  });
  await expect.poll(defile).toBeGreaterThan(600);
  await expect(compte(lecteur)).toHaveText("6 / 20");
  // Deux fois en bas de la page : la suivante, déjà descendue, et non celle d'après.
  await page.locator(".reader .stage").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    for (let i = 0; i < 2; i++) window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
  });
  await expect(compte(lecteur)).toHaveText("7 / 20");
  await expect.poll(defile).toBeGreaterThan(600);
});

test("Largeur : la page défile, puis passe à la suivante", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  test.skip(appareil(info) === "telephone", "écran en hauteur : la page en largeur y tient déjà");
  const lecteur = await ouvrirManga(page, info);
  await affichage(lecteur, "Largeur");
  await page.keyboard.press("Escape");
  await expect(compte(lecteur)).toHaveText("6 / 20");
  const scene = page.locator(".reader .stage");
  const defile = () => scene.evaluate((el) => el.scrollTop);
  // La page dépasse l'écran : la flèche du bas la fait descendre, sans changer de page.
  await expect.poll(() => scene.evaluate((el) => el.scrollHeight > el.clientHeight * 1.2)).toBe(true);
  await page.keyboard.press("ArrowDown");
  await expect.poll(defile).toBeGreaterThan(50);
  await expect(compte(lecteur)).toHaveText("6 / 20");
  // Arrivé en bas : la page suivante, depuis son haut.
  await scene.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await page.keyboard.press("ArrowDown");
  await expect(compte(lecteur)).toHaveText("7 / 20");
  await expect.poll(defile).toBe(0);
  // En remontant, la page précédente reprend par son bas.
  await page.keyboard.press("ArrowUp");
  await expect(compte(lecteur)).toHaveText("6 / 20");
  await expect.poll(defile).toBeGreaterThan(50);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("maku.readerLayout") ?? "{}"))).toEqual({ "lib:1": { spread: "auto", fit: "width", brightness: 100 } });
});

for (const forme of ["phone", "tablet"] as const) {
  const nom = forme === "phone" ? "téléphone" : "tablette";
  /** Le lecteur au doigt, avec les barres d'état et de navigation de l'appareil. */
  async function auDoigt(page: Page, info: TestInfo) {
    await page.setViewportSize(forme === "phone" ? { width: 412, height: 839 } : { width: 820, height: 1180 });
    await ouvrir(page, info, `accueil&kavita&device=${forme}`);
    await page.evaluate(() => {
      document.documentElement.style.setProperty("--inset-top", "30px");
      document.documentElement.style.setProperty("--inset-bottom", "20px");
    });
    await page.evaluate(async () => {
      const { books } = await import("/src/lib/books.svelte.ts");
      books.reading = { chapterId: 1213, seriesId: 12, format: "images" } as unknown as typeof books.reading;
    });
    const lecteur = page.getByRole("dialog");
    await expect(lecteur.getByRole("img", { name: "Page 6" })).toBeVisible();
    return lecteur;
  }
  const cadre = (page: Page, sel: string) => page.locator(sel).evaluate((el) => { const r = el.getBoundingClientRect(); return { haut: r.top, bas: r.bottom }; });
  const cacher = async (page: Page, lecteur: Locator) => {
    await page.locator(".reader :is(.stage, .strip)").click();
    await expect(lecteur.locator(".rb")).toHaveCount(0);
  };

  for (const ajustement of ["Page entière", "Largeur", "Vertical"])
    test(`${nom} : la BD est entre les barres, jamais derrière (${ajustement})`, async ({ page }, info) => {
      test.skip(appareil(info) !== "pc", "l'appareil est imité, une fois");
      const lecteur = await auDoigt(page, info);
      await affichage(lecteur, ajustement);
      const pages = ajustement === "Vertical" ? ".strip" : ".stage";
      await page.waitForTimeout(300);
      const [haut, bas, zone] = [await cadre(page, ".rb-top"), await cadre(page, ".rb-bottom"), await cadre(page, pages)];
      expect(zone).toEqual({ haut: haut.bas, bas: bas.haut });
      expect(haut.bas).toBeGreaterThan(30 + 40);
      expect(await page.locator(".rb-top").evaluate((el) => getComputedStyle(el).backgroundColor), "rien ne se devine derrière").toBe("rgb(11, 13, 28)");
      if (ajustement === "Page entière") {
        const img = (await lecteur.getByRole("img").first().boundingBox())!;
        expect(img.y).toBeGreaterThanOrEqual(haut.bas - 1);
        expect(img.y + img.height).toBeLessThanOrEqual(bas.haut + 1);
      }
      // Panneau Affichage refermé, puis un appui au milieu : tout l'écran pour la page.
      if (await lecteur.getByRole("group", { name: "Affichage" }).count()) await lecteur.getByRole("button", { name: "Affichage" }).click();
      await cacher(page, lecteur);
      expect(await cadre(page, pages)).toEqual({ haut: 0, bas: page.viewportSize()!.height });
    });

  test(`${nom} : cacher puis montrer les barres ne fait pas bouger la page lue`, async ({ page }, info) => {
    test.skip(appareil(info) !== "pc", "l'appareil est imité, une fois");
    const lecteur = await auDoigt(page, info);
    await affichage(lecteur, "Vertical");
    const bande = page.locator(".strip");
    await expect(lecteur.getByRole("img")).toHaveCount(20);
    await expect.poll(() => bande.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await bande.evaluate((el) => (el.scrollTop += 137));
    await page.waitForTimeout(300);
    const y = () => lecteur.locator('[data-page="6"]').evaluate((el) => Math.round(el.getBoundingClientRect().top));
    const avant = await y();
    await cacher(page, lecteur);
    expect(Math.abs((await y()) - avant)).toBeLessThanOrEqual(1);
    await bande.click();
    await expect(lecteur.locator(".rb")).toHaveCount(2);
    expect(Math.abs((await y()) - avant)).toBeLessThanOrEqual(1);
  });
}

test("ordinateur : les barres restent posées sur la BD, qui garde tout l'écran", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "safari", "ordinateur seulement");
  const lecteur = await ouvrirManga(page, info);
  await expect(lecteur.locator(".rb")).toHaveCount(2);
  expect(await page.locator(".reader .stage").evaluate((el) => el.getBoundingClientRect().height)).toBe(page.viewportSize()!.height);
});

test("défilement vertical : toutes les pages à la suite", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  const lecteur = await ouvrirManga(page, info);
  await affichage(lecteur, "Vertical");
  await expect(lecteur.getByRole("img")).toHaveCount(20);
  await expect(lecteur.getByRole("button", { name: "Chapitre suivant" }).first()).toBeAttached();
});

async function ouvrirLivre(page: Page, info: TestInfo) {
  await ouvrir(page, info, "accueil&kavita");
  await page.evaluate(async () => {
    const nav = await import("/src/lib/nav.svelte.ts");
    nav.go({ name: "book", id: 21 });
  });
  await expect(page.getByRole("heading", { name: "Le Phare de l'Ouest" })).toBeVisible();
  // Pas de bouton « Retour » dans la page : celui de la barre de Maku suffit.
  await expect(page.locator(".page.detail").getByRole("button", { name: "Retour" })).toHaveCount(0);
  await page.getByRole("button", { name: "Lire", exact: true }).click();
  const lecteur = page.getByRole("dialog");
  await expect(lecteur.getByText(/^Section \d sur 4/)).toBeVisible();
  return lecteur;
}

test("livre EPUB en défilement : avancer d'un écran ne saute pas le texte caché par les barres", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  const lecteur = await ouvrirLivre(page, info);
  await lecteur.getByRole("button", { name: "Affichage" }).click();
  await lecteur.getByRole("radio", { name: "Défilement" }).click();
  await lecteur.getByRole("button", { name: "Affichage" }).click();
  // Les barres d'état et de navigation d'un téléphone, qui allongent celles du lecteur.
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--inset-top", "30px");
    document.documentElement.style.setProperty("--inset-bottom", "20px");
  });
  // Un texte bien plus long que l'écran, remonté au début.
  const mesure = () =>
    page.evaluate(() => {
      const v = document.querySelector(".book")!.shadowRoot!.querySelector<HTMLElement>(".viewport")!;
      const [haut, bas] = [document.querySelector(".rb-top")!, document.querySelector(".rb-bottom")!].map((el) => el.getBoundingClientRect());
      return { place: v.scrollTop, visible: bas.top - haut.bottom };
    });
  await page.evaluate(() => {
    const racine = document.querySelector(".book")!.shadowRoot!;
    const p = document.createElement("p");
    p.style.height = "9000px";
    racine.querySelector(".book-content")!.append(p);
    racine.querySelector<HTMLElement>(".viewport")!.scrollTop = 0;
  });
  await page.keyboard.press("PageDown");
  await expect.poll(async () => (await mesure()).place).toBeGreaterThan(100);
  const { place, visible } = await mesure();
  expect(place).toBeLessThan(visible);
});

/** Compteur du bas : section, puis écran dans la section (« Section 2 sur 4 · 1/5 »). */
const compteur = (lecteur: Locator) => lecteur.getByText(/^Section \d sur 4/);

test("livre EPUB : sections, pages tournées, sommaire, note et progression", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrirLivre(page, info);
  const lecteur = page.getByRole("dialog");
  // Kavita reprend à la section 2 : son texte, au premier écran.
  await expect(compteur(lecteur)).toHaveText(/^Section 2 sur 4 · 1\/\d+$/);
  await expect(lecteur.getByText(/^Paragraphe 2\.1\./)).toBeInViewport();

  // Tourner la page : l'écran suivant de la même section, puis retour.
  await page.keyboard.press("ArrowRight");
  await expect(compteur(lecteur)).toHaveText(/^Section 2 sur 4 · 2\/\d+$/);
  await expect(lecteur.getByText(/^Paragraphe 2\.1\./)).not.toBeInViewport();
  await page.keyboard.press("ArrowLeft");
  await expect(compteur(lecteur)).toHaveText(/^Section 2 sur 4 · 1\/\d+$/);
  // Avant le premier écran : la fin de la section précédente.
  await page.keyboard.press("ArrowLeft");
  await expect(compteur(lecteur)).toHaveText(/^Section 1 sur 4/);
  const [ecran, total] = ((await compteur(lecteur).textContent()) ?? "").split("· ")[1].split("/");
  expect(ecran).toBe(total);

  // Sommaire : l'ouverture, nettoyée (ni script ni « onerror » : rien ne s'exécute).
  await lecteur.getByRole("button", { name: "Sommaire" }).click();
  await lecteur.getByRole("navigation", { name: "Sommaire" }).getByRole("button", { name: "Ouverture" }).click();
  await expect(lecteur.getByRole("heading", { name: "Le Phare de l'Ouest" })).toBeInViewport();
  const propre = await page.evaluate(() => {
    const root = document.querySelector(".reader .book")!.shadowRoot!;
    return {
      script: root.querySelectorAll("script").length,
      onerror: root.querySelectorAll("[onerror]").length,
      execute: (window as unknown as { __epubPwned?: number }).__epubPwned ?? null,
      // Les images du livre viennent de Kavita ; une adresse d'ailleurs n'est pas chargée.
      images: [...root.querySelectorAll("img")].map((img) => (img.getAttribute("src") ?? "").split("/").slice(0, 3).join("/")),
      // Clic du milieu sur un lien : il n'ouvre pas une autre fenêtre.
      milieu: !root.querySelector('a[href^="https://exemple.org"]')!.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, cancelable: true, composed: true, button: 1 })),
    };
  });
  expect(propre).toEqual({ script: 0, onerror: 0, execute: null, images: ["data:image/png;base64,AAAA", "https://kavita-demo.invalid", ""], milieu: true });

  // Lien interne du livre : la note, dans la section 3, à l'écran qui la contient.
  await lecteur.getByText("Voir la note").click();
  await expect(compteur(lecteur)).toHaveText(/^Section 3 sur 4/);
  await expect(lecteur.getByText("La note du gardien.")).toBeInViewport();
  await expect.poll(() => sauvegardes(page)).toContainEqual({ chapterId: 2113, page: 2 });

  // Dernière section, courte : le livre est lu (4 sections sur 4), puis le suivant de la série s'ouvre.
  await lecteur.getByRole("button", { name: "Sommaire" }).click();
  await lecteur.getByRole("navigation", { name: "Sommaire" }).getByRole("button", { name: "Épilogue" }).click();
  await expect(compteur(lecteur)).toHaveText(/^Section 4 sur 4/);
  await expect.poll(() => sauvegardes(page)).toContainEqual({ chapterId: 2113, page: 4 });
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("dialog", { name: "Le Phare de l'Ouest — Chapitre 4" })).toBeVisible();
  // En haut : la série, puis le chapitre.
  await expect(lecteur.locator(".rb-heading")).toHaveText(/^Le Phare de l'Ouests*Chapitre 4$/);
});

test("livre EPUB : taille, thème et défilement retenus, reprise au même écran", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  const lecteur = await ouvrirLivre(page, info);
  // Deux écrans plus loin, on ferme : la réouverture revient au même endroit.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(compteur(lecteur)).toHaveText(/· 3\/\d+$/);
  await page.keyboard.press("Escape");
  await expect(lecteur).toHaveCount(0);
  await page.getByRole("button", { name: "Lire", exact: true }).click();
  await expect(compteur(lecteur)).toHaveText(/^Section 2 sur 4 · 3\/\d+$/);

  await lecteur.getByRole("button", { name: "Affichage" }).click();
  const taille = lecteur.getByRole("group", { name: "Affichage" });
  await taille.getByRole("button", { name: "Texte plus grand" }).click();
  await expect(taille.getByText("110 %")).toBeVisible();
  await taille.getByRole("radio", { name: "Sépia" }).click();
  await expect(lecteur).toHaveCSS("background-color", "rgb(244, 236, 216)");
  await taille.getByRole("radio", { name: "Défilement" }).click();
  // Défilement : plus d'écrans, la section se lit d'un seul tenant.
  await expect(compteur(lecteur)).toHaveText("Section 2 sur 4");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("maku.epubReader") ?? "{}"))).toEqual({
    "lib:2": { layout: "scroll", columns: 2, size: 110, theme: "sepia", font: "book", lineHeight: 1.6, margin: 5 },
    last: { layout: "scroll", columns: 2, size: 110, theme: "sepia", font: "book", lineHeight: 1.6, margin: 5 },
  });

  // Retenus pour la lecture suivante.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(lecteur).toHaveCount(0);
  await page.getByRole("button", { name: "Lire", exact: true }).click();
  await expect(compteur(lecteur)).toHaveText("Section 2 sur 4");
  await expect(lecteur).toHaveCSS("background-color", "rgb(244, 236, 216)");
});

test("Réglages › Services : connecter Kavita", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "reglages");
  await page.evaluate(async () => {
    const nav = await import("/src/lib/nav.svelte.ts");
    nav.go({ name: "settings", page: "services" });
  });
  await deplier(page, "Kavita");
  await page.getByLabel("Adresse de Kavita").fill("http://kavita.lan:5000/home");
  const connecter = page.locator("section.card", { has: page.getByLabel("Adresse de Kavita") }).getByRole("button", { name: "Connexion", exact: true });
  await expect(connecter).toBeDisabled();
  await page.getByLabel("Clé d'API Kavita").fill("une-cle-de-test");
  await connecter.click();
  await expect(page.getByText("Kavita connecté", { exact: true })).toBeVisible();
  // L'adresse retenue : la racine de Kavita, sans la page d'accueil.
  await expect(page.getByLabel("Adresse de Kavita")).toHaveValue("http://kavita.lan:5000");
});

// --- Kavita par Maku Server : un compte par utilisateur, l'administrateur choisit qui lit quoi ---

const accords = (page: Page) => page.evaluate(() => (window as unknown as { __kavitaGrants: { id: string; libraries: number[] }[] }).__kavitaGrants.map((g) => ({ id: g.id, libraries: g.libraries })));

test("Maku Server : Dashboard › Utilisateurs, ouvrir puis retirer des bibliothèques à un utilisateur", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavitarelay&admin");
  // Les bibliothèques du compte arrivent sans rien régler.
  if (appareil(info) !== "telephone") await expect(page.getByRole("navigation").getByRole("button", { name: "Mangas", exact: true })).toBeVisible();
  // Avec les comptes du serveur : plus d'entrée « Livres » à part.
  if (appareil(info) === "telephone") {
    await navigation(page);
    await page.locator("nav.tabs button", { hasText: "Biblio" }).click();
    await expect(page.locator("button.library", { hasText: "Livres" })).toHaveCount(0);
    await page.locator("button.library", { hasText: "Dashboard" }).click();
  } else {
    await expect(page.locator("button.item", { hasText: "Livres" })).toHaveCount(0);
    await page.locator("button.item", { hasText: "Dashboard" }).click();
  }
  await page.getByRole("tab", { name: "Utilisateurs" }).click();
  const liste = page.locator(".users .list");
  await expect(liste.getByRole("button", { name: /Hugo.*2 bibliothèques$/ })).toBeVisible();
  // Un ancien utilisateur qui a encore un compte, pour pouvoir le lui retirer.
  await expect(liste.getByRole("button", { name: /Ancien ami.*n'est plus sur le serveur/ })).toBeVisible();
  await liste.getByRole("button", { name: /Hugo/ }).click();
  const hugo = page.getByRole("group", { name: "Bibliothèques Kavita de Hugo" });
  await expect(page.getByText("Pas encore de compte Kavita")).toBeVisible();
  // Un interrupteur par bibliothèque : le premier allumé crée son compte (au téléphone, la liste est cachée derrière la fiche).
  await hugo.getByRole("checkbox", { name: /Romans/ }).check();
  await expect(liste.getByRole("button", { name: /Hugo.*livres : 1/, includeHidden: true })).toBeAttached();
  await expect.poll(() => accords(page)).toContainEqual({ id: "plex:102", libraries: [2] });
  await expect(page.getByText("Compte Kavita : Hugo.102")).toBeVisible();
  await hugo.getByRole("checkbox", { name: /Mangas/ }).check();
  await expect(liste.getByRole("button", { name: /Hugo.*livres : 2/, includeHidden: true })).toBeAttached();
  await expect.poll(() => accords(page)).toContainEqual({ id: "plex:102", libraries: [1, 2] });
  // « Fermer tous les livres » : plus aucune bibliothèque, le compte reste.
  if (appareil(info) === "telephone") await page.getByRole("button", { name: "Retour" }).first().click();
  await liste.getByRole("button", { name: /Ancien ami/ }).click();
  await page.getByRole("button", { name: "Fermer tous les livres" }).click();
  await expect(liste.getByRole("button", { name: /Ancien ami.*Aucun accès/, includeHidden: true })).toBeAttached();
  await expect.poll(() => accords(page)).toContainEqual({ id: "plex:900", libraries: [] });
});

test("Maku Server : Kavita fourni, rien à saisir dans les Réglages ; pas d'onglet Livres sans lui", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "reglages&kavitarelay");
  await page.evaluate(async () => {
    const nav = await import("/src/lib/nav.svelte.ts");
    nav.go({ name: "settings", page: "services" });
  });
  await deplier(page, "Kavita");
  await expect(page.getByText("Fourni par Maku Server")).toBeVisible();
  await expect(page.getByLabel("Clé d'API Kavita")).toHaveCount(0);

  // Kavita saisi à la main : pas d'administration des livres.
  await ouvrir(page, info, "accueil&kavita&admin");
  await navigation(page);
  if (appareil(info) === "telephone") await page.locator("nav.tabs button", { hasText: "Biblio" }).click();
  await expect(page.getByRole("button", { name: "Dashboard" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Livres", exact: true })).toHaveCount(0);
  await page.evaluate(async () => {
    const nav = await import("/src/lib/nav.svelte.ts");
    nav.go({ name: "admin", page: "books" });
  });
  await expect(page.locator(".page .muted").first()).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
});

test("Maku Server : son Kavita remplace celui saisi à la main", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  // Kavita saisi à la main à l'étape d'avant ; le relais du serveur en propose un : c'est lui qui sert.
  await ouvrir(page, info, "accueil&kavitamain&kavitarelay");
  await navigation(page);
  if (appareil(info) === "telephone") await page.locator("nav.tabs button", { hasText: "Biblio" }).click();
  // Sans l'administration du serveur ouvert, pas de Dashboard : les livres gardent leur entrée à eux.
  await expect(page.getByRole("button", { name: "Livres", exact: true })).toBeVisible();
  await page.evaluate(async () => {
    const nav = await import("/src/lib/nav.svelte.ts");
    nav.go({ name: "settings", page: "services" });
  });
  await deplier(page, "Kavita");
  await expect(page.getByText("Fourni par Maku Server")).toBeVisible();
});

test("série : son fond couvre la fenêtre, sans bande sombre contre le menu en haut", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavita");
  await page.evaluate(async () => {
    const nav = await import("/src/lib/nav.svelte.ts");
    nav.go({ name: "book", id: 12 });
  });
  await expect(page.getByRole("heading", { name: "Le Gardien des Marées" })).toBeVisible();
  // Le dégradé du haut ne couvre que la page : sur un fond qui va jusqu'au bord, il s'arrêtait net contre le menu.
  expect(await page.locator("main > header").evaluate((h) => getComputedStyle(h).backgroundImage)).toBe("none");
  // Le fond lui-même passe derrière le menu (et non sous le fond de la fenêtre).
  expect(await page.locator(".content > .backdrop").evaluate((b) => getComputedStyle(b).zIndex)).toBe("0");
});

/** Bord droit de chaque groupe de boutons d'un panneau Affichage (ils doivent tous finir au même endroit). */
const bordsDroits = (panneau: Locator) =>
  panneau.locator(".modes, .size, .control, .slider").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().right)));

test("panneaux Affichage : tous les boutons alignés à droite, chaque réglage sur sa ligne à l'ordinateur", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  const lecteur = await ouvrirManga(page, info);
  // Texte élargi, comme avec une police plus large (Linux) ou une langue plus longue : la largeur doit suivre.
  await page.addStyleTag({ content: ".reader * { letter-spacing: 2.5px !important; }" });
  await lecteur.getByRole("button", { name: "Affichage" }).click();
  const bd = lecteur.getByRole("group", { name: "Affichage" });
  // Ajustement et pages (le sens de lecture est dans la barre du haut).
  await expect(bd.getByRole("radiogroup")).toHaveCount(2);
  const droites = await bordsDroits(bd);
  expect(new Set(droites).size, `bords droits : ${droites}`).toBe(1);
  if (appareil(info) !== "telephone") {
    // Le libellé et ses boutons sur la même ligne.
    for (const groupe of await bd.locator(".setting").all()) {
      const [libelle, boutons] = [(await groupe.locator("span, label").first().boundingBox())!, (await groupe.locator(".modes, .slider").first().boundingBox())!];
      expect(boutons.y).toBeLessThan(libelle.y + libelle.height);
    }
  }
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // Le lecteur EPUB : même règle.
  const livre = await ouvrirLivre(page, info);
  await livre.getByRole("button", { name: "Affichage" }).click();
  const epub = livre.getByRole("group", { name: "Affichage" });
  const droitesEpub = await bordsDroits(epub);
  // Police, taille, interligne, marges, thème, présentation.
  expect(droitesEpub.length).toBe(6);
  expect(new Set(droitesEpub).size, `bords droits : ${droitesEpub}`).toBe(1);
});

test("réglages retenus par bibliothèque : une autre série de la même bibliothèque les reprend", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  const lecteur = await ouvrirManga(page, info);
  // Mangas : de droite à gauche par défaut ; on passe en gauche à droite, page simple.
  await affichage(lecteur, "Gauche → droite");
  await affichage(lecteur, "Simple");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(lecteur).toHaveCount(0);
  // Une autre série de la bibliothèque Mangas : mêmes réglages, sans les refaire.
  await page.evaluate(async () => {
    const nav = await import("/src/lib/nav.svelte.ts");
    nav.go({ name: "book", id: 11 });
  });
  await page.getByRole("button", { name: /^(Lire|Continuer)$/ }).click();
  await lecteur.getByRole("button", { name: "Affichage" }).click();
  await expect(lecteur.getByRole("radio", { name: "Gauche → droite" })).toHaveAttribute("aria-checked", "true");
  await expect(lecteur.getByRole("radio", { name: "Simple" })).toHaveAttribute("aria-checked", "true");
});

test("livre : la taille du texte change vraiment, même quand le livre impose la sienne", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  const lecteur = await ouvrirLivre(page, info);
  const taille = () => lecteur.getByText(/^Paragraphe 2\.1\./).evaluate((p) => parseFloat(getComputedStyle(p).fontSize));
  const avant = await taille();
  await lecteur.getByRole("button", { name: "Affichage" }).click();
  const panneau = lecteur.getByRole("group", { name: "Affichage" });
  for (let i = 0; i < 3; i++) await panneau.getByRole("button", { name: "Texte plus grand" }).click();
  await expect(panneau.getByText("130 %")).toBeVisible();
  await expect.poll(taille).toBeCloseTo(avant * 1.3, 0);
  for (let i = 0; i < 6; i++) await panneau.getByRole("button", { name: "Texte plus petit" }).click();
  await expect(panneau.getByText("70 %")).toBeVisible();
  await expect.poll(taille).toBeCloseTo(avant * 0.7, 0);
});

test("livre : le texte reste dans la page, avec une marge à droite comme à gauche", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrirLivre(page, info);
  const ecran = page.viewportSize()!;
  // Ce que l'œil voit : le texte de l'écran, et rien dans la marge de droite (la colonne de l'écran suivant, déjà à
  // côté, y débordait, coupée par le bord de la fenêtre).
  const vu = () =>
    page.evaluate((largeur) => {
      const root = document.querySelector(".reader .book")!.shadowRoot!;
      const fragments = [...root.querySelectorAll("p")].flatMap((p) => [...p.getClientRects()]).filter((r) => r.width > 0);
      // Les morceaux de paragraphe que l'on peut toucher à l'écran : ceux qui ne sont pas cachés.
      const visibles = fragments.filter((r) => {
        const x = Math.min(largeur - 1, Math.max(0, r.left + 4));
        const y = r.top + Math.min(8, r.height / 2);
        return root.elementFromPoint(x, y)?.closest("p") !== null && r.left < largeur;
      });
      // La marge de droite : rien d'un paragraphe ne doit s'y trouver.
      const droite = Math.max(...visibles.map((r) => r.right));
      let dansLaMarge = 0;
      for (let y = 140; y < window.innerHeight - 140; y += 24) {
        for (let x = Math.ceil(droite) + 4; x < largeur - 2; x += 6) if (root.elementFromPoint(x, y)?.closest("p")) dansLaMarge++;
      }
      return { gauche: Math.min(...visibles.map((r) => r.left)), droite, dansLaMarge };
    }, ecran.width);
  for (const ecranSuivant of [false, true]) {
    if (ecranSuivant) await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(200);
    const { gauche, droite, dansLaMarge } = await vu();
    expect(dansLaMarge, "texte visible dans la marge de droite").toBe(0);
    expect(droite, `texte jusqu'à ${droite} px sur ${ecran.width}`).toBeLessThanOrEqual(ecran.width - 16);
    // Marges égales à gauche et à droite, comme dans Kavita (le texte justifié remplit sa colonne).
    expect(Math.abs(ecran.width - droite - gauche), `marges ${gauche} et ${ecran.width - droite}`).toBeLessThanOrEqual(3);
  }
});

test("livre : police, interligne, marges et présentation, comme dans Kavita, retenus pour la bibliothèque", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  const lecteur = await ouvrirLivre(page, info);
  const paragraphe = lecteur.getByText(/^Paragraphe 2\.1\./);
  const style = () => paragraphe.evaluate((p) => ({ police: getComputedStyle(p).fontFamily, interligne: parseFloat(getComputedStyle(p).lineHeight) / parseFloat(getComputedStyle(p).fontSize), gauche: Math.round(p.getBoundingClientRect().left) }));
  const avant = await style();
  await lecteur.getByRole("button", { name: "Affichage" }).click();
  const panneau = lecteur.getByRole("group", { name: "Affichage" });
  // Police : par défaut celle du livre ; « Très lisible » l'emporte sur elle.
  await expect(panneau.getByLabel("Police")).toHaveValue("book");
  await panneau.getByLabel("Police").selectOption("legible");
  await expect.poll(async () => (await style()).police).toContain("Verdana");
  // Interligne et marges : des curseurs, appliqués aussitôt.
  await panneau.getByLabel("Interligne").fill("2.2");
  await expect(panneau.getByText(/^2[,.]2$/)).toBeVisible();
  await expect.poll(async () => (await style()).interligne).toBeCloseTo(2.2, 1);
  await panneau.getByLabel("Marges").fill("15");
  await expect(panneau.getByText("15 %")).toBeVisible();
  await expect.poll(async () => (await style()).gauche).toBeGreaterThan(avant.gauche + 30);
  // Présentation : « 1 colonne » sur ordinateur (le téléphone n'en a qu'une de toute façon).
  if (appareil(info) !== "telephone") {
    await panneau.getByRole("radio", { name: "1 colonne" }).click();
    await expect(panneau.getByRole("radio", { name: "1 colonne" })).toHaveAttribute("aria-checked", "true");
  } else {
    await expect(panneau.getByRole("radio", { name: "2 colonnes" })).toHaveCount(0);
  }
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("maku.epubReader") ?? "{}")["lib:2"]))
    .toMatchObject({ font: "legible", lineHeight: 2.2, margin: 15, ...(appareil(info) !== "telephone" ? { columns: 1 } : {}) });
});

/** Plein écran demandé à la fenêtre (null : jamais demandé). */
const pleinEcran = (page: Page) => page.evaluate(() => (window as unknown as { __fullscreen?: boolean }).__fullscreen ?? null);

test("plein écran : dans le lecteur de livres et de BD, Échap en sort sans fermer, et la fermeture aussi", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  const livre = await ouvrirLivre(page, info);
  await livre.getByRole("button", { name: "Plein écran" }).click();
  await expect.poll(() => pleinEcran(page)).toBe(true);
  // Rien autour du livre : les commandes sont cachées.
  await expect(livre.getByRole("button", { name: "Affichage" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect.poll(() => pleinEcran(page)).toBe(false);
  await expect(livre).toBeVisible();
  // Les commandes reviennent avec la sortie du plein écran.
  await expect(livre.getByRole("button", { name: "Affichage" })).toBeVisible();
  await expect(livre.getByRole("slider").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(livre).toHaveCount(0);

  const bd = await ouvrirManga(page, info);
  await bd.getByRole("button", { name: "Plein écran" }).click();
  await expect.poll(() => pleinEcran(page)).toBe(true);
  await expect(bd.getByRole("button", { name: "Affichage" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect.poll(() => pleinEcran(page)).toBe(false);
  await expect(bd.getByRole("button", { name: "Affichage" })).toBeVisible();
  await bd.getByRole("button", { name: "Plein écran" }).click();
  await expect.poll(() => pleinEcran(page)).toBe(true);
  // Fermer le lecteur en plein écran en sort aussi.
  await page.evaluate(async () => {
    (await import("/src/lib/books.svelte.ts")).books.reading = null;
  });
  await expect(bd).toHaveCount(0);
  await expect.poll(() => pleinEcran(page)).toBe(false);
});

test("BD : luminosité des pages, retenue pour la bibliothèque", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  const lecteur = await ouvrirManga(page, info);
  await lecteur.getByRole("button", { name: "Affichage" }).click();
  await lecteur.getByLabel("Luminosité").fill("60");
  await expect(lecteur.getByText("60 %")).toBeVisible();
  await expect.poll(() => lecteur.getByRole("img", { name: "Page 6" }).evaluate((i) => getComputedStyle(i).filter)).toBe("brightness(0.6)");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("maku.readerLayout") ?? "{}")["lib:1"].brightness)).toBe(60);
});

/** Ouvre le menu « ⋮ » d'une couverture ou d'une ligne : le bouton, ou l'appui long (clic droit) au téléphone. */
async function menuDe(page: Page, info: TestInfo, element: Locator) {
  if (appareil(info) === "telephone") await element.click({ button: "right" });
  else await element.getByRole("button", { name: "Plus d'actions" }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  return menu;
}

const marques = (page: Page) => page.evaluate(() => (window as unknown as { __kavitaMarks: unknown[] }).__kavitaMarks);

test("série Kavita : dans une fenêtre plus basse que lui, le menu « ⋮ » défile jusqu'à sa dernière entrée", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "une fenêtre qu'on réduit : ordinateur");
  await ouvrir(page, info, "accueil&kavita");
  await ouvrirMangas(page);
  await page.setViewportSize({ width: 1100, height: 150 });
  const menu = await menuDe(page, info, page.locator('[data-series="12"]').last());
  const boite = (await menu.boundingBox())!;
  expect([boite.y, boite.height <= 150 - 24]).toEqual([12, true]);
  const derniere = menu.getByRole("menuitem", { name: "Ouvrir la fiche" });
  await derniere.scrollIntoViewIfNeeded();
  const b = (await derniere.boundingBox())!;
  expect(b.y + b.height).toBeLessThanOrEqual(150 - 12);
});

test("série Kavita : menu « ⋮ » pour la marquer comme lue ou non lue, et ouvrir sa fiche", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavita");
  await ouvrirMangas(page);
  // La série entamée : dans « Continuer la lecture » et dans toutes les séries.
  await expect(page.locator('[data-series="12"]')).toHaveCount(2);
  const carte = page.locator('[data-series="12"]').last();
  let menu = await menuDe(page, info, carte);
  await expect(menu.getByRole("menuitem")).toHaveText(["Marquer comme lu", "Marquer comme non lu", "Ouvrir la fiche"]);
  await menu.getByRole("menuitem", { name: "Marquer comme lu" }).click();
  await expect(page.getByText("Marqué comme lu")).toBeVisible();
  expect(await marques(page)).toEqual([{ seriesId: 12, read: true }]);
  // Lue : elle quitte « Continuer la lecture », et son menu ne propose plus que « non lu ».
  await expect(page.locator('[data-series="12"]')).toHaveCount(1);
  menu = await menuDe(page, info, page.locator('[data-series="12"]'));
  await expect(menu.getByRole("menuitem")).toHaveText(["Marquer comme non lu", "Ouvrir la fiche"]);
  await menu.getByRole("menuitem", { name: "Ouvrir la fiche" }).click();
  await expect(page.getByRole("heading", { name: "Le Gardien des Marées" })).toBeVisible();
});

test("série Kavita : « ⋮ » de la série, des volumes et des chapitres, et leurs détails", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavita");
  await ouvrirMangas(page);
  await page.getByRole("button", { name: "Le Gardien des Marées" }).first().click();
  await expect(page.getByRole("heading", { name: "Le Gardien des Marées" })).toBeVisible();

  // La série : à côté de « Continuer ».
  await page.locator(".actions").getByRole("button", { name: "Plus d'actions" }).click();
  await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText(["Marquer comme lu", "Marquer comme non lu"]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);

  // Un volume entamé : lire, lu, non lu, détails ; marqué lu, il ne propose plus « lu ».
  const volume = page.getByRole("group").filter({ hasText: "Volume 2" });
  let menu = await menuDe(page, info, volume);
  await expect(menu.getByRole("menuitem")).toHaveText(["Lire", "Marquer comme lu", "Marquer comme non lu", "Détails"]);
  await menu.getByRole("menuitem", { name: "Marquer comme lu" }).click();
  await expect(page.getByText("Marqué comme lu")).toBeVisible();
  expect(await marques(page)).toEqual([{ seriesId: 12, volumeId: 1202, chapterId: null, read: true }]);
  menu = await menuDe(page, info, volume);
  await expect(menu.getByRole("menuitem")).toHaveText(["Lire", "Marquer comme non lu", "Détails"]);

  // Détails du volume, comme dans Kavita.
  await menu.getByRole("menuitem", { name: "Détails" }).click();
  const fiche = page.getByRole("dialog", { name: "Détails" });
  await expect(fiche.getByRole("heading", { name: "Volume 2" })).toBeVisible();
  await expect(fiche.getByText("54 pages")).toBeVisible();
  await expect(fiche.getByText("Moins d'une heure")).toBeVisible();
  await expect(fiche.getByText("101 Mo")).toBeVisible();
  await expect(fiche.getByText("9 décembre 2025")).toBeVisible();
  await expect(fiche.getByText("Volume 2.cbz")).toBeVisible();
  // Des images : pas de mots.
  await expect(fiche.getByText("Mots")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(fiche).toHaveCount(0);

  // Un chapitre hors volume : son « ⋮ » au bout de la ligne, ses mots (un livre en aurait).
  const chapitre = page.getByRole("group").filter({ hasText: "Chapitre 5" });
  await chapitre.getByRole("button", { name: "Plus d'actions" }).click();
  menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText(["Lire", "Marquer comme lu", "Détails"]);
  await menu.getByRole("menuitem", { name: "Marquer comme lu" }).click();
  await expect.poll(() => marques(page)).toContainEqual({ seriesId: 12, volumeId: null, chapterId: 1215, read: true });
  await expect(chapitre.locator(".check")).toBeVisible();
  await chapitre.click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Détails" }).click();
  await expect(page.getByRole("dialog", { name: "Détails" }).getByText(/^5\s400$/)).toBeVisible();
});

test("BD : la barre des lettres mène à la première série d'une lettre, même pas encore chargée", async ({ page }, info) => {
  test.skip(appareil(info) === "tv" || appareil(info) === "telephone", "barre des lettres sur ordinateur seulement");
  await ouvrir(page, info, "accueil&kavita");
  await page.evaluate(async () => {
    const nav = await import("/src/lib/nav.svelte.ts");
    nav.go({ name: "section", key: "kavita:3", title: "BD", kind: "book" });
  });
  await expect(page.getByRole("searchbox", { name: "Rechercher dans BD" })).toBeVisible();
  const lettres = page.getByRole("navigation", { name: "Aller à la lettre" });
  await expect(lettres).toBeVisible();
  // Pas de série en Q, X ni Y : lettres éteintes.
  for (const l of ["Q", "X", "Y"]) await expect(lettres.getByRole("button", { name: l, exact: true })).toBeDisabled();
  // Une première page de 60 séries : « Zénith » est à la troisième.
  await expect(page.locator("[data-series]")).toHaveCount(60);
  await lettres.getByRole("button", { name: "Z", exact: true }).click();
  await expect(page.getByRole("button", { name: "Zénith 1" })).toBeInViewport();
  // E : « Escale », pas « Étoile filante » (rangée après Z, comme dans Kavita).
  await lettres.getByRole("button", { name: "E", exact: true }).click();
  await expect(page.getByRole("button", { name: "Escale 1" })).toBeInViewport();
  await lettres.getByRole("button", { name: "#", exact: true }).click();
  await expect(page.getByRole("button", { name: "2 Mondes" })).toBeInViewport();
});

test("fiche de série immersive : fond et logo trouvés en ligne, informations, point de reprise ; sinon la couverture", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavita");
  await ouvrirMangas(page);
  await page.locator('[data-series="12"]').last().getByRole("button").first().click();
  // Le logo à la place du titre (son texte de remplacement est le nom de la série), le fond en grand.
  const titre = page.getByRole("heading", { name: "Le Gardien des Marées" });
  await expect(titre.getByRole("img")).toBeVisible();
  await expect(page.locator(".content > .backdrop img.art")).toHaveAttribute("src", /^data:image\/svg/);
  // Auteurs · année · volumes · genres · statut, et où reprend « Continuer ».
  await expect(page.locator(".facts")).toHaveText(/Aiko Tanaka.*2019.*2 volumes.*Aventure, Fantastique.*En cours/);
  await expect(page.getByText("Reprise : vol. 2, page 6")).toBeVisible();

  // Une série sans illustration en ligne : sa couverture, floutée, en fond ; son nom en texte.
  await ouvrirMangas(page);
  await page.locator('[data-series="11"]').last().getByRole("button").first().click();
  await expect(page.getByRole("heading", { name: "La Lune de Papier" })).toBeVisible();
  await expect(page.locator(".content > .backdrop img.cover-art")).toBeVisible();
  await expect(page.locator(".content > .backdrop img.art")).toHaveCount(0);

  // Elle reprend dans un hors-série, dont le « numéro » est le nom du fichier : son nom sans les mentions, sans « chap. ».
  await expect(page.locator(".resume")).toHaveText("Reprise : Carnet de croquis, page 5");
  await expect(page.getByRole("group").filter({ hasText: "Carnet de croquis" }).locator(".label")).toHaveText("Carnet de croquis");
  // Un chapitre numéroté garde « chap. » et son numéro.
  const lieu = (numero: string, nom: string) =>
    page.evaluate(async ([n, l]) => (await import(/* @vite-ignore */ "/src/lib/chapterLabel.ts" as string)).resumePlace(n, l, (x: string) => `chap. ${x}`), [numero, nom]);
  expect(await lieu(" 12.5 ", "Chapitre 12.5 · Le phare")).toBe("chap. 12.5");
  expect(await lieu("Carnet (2021)", "Carnet")).toBe("Carnet");
  expect(await lieu("", "Sans titre")).toBe("Sans titre");
});

test("illustrations en ligne : un interrupteur dans Services › Kavita, et rien n'est cherché une fois coupé", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavita");
  await page.evaluate(async () => (await import("/src/lib/nav.svelte.ts")).go({ name: "settings", page: "services" }));
  await deplier(page, "Kavita");
  const interrupteur = page.getByRole("checkbox", { name: /Illustrations en ligne/ });
  await expect(interrupteur).toBeChecked();
  await interrupteur.click();
  await expect(interrupteur).not.toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem("maku.bookArtwork"))).toBe("off");
  // Coupé : « Le Gardien des Marées » garde sa couverture en fond et son nom en texte.
  await ouvrirMangas(page);
  await page.locator('[data-series="12"]').last().getByRole("button").first().click();
  await expect(page.getByRole("heading", { name: "Le Gardien des Marées" })).toBeVisible();
  await expect(page.locator(".content > .backdrop img.cover-art")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Le Gardien des Marées" }).getByRole("img")).toHaveCount(0);
});

test("longue série : du dernier au premier, et « Aller au n° » (volume ou chapitre)", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavita");
  await page.evaluate(async () => (await import("/src/lib/nav.svelte.ts")).go({ name: "book", id: 301 }));
  const volumes = page.locator(".tile .name");
  await expect(volumes).toHaveCount(15);
  await expect(volumes.first()).toHaveText("Volume 1");
  await page.getByRole("radiogroup", { name: "Ordre" }).getByRole("radio", { name: "Du dernier" }).click();
  await expect(volumes.first()).toHaveText("Volume 15");
  // « 12 » : le volume 12, et le volume 10, qui contient le chapitre 12.
  await page.getByRole("searchbox", { name: "Aller au n°…" }).fill("12");
  await expect(volumes).toHaveText(["Volume 12", "Volume 10"]);
  await page.getByRole("searchbox", { name: "Aller au n°…" }).fill("999");
  await expect(page.getByText("Aucun volume ni chapitre ne correspond.")).toBeVisible();
});

for (const [forme, largeur] of [["ordinateur", 1440], ["demi-fenêtre", 760], ["tablette", 800]] as const) {
  test(`${forme} : la recherche d'un n° et l'ordre sur la ligne du retour, la couverture juste dessous`, async ({ page }, info) => {
    test.skip(!["pc", "safari"].includes(appareil(info)), "le téléphone les garde au-dessus des volumes");
    await page.setViewportSize({ width: largeur, height: 900 });
    await ouvrir(page, info, `accueil&kavita${forme === "tablette" ? "&device=tablet" : ""}`);
    const fiche = (id: number) => page.evaluate(async (id) => (await import("/src/lib/nav.svelte.ts")).go({ name: "book", id }), id);
    const boite = async (s: string) => (await page.locator(s).boundingBox())!;
    // Des lettres un peu plus larges, comme avec la police de Linux : tout tient encore sur la ligne.
    await page.addStyleTag({ content: ".modes button { letter-spacing: 1.5px; }" });
    await fiche(301);
    await expect(page.locator(".tile .name")).toHaveCount(15);
    await page.waitForTimeout(900);
    const [retour, numero, ordre, couverture, volumes] = [await boite("main > header > .btn"), await boite(".find"), await boite(".modes"), await boite(".head .cover"), (await page.locator(".detail h2").first().boundingBox())!];
    for (const b of [numero, ordre]) expect(b.y + b.height / 2).toBeCloseTo(retour.y + retour.height / 2, 0);
    expect(numero.x - (retour.x + retour.width)).toBeCloseTo(12, 0);
    // L'ordre finit au bord droit de la page, comme la grille.
    const grille = await boite(".detail .grid");
    expect(ordre.x + ordre.width).toBeCloseTo(grille.x + grille.width, 0);
    // Pas de grand bandeau vide : la couverture commence sous la barre, et les volumes sous elle.
    expect(couverture.y - (retour.y + retour.height)).toBeLessThan(40);
    expect(volumes.y - (couverture.y + couverture.height)).toBeLessThan(60);
    // Le fond s'arrête avant le bas de l'écran.
    expect((await boite(".backdrop")).height).toBeLessThan(700);
    // Une série courte n'y pose rien, et la recherche de la précédente s'en va avec elle.
    await fiche(12);
    await expect(page.getByRole("heading", { name: "Le Gardien des Marées" })).toBeVisible();
    await expect(page.locator(".find")).toHaveCount(0);
    await expect(page.locator(".modes")).toHaveCount(0);
    await expect.poll(async () => (await boite(".head .cover")).y).toBe(couverture.y);
  });
}

test("téléphone : la recherche d'un n° et l'ordre restent au-dessus des volumes", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "la fiche du téléphone");
  await ouvrir(page, info, "accueil&kavita");
  await page.evaluate(async () => (await import("/src/lib/nav.svelte.ts")).go({ name: "book", id: 301 }));
  const toolbar = page.locator(".detail .toolbar");
  await expect(toolbar.getByRole("searchbox", { name: "Aller au n°…" })).toBeVisible();
  await expect(toolbar.getByRole("radiogroup", { name: "Ordre" })).toBeVisible();
});

test("bibliothèque Kavita : « À la une », tri retenu, recherche par titre ou auteur, progression sous les couvertures", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavita");
  await ouvrirMangas(page);
  // À la une : la série en cours, avec « Continuer » et sa fiche. Pas au téléphone, où il prendrait tout l'écran.
  const une = page.getByRole("region", { name: "À la une" });
  const telephone = appareil(info) === "telephone";
  if (!telephone) {
    await expect(une.getByRole("heading", { name: "La Lune de Papier" })).toBeVisible();
    await expect(une.getByText("Lu à 38 %")).toBeVisible();
  }
  // Sous les couvertures : la progression, « Lu », ou le nombre de pages.
  await expect(page.locator('[data-series="13"] .sub')).toHaveText("Lu");
  await expect(page.locator('[data-series="11"] .sub').last()).toHaveText("Lu à 38 %");
  if (telephone) {
    // « Continuer la lecture » vient juste sous le tri, et y reste une fois la page chargée.
    await page.waitForLoadState("networkidle");
    const [tri, suite] = [(await page.locator(".books .modes").boundingBox())!, (await page.getByRole("heading", { name: "Continuer la lecture" }).boundingBox())!];
    expect(suite.y - tri.y - tri.height).toBeLessThan(40);
    await expect(une).toHaveCount(0);
  }

  // En cours seulement ; l'ordre est retenu pour la bibliothèque.
  await page.getByRole("radiogroup", { name: "Trier" }).getByRole("radio", { name: "En cours" }).click();
  await expect(page.locator(".grid [data-series]")).toHaveCount(2);
  await expect(page.getByRole("heading", { name: "Continuer la lecture" })).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("maku.bookSort") ?? "{}"))).toEqual({ "lib:1": "reading" });
  await page.getByRole("radiogroup", { name: "Trier" }).getByRole("radio", { name: "A-Z" }).click();
  await expect(page.locator('[data-series="13"]')).toBeVisible();

  // Recherche : un titre, puis un auteur (toutes ses séries).
  // Au téléphone, elle s'ouvre de la loupe de l'en-tête.
  if (telephone) await page.locator(".phone-header").getByRole("button", { name: "Rechercher" }).click();
  const recherche = page.getByRole("searchbox", { name: "Rechercher dans Mangas" });
  await recherche.fill("gardien");
  await expect(page.getByRole("heading", { name: /^Résultats/ })).toBeVisible();
  await expect(page.locator(".grid [data-series]")).toHaveCount(1);
  await recherche.fill("Tanaka");
  await expect(page.locator(".grid [data-series]")).toHaveCount(3);
  await recherche.fill("introuvable");
  await expect(page.getByText("Aucune série ne correspond.")).toBeVisible();
  if (telephone) {
    await page.locator(".phone-header").getByRole("button", { name: "Retour" }).click();
    await expect(page.getByRole("heading", { name: "Continuer la lecture" })).toBeVisible();
    return;
  }
  await recherche.fill("");
  await expect(une).toBeVisible();

  // « Continuer » d'À la une ouvre le lecteur.
  await une.getByRole("button", { name: "Continuer" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("lecteur : barres à la manière des sites de mangas, qui se rétractent quand la souris ne bouge plus", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "safari", "souris : ordinateur seulement");
  const lecteur = await ouvrirManga(page, info);
  // En haut : la série et le chapitre, le zoom, le sens de lecture en boutons ; en bas, chapitre précédent ou suivant.
  await expect(lecteur.locator(".rb-heading strong")).toHaveText("Le Gardien des Marées");
  const sens = lecteur.getByRole("radiogroup", { name: "Sens de lecture" });
  await expect(sens.getByRole("radio", { name: "Droite → gauche" })).toHaveAttribute("aria-checked", "true");
  await expect(sens.getByRole("radio", { name: "Droite → gauche" })).toHaveText("Manga");
  await lecteur.getByRole("button", { name: "Agrandir la page" }).click();
  await expect(lecteur.getByRole("button", { name: "Revenir à la page entière" })).toHaveText("150 %");
  await lecteur.getByRole("button", { name: "Revenir à la page entière" }).click();
  await expect(lecteur.getByRole("button", { name: "Revenir à la page entière" })).toHaveText("100 %");
  await expect(lecteur.getByRole("button", { name: "Chapitre suivant" })).toBeVisible();

  // Souris immobile : les barres (et le curseur) disparaissent ; le moindre mouvement les ramène.
  await page.evaluate(() => ((window as unknown as { __readerIdleMs: number }).__readerIdleMs = 400));
  await page.mouse.move(640, 420);
  await page.mouse.move(650, 430);
  await expect(lecteur.getByRole("button", { name: "Affichage" })).toHaveCount(0);
  await expect(lecteur).toHaveClass(/rb-idle/);
  await page.mouse.move(600, 400);
  await expect(lecteur.getByRole("button", { name: "Affichage" })).toBeVisible();
  // Tant que la souris est sur une barre, elle reste (deux mouvements : le premier la fait revenir, le second
  // entre dedans).
  await page.mouse.move(700, 24);
  await page.mouse.move(704, 26);
  await page.waitForTimeout(900);
  await expect(lecteur.getByRole("button", { name: "Affichage" })).toBeVisible();
  // Le panneau ouvert la garde aussi.
  await lecteur.getByRole("button", { name: "Affichage" }).click();
  await page.mouse.move(640, 600);
  await page.waitForTimeout(900);
  await expect(lecteur.getByRole("group", { name: "Affichage" })).toBeVisible();
  await expect(lecteur.getByRole("button", { name: "Affichage" })).toBeVisible();
});

test("bibliothèque Kavita : « À la une », recherche, tri et couvertures alignés à droite, avant la barre des lettres", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavita");
  await ouvrirMangas(page);
  const telephone = appareil(info) === "telephone";
  const une = page.getByRole("region", { name: "À la une" });
  if (!telephone) await expect(une).toBeVisible();
  if (!telephone) await expect(page.getByRole("navigation", { name: "Aller à la lettre" })).toBeVisible();
  // Texte élargi, comme avec les polices plus larges de Linux : la recherche rétrécit, le tri reste sur la ligne.
  await page.addStyleTag({ content: ".page.books .head * { letter-spacing: 1.5px !important; }" });
  const droite = (selecteur: string) => page.locator(".page.books").locator(selecteur).first().evaluate((el) => Math.round(el.getBoundingClientRect().right));
  const grille = await droite(".grid");
  for (const s of [...(telephone ? [] : [".hero"]), ".head .tools", ".head .modes"]) expect(await droite(s), s).toBe(grille);
  // La recherche et le tri sur la même ligne, sans le nom de la bibliothèque ; « À la une » dessous.
  await expect(page.locator(".page.books h1")).toHaveCount(0);
  const haut = (selecteur: string) => page.locator(".page.books").locator(selecteur).first().evaluate((el) => el.getBoundingClientRect());
  if (!telephone) {
    const [tri, bandeau] = [await haut(".head .modes"), await haut(".hero")];
    const recherche = await haut(".search");
    expect(Math.round(recherche.top + recherche.height / 2)).toBe(Math.round(tri.top + tri.height / 2));
    // La recherche est à gauche, juste après le retour ; le tri à droite.
    const retour = await haut(".back");
    expect(Math.round(recherche.left - retour.right)).toBe(12);
    expect(tri.left).toBeGreaterThan(recherche.right);
    // Même allure : deux pilules de même hauteur.
    expect(Math.round(recherche.height)).toBe(Math.round(tri.height));
    expect(bandeau.top).toBeGreaterThan(tri.bottom);
    // Aucun liseré autour du bandeau.
    expect(await une.evaluate((el) => getComputedStyle(el).borderLeftWidth)).toBe("0px");
  }
});

test("pages Kavita : pas de recherche de films et séries en haut ; le retour à côté de la recherche de la bibliothèque", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "safari", "barre du haut : ordinateur");
  await ouvrir(page, info, "accueil&kavita");
  const rechercheDuHaut = page.getByPlaceholder("Rechercher un film, une série, un artiste…");
  await expect(rechercheDuHaut).toBeVisible();
  await ouvrirMangas(page);
  await expect(rechercheDuHaut).toHaveCount(0);
  // Un seul bouton retour : à côté de la recherche des livres.
  const retour = page.getByRole("button", { name: "Retour" });
  await expect(retour).toHaveCount(1);
  await expect(page.locator(".page.books .head").getByRole("button", { name: "Retour" })).toBeVisible();
  // La fiche d'une série : le retour seul, sur son fond, sans la recherche.
  await page.locator('[data-series="12"]').last().getByRole("button").first().click();
  await expect(page.getByRole("heading", { name: "Le Gardien des Marées" })).toBeVisible();
  await expect(rechercheDuHaut).toHaveCount(0);
  await page.getByRole("button", { name: "Retour" }).click();
  await expect(page.getByRole("searchbox", { name: "Rechercher dans Mangas" })).toBeVisible();
  await page.locator(".page.books .head").getByRole("button", { name: "Retour" }).click();
  await expect(rechercheDuHaut).toBeVisible();
});

test("bibliothèque Kavita : au retour d'une série, on retrouve l'endroit quitté, même loin dans la liste", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "safari", "barre des lettres : ordinateur");
  await ouvrir(page, info, "accueil&kavita");
  await page.evaluate(async () => {
    const nav = await import("/src/lib/nav.svelte.ts");
    nav.go({ name: "section", key: "kavita:3", title: "BD", kind: "book" });
  });
  // Tout en bas : « Zénith », à la troisième page de la liste.
  await page.getByRole("navigation", { name: "Aller à la lettre" }).getByRole("button", { name: "Z", exact: true }).click();
  const zenith = page.getByRole("button", { name: "Zénith 1" });
  await expect(zenith).toBeInViewport();
  // Le saut à la lettre glisse : on attend qu'il soit fini.
  const position = () => page.locator(".content").evaluate((el) => el.scrollTop);
  let avant = -1;
  await expect.poll(async () => {
    const p = await position();
    const stable = p === avant;
    avant = p;
    return stable;
  }, { intervals: [250] }).toBe(true);
  expect(avant).toBeGreaterThan(1000);
  await zenith.click();
  await expect(page.getByRole("heading", { name: "Zénith 1" })).toBeVisible();
  await page.getByRole("button", { name: "Retour" }).click();
  // De retour : la même place, la série quittée à l'écran.
  await expect(page.getByRole("searchbox", { name: "Rechercher dans BD" })).toBeAttached();
  await expect(zenith).toBeInViewport();
  await expect.poll(async () => Math.abs((await position()) - avant)).toBeLessThan(4);
});

test("téléphone : le tri des livres remplit seul la ligne sous l'en-tête, à parts égales, sur tous les écrans", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "barre de tri du téléphone");
  await ouvrir(page, info, "accueil&kavita");
  await ouvrirMangas(page);
  const tri = page.locator(".page.books .head .modes");
  await expect(tri).toBeVisible();
  for (const l of [360, 412, 480]) {
    await page.setViewportSize({ width: l, height: 800 });
    const [barre, entete] = [(await tri.boundingBox())!, (await page.locator(".phone-header").boundingBox())!];
    // Juste sous l'en-tête : la recherche n'a plus de ligne à elle.
    expect(barre.y - entete.y - entete.height).toBeGreaterThanOrEqual(0);
    expect(barre.y - entete.y - entete.height).toBeLessThan(40);
    expect(barre.width).toBeGreaterThan(l - 40);
    const choix = await Promise.all((await tri.locator("button").all()).map(async (b) => ({ r: (await b.boundingBox())!, coupe: await b.evaluate((e) => [getComputedStyle(e).overflowX, getComputedStyle(e).textOverflow].join(" ")) })));
    expect(choix).toHaveLength(3);
    for (const c of choix) {
      expect(Math.abs(c.r.width - choix[0].r.width)).toBeLessThanOrEqual(1);
      // Une police plus large que prévu (elle dépend du système) : le nom est coupé net, sans déborder sur son voisin.
      expect(c.coupe).toBe("hidden ellipsis");
    }
    expect(choix[2].r.x + choix[2].r.width).toBeCloseTo(barre.x + barre.width - 4, 0);
  }
});

test("le nom d'un chapitre ne se répète pas : numéro et titre fondus en un seul", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavita");
  const nom = (numero: string, titre: string) =>
    page.evaluate(
      async ([n, t]) => (await import(/* @vite-ignore */ "/src/lib/chapterLabel.ts" as string)).chapterLabel(n, t, (x: string) => `Chapitre ${x}`, "Sans titre"),
      [numero, titre],
    );
  for (const [numero, titre, attendu] of [
    // Le titre n'est que le numéro.
    ["1", "Chapitre 1", "Chapitre 1"],
    ["1", "Chapter 1", "Chapitre 1"],
    ["01", "Ch. 1", "Chapitre 01"],
    ["1", "", "Chapitre 1"],
    // Le titre commence par le numéro : il n'est dit qu'une fois.
    ["1", "Chapitre 1: La Maison du lac", "Chapitre 1 · La Maison du lac"],
    ["2", "Chapitre 2 - Le départ", "Chapitre 2 · Le départ"],
    ["3", "3. La tour du nord", "Chapitre 3 · La tour du nord"],
    ["12.5", "Chapitre 12.5 : Bonus", "Chapitre 12.5 · Bonus"],
    // Un autre numéro, ou un nombre qui fait partie du titre, n'est pas retiré.
    ["1", "Chapitre 10: La suite", "Chapitre 1 · Chapitre 10: La suite"],
    ["8", "8.2 lieues", "Chapitre 8 · 8.2 lieues"],
    ["4", "Le dernier phare", "Chapitre 4 · Le dernier phare"],
    // Hors-série ou livre seul : le « numéro » est un nom, sans « Chapitre » devant, dit une seule fois.
    ["Le Carnet du gardien", "Le Carnet du gardien", "Le Carnet du gardien"],
    ["Le Carnet du gardien (2021) [Digital]", "Le Carnet du gardien (2021) [Digital]", "Le Carnet du gardien"],
    // Nom de fichier : les mentions de fin (année, édition) ne sont pas affichées ; un nom fait d'une seule mention reste.
    ["(Bonus)", "(Bonus)", "(Bonus)"],
    ["Le Carnet (1) du gardien", "", "Le Carnet (1) du gardien"],
    ["Le Carnet du gardien", "", "Le Carnet du gardien"],
    ["", "Bonus", "Bonus"],
    ["", "", "Sans titre"],
  ] as const) {
    expect(await nom(numero, titre), `${numero} / ${titre}`).toBe(attendu);
  }
  // Dans la fiche d'une série : « Chapitre 5 », pas « Chapitre 5 · Chapitre 5 ».
  await ouvrirMangas(page);
  await page.getByRole("button", { name: "Le Gardien des Marées" }).first().click();
  await expect(page.locator(".label", { hasText: "Chapitre 5" })).toHaveText("Chapitre 5");
});

test("série Kavita : un chapitre présent en double n'a qu'une ligne, la plus avancée, et se marque en entier", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavita");

  // La règle : un numéro, une ligne, à la place du premier ; le jumeau le plus avancé y est montré.
  const fusion = (liste: [number, string, number, number?][]) =>
    page.evaluate(async (l) => {
      const { mergeTwins } = await import(/* @vite-ignore */ "/src/lib/chapterLabel.ts" as string);
      return mergeTwins(l.map(([id, number, pagesRead, volumeId = 9]) => ({ id, number, pagesRead, volumeId }))).map((r: { chapter: { id: number }; twins: { id: number }[] }) => [r.chapter.id, r.twins.map((c) => c.id)]);
    }, liste);
  expect(await fusion([[1, "1", 0], [2, " 2", 0], [3, "2", 7], [4, "3", 0], [5, "2 ", 9]])).toEqual([[1, [1]], [5, [2, 3, 5]], [4, [4]]]);
  // À égalité, le premier ; sans numéro, rien n'est regroupé.
  expect(await fusion([[1, "4", 3], [2, "4", 3], [3, "", 0], [4, "", 0]])).toEqual([[1, [1, 2]], [3, [3]], [4, [4]]]);

  // La numérotation repart à 1 dans chaque volume : ce ne sont pas des doublons, seuls ceux d'un même volume le sont.
  expect(await fusion([[1, "1", 0, 1], [2, "2", 0, 1], [3, "1", 0, 2], [4, "2", 5, 2], [5, "2", 0, 2], [6, "1", 0, 1]])).toEqual([[1, [1, 6]], [2, [2]], [3, [3]], [4, [4, 5]]]);

  // La fiche : le chapitre 6 existe en double dans la démonstration, le second lu à moitié.
  await ouvrirMangas(page);
  await page.getByRole("button", { name: "Le Gardien des Marées" }).first().click();
  const chapitre = page.getByRole("group").filter({ hasText: "Chapitre 6" });
  await expect(chapitre).toHaveCount(1);
  await expect(chapitre.locator(".pct")).toHaveText("50 %");

  // Marqué comme lu : les deux fichiers, sinon la série resterait inachevée.
  await chapitre.getByRole("button", { name: "Plus d'actions" }).click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Marquer comme lu" }).click();
  await expect.poll(() => marques(page)).toEqual([
    { seriesId: 12, volumeId: null, chapterId: 1216, read: true },
    { seriesId: 12, volumeId: null, chapterId: 1217, read: true },
  ]);
  await expect(chapitre).toHaveCount(1);
  await expect(chapitre.locator(".check")).toBeVisible();
  // Par le clic droit aussi.
  await chapitre.click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Marquer comme non lu" }).click();
  await expect.poll(async () => (await marques(page)).slice(2)).toEqual([
    { seriesId: 12, volumeId: null, chapterId: 1216, read: false },
    { seriesId: 12, volumeId: null, chapterId: 1217, read: false },
  ]);
});

test("chapitres : au téléphone, le nom sur toute la ligne et le nombre de pages dessous ; à l'ordinateur, côte à côte", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavita");
  await ouvrirMangas(page);
  await page.getByRole("button", { name: "Le Gardien des Marées" }).first().click();
  // Le chapitre 6 est entamé : son pourcentage est au bout de la ligne.
  const ligne = page.getByRole("group").filter({ hasText: "Chapitre 6" }).locator(".row");
  const boite = async (sel: string) => (await ligne.locator(sel).boundingBox())!;
  const [l, image, nom, pages, pct] = [(await ligne.boundingBox())!, await boite("img"), await boite(".label"), await boite(".small"), await boite(".pct")];
  await expect(ligne.locator(".small")).toHaveText("20 pages");
  if (appareil(info) !== "telephone") {
    expect(pages.x).toBeGreaterThanOrEqual(nom.x + nom.width);
    expect(Math.abs(pages.y + pages.height / 2 - (nom.y + nom.height / 2))).toBeLessThan(2);
    return;
  }
  // Dessous, alignés à gauche, et les deux lignes ensemble au milieu de la couverture.
  expect(pages.y).toBeGreaterThanOrEqual(nom.y + nom.height);
  expect(pages.x).toBe(nom.x);
  expect(nom.x).toBeGreaterThan(image.x + image.width);
  expect(Math.abs((nom.y + pages.y + pages.height) / 2 - (image.y + image.height / 2))).toBeLessThan(2);
  expect(pages.y - (nom.y + nom.height)).toBeLessThan(6);
  // Le nom dispose de toute la largeur jusqu'au pourcentage, lui-même au bout, à mi-hauteur.
  expect(nom.x + nom.width).toBeGreaterThan(pct.x - 20);
  expect(nom.x + nom.width).toBeLessThanOrEqual(pct.x);
  expect(pct.x + pct.width).toBeGreaterThan(l.x + l.width - 14);
  expect(Math.abs(pct.y + pct.height / 2 - (image.y + image.height / 2))).toBeLessThan(2);
  // Un chapitre jamais ouvert, sans pourcentage au bout : la même disposition, et le nom va jusqu'au bord.
  const neuf = page.getByRole("group").filter({ hasText: "Chapitre 5" }).locator(".row");
  await expect(neuf.locator(".pct, .check")).toHaveCount(0);
  const [n, nNom, nPages] = [(await neuf.boundingBox())!, (await neuf.locator(".label").boundingBox())!, (await neuf.locator(".small").boundingBox())!];
  expect(nPages.y).toBeGreaterThanOrEqual(nNom.y + nNom.height);
  expect(nPages.x).toBe(nNom.x);
  expect(nPages.y - (nNom.y + nNom.height)).toBeLessThan(6);
  expect(nNom.x + nNom.width).toBeGreaterThan(n.x + n.width - 26);
  // Un nom trop long est coupé net, sur une ligne.
  await ligne.locator(".label").evaluate((e) => (e.textContent = "Chapitre 6 · Un nom de chapitre vraiment très long pour un petit écran de téléphone"));
  const long = await boite(".label");
  expect(long.height).toBe(nom.height);
  expect(await ligne.locator(".label").evaluate((e) => getComputedStyle(e).textOverflow)).toBe("ellipsis");
  expect(long.x + long.width).toBeLessThanOrEqual(pct.x);
});

test("téléphone : le haut d'une série en pastilles, jauge de lecture, « Continuer » sur la ligne et résumé dépliable", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavita");
  await ouvrirMangas(page);
  await page.getByRole("button", { name: "Le Gardien des Marées" }).first().click();
  const haut = page.locator(".page.detail .info");
  await expect(haut.locator(".facts span")).toHaveText(["Aiko Tanaka", "2019", "2 volumes", "Aventure, Fantastique", "En cours"]);
  const style = (sel: string, pseudo: string | null, prop: string) => haut.locator(sel).first().evaluate((e, [ps, p]) => getComputedStyle(e, ps).getPropertyValue(p as string), [pseudo, prop]);
  if (appareil(info) !== "telephone") {
    // Ailleurs : les informations séparées par des points, pas de jauge, et le résumé en simple texte.
    expect(await style(".facts span", "::after", "content")).toBe('"·"');
    await expect(haut.locator(".gauge")).toHaveCount(0);
    await expect(haut.locator("p.summary")).toHaveText("Une série de démonstration, pour essayer la lecture.");
    await expect(haut.locator("button.summary")).toHaveCount(0);
    return;
  }
  const boite = async (sel: string) => (await haut.locator(sel).first().boundingBox())!;
  const cadre = (await haut.boundingBox())!;
  const bord = (b: { x: number; width: number }) => [Math.round(b.x - cadre.x), Math.round(cadre.x + cadre.width - b.x - b.width)];

  // Des pastilles arrondies, sans point de séparation, centrées.
  expect(await style(".facts span", "::after", "content")).toBe("none");
  expect(await style(".facts span", null, "background-color")).not.toBe("rgba(0, 0, 0, 0)");
  expect(parseFloat(await style(".facts span", null, "border-top-left-radius"))).toBeGreaterThan(10);
  const pastilles = await haut.locator(".facts span").evaluateAll((l) => l.map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.x, y: r.y, d: r.right })));
  const ligne1 = pastilles.filter((p) => p.y === pastilles[0].y);
  expect(Math.abs(ligne1[0].x - cadre.x - (cadre.x + cadre.width - ligne1[ligne1.length - 1].d))).toBeLessThan(2);
  expect(ligne1[1].x - ligne1[0].d).toBeGreaterThanOrEqual(6);
  // Du texte à l'aise dans sa pastille, et de l'air sous le titre.
  expect(parseFloat(await style(".facts span", null, "padding-left"))).toBeGreaterThanOrEqual(8);
  expect(parseFloat(await style(".facts span", null, "padding-top"))).toBeGreaterThanOrEqual(3);
  const titre = await boite("h1");
  expect(pastilles[0].y - (titre.y + titre.height)).toBeGreaterThanOrEqual(12);

  // La jauge de lecture sur toute la largeur, remplie à 56 % ; dessous, les pages à gauche et le pourcentage à droite.
  const jauge = await boite(".gauge");
  expect(bord(jauge)).toEqual([0, 0]);
  await expect(haut.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "56");
  const plein = await boite(".gauge i");
  expect(plein.width / jauge.width).toBeCloseTo(0.5625, 2);
  expect(jauge.y - pastilles[pastilles.length - 1].y).toBeGreaterThan(36);
  expect(jauge.height).toBe(4);
  // Le fond de la jauge se voit, sa partie pleine est de la couleur du bouton « Continuer ».
  expect(await style(".gauge", null, "background-color")).not.toBe("rgba(0, 0, 0, 0)");
  expect(await style(".gauge", null, "border-top-left-radius")).toBe("2px");
  expect(await style(".gauge i", null, "background-color")).toBe(await style(".actions .btn.primary", null, "background-color"));
  expect(plein.height).toBe(4);
  await expect(haut.locator(".meta span")).toHaveText(["80 pages", "Lu à 56 %"]);
  const [pages, lu] = [await boite(".meta span:first-child"), await boite(".meta span:last-child")];
  expect(pages.y - (jauge.y + jauge.height)).toBeGreaterThanOrEqual(8);
  expect(bord(pages)[0]).toBe(0);
  expect(bord(lu)[1]).toBe(0);

  // « Continuer » remplit la ligne jusqu'au « ⋮ » ; le point de reprise dessous, centré.
  const [lire, plus, reprise] = [await boite(".actions .btn.primary"), await boite(".actions .btn.round"), await boite(".resume")];
  expect(bord(lire)[0]).toBe(0);
  expect(bord(plus)[1]).toBe(0);
  expect(Math.abs(lire.y + lire.height / 2 - (plus.y + plus.height / 2))).toBeLessThan(1);
  expect(plus.x - (lire.x + lire.width)).toBeLessThanOrEqual(12);
  expect(reprise.y).toBeGreaterThanOrEqual(lire.y + lire.height);
  expect(bord(reprise)).toEqual([0, 0]);
  expect(await style(".resume", null, "text-align")).toBe("center");

  // Le résumé : aligné à gauche, quatre lignes au plus, le reste au toucher.
  const resume = haut.locator("button.summary");
  await expect(resume).toHaveAttribute("aria-expanded", "false");
  expect(await style("button.summary", null, "text-align")).toBe("left");
  const uneLigne = (await resume.boundingBox())!.height;
  // Même court, il part du bord gauche ; c'est du texte, pas un bouton dessiné.
  expect(bord((await resume.boundingBox())!)).toEqual([0, 0]);
  expect(await style("button.summary", null, "overflow-y")).toBe("hidden");
  expect(await style("button.summary", null, "border-top-width")).toBe("0px");
  expect(await style("button.summary", null, "padding-left")).toBe("0px");
  expect(await style("button.summary", null, "background-color")).toBe("rgba(0, 0, 0, 0)");
  await resume.evaluate((e) => (e.textContent = "Une phrase assez longue pour remplir la largeur d'un téléphone. ".repeat(12)));
  const replie = (await resume.boundingBox())!;
  expect(replie.height).toBeCloseTo(uneLigne * 4, 0);
  expect(bord(replie)).toEqual([0, 0]);
  await resume.click();
  await expect(resume).toHaveAttribute("aria-expanded", "true");
  expect((await resume.boundingBox())!.height).toBeGreaterThan(replie.height * 2);
  await resume.click();
  expect((await resume.boundingBox())!.height).toBe(replie.height);

  // Une série jamais ouverte : pas de jauge, et le nombre de pages seul, au centre.
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "book", id: 301 }));
  await expect(page.getByRole("heading", { name: "Aube 1" })).toBeVisible();
  await expect(haut.locator(".meta span")).toHaveText(["48 pages"]);
  await expect(haut.locator(".gauge")).toHaveCount(0);
  const seul = bord(await boite(".meta span"));
  expect(Math.abs(seul[0] - seul[1])).toBeLessThanOrEqual(1);
  expect(seul[0]).toBeGreaterThan(50);
});

test("livre EPUB : une page ne charge que les ressources du livre, et ne fait pas quitter l'application", async ({ page }, info) => {
  await ouvrir(page, info, "accueil");
  const rendu = await page.evaluate(async () => {
    const { cleanBookHtml, bookResourceBase } = await import("/src/lib/books.svelte.ts");
    const base = bookResourceBase("https://livres.exemple/kavita/api/Reader/image?chapterId=7&page={page}&apiKey=cle");
    const res = (file: string) => `https://livres.exemple/kavita/api/book/7/book-resources?apiKey=cle&file=${file}`;
    const html = `
      <style>
        @import url(https://ailleurs.exemple/tout.css);
        .book-content p { color: red; background: url(${res("fond.png")}); }
        .book-content img[src*="apiKey=c"] { background-image: url(https://ailleurs.exemple/c); }
        .book-content i { background: u\\72l(https://ailleurs.exemple/echappe); }
        .book-content b { background-image: image-set("https://ailleurs.exemple/jeu" 1x); }
        .book-content u { --fuite: url(https://ailleurs.exemple/variable); background: var(--fuite); }
        @font-face { font-family: Livre; src: url(${res("police.woff2")}); }
        @font-face { font-family: Ailleurs; src: url(https://ailleurs.exemple/police.woff2); }
        @media (min-width: 1px) { .book-content em { background: url(https://ailleurs.exemple/media); margin: 1px; } }
      </style>
      <img id="dedans" src="${res("a.jpg")}" srcset="${res("a.jpg")} 1x, ${res("b.jpg")} 2x" usemap="#zones">
      <img id="donnee" src="data:image/png;base64,AAAA">
      <img id="dehors" src="https://ailleurs.exemple/p.png">
      <img id="voisin" src="https://livres.exemple/autre/api/x.png">
      <img id="faux" src="https://livres.exemple.ailleurs.exemple/kavita/api/x.png">
      <img id="relatif" src="/api/book/7/book-resources?file=a">
      <img id="jeu" srcset="${res("a.jpg")} 1x, https://ailleurs.exemple/b.jpg 2x">
      <video id="film" poster="https://ailleurs.exemple/p.jpg"></video>
      <map name="zones"><area id="zone" href="makuimg://localhost/x" shape="rect" coords="0,0,9,9"></map>
      <input id="champ"><button id="bouton">x</button><textarea></textarea><select></select>
      <a id="web" href="https://exemple.org/page" target="_blank" ping="https://ailleurs.exemple/ping">web</a>
      <a id="local" href="makuimg://localhost/x">local</a>
      <a id="note" kavita-page="3" href="javascript:void(0)">note</a>
      <p id="style-ok" style="color: red; margin: calc(1px + 2px)">a</p>
      <p id="style-dehors" style="color: red; background: url(https://ailleurs.exemple/s)">b</p>
      <p id="style-dedans" style="background: url(${res("s.png")})">c</p>
      <svg><image id="dessin" href="https://ailleurs.exemple/i.png"/><rect id="rempli" fill="url(#degrade)" mask="url(https://ailleurs.exemple/m.svg#m)"/><a id="lien-svg" xlink:href="makuimg://localhost/x"><text>x</text></a></svg>`;
    const root = document.createElement("div");
    root.append(cleanBookHtml(html, base));
    const attr = (id: string, name: string) => root.querySelector(`#${id}`)?.getAttribute(name) ?? null;
    const css = root.querySelector("style")!.textContent ?? "";
    // Sans adresse de Kavita connue (page de démonstration) : seules les données déjà dans la page.
    const sans = document.createElement("div");
    sans.append(cleanBookHtml(`<img id="a" src="${res("a.jpg")}"><img id="b" src="data:image/png;base64,AAAA">`));
    return {
      base,
      retires: root.querySelectorAll("map, area, input, button, textarea, select").length,
      dedans: [attr("dedans", "src") === res("a.jpg"), attr("dedans", "srcset") !== null, attr("dedans", "usemap")],
      donnee: attr("donnee", "src"),
      externes: ["dehors", "voisin", "faux", "relatif"].map((id) => attr(id, "src")),
      jeu: attr("jeu", "srcset"),
      affiche: attr("film", "poster"),
      web: [attr("web", "href"), attr("web", "target"), attr("web", "ping")],
      local: [attr("local", "href"), attr("lien-svg", "xlink:href"), attr("note", "href"), attr("note", "kavita-page")],
      // Le reste d'un style en ligne est gardé (le navigateur développe « background » en ses propriétés).
      styles: [attr("style-ok", "style"), /^color: red;(?!.*(url|ailleurs))/.test(attr("style-dehors", "style") ?? ""), (attr("style-dedans", "style") ?? "").includes("s.png")],
      dessin: [attr("dessin", "href"), attr("rempli", "fill"), attr("rempli", "mask")],
      css: {
        ailleurs: css.includes("ailleurs.exemple"),
        fond: css.includes("fond.png"),
        police: css.includes("police.woff2"),
        couleur: /color:\s*red/.test(css),
        marge: /margin:\s*1px/.test(css),
        importe: css.includes("@import"),
      },
      sans: [sans.querySelector("#a")!.getAttribute("src"), sans.querySelector("#b")!.getAttribute("src")],
      hors: [bookResourceBase("data:image/svg+xml;utf8,<svg/>"), bookResourceBase("fichier/api/Reader/image")],
    };
  });
  expect(rendu).toEqual({
    base: "https://livres.exemple/kavita",
    retires: 0,
    dedans: [true, true, null],
    donnee: "data:image/png;base64,AAAA",
    externes: [null, null, null, null],
    jeu: null,
    affiche: null,
    web: ["https://exemple.org/page", null, null],
    local: [null, null, null, "3"],
    styles: ["color: red; margin: calc(1px + 2px)", true, true],
    dessin: [null, "url(#degrade)", null],
    css: { ailleurs: false, fond: true, police: true, couleur: true, marge: true, importe: false },
    sans: [null, "data:image/png;base64,AAAA"],
    hors: [null, null],
  });
});

test("livre EPUB : sa longueur est le temps de lecture de Kavita, jamais un nombre de pages", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavita");
  const aller = (vue: object) => page.evaluate(async (vue) => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go(vue), vue);
  // Dans la bibliothèque : Kavita compte 4 « pages » pour ce roman, les sections de son fichier.
  await aller({ name: "section", key: "kavita:2", title: "Romans", kind: "book" });
  await expect(page.locator('[data-series="21"] .sub').last()).toHaveText("≈ 6 h de lecture");
  // Sa fiche : le temps de lecture, et celui de chaque chapitre (moins d'une heure : pas de « 0 h »).
  await aller({ name: "book", id: 21 });
  const fiche = page.locator(".page.detail");
  await expect(fiche.locator(".meta")).toHaveText("≈ 6 h de lecture");
  await expect(fiche.locator(".row .small").first()).toHaveText("Moins d'une heure de lecture");
  await expect(fiche.getByText(/\d+ pages?/)).toHaveCount(0);
  // Détails d'un chapitre : des sections.
  await fiche.locator(".row-wrap").first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Détails" }).click();
  const details = page.getByRole("dialog", { name: "Détails" });
  await expect(details.getByText("Sections")).toBeVisible();
  await expect(details.getByText(/pages?/i)).toHaveCount(0);
  await page.keyboard.press("Escape");
  // Les cas que la démonstration ne montre pas : un EPUB sans temps de lecture ne dit rien (surtout pas « 0 h »),
  // un livre d'images sans pages non plus, et les heures sont arrondies.
  const longueurs = await page.evaluate(async () => {
    const { bookLength } = await import(/* @vite-ignore */ "/src/lib/books.svelte.ts" as string);
    return [bookLength("epub", 3, 0), bookLength("epub", 3, 0.9), bookLength("epub", 3, 1), bookLength("epub", 3, 11.6), bookLength("images", 0, 5), bookLength("pdf", 1, 5)];
  });
  expect(longueurs).toEqual(["", "Moins d'une heure de lecture", "≈ 1 h de lecture", "≈ 12 h de lecture", "", "1 page"]);
  // Une BD garde ses pages, partout.
  await aller({ name: "book", id: 11 });
  await expect(fiche.locator(".meta")).toContainText("120 pages");
  await expect(fiche.locator(".row .small").first()).toHaveText("20 pages");
});

test("livre EPUB en cours : la reprise nomme une section, celle d'une BD une page", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavita&entame");
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "book", id: 21 }));
  await expect(page.locator(".page.detail").getByText(/^Reprise : .*, section \d+$/)).toBeVisible();
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "book", id: 11 }));
  await expect(page.locator(".page.detail").getByText(/^Reprise : .*, page \d+$/)).toBeVisible();
});

test("ordinateur : le résumé d'une série tient en quatre lignes, un bouton l'affiche en entier", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "safari", "ordinateur ; le téléphone déplie au toucher");
  await ouvrir(page, info, "accueil&kavita");
  await ouvrirMangas(page);
  await page.getByRole("button", { name: "La Lune de Papier" }).first().click();
  const haut = page.locator(".page.detail .info");
  const resume = haut.locator("p.summary");
  const bouton = haut.getByRole("button", { name: "Tout afficher" });
  await expect(bouton).toBeVisible();
  await expect(bouton).toHaveAttribute("aria-expanded", "false");
  const ligne = await resume.evaluate((e) => parseFloat(getComputedStyle(e).lineHeight));
  const replie = (await resume.boundingBox())!;
  // Quatre lignes, pas une de plus : le résumé ne descend pas sous la jaquette.
  expect(replie.height).toBeCloseTo(ligne * 4, 0);
  const jaquette = (await page.locator(".page.detail .poster, .page.detail .cover").first().boundingBox())!;
  const b = (await bouton.boundingBox())!;
  expect(b.y + b.height).toBeLessThanOrEqual(jaquette.y + jaquette.height);
  // Toute la colonne (de « Manga » au bouton) tient dans la hauteur de la jaquette, bouton collé au texte.
  const colonne = (await haut.boundingBox())!;
  expect(colonne.y).toBeGreaterThanOrEqual(jaquette.y);
  expect(b.y - (replie.y + replie.height)).toBeLessThanOrEqual(2);
  // Le bouton, sous le texte et à son bord gauche.
  expect(b.y).toBeGreaterThanOrEqual(replie.y + replie.height);
  expect(Math.abs(b.x - replie.x)).toBeLessThan(1);
  expect(await bouton.evaluate((e) => getComputedStyle(e).paddingLeft)).toBe("0px");
  await bouton.click();
  const reduire = haut.getByRole("button", { name: "Réduire" });
  await expect(reduire).toHaveAttribute("aria-expanded", "true");
  expect((await resume.boundingBox())!.height).toBeGreaterThanOrEqual(ligne * 9 - 1);
  await reduire.click();
  await expect(bouton).toBeVisible();
  expect((await resume.boundingBox())!.height).toBe(replie.height);

  // Un résumé court : en entier, sans bouton.
  await page.goBack();
  await page.getByRole("button", { name: "Le Gardien des Marées" }).first().click();
  await expect(haut.locator("p.summary")).toHaveText("Une série de démonstration, pour essayer la lecture.");
  await expect(haut.locator(".summary-more")).toHaveCount(0);
});

test("changer de serveur : une bibliothèque de livres ne montre pas celle du serveur quitté", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "une fois suffit");
  await page.addInitScript(() => ((window as unknown as { __demoHooks: Record<string, unknown> }).__demoHooks = {}));
  await ouvrir(page, info, "accueil&kavita");
  await ouvrirMangas(page);
  const serie = page.getByText("Le Gardien des Marées").first();
  await expect(serie).toBeVisible();
  const quitter = (change: boolean) =>
    page.evaluate(async (change) => {
      const nav = await import("/src/lib/nav.svelte.ts");
      nav.goTop({ name: "home" });
      await new Promise((r) => setTimeout(r, 300));
      if (change) nav.scopeChanged();
      // Kavita ne répond plus : seul ce qui est gardé en mémoire peut s'afficher.
      const lent = { delay: 60_000 };
      Object.assign((window as unknown as { __demoHooks: Record<string, unknown> }).__demoHooks, { kavita_series: lent, kavita_on_deck: lent });
    }, change);
  // Même serveur : la page revient telle quelle.
  await quitter(false);
  await ouvrirMangas(page);
  await expect(serie).toBeVisible();
  await quitter(true);
  await ouvrirMangas(page);
  await page.waitForTimeout(400);
  await expect(serie).toHaveCount(0);
});
