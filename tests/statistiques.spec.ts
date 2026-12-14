// Statistiques : le Top 10 se parcourt avec ses flèches sur ordinateur (barres de défilement masquées).
import { expect, test } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

test("statistiques : les flèches du Top 10 le font défiler (ordinateur), absentes au téléphone et à la TV", async ({ page }, info) => {
  await ouvrir(page, info, "stats");
  const top = page.locator(".top");
  await expect(top).toBeVisible();
  const fleches = page.locator(".section .arrows button");
  if (appareil(info) === "tv" || appareil(info) === "telephone") {
    await expect(fleches.first()).toBeHidden();
    return;
  }
  await expect(fleches.first()).toBeDisabled();
  await fleches.last().click();
  await expect.poll(() => top.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100);
  await expect(fleches.first()).toBeEnabled();
});

test("statistiques : une connexion à Tracearr faite dans les Réglages suffit, sans la refaire dans Mes statistiques", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même parcours partout ; l'ordinateur suffit");
  await ouvrir(page, info, "reglages&tracearrlogin");
  await page.getByRole("tab", { name: "Services" }).click();
  const tracearr = page.locator("h2.group-title", { hasText: "Tracearr" }).locator("xpath=following-sibling::section[1]");
  await tracearr.getByRole("button", { name: "Se connecter avec Plex" }).click();
  // Les Réglages ouvrent Mes statistiques une fois la connexion validée : le tableau, pas une nouvelle demande.
  await expect(page.locator(".top")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Se connecter avec Plex" })).toHaveCount(0);
});

test("statistiques : avec un compte Jellyfin, la connexion à Tracearr passe par Jellyfin, sans navigateur", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "telephone", "même parcours ailleurs");
  await ouvrir(page, info, "stats&plugin&tracearrlogin");
  await expect(page.getByText("Connecte-toi à Tracearr avec ton compte Jellyfin")).toBeVisible();
  await expect(page.getByRole("button", { name: "Se connecter avec Plex" })).toHaveCount(0);
  const popups: string[] = [];
  page.on("popup", (p) => popups.push(p.url()));
  await page.getByRole("button", { name: "Se connecter avec Jellyfin" }).click();
  await expect(page.locator(".top")).toBeVisible({ timeout: 10_000 });
  expect(popups).toEqual([]);
});

test("statistiques : un compte fusionné dans Tracearr le dit, discrètement ; sinon rien", async ({ page }, info) => {
  await ouvrir(page, info, "stats&fusion");
  await expect(page.locator(".top")).toBeVisible();
  const ligne = page.locator(".hero .merged");
  await expect(ligne).toHaveText("Lectures de tes comptes fusionnés dans Tracearr");
  // Plus petite que la phrase du dessus.
  const taille = (sel: string) => page.locator(sel).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(await taille(".hero .merged")).toBeLessThan(await taille(".hero .lead"));
  await ouvrir(page, info, "stats");
  await expect(page.locator(".top")).toBeVisible();
  await expect(page.locator(".hero .merged")).toHaveCount(0);
});

test("statistiques : pas de lectures en cours ici (elles sont au tableau de bord de l'administrateur)", async ({ page }, info) => {
  for (const vue of ["stats", "stats&admin"]) {
    await ouvrir(page, info, vue);
    await expect(page.locator(".top")).toBeVisible();
    await expect(page.getByText("En ce moment")).toHaveCount(0);
    await expect(page.locator(".now, .session")).toHaveCount(0);
    // Le Top 10 suit directement les trois chiffres.
    const titres = await page.locator(".page.content h2.section").allTextContents();
    expect(titres[0]).toContain("top 10");
  }
});
