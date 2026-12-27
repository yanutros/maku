// Téléviseur : ce qui demande un clavier ou sert à gérer la bibliothèque n'y est pas, et les Réglages tiennent en listes courtes.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, ouvrir as ouvrirDemo, retour, touche } from "./outils";

test.beforeEach(({}, info) => test.skip(appareil(info) !== "tv", "téléviseur"));

const onglet = (page: Page, nom: string) => page.getByRole("tab", { name: nom });

/** La démo sur une vue, sans la musique qu'elle lance (son lecteur couvre la page). */
async function ouvrir(page: Page, info: TestInfo, vue: string) {
  await ouvrirDemo(page, info, vue);
  await page.evaluate(async () => (await import("/src/lib/player.svelte.ts")).stop());
  await expect(page.locator(".tv-np")).toHaveCount(0);
}

/** La page du premier album de la démo. */
async function album(page: Page) {
  await page.evaluate(async () => {
    const nav = await import("/src/lib/nav.svelte.ts");
    const { api } = await import("/src/lib/api.ts");
    const premier = (await api.sectionHubs("3")).flatMap((h) => h.items).find((i) => i.kind === "album")!;
    nav.go({ name: "item", ratingKey: premier.ratingKey });
  });
  await expect(page.locator(".page.detail h1")).toBeVisible();
}

test("fiche d'un film : pas de crayon, même pour l'administrateur", async ({ page }, info) => {
  await ouvrir(page, info, "fiche&admin");
  await expect(page.locator(".actions .primary").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Modifier les informations" })).toHaveCount(0);
});

test("album : ni crayon ni actions d'administration ; la note est un seul bouton", async ({ page }, info) => {
  await ouvrir(page, info, "musique&admin");
  await album(page);
  await expect(page.getByRole("button", { name: "Modifier les informations" })).toHaveCount(0);
  await expect(page.locator(".head .stars")).toHaveCount(0);

  await page.locator(".round-more").focus();
  await touche(page, "Enter");
  const menu = page.locator(".tv-menu");
  await expect(menu.getByRole("menuitem", { name: "Ajouter à une playlist" })).toBeVisible();
  await expect(menu).not.toContainText(/Modifier|Analyser|Actualiser|association|Dissocier|Supprimer/);
  // « Lire » et la note sont déjà des boutons de la page.
  await expect(menu.getByRole("menuitem", { name: /^\s*(Lire|Lecture aléatoire|Évaluer.*|Noter)$/ })).toHaveCount(0);
  await retour(page);
  await expect(menu).toHaveCount(0);

  const noter = page.locator(".actions").getByRole("button", { name: /^Évaluer/ });
  await noter.focus();
  await touche(page, "Enter");
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await touche(page, "ArrowDown");
  await touche(page, "Enter");
  await expect(menu).toHaveCount(0);
  await expect(noter).toHaveAccessibleName("Évaluer · 4/5");
  await expect(noter).toBeFocused();
});

test("menu de gauche : le premier arrêt est une page, pas un bouton pour déplier", async ({ page }, info) => {
  await ouvrir(page, info, "accueil");
  await page.locator("aside [aria-current=page]").focus();
  await expect(page.locator("aside:not(.collapsed)")).toBeVisible();
  await expect(page.locator("aside .toggle")).toHaveCount(0);
  // À la place du bouton, le nom de Maku se centre dans le menu.
  const ecart = () =>
    page.evaluate(() => {
      const menu = document.querySelector("aside")!.getBoundingClientRect();
      const nom = [...document.querySelectorAll("aside .brand > *")];
      const fin = nom.at(-1)!;
      // La marge négative du mot est la place de son halo.
      const droite = fin.getBoundingClientRect().right + parseFloat(getComputedStyle(fin).marginRight);
      return Math.abs((nom[0].getBoundingClientRect().left + droite) / 2 - (menu.left + menu.right) / 2);
    });
  await expect.poll(ecart).toBeLessThan(2);
  await touche(page, "ArrowUp", 6);
  await expect(page.locator("aside :focus")).toHaveText("Rechercher");
});

test("bibliothèque : pas de filtre pour ranger les fichiers", async ({ page }, info) => {
  await ouvrir(page, info, "films");
  await page.evaluate(() => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> } };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (c, a, o) => {
      const r = (await invoke(c, a, o)) as { filters?: unknown };
      if (!Array.isArray(r?.filters)) return r;
      const de = (id: string) => ({ id, title: id, boolean: true });
      return { ...r, filters: [...r.filters, de("unmatched"), de("duplicate"), de("hdr")] };
    };
  });
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  await page.locator(".tv-bar .pick").first().click();
  const menu = page.locator(".tv-bar [role=menu]");
  await expect(menu.getByRole("menuitemradio", { name: "HDR" })).toBeVisible();
  await expect(menu).not.toContainText(/Sans correspondance|Doublons/);
});

