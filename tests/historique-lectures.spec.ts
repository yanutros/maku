// Tableau de bord Plex : périodes jusqu'au début, processeur et mémoire, et l'historique des lectures d'un utilisateur,
// d'un titre ou de tout le serveur.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

const bloc = (page: Page, titre: string) => page.locator(".block").filter({ has: page.getByRole("heading", { name: titre, exact: true }) });
const lignes = (page: Page) => page.locator("tbody tr");
const periode = (page: Page, titre: string) => bloc(page, titre).getByRole("combobox").last();

async function tableauDeBord(page: Page, info: TestInfo) {
  test.skip(["tv"].includes(appareil(info)), "pas d'administration au téléviseur");
  await ouvrir(page, info, "vide&admin");
  if (appareil(info) === "telephone") {
    await page.locator("nav.tabs button", { hasText: "Bibliothèques" }).click();
    await page.locator("button.library", { hasText: "Dashboard" }).click();
  } else await page.locator("button.item", { hasText: "Dashboard" }).click();
  await expect(page.locator(".user").first()).toBeVisible();
}

test("périodes : 7, 30 et 90 jours, 12 mois et depuis le début, partout", async ({ page }, info) => {
  await tableauDeBord(page, info);
  for (const titre of ["Historique de lecture", "Top des utilisateurs", "Les plus lus"]) {
    await expect(periode(page, titre).locator("option")).toHaveText(["7 derniers jours", "30 derniers jours", "90 derniers jours", "12 derniers mois", "Depuis le début"]);
  }
  // Les plus lus suivent la période et l'utilisateur.
  const artiste = bloc(page, "Les plus lus").locator(".band").nth(2).locator(".plays").first();
  await expect(artiste).toHaveText("6 lectures");
  await periode(page, "Les plus lus").selectOption({ label: "Depuis le début" });
  await expect(artiste).toHaveText("90 lectures");
  await bloc(page, "Les plus lus").getByRole("combobox").first().selectOption({ label: "Hugo" });
  await expect(bloc(page, "Les plus lus").locator(".band").nth(2)).toContainText("Rien sur cette période");
});

test("processeur et mémoire du serveur ; historique par type de média", async ({ page }, info) => {
  await tableauDeBord(page, info);
  await expect(bloc(page, "Processeur").locator(".legend")).toContainText(/Plex Media Server.*Système.*Moyennes : Plex [\d,]+ % · système \d+ %/);
  await expect(bloc(page, "Mémoire").locator("path")).toHaveCount(2);
  const barres = bloc(page, "Historique de lecture").locator("rect:not(.hit)");
  const toutes = await barres.count();
  await bloc(page, "Historique de lecture").getByRole("combobox").first().selectOption({ label: "Films" });
  await expect.poll(() => barres.count()).toBeLessThan(toutes);
  await expect(barres.first()).toBeVisible();
});

test("un utilisateur : son historique, sur la période choisie, et les choix retrouvés au retour", async ({ page }, info) => {
  await tableauDeBord(page, info);
  await periode(page, "Top des utilisateurs").selectOption({ label: "90 derniers jours" });
  await page.locator(".user", { hasText: "Hugo" }).locator(".user-head").click();
  if (appareil(info) !== "telephone") await expect(page.getByRole("heading", { name: "Historique de lecture" })).toBeVisible();
  const choix = page.locator(".head").getByRole("combobox");
  await expect(choix.nth(1).locator("option:checked")).toHaveText("Hugo");
  await expect(choix.nth(2).locator("option:checked")).toHaveText("90 derniers jours");
  await expect(lignes(page).first()).toBeVisible();
  expect(new Set(await page.locator("td.user").allTextContents())).toEqual(new Set(["Hugo"]));
  await expect(page.locator("td.what", { hasText: /· S01E01 · Épisode 1/ }).first()).toBeVisible();
  // Une seule bibliothèque.
  await choix.first().selectOption({ label: "Films" });
  await expect(page.locator("td.what", { hasText: "S01E01" })).toHaveCount(0);
  if (appareil(info) !== "telephone") {
    await expect(page.locator("button.item.active")).toHaveText(/Dashboard/);
    expect(new Set(await page.locator("td.kind").allTextContents())).toEqual(new Set(["Film"]));
    await expect(page.locator("td.device").first()).toHaveText("Salon");
    await expect(page.locator("td.platform").first()).toHaveText("Android");
  }
  // La fiche d'un film, puis retour : mêmes choix.
  await page.locator("td.what button").first().click();
  await expect(page.locator("table")).toHaveCount(0);
  await page.goBack();
  await expect(choix.first().locator("option:checked")).toHaveText("Films");
  await page.goBack();
  await expect(periode(page, "Top des utilisateurs").locator("option:checked")).toHaveText("90 derniers jours");
});

