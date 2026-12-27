// Téléviseur : bas depuis un onglet va aux jaquettes, et les choix s'ouvrent dans le panneau de droite.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, ouvrir as ouvrirDemo, retour, touche } from "./outils";

test.beforeEach(({}, info) => test.skip(appareil(info) !== "tv", "téléviseur"));

/** La démo sur une vue, sans la musique qu'elle lance (son lecteur couvre la page). */
async function ouvrir(page: Page, info: TestInfo, vue: string) {
  await ouvrirDemo(page, info, vue);
  await page.evaluate(async () => (await import("/src/lib/player.svelte.ts")).stop());
  await expect(page.locator(".tv-np")).toHaveCount(0);
}

const focus = (page: Page) => page.locator(":focus");
const panneau = (page: Page) => page.locator(".tv-menu");

/** De « Recommandé », une jaquette sélectionnée, jusqu'à l'onglet Bibliothèque, ouvert ou non au passage. */
async function versBibliotheque(page: Page) {
  await expect(focus(page)).toHaveAttribute("data-key", /./);
  await page.keyboard.press("ArrowUp");
  await expect(focus(page)).toHaveText("Recommandé");
  await page.keyboard.press("ArrowRight");
  await expect(focus(page)).toHaveText("Bibliothèque");
}

test("bas depuis l'onglet Bibliothèque : la première jaquette, puis haut mène au filtre et à l'onglet", async ({ page }, info) => {
  await ouvrir(page, info, "films");
  await versBibliotheque(page);
  await expect(page.locator("[data-index='0']")).toBeVisible();
  await page.waitForTimeout(400);
  await touche(page, "ArrowDown");
  // La première, pas celle qu'on avait sélectionnée dans « Recommandé ».
  await expect(focus(page)).toHaveAttribute("data-index", "0");
  await touche(page, "ArrowUp");
  await expect(focus(page)).toHaveClass(/pick/);
  await touche(page, "ArrowUp");
  await expect(focus(page)).toHaveText("Bibliothèque");
});

test("bas sans attendre l'ouverture de l'onglet : la première jaquette aussi", async ({ page }, info) => {
  await ouvrir(page, info, "films");
  await versBibliotheque(page);
  await page.keyboard.press("ArrowDown");
  await expect(focus(page)).toHaveAttribute("data-index", "0");
});

test("bas pendant le chargement attend les jaquettes ; sans aucun titre, il mène au filtre", async ({ page }, info) => {
  await ouvrir(page, info, "films");
  // La réponse du serveur, retenue puis vide.
  await page.evaluate(async () => {
    const { api } = await import("/src/lib/api.ts");
    const w = window as unknown as { suite?: () => void };
    const vrai = api.sectionItems;
    api.sectionItems = async (...args: Parameters<typeof vrai>) => {
      await new Promise<void>((r) => (w.suite = r));
      return vrai(...args);
    };
  });
  await versBibliotheque(page);
  await touche(page, "ArrowDown");
  await expect(focus(page)).toHaveText("Bibliothèque");
  await page.evaluate(() => (window as unknown as { suite: () => void }).suite());
  await expect(focus(page)).toHaveAttribute("data-index", "0");

  await page.evaluate(async () => {
    const { api } = await import("/src/lib/api.ts");
    api.sectionItems = async () => ({ items: [], total: 0 }) as never;
  });
  await touche(page, "ArrowUp");
  if (!/Tout/.test((await focus(page).textContent()) ?? "")) await touche(page, "ArrowLeft");
  await touche(page, "Enter");
  await panneau(page).getByRole("menuitemradio", { name: "Non vu" }).click();
  await expect(page.locator("[data-index]")).toHaveCount(0);
  await touche(page, "ArrowUp");
  await expect(focus(page)).toHaveText("Bibliothèque");
  await touche(page, "ArrowDown");
  await expect(focus(page)).toHaveClass(/pick/);
});

test("retour d'une fiche : la jaquette quittée, et un autre onglet repart de la première", async ({ page }, info) => {
  await ouvrir(page, info, "films");
  await versBibliotheque(page);
  await page.keyboard.press("ArrowDown");
  await expect(focus(page)).toHaveAttribute("data-index", "0");
  await touche(page, "ArrowRight", 2);
  await expect(focus(page)).toHaveAttribute("data-index", "2");
  await touche(page, "Enter");
  await expect(page.locator(".page.detail h1")).toBeVisible();
  await retour(page);
  await expect(focus(page)).toHaveAttribute("data-index", "2");
  await page.getByRole("tab", { name: "Collections" }).focus();
  await expect(page.getByRole("tab", { name: "Collections" })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "Bibliothèque" }).focus();
  await touche(page, "ArrowDown");
  await expect(focus(page)).toHaveAttribute("data-index", "0");
});

