// Calendrier des sorties (Radarr et Sonarr, par Maku Server) : la semaine en colonnes à l'ordinateur, le mois en
// grille au téléphone, une rangée par jour au téléviseur. La démo est figée au dimanche 8 novembre 2026, 20 h.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir, touche } from "./outils";

const carte = (page: Page, titre: string) => page.locator(".card").filter({ has: page.locator(".title", { hasText: new RegExp(`^${titre}$`) }) });
/** La semaine en colonnes demande une grande fenêtre : dans une plus petite, elle passe en programme. */
const grandeFenetre = (page: Page) => page.setViewportSize({ width: 1600, height: 900 });
/** Ordinateur : la colonne d'un jour de la semaine (0 = lundi). */
const colonne = (page: Page, n: number) => page.locator(".week .col").nth(n);
/** Téléphone : la case d'un jour du mois affiché. */
const caseDu = (page: Page, jour: string) => page.getByRole("button", { name: new RegExp(`^${jour}`) });
const grand = (info: Parameters<typeof appareil>[0]) => appareil(info) === "pc" || appareil(info) === "safari";

test("sans Maku Server qui le propose, le calendrier n'est pas dans le menu", async ({ page }, info) => {
  test.skip(appareil(info) === "telephone", "le téléphone a ses onglets");
  await ouvrir(page, info, "vide");
  await expect(page.getByRole("button", { name: "Découvrir" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Calendrier" })).toHaveCount(0);
});

test("le menu ouvre le calendrier, sous Découvrir", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "ordinateur");
  await grandeFenetre(page);
  await ouvrir(page, info, "vide&calendrier");
  const entree = page.getByRole("button", { name: "Calendrier" });
  await entree.click();
  await expect(page.locator(".week .col")).toHaveCount(7);
  // Pas de titre dans la page : le menu dit déjà où l'on est.
  await expect(page.locator(".calendar h1")).toHaveCount(0);
  await expect(entree).toHaveAttribute("aria-current", "page");
  const decouvrir = (await page.getByRole("button", { name: "Découvrir" }).boundingBox())!;
  expect((await entree.boundingBox())!.y).toBeGreaterThan(decouvrir.y);
});

test("ordinateur : toute la semaine tient sur une ligne, une colonne par jour", async ({ page }, info) => {
  test.skip(!grand(info), "ordinateur");
  await grandeFenetre(page);
  await ouvrir(page, info, "calendrier");
  await expect(page.locator(".stepper .when")).toHaveText("Cette semaine");
  await expect(page.locator(".week .col h2")).toHaveText(["lun2", "mar3", "mer4", "jeu5", "ven6", "sam7", "dim8"]);
  // Sept colonnes à la même hauteur, sans sortir de la page.
  const boites = await page.locator(".week .col").evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((b) => ({ y: Math.round(b.y), droite: b.right })));
  expect(new Set(boites.map((b) => b.y)).size).toBe(1);
  expect(Math.max(...boites.map((b) => b.droite))).toBeLessThanOrEqual(page.viewportSize()!.width);
  // Aujourd'hui est mis en avant, les jours passés s'effacent.
  await expect(page.locator(".week .col.today h2")).toHaveText("dim8");
  await expect(page.locator(".week .col.past")).toHaveCount(6);
  // Dans un jour : les films d'abord, puis par heure de diffusion ; un jour sans sortie reste une colonne.
  await expect(colonne(page, 2).locator(".title")).toHaveText(["Archipel", "Les Funambules", "Horizon 9"]);
  await expect(colonne(page, 6).locator(".title")).toHaveText(["Le Cercle de Craie", "Station Polaris"]);
  await expect(colonne(page, 0).locator(".line")).toHaveText("S2 · E5 · 09:00");
  // Les sorties des autres semaines n'y sont pas.
  await expect(carte(page, "Mécanique Céleste")).toHaveCount(0);
  await expect(carte(page, "Station Polaris")).toHaveCount(2);
});

test("ordinateur : semaine suivante, précédente, et retour à aujourd'hui", async ({ page }, info) => {
  test.skip(!grand(info), "ordinateur");
  await grandeFenetre(page);
  await ouvrir(page, info, "calendrier");
  await expect(page.getByRole("button", { name: "Aujourd'hui" })).toHaveCount(0);
  await page.getByRole("button", { name: "Semaine suivante" }).click();
  await expect(page.locator(".stepper .when")).toHaveText("Semaine prochaine");
  await expect(colonne(page, 0).locator(".line")).toHaveText("S2 · E7 · 20:00");
  await expect(page.locator(".week .col.today")).toHaveCount(0);
  await expect(page.locator(".week .col.past")).toHaveCount(0);
  // Un jour sans sortie : la colonne reste, vide.
  await expect(colonne(page, 1).locator(".card")).toHaveCount(0);
  await expect(colonne(page, 1).locator(".none")).toBeVisible();
  await page.getByRole("button", { name: "Aujourd'hui" }).click();
  await expect(page.locator(".week .col.today h2")).toHaveText("dim8");
  await page.getByRole("button", { name: "Semaine précédente" }).click();
  await expect(page.locator(".stepper .when")).toHaveText("Semaine dernière");
  await expect(colonne(page, 4).locator(".line")).toHaveText("S2 · E4 · 20:00");
});

