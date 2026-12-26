// Un seul bouton porte du texte dans une rangée d'actions : le principal (Lire, Reprendre, Continuer, Demander).
// Les autres sont des icônes rondes, avec leur nom pour les lecteurs d'écran et en infobulle.
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { appareil, navigation, ouvrir } from "./outils";

async function unSeulTexte(rangee: Locator, noms: string[]) {
  await expect(rangee).toBeVisible();
  const boutons = await rangee.locator(".btn:visible").evaluateAll((els) =>
    els.map((el) => {
      const b = el.getBoundingClientRect();
      return { texte: (el.textContent ?? "").trim(), nom: el.getAttribute("aria-label") ?? "", bulle: el.getAttribute("title") ?? "", l: Math.round(b.width), h: Math.round(b.height), rayon: getComputedStyle(el).borderTopLeftRadius };
    }),
  );
  expect(boutons.filter((b) => b.texte).length, JSON.stringify(boutons)).toBe(1);
  expect(boutons[0].texte, "le bouton principal est le premier").not.toBe("");
  for (const b of boutons.filter((x) => !x.texte)) {
    expect(b.l, `rond : ${b.nom}`).toBe(b.h);
    expect(b.rayon).toBe("50%");
    expect(b.nom || b.bulle, "une icône seule a un nom").not.toBe("");
  }
  for (const nom of noms) {
    const b = boutons.find((x) => x.nom === nom);
    expect(b, `bouton « ${nom} »`).toBeTruthy();
    expect(b!.texte).toBe("");
    expect(b!.bulle).toBe(nom);
  }
}

async function versMangas(page: Page, info: TestInfo) {
  if (appareil(info) === "telephone") {
    await navigation(page);
    await page.locator("nav.tabs button", { hasText: "Biblio" }).click();
    await page.locator("button.library", { hasText: "Mangas" }).click();
  } else await page.locator("button.item", { hasText: "Mangas" }).click();
}

test("Accueil : « Plus d'infos » est une icône ronde à côté de Reprendre", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de bandeau à boutons au téléviseur");
  await ouvrir(page, info, "accueil");
  await unSeulTexte(page.locator(".hero .actions").first(), ["Plus d'infos"]);
});

test("Fiche d'un film : la bande-annonce est une icône ronde, comme ses voisins", async ({ page }, info) => {
  await ouvrir(page, info, "fiche");
  await unSeulTexte(page.locator(".actions").first(), ["Bande-annonce"]);
});

test("Fiche Seerr : bande-annonce et signalement en icônes rondes à côté de Demander", async ({ page }, info) => {
  await ouvrir(page, info, "seerr");
  await unSeulTexte(page.locator(".actions").first(), ["Bande-annonce"]);
});

test("Livres : « Fiche » est une icône ronde à côté de Continuer", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavita");
  await versMangas(page, info);
  await unSeulTexte(page.locator(".hero-actions"), ["Fiche"]);
});

test("Fin d'un épisode : « Fermer » est une croix ronde à côté de Lire", async ({ page }, info) => {
  await ouvrir(page, info, "fin-episode");
  const fin = page.getByRole("dialog", { name: "Épisode suivant" });
  await unSeulTexte(fin.locator(".actions"), ["Fermer"]);
});