test("Réglages : chaque groupe s'ouvre sur sa page, et Retour ramène à sa ligne", async ({ page }, info) => {
  await ouvrir(page, info, "reglages&admin");
  await onglet(page, "Interface").click();
  await expect(page.locator("[data-fold]")).toHaveText([/Apparence/, /Notes des films et séries/, /Accueil/, /Bibliothèques du menu/]);
  // La liste tient dans l'écran.
  expect(await page.locator(".content").evaluate((c) => c.scrollHeight - c.clientHeight)).toBeLessThanOrEqual(0);
  const notes = page.locator("[data-fold=ratings]");
  await notes.focus();
  await touche(page, "Enter");
  await expect(page.locator(".sub-title")).toContainText("Notes des films et séries");
  await expect(page.getByRole("checkbox", { name: "IMDb" })).toBeFocused();
  await expect(page.getByText("Barre de navigation simplifiée")).toHaveCount(0);
  await retour(page);
  await expect(notes).toBeFocused();
  // La flèche en tête du groupe fait pareil ; changer de rubrique referme le groupe.
  await touche(page, "Enter");
  await touche(page, "ArrowUp");
  await expect(page.locator(".sub-back")).toBeFocused();
  await touche(page, "Enter");
  await expect(notes).toBeFocused();
  await touche(page, "Enter");
  await onglet(page, "Compte").click();
  await expect(page.locator(".sub-title")).toHaveCount(0);
  await expect(page.getByText("Notes de version")).toHaveCount(0);
  await page.locator("[data-fold=about]").focus();
  await touche(page, "Enter");
  await expect(page.getByRole("button", { name: "Notes de version" })).toBeVisible();
  await expect(page.locator(".hero")).toHaveCount(0);
});

test("Réglages, Services : un service s'ouvre sur un bouton, pas sur un champ qui sortirait le clavier", async ({ page }, info) => {
  await ouvrir(page, info, "reglages&admin&relay");
  await onglet(page, "Services").click();
  await expect(page.locator("[data-fold=seerr]")).toContainText("Connecté");
  await expect(page.getByLabel("Adresse de Seerr")).toHaveCount(0);
  await expect(page.getByText("Maku Server local détecté")).toHaveCount(0);
  await page.locator("[data-fold=seerr]").focus();
  await touche(page, "Enter");
  await expect(page.getByRole("button", { name: "Connexion", exact: true })).toBeFocused();
  // Quitter les Réglages : le groupe n'y est plus ouvert au retour.
  await page.evaluate(async () => (await import("/src/lib/nav.svelte.ts")).goTop({ name: "home" }));
  await expect(page.locator(".settings")).toHaveCount(0);
  await page.evaluate(async () => (await import("/src/lib/nav.svelte.ts")).goTop({ name: "settings", page: "services" }));
  await expect(page.locator("[data-fold=seerr]")).toBeVisible();
});