test("les semaines proches ont un nom, avec leurs dates au survol ; plus loin, les dates", async ({ page }, info) => {
  test.skip(!grand(info), "ordinateur");
  // Une grande fenêtre : le nom y garde la place du plus long, les flèches ne bougent pas.
  await page.setViewportSize({ width: 1920, height: 1000 });
  await ouvrir(page, info, "calendrier");
  const titre = page.locator(".stepper .when");
  const suivante = page.getByRole("button", { name: "Semaine suivante" });
  await expect(titre).toHaveText("Cette semaine");
  await expect(titre).toHaveAttribute("title", /^2\D+8 novembre$/);
  await suivante.click();
  await expect(titre).toHaveText("Semaine prochaine");
  // La flèche ne se déplace pas sous le pointeur d'une semaine à l'autre.
  const x = (await suivante.boundingBox())!.x;
  await suivante.click();
  await expect(titre).toHaveText("Dans deux semaines");
  expect(Math.abs((await suivante.boundingBox())!.x - x)).toBeLessThan(1);
  await suivante.click();
  await expect(titre).toHaveText(/^23\D+29 novembre$/);
  await expect(titre).not.toHaveAttribute("title");
  await page.getByRole("button", { name: "Aujourd'hui" }).click();
  const precedente = page.getByRole("button", { name: "Semaine précédente" });
  for (const nom of ["Semaine dernière", "Il y a deux semaines"]) {
    await precedente.click();
    await expect(titre).toHaveText(nom);
  }
  await precedente.click();
  await expect(titre).toHaveText(/^12\D+18 octobre$/);
  // Au mois, son nom, sans rien au survol.
  await page.getByRole("button", { name: "Mois", exact: true }).click();
  await expect(titre).toHaveText("Novembre 2026");
  await expect(titre).not.toHaveAttribute("title");
});

test("une saison entière le même jour ne fait qu'une carte, et chaque carte dit ce qu'elle a de particulier", async ({ page }, info) => {
  test.skip(!grand(info), "ordinateur");
  if (grand(info)) await grandeFenetre(page);
  await ouvrir(page, info, "calendrier");
  const saison = carte(page, "Archipel");
  await expect(saison).toHaveCount(1);
  await expect(saison.locator(".line")).toHaveText("S2 · 10 épisodes · 09:00");
  await expect(saison.locator(".tag")).toHaveText("Nouvelle saison");
  // Troisième sortie de son jour, donc une ligne : l'étiquette y tient en un mot.
  await expect(carte(page, "Horizon 9").locator(".tag")).toHaveText("Final");
  await expect(carte(page, "Terminus Sud").locator(".tag")).toHaveText("Nouvelle série");
  // Un film : son étiquette et sa durée, sans heure.
  const film = carte(page, "Les Vents d'Ardoise");
  await expect(film.locator(".tag")).toHaveText("Film");
  await expect(film.locator(".line")).toHaveText("1 h 58");
  // Un épisode ordinaire n'a pas d'étiquette.
  await expect(carte(page, "Le Gardien des Marées").locator(".tag")).toHaveCount(0);
  // Déjà sur le serveur : une coche, dite aussi aux lecteurs d'écran ; pas pour ce qui se fait attendre ou n'est pas sorti.
  await expect(saison.locator(".ok")).toBeVisible();
  await expect(saison).toHaveAttribute("aria-label", /Disponible/);
  await expect(carte(page, "Les Funambules").locator(".ok")).toHaveCount(0);
  await expect(carte(page, "Station Polaris").last().locator(".ok")).toHaveCount(0);
  await expect(carte(page, "Le Cercle de Craie").locator(".ok")).toHaveCount(0);
  // Le final de la série, la semaine d'après.
  await page.getByRole("button", { name: "Semaine suivante" }).click();
  await expect(colonne(page, 5).locator(".tag")).toHaveText("Final de la série");
});

test("le filtre ne garde que les films, ou que les séries", async ({ page }, info) => {
  test.skip(!grand(info), "ordinateur");
  await ouvrir(page, info, "calendrier");
  const total = await page.locator(".card").count();
  await page.getByRole("tab", { name: "Films" }).click();
  await expect(page.locator(".card .title")).toHaveText(["Les Vents d'Ardoise", "Eclipse Totale", "Le Cercle de Craie"]);
  await expect(page.getByRole("tab", { name: "Films" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "Séries" }).click();
  await expect(page.locator(".card .tag.film")).toHaveCount(0);
  await expect(page.locator(".card")).toHaveCount(total - 3);
  await page.getByRole("tab", { name: "Tout" }).click();
  await expect(page.locator(".card")).toHaveCount(total);
});

test("une carte ouvre la fiche du titre", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "le téléviseur a ses rangées");
  await ouvrir(page, info, "calendrier");
  if (appareil(info) === "telephone") await caseDu(page, "mardi 3 novembre").click();
  // Un titre que Seerr ne saurait pas retrouver n'est pas un bouton.
  if (grand(info)) expect(await carte(page, "Horizon 9").evaluate((el) => el.tagName)).toBe("DIV");
  await carte(page, "Les Vents d'Ardoise").click();
  await expect(page.getByRole("heading", { name: /Les Vents d'Ardoise/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Demander" }).first()).toBeVisible();
});

test("ordinateur : rien de prévu, les colonnes restent et la page le dit", async ({ page }, info) => {
  test.skip(!grand(info), "ordinateur");
  await grandeFenetre(page);
  await ouvrir(page, info, "calendrier&calendriervide");
  await expect(page.locator(".week .col")).toHaveCount(7);
  await expect(page.locator(".card")).toHaveCount(0);
  await expect(page.getByText("Rien de prévu cette semaine.")).toBeVisible();
});

test("Sonarr en panne : les films restent, et la page dit que la liste est incomplète", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "le téléviseur a ses rangées");
  await ouvrir(page, info, "calendrier&calendrierpanne");
  await expect(page.getByText("Sonarr ne répond pas : la liste est incomplète.")).toBeVisible();
  await expect(page.locator(".card .title").first()).toHaveText(grand(info) ? "Les Vents d'Ardoise" : "Le Cercle de Craie");
  await expect(page.locator(".card .tag:not(.film)")).toHaveCount(0);
});

