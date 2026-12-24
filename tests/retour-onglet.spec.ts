// Retour depuis une fiche : la page d'avant se rouvre sur l'onglet qu'on y avait laissé, pas sur le premier.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

/** Le retour de l'appareil : la flèche de l'en-tête au téléphone, le bouton précédent ailleurs. */
async function retour(page: Page, info: TestInfo) {
  if (appareil(info) === "telephone") await page.locator(".phone-header .icon-btn").first().click();
  else await page.goBack();
}

for (const onglet of ["Playlists", "Albums", "Artistes"]) {
  test(`musique : au retour d'une fiche, l'onglet ${onglet} est toujours ouvert`, async ({ page }, info) => {
    test.skip(appareil(info) === "tv", "au téléviseur, les onglets s'ouvrent au passage des flèches");
    await ouvrir(page, info, "musique");
    if (onglet !== "Playlists") await page.getByRole("tab", { name: "Bibliothèque" }).click();
    await page.getByRole("tab", { name: onglet }).click();
    const premiere = page.locator("main .content [data-key] .meta").first();
    const nom = (await premiere.innerText()).trim().split(/\n/)[0];
    await premiere.click();
    await expect(page.locator(".actions").first()).toBeVisible();
    await retour(page, info);
    await expect(page.getByRole("tab", { name: onglet })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab", { name: "Recommandé" })).toHaveAttribute("aria-selected", "false");
    // La liste de l'onglet est rechargée, et les rangées de « Recommandé » ne sont pas là.
    await expect(page.locator("main .content [data-key] .meta").first()).toContainText(nom);
    await expect(page.getByText("Titres du moment")).toHaveCount(0);
    // Un second retour quitte la bibliothèque : elle ne se rouvre pas sur un autre onglet.
    await page.getByRole("tab", { name: "Recommandé" }).click();
    await expect(page.getByText("Titres du moment")).toBeVisible();
  });
}

test("films : au retour d'une fiche, l'onglet Bibliothèque est toujours ouvert", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "au téléviseur, les onglets s'ouvrent au passage des flèches");
  await ouvrir(page, info, "films");
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  await page.locator("main .content [data-key]").first().click();
  await expect(page.getByRole("tab", { name: "Bibliothèque" })).toHaveCount(0);
  await retour(page, info);
  await expect(page.getByRole("tab", { name: "Bibliothèque" })).toHaveAttribute("aria-selected", "true");
});

test("réglages : au retour de Mes statistiques, la rubrique Services est toujours ouverte", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "au téléviseur, les rubriques s'ouvrent au passage des flèches");
  await ouvrir(page, info, "reglages&tracearrlogin");
  const services = appareil(info) === "telephone" ? page.locator("nav.menu button", { hasText: "Services" }) : page.getByRole("tab", { name: "Services" });
  await services.click();
  const tracearr = page.locator("h2.group-title", { hasText: "Tracearr" }).locator("xpath=following-sibling::section[1]");
  await tracearr.getByRole("button", { name: "Se connecter avec Plex" }).click();
  await expect(page.locator(".top")).toBeVisible({ timeout: 10_000 });
  // Mes statistiques est une rubrique du téléphone, sans flèche dans l'en-tête : le retour est celui de l'appareil.
  await page.goBack();
  await expect(page.locator("h2.group-title", { hasText: "Tracearr" })).toBeVisible();
  if (appareil(info) === "telephone") await expect(services).toHaveClass(/active/);
  else await expect(services).toHaveAttribute("aria-selected", "true");
});
