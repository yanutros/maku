// « Modifier » : la page derrière la fenêtre relit ses données sur place. Elle ne se vide pas, ne défile pas, et montre
// la nouvelle image avant même « Enregistrer ».
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

const PAGE = ".content";
const fenetre = (page: Page) => page.getByRole("dialog");

/** Descend la page, puis surveille : sa place à chaque image dessinée, et si elle a été recréée. */
async function surveiller(page: Page, cible: ReturnType<Page["locator"]>) {
  await cible.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await page.evaluate((sel) => {
    const w = window as unknown as { places: Set<number>; temoin: Element };
    const c = document.querySelector(sel)!;
    w.temoin = c.querySelector(".page")!;
    w.places = new Set();
    const noter = () => (w.places.add(Math.round(c.scrollTop)), requestAnimationFrame(noter));
    noter();
  }, PAGE);
}
async function immobile(page: Page) {
  await page.waitForTimeout(500);
  const r = await page.evaluate(() => {
    const w = window as unknown as { places: Set<number>; temoin: Element };
    return { places: w.places.size, reste: w.temoin.isConnected };
  });
  expect(r).toEqual({ places: 1, reste: true });
}

/** Change la pochette ou l'affiche par une adresse, et rend cette adresse. */
async function changerImage(page: Page, onglet: string) {
  const adresse = "https://images.test/nouvelle.png";
  await page.route(adresse, (r) => r.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>' }));
  await fenetre(page).getByRole("button", { name: onglet }).click();
  await fenetre(page).getByPlaceholder(/https/).fill(adresse);
  await fenetre(page).getByRole("button", { name: "Utiliser" }).click();
  return adresse;
}

const aller = (page: Page, vue: object) =>
  page.evaluate(async (vue) => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go(vue), vue);

const cas: { nom: string; vue: object; onglet: string }[] = [
  { nom: "musique, Recommandé", vue: { name: "section", key: "3", title: "Musique", kind: "artist" }, onglet: "Pochette" },
  { nom: "musique, Albums", vue: { name: "section", key: "3", title: "Musique", kind: "artist", musicTab: "library", musicShelf: "albums" }, onglet: "Pochette" },
  { nom: "films, Bibliothèque", vue: { name: "section", key: "1", title: "Films", kind: "movie", tab: "library" }, onglet: "Affiche" },
  { nom: "accueil", vue: { name: "home" }, onglet: "Affiche" },
];

for (const { nom, vue, onglet } of cas)
  test(`${nom} : l'image change sur place, et « Enregistrer » ne bouge rien`, async ({ page }, info: TestInfo) => {
    test.skip(appareil(info) === "tv", "« Modifier » n'existe pas au téléviseur");
    await page.setViewportSize({ width: page.viewportSize()!.width, height: 520 });
    await ouvrir(page, info, "vide&admin");
    await aller(page, vue);
    const carte = page.locator(".card[data-key]:not([data-key$=b])").last();
    await expect(carte).toBeAttached();
    await surveiller(page, carte);
    expect(await page.locator(PAGE).evaluate((c) => c.scrollTop)).toBeGreaterThan(0);
    const cle = await carte.getAttribute("data-key");
    await carte.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Modifier…" }).click();
    const adresse = await changerImage(page, onglet);
    // La fenêtre est encore ouverte : la page montre déjà la nouvelle.
    await expect(page.locator(`.card[data-key="${cle}"] .img img`).last()).toHaveAttribute("src", adresse);
    await expect(fenetre(page)).toBeVisible();
    await fenetre(page).getByRole("button", { name: "Enregistrer" }).click();
    await expect(fenetre(page)).toHaveCount(0);
    await immobile(page);
  });

test("fiche d'un artiste et d'un film : la fiche suit sans être recréée", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "« Modifier » n'existe pas au téléviseur");
  await ouvrir(page, info, "vide&admin");
  for (const [key, kind, onglet] of [["3", 8, "Pochette"], ["1", null, "Affiche"]] as const) {
    await page.evaluate(
      async ([key, kind]) => {
        const { api } = await import(/* @vite-ignore */ "/src/lib/api.ts" as string);
        const { items } = await api.sectionItems(key, 0, 50, kind);
        (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "item", ratingKey: items.find((i: { ratingKey: string }) => /^\d+$/.test(i.ratingKey)).ratingKey });
      },
      [key, kind] as const,
    );
    await expect(page.locator(".page.detail")).toBeVisible();
    await surveiller(page, page.locator(".page.detail h1").first());
    await page.evaluate(async () => {
      const { nav } = await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string);
      const { api } = await import(/* @vite-ignore */ "/src/lib/api.ts" as string);
      nav.editing = await api.metadata(nav.view.ratingKey);
    });
    const adresse = await changerImage(page, onglet);
    if (key === "3") await expect(page.locator(".detail .cover img").first()).toHaveAttribute("src", adresse);
    await fenetre(page).getByRole("button", { name: "Annuler" }).click();
    await immobile(page);
  }
});

test("un album modifié depuis la page de son artiste y change sur place", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "« Modifier » n'existe pas au téléviseur");
  await ouvrir(page, info, "vide&admin");
  await page.evaluate(async () => {
    const { api } = await import(/* @vite-ignore */ "/src/lib/api.ts" as string);
    const { items } = await api.sectionItems("3", 0, 50, 8);
    (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "item", ratingKey: items.find((i: { title: string }) => i.title === "Les Nuits Pastel").ratingKey });
  });
  const album = page.locator(".detail .card", { hasText: "Lumières de Juin" });
  await expect(page.getByRole("heading", { name: "Au son proche" })).toBeVisible();
  await surveiller(page, album);
  await album.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Modifier…" }).click();
  const adresse = await changerImage(page, "Pochette");
  await expect(album.locator(".img img")).toHaveAttribute("src", adresse);
  await fenetre(page).getByRole("button", { name: "Enregistrer" }).click();
  await expect(fenetre(page)).toHaveCount(0);
  await immobile(page);
});

test("un titre renommé se lit aussitôt sur la page ; sans changement, rien n'est relu", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "« Modifier » n'existe pas au téléviseur");
  await ouvrir(page, info, "vide&admin");
  await aller(page, { name: "home" });
  await page.evaluate(async () => {
    const w = window as unknown as { lus: number };
    const { nav, onRefresh } = await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string);
    const { api } = await import(/* @vite-ignore */ "/src/lib/api.ts" as string);
    w.lus = 0;
    onRefresh(() => w.lus++);
    nav.editing = (await api.sectionItems("1", 0, 1)).items[0];
  });
  const lus = () => page.evaluate(() => (window as unknown as { lus: number }).lus);
  await expect(fenetre(page).locator("input").first()).toBeVisible();
  await fenetre(page).getByRole("button", { name: "Enregistrer" }).click();
  await expect(fenetre(page)).toHaveCount(0);
  expect(await lus()).toBe(0);
  await page.evaluate(async () => {
    const { nav } = await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string);
    const { api } = await import(/* @vite-ignore */ "/src/lib/api.ts" as string);
    nav.editing = (await api.sectionItems("1", 0, 1)).items[0];
  });
  await fenetre(page).locator("input").first().fill("Autre titre");
  // (Au téléphone, le message du premier enregistrement recouvre encore le bouton.)
  await fenetre(page).getByRole("button", { name: "Enregistrer" }).dispatchEvent("click");
  await expect.poll(lus).toBe(1);
});