test("filtre et tri : dans le panneau de droite, et Retour revient d'un cran", async ({ page }, info) => {
  await ouvrir(page, info, "films");
  await versBibliotheque(page);
  await page.keyboard.press("ArrowDown");
  await expect(focus(page)).toHaveAttribute("data-index", "0");
  await touche(page, "ArrowUp");
  if (!/Tout/.test((await focus(page).textContent()) ?? "")) await touche(page, "ArrowLeft");
  await touche(page, "Enter");

  await expect(panneau(page).getByRole("heading")).toHaveText("Filtrer");
  const cadre = (await panneau(page).boundingBox())!;
  const { width, height } = page.viewportSize()!;
  expect(cadre.x + cadre.width).toBe(width - 24);
  expect(cadre.height).toBe(height - 48);
  await expect(page.locator(".tv-menu-shade")).toHaveCSS("background-color", "rgba(0, 0, 0, 0.6)");
  // Le voile couvre aussi le menu de gauche.
  expect(await page.evaluate(() => document.elementFromPoint(24, 200)?.className)).toContain("tv-menu-shade");
  await expect(focus(page)).toHaveText(/Tout/);
  await expect(focus(page)).toHaveCSS("background-color", "rgb(255, 255, 255)");

  await page.keyboard.press("ArrowDown");
  await expect(focus(page)).toHaveText("Non vu");
  await panneau(page).getByRole("menuitem", { name: "Genre" }).focus();
  await touche(page, "Enter");
  await expect(panneau(page).getByRole("menuitemradio").first()).toBeVisible();
  await retour(page);
  await expect(panneau(page).getByRole("heading")).toHaveText("Filtrer");
  await retour(page);
  await expect(panneau(page)).toHaveCount(0);
  await expect(page.locator(".tv-menu-shade")).toHaveCount(0);
  await expect(focus(page)).toHaveText(/Tout/);

  await touche(page, "ArrowRight");
  await touche(page, "Enter");
  await expect(panneau(page).getByRole("heading")).toHaveText("Trier par");
  await touche(page, "ArrowDown");
  await touche(page, "Enter");
  await expect(panneau(page)).toHaveCount(0);
  await expect(focus(page)).toHaveText(/Par Année/);
});

test("OK maintenu sur le filtre ou sur un choix de Découvrir n'en valide pas le premier", async ({ page }, info) => {
  await ouvrir(page, info, "films");
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  await expect(page.locator("[data-index='0']")).toBeVisible();
  await page.locator(".pick").first().focus();
  await page.keyboard.down("Enter");
  await page.waitForTimeout(300);
  // Une seule répétition : la suivante rouvrirait le panneau fermé par erreur.
  await page.keyboard.down("Enter");
  await expect(panneau(page)).toBeVisible();
  await page.keyboard.up("Enter");
  await expect(panneau(page)).toBeVisible();

  await ouvrir(page, info, "grille");
  await page.locator(".tv-bar .tv-select button").first().focus();
  await page.keyboard.down("Enter");
  await page.waitForTimeout(300);
  await page.keyboard.down("Enter");
  await expect(panneau(page)).toBeVisible();
  await page.keyboard.up("Enter");
  await expect(panneau(page)).toBeVisible();
});

test("Découvrir : les choix s'ouvrent dans le même panneau", async ({ page }, info) => {
  await ouvrir(page, info, "grille");
  const tri = page.locator(".tv-bar .tv-select button").first();
  await tri.focus();
  await touche(page, "Enter");
  await expect(panneau(page).getByRole("heading")).toHaveText("Trier par");
  await expect(focus(page)).toHaveText("Popularité");
  await touche(page, "ArrowDown");
  await expect(focus(page)).toHaveText("Plus récents");
  await touche(page, "Enter");
  await expect(panneau(page)).toHaveCount(0);
  await expect(tri).toBeFocused();
  await expect(tri).toHaveText("Plus récents");
});

test("menu de gauche : le logo reste dans la colonne des icônes, le nom dans celle des textes", async ({ page }, info) => {
  await ouvrir(page, info, "films");
  await expect(page.locator("aside")).toHaveClass(/collapsed/);
  await expect(page.locator("aside .brand > *")).toHaveCount(1);
  const mesure = () =>
    page.evaluate(() => {
      const cadre = (q: string) => document.querySelector(q)?.getBoundingClientRect();
      const milieu = (q: string) => cadre(q)!.left + cadre(q)!.width / 2;
      const nom = document.querySelector("aside .brand > :nth-child(2)");
      return {
        logo: Math.round(milieu("aside .brand .logo") - milieu("aside .item svg")),
        // La marge négative du nom est la place de son halo.
        nom: nom && Math.round(nom.getBoundingClientRect().left - parseFloat(getComputedStyle(nom).marginLeft) - cadre("aside .item .label")!.left),
      };
    });
  await expect.poll(mesure).toEqual({ logo: 0, nom: null });
  await page.locator("aside button").nth(1).focus();
  await expect.poll(mesure).toEqual({ logo: 0, nom: 0 });
});