test("téléphone : le calendrier s'ouvre depuis l'onglet Bibliothèques, sur le mois en cours", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "téléphone");
  await ouvrir(page, info, "vide&calendrier");
  await page.locator("nav.tabs button", { hasText: "Biblio" }).click();
  await page.locator("button.library", { hasText: "Calendrier" }).click();
  await expect(page.locator(".stepper .when")).toHaveText("Novembre 2026");
  // Le nom de la page est dans l'en-tête : elle ne le répète pas.
  await expect(page.locator(".calendar h1")).toHaveCount(0);
  // Des semaines entières, du lundi au dimanche, sept jours par ligne, dans l'écran.
  await expect(page.locator(".monthgrid .wd")).toHaveText(["lun", "mar", "mer", "jeu", "ven", "sam", "dim"]);
  await expect(page.locator(".monthgrid .cell")).toHaveCount(42);
  await expect(page.locator(".monthgrid .cell .n").first()).toHaveText("26");
  await expect(page.locator(".monthgrid .cell.out")).toHaveCount(12);
  const ligne = await page.locator(".monthgrid .cell").evaluateAll((els) => els.slice(0, 7).map((el) => el.getBoundingClientRect()).map((b) => ({ y: Math.round(b.y), droite: b.right })));
  expect(new Set(ligne.map((b) => b.y)).size).toBe(1);
  expect(Math.max(...ligne.map((b) => b.droite))).toBeLessThanOrEqual(page.viewportSize()!.width);
  // Aujourd'hui est choisi : la liste commence par lui, puis vient la suite.
  await expect(page.locator(".monthgrid .cell.on .n")).toHaveText("8");
  await expect(page.locator(".monthgrid .cell.today .n")).toHaveText("8");
  await expect(page.locator(".agenda h2 b")).toHaveText(["Aujourd'hui", "Demain", "Mercredi", "Samedi", "Mardi"]);
  await expect(page.locator(".agenda h2 span").first()).toHaveText("dimanche 8 novembre");
  await expect(page.locator(".agenda .day").first().locator(".title")).toHaveText(["Le Cercle de Craie", "Station Polaris"]);
  await expect(carte(page, "Station Polaris").first().locator(".line")).toHaveText("S2 · E6 · Banquise");
  await expect(carte(page, "Station Polaris").first().locator(".time")).toHaveText("21:00");
});

test("téléphone : un point par genre de sortie, et un jour touché ouvre sa liste", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "téléphone");
  await ouvrir(page, info, "calendrier");
  // Série : un point ; film : un autre ; les deux le même jour : deux points ; rien : aucun.
  await expect(caseDu(page, "mercredi 11 novembre").locator(".dots i")).toHaveCount(1);
  await expect(caseDu(page, "mercredi 11 novembre").locator(".dots .show")).toHaveCount(1);
  await expect(caseDu(page, "mardi 17 novembre").locator(".dots .movie")).toHaveCount(1);
  await expect(caseDu(page, "dimanche 8 novembre").locator(".dots i")).toHaveCount(2);
  await expect(caseDu(page, "mardi 10 novembre").locator(".dots i")).toHaveCount(0);
  // Tout est déjà sur le serveur ce jour-là : les points passent au vert.
  await expect(caseDu(page, "lundi 2 novembre").locator(".dots")).toHaveClass(/done/);
  await expect(caseDu(page, "mercredi 4 novembre").locator(".dots")).not.toHaveClass(/done/);
  // Le nombre de sorties est dit aux lecteurs d'écran.
  await expect(caseDu(page, "mercredi 4 novembre")).toHaveAttribute("aria-label", "mercredi 4 novembre, 3 sorties");

  await caseDu(page, "mercredi 4 novembre").click();
  await expect(caseDu(page, "mercredi 4 novembre")).toHaveAttribute("aria-pressed", "true");
  await expect(caseDu(page, "dimanche 8 novembre")).toHaveAttribute("aria-pressed", "false");
  const jour = page.locator(".agenda .day").first();
  await expect(jour.locator("h2")).toHaveText("Mercredi4 novembre");
  await expect(jour.locator(".title")).toHaveText(["Archipel", "Les Funambules", "Horizon 9"]);
  await expect(carte(page, "Archipel").locator(".line")).toHaveText("S2 · 10 épisodes");
  await expect(carte(page, "Archipel").locator(".tag")).toHaveText("Nouvelle saison");
  await expect(carte(page, "Archipel").locator(".ok")).toBeVisible();
  await expect(carte(page, "Les Funambules").locator(".ok")).toHaveCount(0);
  await expect(carte(page, "Les Funambules").locator(".line")).toHaveText("S3 · E4 · Le Fil");

  // Un jour sans sortie : la liste le dit, puis montre la suite.
  await caseDu(page, "mardi 10 novembre").click();
  await expect(page.locator(".agenda .day").first().locator("h2")).toHaveText("Mardi10 novembre");
  await expect(page.locator(".agenda .day").first()).toContainText("Rien de prévu ce jour-là.");
  await expect(page.locator(".agenda .day").nth(1).locator("h2 b")).toHaveText("Mercredi");
});

test("téléphone : mois suivant, puis retour à aujourd'hui", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "téléphone");
  await ouvrir(page, info, "calendrier");
  await page.getByRole("button", { name: "Mois suivant" }).click();
  await expect(page.locator(".stepper .when")).toHaveText("Décembre 2026");
  // Le premier du mois est choisi ; aujourd'hui n'est plus dans la grille.
  await expect(page.locator(".monthgrid .cell.on .n")).toHaveText("1");
  await expect(page.locator(".monthgrid .cell.today")).toHaveCount(0);
  await expect(page.locator(".card")).toHaveCount(0);
  await page.getByRole("button", { name: "Aujourd'hui" }).click();
  await expect(page.locator(".stepper .when")).toHaveText("Novembre 2026");
  await expect(page.locator(".monthgrid .cell.on .n")).toHaveText("8");
  await page.getByRole("tab", { name: "Films" }).click();
  await expect(page.locator(".card .title")).toHaveText(["Le Cercle de Craie", "Mécanique Céleste"]);
  await expect(caseDu(page, "mercredi 11 novembre").locator(".dots i")).toHaveCount(0);
});