test("historique complet : la suite arrive en descendant", async ({ page }, info) => {
  await tableauDeBord(page, info);
  await periode(page, "Historique de lecture").selectOption({ label: "Depuis le début" });
  await page.getByRole("button", { name: "Voir l'historique complet" }).click();
  await expect(page.locator(".name")).toContainText("245 lectures");
  await expect(lignes(page)).toHaveCount(100);
  for (const n of [200, 245]) {
    await lignes(page).last().scrollIntoViewIfNeeded();
    await expect(lignes(page)).toHaveCount(n);
  }
  const deborde = await page.locator(".content").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(deborde).toBeLessThanOrEqual(0);
});

test("un titre : le nombre de lectures ouvre leur détail, l'affiche ouvre la fiche", async ({ page }, info) => {
  await tableauDeBord(page, info);
  const films = bloc(page, "Les plus lus").locator(".band").first().locator(".rank");
  const titre = (await films.nth(0).locator(".title").textContent())!;
  const compte = async (n: number) => parseInt((await films.nth(n).locator(".plays").textContent())!);
  // Le compteur de Plex dépasse parfois son historique : c'est dit, au lieu de laisser croire à un oubli.
  const annonce = await compte(0);
  await films.nth(0).locator(".plays").click();
  await expect(page.getByRole("heading", { name: titre })).toBeVisible();
  await expect(lignes(page)).toHaveCount(annonce - 3);
  await expect(page.locator(".note")).toContainText(`Plex compte ${annonce} lectures, mais n'en garde que ${annonce - 3}`);
  await page.locator(".head").getByRole("combobox").first().selectOption({ label: "Camille" });
  await expect(page.locator(".note")).toHaveCount(0);
  await page.goBack();
  await films.nth(1).locator(".plays").click();
  await expect(lignes(page).first()).toBeVisible();
  await expect(page.locator(".note")).toHaveCount(0);
  await page.goBack();
  await films.nth(0).locator(".open").click();
  await expect(page.locator("table")).toHaveCount(0);
  await expect(page.getByText(titre).first()).toBeVisible();
});

test("tri : un clic sur une colonne range toute la liste, le suivant l'inverse", async ({ page }, info) => {
  test.skip(appareil(info) === "telephone", "pas d'en-têtes de colonnes au téléphone");
  await tableauDeBord(page, info);
  await periode(page, "Historique de lecture").selectOption({ label: "Depuis le début" });
  await page.getByRole("button", { name: "Voir l'historique complet" }).click();
  await expect(lignes(page)).toHaveCount(100);
  const colonne = (nom: string) => page.getByRole("columnheader", { name: nom, exact: true });
  const premieres = async (classe: string) => (await page.locator("td." + classe).allTextContents()).slice(0, 40);
  await expect(colonne("Vu")).toHaveAttribute("aria-sort", "descending");
  const recente = (await premieres("when"))[0];

  // La lecture la plus ancienne n'est pas dans la première page : elle arrive pourtant en tête.
  await colonne("Vu").getByRole("button").click();
  await expect(colonne("Vu")).toHaveAttribute("aria-sort", "ascending");
  await expect(page.locator("td.when").first()).toContainText("2025");
  await colonne("Vu").getByRole("button").click();
  await expect(page.locator("td.when").first()).toHaveText(recente);

  await colonne("Titre").getByRole("button").click();
  await expect(colonne("Vu")).not.toHaveAttribute("aria-sort");
  await expect(lignes(page)).toHaveCount(100);
  const titres = await premieres("what");
  // Dans l'ordre naturel : « Titre 2 » avant « Titre 10 ».
  expect(titres).toEqual([...titres].sort(new Intl.Collator("fr", { numeric: true, sensitivity: "base" }).compare));
  await colonne("Titre").getByRole("button").click();
  await expect(colonne("Titre")).toHaveAttribute("aria-sort", "descending");
  expect((await premieres("what"))[0].localeCompare(titres[0], "fr")).toBeGreaterThan(0);

  for (const [nom, classe, debut, fin] of [["Type", "kind", "Épisode", "Morceau"], ["Utilisateur", "user", "Camille", "Hugo"], ["Lecteur", "device", "Bureau", "Salon"], ["Plateforme", "platform", "Android", "Windows"]]) {
    await colonne(nom).getByRole("button").click();
    await expect(page.locator("td." + classe).first()).toHaveText(debut);
    await colonne(nom).getByRole("button").click();
    await expect(page.locator("td." + classe).first()).toHaveText(fin);
  }
  // La suite vient toujours en descendant, et le tri reste avec un autre choix.
  await lignes(page).last().scrollIntoViewIfNeeded();
  await expect(lignes(page)).toHaveCount(200);
  await page.locator(".head").getByRole("combobox").nth(1).selectOption({ label: "Hugo" });
  await expect(colonne("Plateforme")).toHaveAttribute("aria-sort", "descending");
  await expect(page.locator("td.user").first()).toHaveText("Hugo");
});

