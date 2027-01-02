// Saison en cours : les épisodes pas encore sortis suivent ceux du serveur, avec leur date (démonstration : `&avenir`).
import { expect, test } from "@playwright/test";
import { appareil, ouvrir, selectionVisible, touche } from "./outils";

const saison2 = async (page: import("@playwright/test").Page) => {
  await page.getByText("Saison 2", { exact: true }).first().click();
  await expect(page.locator("[data-ep]")).toHaveCount(10);
};

test("les épisodes à venir suivent ceux du serveur, avec leur date", async ({ page }, info) => {
  await ouvrir(page, info, "serie&avenir");
  await saison2(page);
  const avenir = page.locator(".episode.soon");
  // Le 10 est déjà sur le serveur : il n'est pas répété.
  await expect(avenir).toHaveCount(4);
  await expect(page.locator(".episode").last()).toHaveClass(/soon/);
  const jour = (n: number) => page.evaluate((n) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    const year = d.getFullYear() === new Date().getFullYear() ? undefined : ("numeric" as const);
    const s = new Intl.DateTimeFormat("fr", { weekday: "long", day: "numeric", month: "long", year }).format(d);
    return s[0].toUpperCase() + s.slice(1);
  }, n);
  await expect(avenir.nth(0)).toContainText("Rivage");
  await expect(avenir.nth(0).locator(".date")).toHaveText("Demain · 21:00");
  await expect(avenir.nth(1).locator(".date")).toHaveText(`${await jour(8)} · 21:00`);
  // Heure inconnue : le jour seul. Ni titre ni date : on le dit.
  await expect(avenir.nth(2).locator(".date")).toHaveText(await jour(15));
  await expect(avenir.nth(3)).toContainText("Épisode 14");
  await expect(avenir.nth(3).locator(".date")).toHaveText("Date inconnue");
  await expect(avenir.nth(0)).toContainText("À venir");
  // Rien à lire ni à télécharger : aucun bouton.
  await expect(avenir.getByRole("button")).toHaveCount(0);
  // Alignés sur les autres.
  const x = async (l: import("@playwright/test").Locator) => (await l.boundingBox())!;
  const [avant, apres] = [await x(page.locator("[data-ep] .thumb").last()), await x(avenir.nth(0).locator(".thumb"))];
  expect([apres.x, apres.width, apres.height].map(Math.round)).toEqual([avant.x, avant.width, avant.height].map(Math.round));
});

test("une saison sans épisode à venir ne change pas", async ({ page }, info) => {
  await ouvrir(page, info, "serie");
  await saison2(page);
  await page.waitForTimeout(300);
  await expect(page.locator(".episode.soon")).toHaveCount(0);
});

test("TV : la sélection descend sur les épisodes à venir, et OK n'y lance rien", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  await ouvrir(page, info, "serie&avenir");
  await saison2(page);
  await expect(page.locator(".episode.soon")).toHaveCount(4);
  await page.locator("[data-ep] .thumb").last().focus();
  await touche(page, "ArrowDown");
  await expect(page.locator(".episode.soon .thumb").first()).toBeFocused();
  await selectionVisible(page);
  await touche(page, "Enter");
  await expect(page.locator(".episode.soon .thumb").first()).toBeFocused();
  await touche(page, "ArrowDown", 3);
  await expect(page.locator(".episode.soon .thumb").last()).toBeFocused();
  await selectionVisible(page);
});