test("ordinateur : la date, Semaine / Mois et le filtre sont dans la barre du haut, sans retour ni recherche", async ({ page }, info) => {
  test.skip(!grand(info), "ordinateur");
  await ouvrir(page, info, "calendrier");
  await expect(page.locator('main > header input[type="search"]')).toHaveCount(0);
  await expect(page.locator("main > header").getByRole("button", { name: "Retour" })).toHaveCount(0);
  // Dans l'ordre : la date et ses flèches au bord gauche du contenu, puis à droite Semaine / Mois et le filtre.
  const fleche = (await page.locator(".stepper .previous").boundingBox())!;
  const milieu = fleche.y + fleche.height / 2;
  let avant = (await page.locator(".calendar :is(.week, .plan)").boundingBox())!.x - 1;
  expect(fleche.x - avant).toBeLessThan(6);
  for (const piece of ["#topbar-tools .stepper", "#topbar-slot .switch", "#topbar-slot [role=tablist]"]) {
    await expect(page.locator(piece)).toBeVisible();
    const b = (await page.locator(piece).boundingBox())!;
    expect(Math.abs(b.y + b.height / 2 - milieu), piece).toBeLessThan(8);
    expect(b.x, piece).toBeGreaterThan(avant);
    avant = b.x + b.width - 1;
  }
  expect(avant).toBeLessThanOrEqual(page.viewportSize()!.width);
  // Les flèches et la date tiennent dans une même pilule, de la hauteur et de l'allure de celles de droite.
  const allure = (s: string) => page.locator(s).evaluate((e) => { const c = getComputedStyle(e); return [Math.round(e.getBoundingClientRect().height), c.backgroundColor, c.borderTopWidth, c.borderTopColor, c.borderTopLeftRadius].join(" | "); });
  expect(await allure("#topbar-tools .stepper")).toBe(await allure("#topbar-slot .switch"));
  // « Aujourd'hui » y prend place sans la faire grandir en hauteur ni bouger la première flèche.
  await page.getByRole("button", { name: "Semaine suivante" }).click();
  const [pilule, retour] = [(await page.locator(".stepper").boundingBox())!, (await page.getByRole("button", { name: "Aujourd'hui" }).boundingBox())!];
  expect(Math.round(pilule.height)).toBe(40);
  expect(retour.x + retour.width).toBeLessThanOrEqual(pilule.x + pilule.width - 3);
  expect((await page.locator(".stepper .previous").boundingBox())!.x).toBe(fleche.x);
  // Il ne reste rien de tout cela dans la page, qui commence par la semaine.
  await expect(page.locator(".calendar .seg, .calendar .stepper, .calendar h1")).toHaveCount(0);
  expect((await page.locator(".calendar .top").boundingBox())!.height).toBe(0);
  // En quittant la page, il s'en va de la barre, et la recherche revient.
  await page.getByRole("button", { name: "Découvrir" }).click();
  await expect(page.locator('main > header input[type="search"]')).toBeVisible();
  await expect(page.locator("#topbar-slot .seg, #topbar-tools .stepper")).toHaveCount(0);
});

test("ordinateur : l'affichage au mois, et un clic sur un jour ouvre sa semaine", async ({ page }, info) => {
  test.skip(!grand(info), "ordinateur");
  await ouvrir(page, info, "calendrier");
  await page.getByRole("button", { name: "Mois", exact: true }).click();
  await expect(page.locator(".stepper .when")).toHaveText("Novembre 2026");
  await expect(page.getByRole("button", { name: "Mois", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".monthgrid .cell")).toHaveCount(42);
  // Tout le mois tient dans la fenêtre.
  const bas = await page.locator(".monthgrid .cell").evaluateAll((els) => Math.max(...els.map((el) => el.getBoundingClientRect().bottom)));
  expect(bas).toBeLessThanOrEqual(page.viewportSize()!.height);
  await expect(page.getByRole("button", { name: /^mercredi 4 novembre/ }).locator(".thumb").first()).toBeVisible();
  // Le filtre vaut aussi pour le mois.
  await page.getByRole("tab", { name: "Films" }).click();
  await expect(page.getByRole("button", { name: /^mercredi 4 novembre/ }).locator(".thumb")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^mardi 3 novembre/ }).locator(".thumb")).toHaveCount(1);
  await page.getByRole("tab", { name: "Tout" }).click();
  await page.getByRole("button", { name: "Mois suivant" }).click();
  await expect(page.locator(".stepper .when")).toHaveText("Décembre 2026");
  await page.getByRole("button", { name: "Aujourd'hui" }).click();
  await page.getByRole("button", { name: /^mercredi 11 novembre/ }).click();
  await expect(page.locator(".stepper .when")).toHaveText("Semaine prochaine");
  await expect(page.getByRole("button", { name: "Semaine", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[data-day="2026-11-11"] .line')).toHaveText("S1 · E9 · 21:00");
});

test("téléphone : le filtre reste dans la page", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "téléphone");
  await ouvrir(page, info, "calendrier");
  await expect(page.locator(".calendar .controls .seg")).toBeVisible();
});

const choisi = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent?.trim() ?? "");

test("téléviseur : toute la semaine est à l'écran dès l'arrivée, et se parcourt aux flèches", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "calendrier");
  await expect(page.locator(".stepper .when")).toHaveText("Cette semaine");
  await expect(page.locator(".week .col")).toHaveCount(7);
  await expect(page.locator(".week .card")).toHaveCount(10);
  await expect(page.locator(".calendar h1")).toHaveCount(0);
  // Rien ne dépasse de l'écran, même le jour le plus chargé : pas de défilement.
  const bords = await page.locator(".week .card, .week .col").evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((b) => ({ bas: b.bottom, droite: b.right })));
  expect(Math.max(...bords.map((b) => b.bas))).toBeLessThanOrEqual(1080);
  expect(Math.max(...bords.map((b) => b.droite))).toBeLessThanOrEqual(1920);
  // La première sortie d'aujourd'hui est sélectionnée.
  expect(await choisi(page)).toBe("Le Cercle de Craie, 1 h 44, Film, Sorti, pas encore sur le serveur");
  // Haut et bas restent dans le jour.
  await touche(page, "ArrowDown");
  expect(await choisi(page)).toBe("Station Polaris, S2 · E6 · 21:00, Banquise");
  await touche(page, "ArrowDown");
  expect(await choisi(page)).toBe("Station Polaris, S2 · E6 · 21:00, Banquise");
  // Gauche et droite changent de jour, à la même hauteur si possible, sinon sur sa dernière sortie.
  await touche(page, "ArrowLeft");
  expect(await choisi(page)).toBe("Le Gardien des Marées, S1 · E8 · 21:00, La Digue, Disponible");
  await touche(page, "ArrowLeft", 3);
  expect(await choisi(page)).toMatch(/^Archipel, /);
  await touche(page, "ArrowDown", 2);
  expect(await choisi(page)).toMatch(/^Horizon 9, /);
  await touche(page, "ArrowRight");
  expect(await choisi(page)).toMatch(/^Eclipse Totale, /);
  // De la première sortie d'un jour, haut mène à la barre ; bas revient où l'on était.
  await touche(page, "ArrowUp");
  expect(await page.evaluate(() => !!document.activeElement?.closest(".top"))).toBe(true);
  await touche(page, "ArrowDown");
  expect(await choisi(page)).toMatch(/^Eclipse Totale, /);
});

