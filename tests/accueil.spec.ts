// Accueil : il s'affiche, sans grand rectangle gris ni marque en haut à gauche pendant le chargement.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, ecart, ouvrir, pixel, retour } from "./outils";

test("l'accueil s'affiche avec ses rangées", { tag: "@images" }, async ({ page }, info) => {
  await ouvrir(page, info, "vide");
  await expect(page.getByText(/Continuer à regarder/i).first()).toBeVisible();
  // Le carrousel change de diapositive tout seul : il est masqué dans la capture.
  await expect(page).toHaveScreenshot("accueil.png", { mask: [page.locator(".hero")] });
});

test("le chargement de l'accueil ne fait pas de rectangle gris ni de marque en haut à gauche", async ({ page }, info) => {
  test.skip(appareil(info) === "telephone", "pas de menu à gauche sur téléphone");
  // Accueil retenu en chargement : on voit la lueur d'attente.
  await page.route("**/*", (route) => route.continue());
  await ouvrir(page, info, "reglages");
  await page.evaluate(() => {
    // La démo répond tout de suite : on retarde la réponse de l'accueil pour observer le chargement.
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> } };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => (c === "plex_home" ? new Promise(() => {}) : invoke(c, a, o));
  });
  // Premier affichage de l'accueil : rien en mémoire (la démonstration l'a déjà montré avant d'ouvrir les réglages).
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).scopeChanged());
  await page.getByRole("button", { name: "Accueil" }).first().click();
  await expect(page.locator(".hero-skeleton")).toBeVisible();
  await page.waitForTimeout(300);
  // En haut, à gauche de la page et juste à droite du menu : même teinte (pas de bande).
  const menu = await page.locator("aside").boundingBox();
  const gauche = await pixel(page, Math.max(2, Math.round(menu!.x + menu!.width) + 4), 6);
  const droite = await pixel(page, Math.round(menu!.x + menu!.width) + 80, 6);
  expect(ecart(gauche, droite), "bande de couleur en haut, contre le menu").toBeLessThan(18);
});

test("Continuer à regarder : un épisode ouvert montre le fond de sa série, comme le carrousel", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "la télé a ses propres cartes");
  await ouvrir(page, info, "accueil");
  const cartes = page.locator(".card");
  await expect(cartes.first()).toBeVisible();
  // Fonds du carrousel, dans l'ordre des épisodes en cours (les mêmes éléments, dans le même ordre).
  const fonds = await page.locator(".hero .slide-bg").evaluateAll((els) =>
    els.map((e) => (e as HTMLElement).style.backgroundImage.replace(/^url\("(.*)"\)$/, "$1")),
  );
  for (const i of [0, 1, 2]) {
    await cartes.nth(i).hover();
    const scene = cartes.nth(i).locator("img.scene");
    await expect(cartes.nth(i)).toHaveClass(/open/);
    expect(await scene.getAttribute("src")).toBe(fonds[i]);
  }
});

test.describe("Tendances à demander : seulement ce que personne n'a encore demandé", () => {
  type Media = { mediaType: string; tmdbId: number; title: string; status: number };
  type Spy = { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> }; pages: number[] };

  /** L'accueil, avec ces états de titres page par page (null : Seerr ne répond pas). */
  async function accueil(page: Page, info: TestInfo, pages: (number[] | null)[]) {
    await ouvrir(page, info, "reglages");
    await page.evaluate(async (pages) => {
      const w = window as unknown as Spy;
      const invoke = w.__TAURI_INTERNALS__.invoke;
      const modele = ((await invoke("seerr_trending", { page: 1 }, undefined)) as Media[])[0];
      w.pages = [];
      w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
        if (c !== "seerr_trending") return invoke(c, a, o);
        const n = (a as { page: number }).page;
        w.pages.push(n);
        const etats = pages[n - 1];
        if (!etats) return Promise.reject("Seerr ne répond pas");
        return Promise.resolve(etats.map((status, i) => ({ ...modele, tmdbId: n * 100 + i, title: `Titre ${n}-${i}`, status, downloads: [] })));
      };
      const nav = await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string);
      nav.scopeChanged();
      nav.go({ name: "home" });
    }, pages);
  }
  const titres = (page: Page, info: TestInfo) =>
    appareil(info) === "tv"
      ? page.locator('main [data-key^="movie"]').evaluateAll((l) => l.map((e) => Number(e.getAttribute("data-key")!.slice(5))))
      : page.locator("main .card:has(.hover-info) .meta .title").evaluateAll((l) => l.map((e) => e.textContent!.replace("Titre ", "").split("-").map(Number)).map(([n, i]) => n * 100 + i));
  const demandees = (page: Page) => page.evaluate(() => (window as unknown as Spy).pages);

  test("les pages suivantes remplacent les titres demandés ou présents", async ({ page }, info) => {
    // Inconnu, demandé, en cours, partiellement disponible, disponible, connu sans demande. La page 3 échoue.
    await accueil(page, info, [[0, 2, 3, 4, 5, 1], [3, 0, 0], null]);
    await expect.poll(() => titres(page, info)).toEqual([100, 105, 201, 202]);
    expect(await demandees(page)).toEqual([1, 2, 3]);
  });

  test("une page suffit quand rien n'est encore demandé", async ({ page }, info) => {
    await accueil(page, info, [Array(20).fill(0), Array(20).fill(0)]);
    await expect.poll(async () => (await titres(page, info)).length).toBe(20);
    expect(await demandees(page)).toEqual([1]);
  });

  test("tout est déjà demandé : pas de rangée, et quatre pages au plus", async ({ page }, info) => {
    await accueil(page, info, Array(8).fill([2, 5]));
    await expect.poll(() => demandees(page)).toEqual([1, 2, 3, 4]);
    await page.waitForTimeout(300);
    expect(await demandees(page)).toEqual([1, 2, 3, 4]);
    expect(await titres(page, info)).toEqual([]);
    await expect(page.getByText("Tendances à demander")).toHaveCount(0);
  });

  test("un titre demandé entre-temps n'est plus là au retour, même avant la réponse de Seerr", async ({ page }, info) => {
    test.skip(appareil(info) === "tv", "à la télé, la demande se fait depuis la fiche");
    await accueil(page, info, [[0, 0, 0], []]);
    await expect.poll(() => titres(page, info)).toEqual([100, 101, 102]);
    await page.evaluate(async () => {
      const { nav } = await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string);
      document.querySelectorAll<HTMLElement>("main .card .request")[1].click();
      nav.requesting.status = 2;
      nav.requesting = null;
    });
    expect(await titres(page, info)).toEqual([100, 101, 102]);
    await page.evaluate(async () => {
      const w = window as unknown as Spy;
      const invoke = w.__TAURI_INTERNALS__.invoke;
      w.__TAURI_INTERNALS__.invoke = (c, a, o) => (c === "seerr_trending" ? new Promise(() => {}) : invoke(c, a, o));
      (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "item", ratingKey: "m7" });
    });
    await expect(page.locator("main .card .request")).toHaveCount(0);
    await retour(page);
    await expect.poll(() => titres(page, info)).toEqual([100, 102]);
  });
});
