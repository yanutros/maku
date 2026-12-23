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

test("statistiques : « Tes 30 derniers jours » à côté du bonjour, au-dessus seulement au téléphone", async ({ page }, info) => {
  await ouvrir(page, info, "stats");
  const boite = async (s: string) => (await page.locator(s).boundingBox())!;
  const bonjour = page.locator(".hero h1");
  await expect(bonjour).toBeVisible();
  const [h, p] = [await boite(".hero h1"), await boite(".hero .eyebrow")];
  if (appareil(info) === "telephone") {
    expect(p.y + p.height).toBeLessThanOrEqual(h.y);
    expect(Math.abs(p.x - h.x)).toBeLessThan(1);
    return;
  }
  expect(p.x).toBeGreaterThan(h.x + h.width);
  expect(p.y).toBeGreaterThan(h.y);
  expect(p.y + p.height).toBeLessThanOrEqual(h.y + h.height);
  // Un nom interminable : la période passe dessous, rien ne sort de la page.
  await bonjour.evaluate((e) => (e.textContent = "Bonjour " + "Camille ".repeat(12)));
  const [h2, p2] = [await boite(".hero h1"), await boite(".hero .eyebrow")];
  expect(p2.y).toBeGreaterThanOrEqual(h2.y + h2.height - 1);
  expect(h2.x + h2.width).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test("statistiques : les zones se suivent de près, avec le même espace entre elles", async ({ page }, info) => {
  await ouvrir(page, info, "stats");
  await expect(page.locator(".top")).toBeVisible();
  const boite = async (s: string) => (await page.locator(s).boundingBox())!;
  const [chiffres, titre1, top, titre2] = [await boite(".kpis"), await boite("h2.section >> nth=0"), await boite(".top"), await boite("h2.section >> nth=1")];
  for (const espace of [titre1.y - (chiffres.y + chiffres.height), titre2.y - (top.y + top.height)]) {
    expect(espace).toBeGreaterThanOrEqual(20);
    expect(espace).toBeLessThanOrEqual(28);
  }
});

test("statistiques : le « j » du temps de visionnage est colorié jusqu'en bas", async ({ page }, info) => {
  await ouvrir(page, info, "stats");
  const chiffre = page.locator(".total .huge");
  await expect(chiffre).toHaveText(/j/);
  // Distance entre le bas de la zone coloriée et le bas de la lettre, mesurée depuis la ligne d'écriture.
  const reste = await chiffre.evaluate((e) => {
    const repere = document.createElement("span");
    repere.style.display = "inline-block";
    e.append(repere);
    const ligne = repere.getBoundingClientRect().bottom;
    repere.remove();
    const s = getComputedStyle(e);
    const dessin = document.createElement("canvas").getContext("2d")!;
    dessin.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    return e.getBoundingClientRect().bottom - ligne - dessin.measureText("j").actualBoundingBoxDescent;
  });
  expect(reste).toBeGreaterThanOrEqual(1);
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