test("téléviseur : au bout de la semaine, droite passe à la suivante et gauche en revient", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "calendrier");
  await touche(page, "ArrowRight");
  await expect(page.locator(".stepper .when")).toHaveText("Semaine prochaine");
  expect(await choisi(page)).toBe("Station Polaris, S2 · E7 · 20:00, Le Phare");
  await touche(page, "ArrowLeft");
  await expect(page.locator(".stepper .when")).toHaveText("Cette semaine");
  expect(await choisi(page)).toBe("Le Cercle de Craie, 1 h 44, Film, Sorti, pas encore sur le serveur");
  // À la semaine d'aujourd'hui, gauche depuis le premier jour rejoint le menu, comme partout.
  await touche(page, "ArrowLeft", 6);
  expect(await choisi(page)).toMatch(/^Station Polaris, S2 · E5/);
  await touche(page, "ArrowLeft");
  await expect(page.locator(".stepper .when")).toHaveText("Cette semaine");
  expect(await page.evaluate(() => !!document.activeElement?.closest("aside"))).toBe(true);
});

test("téléviseur : l'affichage au mois, et OK sur un jour ouvre sa semaine", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "calendrier");
  await page.getByRole("button", { name: "Mois", exact: true }).focus();
  await touche(page, "Enter");
  await expect(page.locator(".stepper .when")).toHaveText("Novembre 2026");
  await expect(page.getByRole("button", { name: "Mois", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".monthgrid .cell")).toHaveCount(42);
  // Tout le mois à l'écran, les affiches dans les cases.
  const bas = await page.locator(".monthgrid .cell").evaluateAll((els) => Math.max(...els.map((el) => el.getBoundingClientRect().bottom)));
  expect(bas).toBeLessThanOrEqual(1080);
  await expect(page.getByRole("button", { name: /^mercredi 4 novembre/ }).locator(".thumb")).toHaveCount(3);
  await expect(page.getByRole("button", { name: /^mardi 10 novembre/ }).locator(".thumb")).toHaveCount(0);
  // La sélection est restée sur « Mois » ; bas va à aujourd'hui.
  expect(await choisi(page)).toBe("Mois");
  await touche(page, "ArrowDown");
  expect(await choisi(page)).toBe("dimanche 8 novembre, 2 sorties");
  await touche(page, "ArrowLeft", 4);
  expect(await choisi(page)).toBe("mercredi 4 novembre, 3 sorties");
  await touche(page, "ArrowDown");
  expect(await choisi(page)).toBe("mercredi 11 novembre, 1 sortie");
  // OK : la semaine de ce jour, sa première sortie sélectionnée.
  await touche(page, "Enter");
  await expect(page.locator(".stepper .when")).toHaveText("Semaine prochaine");
  await expect(page.locator(".week .col")).toHaveCount(7);
  expect(await choisi(page)).toBe("Le Gardien des Marées, S1 · E9 · 21:00, Ressac");
});

test("téléviseur : sous la dernière ligne du mois, bas passe au mois suivant", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "calendrier");
  await page.getByRole("button", { name: "Mois", exact: true }).focus();
  await touche(page, "Enter");
  await touche(page, "ArrowDown", 5);
  expect(await choisi(page)).toBe("dimanche 6 décembre");
  await touche(page, "ArrowDown");
  await expect(page.locator(".stepper .when")).toHaveText("Décembre 2026");
  expect(await choisi(page)).toBe("mardi 1 décembre");
});

test("téléviseur : rien de prévu, la semaine reste affichée et la flèche suivante est sélectionnée", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "calendrier&calendriervide");
  await expect(page.locator(".week .col")).toHaveCount(7);
  await expect(page.getByText("Rien de prévu cette semaine.")).toBeVisible();
  expect(await choisi(page)).toBe("Semaine suivante");
});

