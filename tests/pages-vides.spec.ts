// Dessins des pages vides (Figure.svelte) : ils répondent à la souris ; le téléviseur garde ses icônes.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

const dessin = (page: Page, nom: string) => page.locator(`[data-figure="${nom}"]`);

/** Le dessin est là, au milieu de sa page, sans rien dire aux lecteurs d'écran ni la faire déborder. */
async function present(page: Page, nom: string) {
  await expect(dessin(page, nom).locator("svg")).toBeVisible();
  await expect(dessin(page, nom)).toHaveAttribute("aria-hidden", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test("statistiques sans Tracearr : un graphique, qui se soulève sous la souris", async ({ page }, info) => {
  await ouvrir(page, info, "stats&sansservices");
  await expect(page.locator(".setup h2")).toBeVisible();
  if (appareil(info) === "tv") {
    await expect(page.locator(".setup .badge svg")).toBeVisible();
    return expect(dessin(page, "plot")).toHaveCount(0);
  }
  await present(page, "plot");
  if (appareil(info) === "telephone") return;
  const trait = () => dessin(page, "plot").locator("svg").evaluate((s) => s.outerHTML);
  const avant = await trait();
  const b = (await dessin(page, "plot").boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 });
  await expect.poll(trait).not.toBe(avant);
});

test("aucun téléchargement : un tiroir vide", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "ordinateur");
  await ouvrir(page, info, "telechargements&ordinateur");
  await expect(page.locator(".page.downloads")).toBeVisible();
  await page.evaluate(async () => {
    (await import(/* @vite-ignore */ "/src/lib/offline.svelte.ts" as string)).offline.items = [];
  });
  await present(page, "drawer");
});

test("serveur injoignable : la prise, sur toute la page seulement ; « Réessayer » reste là", async ({ page }, info) => {
  await page.addInitScript(() => {
    (window as unknown as { __demoHooks: unknown }).__demoHooks = { plex_metadata: { error: "Plex injoignable : connection refused" } };
  });
  await ouvrir(page, info, "fiche");
  await expect(page.locator(".error-card")).toContainText("Plex injoignable");
  await expect(page.getByRole("button", { name: "Réessayer" })).toBeVisible();
  if (appareil(info) === "tv") return expect(dessin(page, "plug")).toHaveCount(0);
  await present(page, "plug");
});

test("une autre erreur garde sa carte seule", async ({ page }, info) => {
  await page.addInitScript(() => {
    (window as unknown as { __demoHooks: unknown }).__demoHooks = { plex_metadata: { error: "Fiche illisible : réponse inattendue" } };
  });
  await ouvrir(page, info, "fiche");
  await expect(page.locator(".error-card")).toContainText("Fiche illisible");
  await expect(dessin(page, "plug")).toHaveCount(0);
});

/** La page de recherche, avant d'avoir rien saisi. */
const chercher = (page: Page, section?: { key: string; title: string; kind: string }) =>
  page.evaluate(async (s) => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "search", query: "", section: s }), section);

test("rechercher, avant de rien saisir : une loupe et quoi chercher, qui laissent place aux résultats", async ({ page }, info) => {
  await ouvrir(page, info, "accueil");
  await chercher(page);
  const vide = page.locator(".page .empty");
  await expect(vide.getByRole("heading", { name: "Que cherches-tu ?" })).toBeVisible();
  await expect(vide).toContainText("pourra être demandé");
  if (appareil(info) === "tv") await expect(dessin(page, "loupe")).toHaveCount(0);
  else await present(page, "loupe");
  // Au milieu de la page.
  const [v, p] = [(await vide.boundingBox())!, (await page.locator(".page").first().boundingBox())!];
  expect(Math.abs(v.x + v.width / 2 - (p.x + p.width / 2))).toBeLessThan(2);
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "search", query: "nord" }));
  await expect(page.locator(".card").first()).toBeVisible();
  await expect(vide).toHaveCount(0);
});

test("rechercher dans une bibliothèque, ou sans Seerr : le texte ne promet que ce qui est cherché", async ({ page }, info) => {
  await ouvrir(page, info, "accueil");
  await chercher(page, { key: "1", title: "Films", kind: "movie" });
  await expect(page.locator(".page .empty p")).toHaveText("Saisis un titre ou un nom : la recherche reste dans Films.");
  await ouvrir(page, info, "accueil&sansservices");
  await chercher(page);
  await expect(page.locator(".page .empty p")).toHaveText("Un film, une série, un artiste, un album… Saisis un titre ou un nom.");
});
