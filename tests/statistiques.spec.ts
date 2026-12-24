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

test("statistiques : « Tes 30 derniers jours » sous le bonjour, sans phrase qui répète les chiffres ; centrés au téléphone", async ({ page }, info) => {
  await ouvrir(page, info, "stats");
  const boite = async (s: string) => (await page.locator(s).boundingBox())!;
  const bonjour = page.locator(".hero h1");
  await expect(bonjour).toBeVisible();
  await expect(page.locator(".hero-body > *")).toHaveCount(2);
  /** Le texte lui-même, et non son bloc, qui prend toute la largeur. */
  const texte = (s: string) =>
    page.locator(s).evaluate((e) => {
      const r = document.createRange();
      r.selectNodeContents(e);
      const b = r.getBoundingClientRect();
      return { gauche: b.left, milieu: b.left + b.width / 2 };
    });
  const [h, p, k] = [await boite(".hero h1"), await boite(".hero .eyebrow"), await boite(".kpis")];
  expect(p.y).toBeGreaterThanOrEqual(h.y + h.height);
  expect(p.y - h.y - h.height).toBeLessThan(12);
  expect(k.y).toBeGreaterThan(p.y + p.height);
  const [th, tp] = [await texte(".hero h1"), await texte(".hero .eyebrow")];
  if (appareil(info) === "telephone") {
    const milieu = page.viewportSize()!.width / 2;
    for (const t of [th, tp]) expect(Math.abs(t.milieu - milieu)).toBeLessThan(3);
  } else {
    expect(Math.abs(th.gauche - k.x)).toBeLessThan(6);
    expect(Math.abs(tp.gauche - k.x)).toBeLessThan(6);
  }
  // Un nom interminable passe à la ligne, rien ne sort de la page.
  await bonjour.evaluate((e) => (e.textContent = "Bonjour " + "Camille ".repeat(12)));
  const h2 = await boite(".hero h1");
  expect(h2.x + h2.width).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test("statistiques au téléphone : le fond coloré passe derrière l'en-tête, et la page qui défile s'y éteint sans coupure", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "propre au téléphone");
  await ouvrir(page, info, "stats");
  const entete = page.locator(".phone-header");
  const fond = () => entete.evaluate((e) => getComputedStyle(e).backgroundColor);
  await expect(page.locator(".hero h1")).toBeVisible();
  expect(await fond()).toBe("rgba(0, 0, 0, 0)");
  // Le fond commence en haut de l'écran, sous l'en-tête.
  expect((await page.locator(".backdrop").boundingBox())!.y).toBeLessThanOrEqual(0);
  await page.locator("main > .content").evaluate((e) => e.scrollTo(0, 300));
  const tete = (await entete.boundingBox())!;
  const fondu = page.locator(".backdrop-fade-top");
  await expect.poll(async () => Math.abs((await fondu.boundingBox())!.y - tete.y - tete.height)).toBeLessThan(1);
  // Sa copie du fond est au même endroit que l'original : on ne la voit pas.
  expect(await fondu.locator(".ambient").boundingBox()).toEqual(await page.locator(".backdrop .ambient").boundingBox());
  expect(await fondu.evaluate((e) => getComputedStyle(e).maskImage)).toContain("linear-gradient");
  // Les autres pages gardent leur en-tête plein.
  await page.evaluate(async () => (await import("/src/lib/nav.svelte.ts" as string)).go({ name: "settings" }));
  await expect.poll(fond).not.toBe("rgba(0, 0, 0, 0)");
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