test("télé : les étiquettes tiennent en un mot, le nom complet reste lu à voix haute", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await page.setViewportSize({ width: 1280, height: 720 }); // la page d'un téléviseur
  await ouvrir(page, info, "calendrier");
  await expect(carte(page, "Archipel").locator(".tag")).toHaveText("Nouvelle");
  await expect(carte(page, "Archipel")).toHaveAttribute("aria-label", /Nouvelle saison/);
  await expect(carte(page, "Horizon 9").locator(".tag")).toHaveText("Final");
  await expect(carte(page, "Terminus Sud").locator(".tag")).toHaveText("Nouveauté");
  await expect(carte(page, "Les Vents d'Ardoise").locator(".tag")).toHaveText("Film");
  // Aucune étiquette n'est coupée, même avec une police large : chaque mot est étiré jusqu'à 0,74 em par lettre, pour
  // que le test ne dépende pas de la police de la machine (celle de l'ordinateur est étroite, celle de Linux large).
  await page.locator(".week .tag").evaluateAll((tags) => {
    for (const tag of tags as HTMLElement[]) {
      const range = document.createRange();
      range.selectNodeContents(tag);
      const letters = tag.textContent!.length;
      const wide = 0.74 * parseFloat(getComputedStyle(tag).fontSize);
      tag.style.letterSpacing = `${Math.max(0, wide - range.getBoundingClientRect().width / letters)}px`;
    }
  });
  for (const tag of await page.locator(".week .tag").all()) expect(await tag.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

for (const nouveau of ["n'en a pas", "ne répond pas"]) test(`changer de serveur : le calendrier du serveur quitté ne reste pas quand le nouveau ${nouveau}`, async ({ page }, info) => {
  const type = appareil(info);
  test.skip(type === "tv", "même code qu'à l'ordinateur");
  const telephone = type === "telephone";
  // Plex a un Maku Server avec le calendrier ; Emby n'en a pas, ou le sien est en panne (deuxième demande).
  if (nouveau === "ne répond pas") {
    await page.addInitScript(() => {
      let appels = 0;
      (window as unknown as { __demoHooks: unknown }).__demoHooks = { calendar: { error: () => (++appels === 2 ? "panne" : null) } };
    });
  }
  await page.goto(`/?demo=vide&deconnecte&souvenir&premier&calendrierplex${telephone ? "&device=phone" : ""}`);
  const choisir = (serveur: string) => page.locator(`.server-btn.${serveur}`).click();
  const quitter = async () => {
    await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).goTop({ name: "settings", page: "account" }));
    await page.getByRole("button", { name: "Changer de serveur" }).click();
    // Téléphone : un second toucher confirme.
    if (telephone) await page.getByRole("button", { name: /Changer de serveur|Confirmer/ }).click();
  };
  const menu = async () => {
    if (telephone) await page.locator("nav.tabs button", { hasText: "Biblio" }).click();
    return telephone ? page.locator("button.library", { hasText: "Calendrier" }) : page.getByRole("button", { name: "Calendrier" });
  };
  const bibliotheque = telephone ? page.locator("button.library", { hasText: "Films" }) : page.locator("button.item", { hasText: "Films" });

  await choisir("plex");
  await page.locator("main").waitFor();
  await (await menu()).click();
  await expect(page.locator(".calendar")).toBeVisible();
  await quitter();

  await choisir("emby");
  await page.locator("main").waitFor();
  const entree = await menu();
  await expect(bibliotheque.first()).toBeVisible();
  await page.waitForTimeout(800);
  await expect(entree).toHaveCount(0);
  await quitter();

  // De retour sur Plex, il revient.
  await choisir("plex");
  await page.locator("main").waitFor();
  await expect(await menu()).toBeVisible();
});

test("changer de serveur : une réponse tardive du serveur quitté ne ramène pas son calendrier", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "une fois suffit");
  await page.addInitScript(() => {
    // Le calendrier de Plex répond après le changement de serveur ; celui d'Emby, qui n'en a pas, aussitôt.
    let appels = 0;
    (window as unknown as { __demoHooks: unknown }).__demoHooks = { calendar: { delay: () => (appels++ ? 0 : 2500) } };
  });
  await page.goto("/?demo=vide&calendrier");
  await page.locator("main").waitFor();
  await page.evaluate(async () => {
    const { nav } = await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string);
    nav.serverId = "emby:demo";
  });
  await page.waitForTimeout(3200);
  await expect(page.getByRole("button", { name: "Calendrier" })).toHaveCount(0);
});

test("fenêtre étroite : la semaine passe en programme, un jour par ligne, sans texte coupé", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "ordinateur");
  await page.setViewportSize({ width: 1280, height: 1000 });
  await ouvrir(page, info, "calendrier");
  const jours = page.locator(".plan .slot");
  await expect(jours.locator("h2")).toHaveText(["lun2", "mar3", "mer4", "jeu5", "ven6", "sam7", "dim8"]);
  await expect(page.locator(".week")).toHaveCount(0);
  await expect(page.locator(".plan .slot.today h2")).toHaveText("dim8");
  await expect(jours.nth(2).locator(".title")).toHaveText(["Archipel", "Les Funambules", "Horizon 9"]);
  await expect(jours.nth(2).locator(".tag")).toHaveText(["Nouvelle saison", "Final de saison"]);
  await expect(jours.nth(2).locator(".row").first().locator(".line")).toHaveText("S2 · 10 épisodes · 09:00");
  // Une demi-fenêtre, puis plus petit encore : rien n'est coupé, rien ne dépasse, même un titre très long.
  await jours.nth(2).locator(".title").first().evaluate((el) => (el.textContent = "Les Nouvelles Aventures extraordinaires de l'Archipel oublié"));
  for (const width of [1280, 960, 720]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.waitForTimeout(200);
    const coupes = await page.locator(".plan :is(.title, .line, .tag)").evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent));
    expect(coupes, `à ${width} px`).toEqual([]);
    const droite = await page.locator(".plan .row").evaluateAll((els) => Math.max(...els.map((el) => el.getBoundingClientRect().right)));
    expect(droite).toBeLessThanOrEqual(width);
  }
  // Agrandie, elle reprend ses colonnes ; réduite, le programme.
  await page.setViewportSize({ width: 1600, height: 1000 });
  await expect(page.locator(".week .col")).toHaveCount(7);
  await expect(page.locator(".plan")).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 1000 });
  await expect(jours).toHaveCount(7);
});

test("fenêtre étroite : juste à la limite, l'affichage n'hésite pas entre programme et colonnes", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "ordinateur");
  await page.setViewportSize({ width: 1600, height: 1000 });
  await ouvrir(page, info, "calendrier");
  const place = () => page.locator(".calendar").evaluate((el) => { const s = getComputedStyle(el); return el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight); });
  const pour = async (voulu: number) => {
    await page.setViewportSize({ width: page.viewportSize()!.width + Math.round(voulu - (await place())), height: 1000 });
    await page.waitForTimeout(200);
  };
  await pour(1125);
  await expect(page.locator(".week")).toBeVisible();
  await pour(1110);
  await expect(page.locator(".plan")).toBeVisible();
  // Les quelques pixels d'une barre de défilement ne suffisent pas à revenir aux colonnes.
  await pour(1125);
  await expect(page.locator(".plan")).toBeVisible();
  await pour(1160);
  await expect(page.locator(".week")).toBeVisible();
});