test("tuiles côte à côte : même hauteur, courbes alignées", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "deux colonnes");
  await tableauDeBord(page, info);
  // Large : les trois menus tiennent à côté du titre. Plus étroit : ils passent dessous, et rien ne se décale.
  for (const width of [2000, 1400]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const [a, b] of [["Débit", "Processeur"], ["Mémoire", "Historique de lecture"]]) {
      const boites = async () => {
        const [p, q] = [await bloc(page, a).boundingBox(), await bloc(page, b).boundingBox()];
        const [c, d] = [await bloc(page, a).locator(".chart").boundingBox(), await bloc(page, b).locator(".chart").boundingBox()];
        const [g, h] = [await bloc(page, a).locator("h3").boundingBox(), await bloc(page, b).locator("h3").boundingBox()];
        return [p!.y - q!.y, p!.height - q!.height, c!.y - d!.y, c!.height - d!.height, g!.y - h!.y].map(Math.round);
      };
      await expect.poll(boites).toEqual([0, 0, 0, 0, 0]);
    }
    const tete = await bloc(page, "Historique de lecture").locator(".block-head").boundingBox();
    if (width === 2000) expect(tete!.height).toBeLessThan(60);
  }
});

test("les plus lus : le premier en vedette sur son image, les suivants comparés à lui", async ({ page }, info) => {
  await tableauDeBord(page, info);
  const films = bloc(page, "Les plus lus").locator(".band").first();
  await films.scrollIntoViewIfNeeded();
  await expect(films.locator(".scene img")).toBeVisible();
  await expect(films.locator(".number")).toHaveText(["1", "2", "3", "4", "5"]);
  const nombres = (await films.locator(".plays b").allTextContents()).map(Number);
  expect(nombres).toEqual([...nombres].sort((a, b) => b - a));
  // Chaque barre vaut la part du titre par rapport au premier, une fois l'entrée jouée.
  const parts = () => films.locator(".bar").evaluateAll((l) => l.map((b) => Math.round((b.firstElementChild!.getBoundingClientRect().width / b.getBoundingClientRect().width) * 100)));
  await expect.poll(parts).toEqual(nombres.slice(1).map((n) => Math.round((n / nombres[0]) * 100)));
  await expect(films.locator(".rank").last()).toHaveCSS("opacity", "1");
  // La vedette est plus grande que les autres.
  const large = async (n: number) => (await films.locator(".open").nth(n).boundingBox())!.width;
  expect(await large(0)).toBeGreaterThan((await large(1)) * 1.2);
  // Un artiste sans photo garde son initiale ; rien ne dépasse de la page.
  await expect(bloc(page, "Les plus lus").locator(".band").nth(2).locator(".initial")).toHaveText("M");
  expect(await page.locator(".content").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  // Au téléphone, les suivants défilent de côté.
  if (appareil(info) === "telephone") expect(await films.locator(".others").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0);
});
