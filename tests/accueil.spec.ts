// Accueil : il s'affiche, sans grand rectangle gris ni marque en haut à gauche pendant le chargement.
import { expect, test } from "@playwright/test";
import { appareil, ecart, ouvrir, pixel } from "./outils";

test("l'accueil s'affiche avec ses rangées", async ({ page }, info) => {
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