test("fenêtre étroite : un jour vide a le même panneau que les autres, moins haut, et le mois y ramène au jour choisi", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "ordinateur");
  await page.setViewportSize({ width: 1000, height: 480 });
  await ouvrir(page, info, "calendrier");
  // Un jour du bas de la semaine, plus bas que l'écran.
  await page.getByRole("button", { name: "Mois", exact: true }).click();
  await page.locator(".posters .cell.today").click();
  await expect(page.locator('.plan [data-day="2026-11-08"] .row').first()).toBeInViewport({ ratio: 0.9 });
  await page.getByRole("tab", { name: "Films" }).click();
  const vide = page.locator(".plan .slot.bare").first();
  await expect(vide).toContainText("Rien de prévu");
  const plein = page.locator(".plan .slot:not(.bare):not(.today)").first();
  const allure = (l: typeof vide) => l.evaluate((el) => { const s = getComputedStyle(el); const { x, width } = el.getBoundingClientRect(); return [s.backgroundColor, s.borderRadius, x, width]; });
  expect(await allure(vide)).toEqual(await allure(plein));
  expect((await allure(vide))[0]).not.toBe("rgba(0, 0, 0, 0)");
  // Sa date est au même endroit et à la même taille, et il reste plus bas qu'un jour plein.
  const date = async (l: typeof vide) => { const b = (await l.locator("h2 b").boundingBox())!; return [b.x, b.width, b.height]; };
  expect(await date(vide)).toEqual(await date(plein));
  expect((await vide.boundingBox())!.height).toBeLessThan((await plein.boundingBox())!.height);
});

test("fenêtre étroite : une ligne du programme ouvre la fiche du titre", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "ordinateur");
  await ouvrir(page, info, "calendrier");
  await page.locator(".plan button.row", { hasText: "Archipel" }).click();
  await expect(page.locator(".calendar")).toHaveCount(0);
});

test("le mois en affiches : le liseré vert d'une sortie disponible est entier, pas réduit à deux coins", async ({ page }, info) => {
  test.skip(appareil(info) === "telephone", "ordinateur et téléviseur");
  await ouvrir(page, info, "calendrier");
  await page.getByRole("button", { name: "Mois", exact: true }).click();
  const pretes = page.locator(".posters .thumb.ready");
  await expect(pretes.first()).toBeVisible();
  // La place laissée sous chaque affiche, avant que la case ne coupe, contre la hauteur de son liseré.
  const mesures = await pretes.evaluateAll((els) =>
    els.map((el) => ({
      place: el.closest(".thumbs")!.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom,
      lisere: parseFloat(getComputedStyle(el).boxShadow.match(/0px ([\d.]+)px/)?.[1] ?? "0"),
    })),
  );
  for (const m of mesures) {
    expect(m.lisere).toBeGreaterThan(0);
    expect(m.place).toBeGreaterThanOrEqual(m.lisere - 0.1);
  }
});

test("le mois en affiches : elles sont toujours entières, et les sorties qui ne tiennent pas sont comptées", async ({ page }, info) => {
  test.skip(appareil(info) === "telephone", "ordinateur et téléviseur");
  await ouvrir(page, info, "calendrier");
  await page.getByRole("button", { name: "Mois", exact: true }).click();
  const mercredi = page.getByRole("button", { name: /^mercredi 4 novembre/ }); // trois sorties
  const vues: number[] = [];
  for (const [width, height] of appareil(info) === "pc" ? [[1920, 700], [1500, 950], [960, 1000], [720, 1200], [1920, 700]] : [[page.viewportSize()!.width, page.viewportSize()!.height]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(250);
    const coupees = await page.locator(".posters .thumb").evaluateAll((els) =>
      els.filter((el) => {
        const [a, c] = [el.getBoundingClientRect(), el.closest(".thumbs")!.getBoundingClientRect()];
        return a.width < 20 || Math.abs(a.height / a.width - 1.5) > 0.05 || a.right > c.right + 0.5 || a.bottom > c.bottom + 0.5;
      }).length,
    );
    expect(coupees, `à ${width} px`).toBe(0);
    const affiches = await mercredi.locator(".thumb").count();
    expect(affiches).toBeGreaterThan(0);
    if (affiches < 3) await expect(mercredi.locator(".more")).toHaveText(`+${3 - affiches}`);
    else await expect(mercredi.locator(".more")).toHaveCount(0);
    vues.push(affiches);
  }
  // Une grande fenêtre basse les montre toutes, une moyenne deux, une étroite une seule ; agrandie de nouveau, elles reviennent.
  if (appareil(info) === "pc") expect(vues).toEqual([3, 2, 1, 1, 3]);
  // Un jour d'une seule sortie n'a pas de compteur.
  await expect(page.getByRole("button", { name: /^mardi 3 novembre/ }).locator(".more")).toHaveCount(0);
});

test("le mois : vert ce qui est sur le serveur, orange ce qui est sorti mais manque, rien pour ce qui est à venir", async ({ page }, info) => {
  await ouvrir(page, info, "calendrier");
  const telephone = appareil(info) === "telephone";
  if (!telephone) await page.getByRole("button", { name: "Mois", exact: true }).click();
  else await page.locator(".monthgrid .cell:not(.out)", { has: page.locator(".n", { hasText: /^4$/ }) }).click();
  const etat = (titre: string) =>
    telephone
      ? page.locator(".agenda .row", { hasText: titre }).first().evaluate((el) => getComputedStyle(el, "::before").backgroundColor)
      : page.locator(`.posters .thumb[title^="${titre}"]`).last().evaluate((el) => getComputedStyle(el).boxShadow);
  const [vert, orange] = ["rgb(70, 192, 138)", "rgb(255, 197, 107)"];
  // Un épisode diffusé il y a quatre jours, toujours absent ; un film sorti le jour même ; une sortie de la semaine suivante.
  await expect.poll(() => etat("Les Funambules")).toContain(orange);
  await expect.poll(() => etat("Eclipse Totale")).toContain(vert);
  await expect.poll(() => etat("Le Cercle de Craie")).toContain(orange);
  const venir = await etat("Mécanique Céleste");
  expect(venir).not.toContain(orange);
  expect(venir).not.toContain(vert);
  if (telephone) await expect(page.locator(".agenda .row", { hasText: "Les Funambules" }).first()).toHaveAttribute("aria-label", /Sorti, pas encore sur le serveur$/);
  else await expect(page.locator('.posters .thumb[title^="Les Funambules"]')).toHaveAttribute("title", "Les Funambules · Sorti, pas encore sur le serveur");
});

test("la semaine : une horloge orange sur ce qui est sorti mais manque, à la place de la coche verte", async ({ page }, info) => {
  await ouvrir(page, info, "calendrier");
  for (const width of appareil(info) === "pc" ? [1600, 1000] : [null]) {
    if (width) await page.setViewportSize({ width, height: 1000 });
    if (appareil(info) === "telephone") await page.locator(".monthgrid .cell:not(.out)", { has: page.locator(".n", { hasText: /^4$/ }) }).click();
    const sortie = (titre: string) => page.locator(".card", { hasText: titre }).first();
    const absent = sortie("Les Funambules").locator(".mark");
    await expect(absent).toHaveAttribute("title", "Sorti, pas encore sur le serveur");
    await expect(absent).toHaveCSS("background-color", "rgb(255, 197, 107)");
    const la = sortie("Archipel").locator(".mark");
    await expect(la).toHaveCSS("background-color", "rgb(70, 192, 138)");
    // Même pastille, à la même place sur sa carte. (En colonnes, « Les Funambules » est une ligne : une affiche sert ici.)
    const attendu = (await page.locator(".week .mini").count()) ? sortie("Le Cercle de Craie").locator(".mark.late") : absent;
    const place = async (m: typeof la) => m.evaluate((el) => { const [b, c] = [el.getBoundingClientRect(), el.closest(".card")!.getBoundingClientRect()]; return [Math.round(c.right - b.right), b.width, b.height]; });
    // (La semaine peut se redessiner juste après un changement de largeur : la mesure est alors reprise.)
    await expect(async () => {
      const [a, b] = [await place(attendu), await place(la)];
      expect(a[1]).toBeGreaterThan(0);
      expect(a).toEqual(b);
    }).toPass({ timeout: 5000 });
    // L'épisode de ce soir n'est pas encore sorti.
    await expect(page.locator(".card", { hasText: "E6" }).last().locator(".mark")).toHaveCount(0);
  }
});

test("la semaine : la première sortie du jour en affiche, les suivantes en lignes, sauf au téléviseur", async ({ page }, info) => {
  test.skip(appareil(info) === "telephone", "ordinateur, tablette et téléviseur");
  const tv = appareil(info) === "tv";
  if (!tv) await page.setViewportSize({ width: 1600, height: 900 });
  await ouvrir(page, info, "calendrier");
  const mercredi = colonne(page, 2);
  await expect(mercredi.locator(".card")).toHaveCount(3);
  await expect(mercredi.locator(".tile")).toHaveCount(tv ? 3 : 1);
  await expect(mercredi.locator(".mini")).toHaveCount(tv ? 0 : 2);
  await expect(mercredi.locator(".tile .meta .title")).toHaveCount(tv ? 3 : 1);
  if (tv) return;
  // Trois sorties le même jour n'allongent pas la semaine de deux affiches de plus ; les colonnes restent alignées.
  const affiche = (await mercredi.locator(".tile").boundingBox())!.height;
  const hauteurs = await page.locator(".week .col").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
  expect(new Set(hauteurs).size).toBe(1);
  expect(hauteurs[0]).toBeLessThan(affiche * 2.2);
  // Rien ne se perd : l'épisode, l'heure, l'étiquette et la pastille.
  const [funambules, horizon] = [mercredi.locator(".mini").nth(0), mercredi.locator(".mini").nth(1)];
  await expect(funambules.locator(".line > span")).toHaveText(["S3 · E4", "18:00"]);
  await expect(funambules.locator(".mark.late")).toBeVisible();
  await expect(horizon.locator(".tag")).toHaveText("Final");
  await expect(horizon).toHaveAttribute("aria-label", /Final de saison/);
  await expect(horizon.locator(".mark.ok")).toBeVisible();
  // Les colonnes les plus étroites, avec un titre trop long : tout reste dans la ligne.
  await page.setViewportSize({ width: 1440, height: 900 });
  await horizon.locator(".title").evaluate((e) => (e.textContent = "Les Extraordinaires Aventures de la Constellation Perdue"));
  for (const ligne of [funambules, horizon]) {
    const dehors = await ligne.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [...el.querySelectorAll(".thumb, .mark, .title, .line > span, .tag")].filter((x) => {
        const b = x.getBoundingClientRect();
        return b.left < r.left || b.right > r.right || b.top < r.top || b.bottom > r.bottom;
      }).length;
    });
    expect(dehors).toBe(0);
    expect(await ligne.locator(".tag").evaluateAll((els) => els.every((e) => e.scrollWidth <= e.clientWidth))).toBe(true);
    // La pastille reste dans le coin de la petite affiche, même quand le texte agrandit la ligne.
    const coin = await ligne.evaluate((el) => { const [m, a] = [".mark", ".thumb"].map((s) => el.querySelector(s)!.getBoundingClientRect()); return [a.right - m.right, a.bottom - m.bottom].map(Math.round); });
    expect(coin).toEqual([3, 3]);
  }
  // Elle ouvre la fiche du titre, comme une affiche.
  await funambules.click();
  await expect(page.locator(".week")).toHaveCount(0);
});
