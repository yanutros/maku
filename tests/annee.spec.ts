// Mes statistiques › Mon année : la rétrospective. L'année 2025 de la démo est complète, quel que soit le jour de l'essai.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, ouvrir, retour, touche } from "./outils";

async function monAnnee(page: Page, info: TestInfo, options = "") {
  await ouvrir(page, info, "stats" + options);
  await page.getByRole("button", { name: "Mon année" }).click();
}

async function choisir2025(page: Page, info: TestInfo) {
  if (appareil(info) === "tv") {
    await page.locator(".years button").first().click();
    await page.getByRole("option", { name: "2025" }).click();
  } else await page.getByRole("combobox", { name: "Année" }).selectOption("2025");
  await expect(page.locator(".eyebrow")).toHaveText("Ton année 2025");
}

test("mon année : un onglet à part, avec l'artiste de l'année, les classements, les mois et le moment préféré", async ({ page }, info) => {
  await ouvrir(page, info, "stats");
  await expect(page.locator(".top")).toBeVisible();
  await page.getByRole("button", { name: "Mon année" }).click();
  await expect(page.locator(".top")).toHaveCount(0);
  await choisir2025(page, info);
  const annee = page.locator(".year");
  await expect(annee.locator(".star")).toContainText("Ton artiste de l'année");
  await expect(annee.locator(".star")).toContainText(/écoutes/);
  await expect(annee.locator(".star img")).toBeVisible();
  await expect(annee.locator(".list h2")).toHaveText(["Top artistes", "Top morceaux", "Films et séries"]);
  await expect(annee.locator(".marathon")).toContainText("14 mars");
  await expect(annee.locator(".bar")).toHaveCount(12);
  await expect(annee.locator(".bar.best")).toHaveCount(1);
  await expect(annee.locator(".peak")).toHaveText("Record : novembre");
  await expect(annee.locator(".moment")).toContainText("Dimanche");
  await expect(annee.locator(".moment")).toContainText(/vers 21\sh/);
  // Rien ne sort de la page.
  const depasse = await page.evaluate(() => [...document.querySelectorAll(".year .card")].filter((c) => c.getBoundingClientRect().right > innerWidth + 1 || c.scrollWidth > c.clientWidth + 1).length);
  expect(depasse).toBe(0);
  await page.getByRole("button", { name: "30 jours" }).click();
  await expect(page.locator(".top")).toBeVisible();
  await expect(page.locator(".eyebrow")).toHaveText("Tes 30 derniers jours");
});

test("mon année : au téléphone, l'artiste de l'année est la première carte ; ailleurs, les chiffres", async ({ page }, info) => {
  await monAnnee(page, info);
  const y = async (s: string) => (await page.locator(s).first().boundingBox())!.y;
  await expect(page.locator(".star")).toBeVisible();
  if (appareil(info) === "telephone") expect(await y(".star")).toBeLessThan(await y(".year .kpi"));
  else expect(await y(".star")).toBeGreaterThan(await y(".year .kpi"));
});

test("mon année : sans musique, le titre le plus regardé prend la place, séries et films ont chacun leur classement", async ({ page }, info) => {
  await monAnnee(page, info, "&sansmusique");
  await choisir2025(page, info);
  await expect(page.locator(".star")).toContainText("Ton film de l'année");
  await expect(page.locator(".year .list h2")).toHaveText(["Séries", "Films"]);
  await expect(page.locator(".year")).not.toContainText("musique");
  await expect(page.locator(".year")).not.toContainText("écoute");
});

test("mon année : une fiche ouverte puis Retour retrouve l'onglet et l'année", async ({ page }, info) => {
  await monAnnee(page, info);
  await choisir2025(page, info);
  // Déjà lue : elle n'est pas redemandée (la demande échouerait).
  await page.evaluate(() => ((window as unknown as { __demoHooks: object }).__demoHooks = { tracearr_year: { error: "relue" } }));
  await page.locator(".star").click();
  await expect(page.locator(".star")).toHaveCount(0);
  await retour(page);
  await expect(page.locator(".star")).toBeVisible();
  await expect(page.locator(".eyebrow")).toHaveText("Ton année 2025");
});

test("mon année : vide, en panne ou session expirée, la page le dit", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même code partout");
  await monAnnee(page, info, "&annevide");
  await expect(page.locator(".year")).toContainText("Aucune lecture en");
  for (const [error, visible] of [["Tracearr injoignable", ".year .error-card"], ["SESSION_EXPIRED", "div.empty"]]) {
    await ouvrir(page, info, "stats");
    await page.evaluate((e) => ((window as unknown as { __demoHooks: object }).__demoHooks = { tracearr_year: { error: e } }), error);
    await page.getByRole("button", { name: "Mon année" }).click();
    await expect(page.locator(visible)).toBeVisible();
  }
});

test("mon année à la télécommande : des onglets aux classements, puis retour en haut", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "propre au téléviseur");
  await monAnnee(page, info);
  await expect(page.locator(".star")).toBeVisible();
  const dans = (s: string) => page.evaluate((x) => !!document.activeElement?.closest(x), s);
  await page.getByRole("button", { name: "Mon année" }).focus();
  for (let i = 0; i < 4 && !(await dans(".list")); i++) await touche(page, "ArrowDown");
  expect(await dans(".list")).toBe(true);
  for (let i = 0; i < 8 && !(await dans(".choices")); i++) await touche(page, "ArrowUp");
  expect(await dans(".choices")).toBe(true);
});

test("mon année : le titre d'un classement l'ouvre en entier, par nombre ou par temps ; il s'allonge en descendant", async ({ page }, info) => {
  await monAnnee(page, info);
  await choisir2025(page, info);
  await expect(page.locator(".year .list").nth(1).locator(".entry")).toHaveCount(5);
  await page.getByRole("button", { name: "Top morceaux" }).click();
  const panneau = page.getByRole("dialog", { name: "Top morceaux" });
  await expect(panneau).toContainText("Ton année 2025");
  const lignes = panneau.locator(".row");
  await expect(lignes).toHaveCount(24);
  // Au téléphone, l'artiste seul : le mois le ferait couper.
  if (appareil(info) === "telephone") await expect(panneau).not.toContainText("surtout en");
  else await expect(lignes.first()).toContainText(/surtout en \p{L}+/u);
  await expect(lignes.first().locator(".main")).toHaveText(/écoutes?$/);
  // Le fond est flouté (assombri au téléviseur, où le flou est coupé), le panneau et ses lignes tiennent dans l'écran.
  if (appareil(info) !== "tv") expect(await page.locator(".veil").evaluate((e) => getComputedStyle(e).backdropFilter)).toContain("blur");
  const boite = (await panneau.boundingBox())!;
  const ecran = page.viewportSize()!;
  expect(boite.x >= 0 && boite.y >= 0 && boite.x + boite.width <= ecran.width && boite.y + boite.height <= ecran.height).toBe(true);
  expect(await lignes.evaluateAll((l) => l.filter((x) => x.scrollWidth > x.clientWidth + 1).length)).toBe(0);
  const nombres = async () => (await lignes.locator(".main").allTextContents()).map((x) => parseInt(x));
  const parNombre = await nombres();
  expect(parNombre).toEqual([...parNombre].sort((a, b) => b - a));
  await panneau.getByRole("button", { name: "Temps" }).click();
  await expect(lignes.first().locator(".main")).not.toHaveText(/écoute/);
  await panneau.locator(".rows").evaluate((e) => e.scrollTo(0, e.scrollHeight));
  await expect.poll(() => lignes.count()).toBeGreaterThan(24);
  // Retour ferme le panneau, pas la page.
  await retour(page);
  await expect(panneau).toHaveCount(0);
  await expect(page.locator(".star")).toBeVisible();
});

test("mon année : une ligne du classement ouvre sa fiche, le panneau se referme", async ({ page }, info) => {
  await monAnnee(page, info);
  await page.getByRole("button", { name: "Top artistes" }).click();
  const panneau = page.getByRole("dialog", { name: "Top artistes" });
  await expect(panneau.locator(".row img").first()).toBeVisible();
  await panneau.locator(".row").first().click();
  await expect(panneau).toHaveCount(0);
  await expect(page.locator(".star")).toHaveCount(0);
});

test("classement entier à la télécommande : les flèches parcourent la liste sans sortir du panneau", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "propre au téléviseur");
  await monAnnee(page, info);
  await page.getByRole("button", { name: "Top morceaux" }).focus();
  await touche(page, "Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  for (let i = 0; i < 26; i++) await page.keyboard.press("ArrowDown").then(() => page.waitForTimeout(60));
  const place = await page.evaluate(() => {
    const e = document.activeElement!;
    const [r, d] = [e.getBoundingClientRect(), document.querySelector(".rows")!.getBoundingClientRect()];
    return { rang: Number(e.querySelector(".rank")?.textContent), visible: r.top >= d.top - 1 && r.bottom <= d.bottom + 1 };
  });
  expect(place.rang).toBeGreaterThan(20);
  expect(place.visible).toBe(true);
});

test("classement entier : il s'ouvre dans l'ordre de sa carte, puis change de tri", async ({ page }, info) => {
  await monAnnee(page, info);
  await choisir2025(page, info);
  for (const [i, nom, tri] of [[1, "Top morceaux", "Lectures"], [2, "Films et séries", "Temps"]] as const) {
    const carte = await page.locator(".year .list").nth(i).locator(".entry .title").allTextContents();
    await page.getByRole("button", { name: nom }).click();
    const panneau = page.getByRole("dialog", { name: nom });
    await expect(panneau.getByRole("button", { name: tri, exact: true })).toHaveAttribute("aria-pressed", "true");
    expect((await panneau.locator(".title").allTextContents()).slice(0, 5)).toEqual(carte);
    if (tri === "Temps") {
      // 32 épisodes d'une série passent devant 21 lectures d'un film, plus long.
      await panneau.getByRole("button", { name: "Lectures", exact: true }).click();
      await expect(panneau.locator(".row").first()).toContainText("épisodes");
      expect(await panneau.locator(".title").first().textContent()).not.toBe(carte[0]);
    }
    await panneau.getByRole("button", { name: "Fermer" }).click();
    await expect(panneau).toHaveCount(0);
  }
});

test("mon année : à l'ouverture, les chiffres montent et les mois poussent, une seule fois ; à la télé, tout est en place", async ({ page }, info) => {
  await ouvrir(page, info, "stats");
  // Chaque valeur affichée par le premier chiffre, dès qu'il est là.
  await page.evaluate(() => {
    const vus = ((window as unknown as { vus: string[] }).vus = []) as string[];
    new MutationObserver(() => {
      const v = document.querySelector(".year .kpi:last-child .value")?.textContent;
      if (v && v !== vus.at(-1)) vus.push(v);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  const vus = () => page.evaluate(() => (window as unknown as { vus: string[] }).vus.map((v) => Number(v.replace(/\D/g, ""))));
  await page.getByRole("button", { name: "Mon année" }).click();
  const mois = page.locator(".year .bars");
  await mois.scrollIntoViewIfNeeded();
  await expect(page.locator(".year .kpi")).toHaveCount(3);
  await page.waitForTimeout(1500);
  const valeurs = await vus();
  if (appareil(info) === "tv") {
    expect(valeurs.length).toBe(1);
    await expect(mois).not.toHaveClass(/opening/);
  } else {
    expect(valeurs.length).toBeGreaterThan(4);
    expect(valeurs).toEqual([...valeurs].sort((a, b) => a - b));
    await expect(mois).toHaveClass(/opening/);
    await expect(mois.locator(".fill").first()).toHaveCSS("animation-name", /sprout/);
  }
  // Arrivés : chaque barre à sa place.
  expect(await mois.locator(".fill").evaluateAll((l) => l.every((b) => ["none", "matrix(1, 0, 0, 1, 0, 0)"].includes(getComputedStyle(b).transform)))).toBe(true);
  // Revenir à l'onglet ne rejoue rien.
  await page.getByRole("button", { name: "30 jours" }).click();
  await expect(mois).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { vus: string[] }).vus.splice(0));
  await page.getByRole("button", { name: "Mon année" }).click();
  await expect(mois).not.toHaveClass(/opening/);
  await page.waitForTimeout(300);
  expect(await vus()).toEqual([valeurs.at(-1)]);
});

test("mon année : « réduire les animations » laisse tout en place, y compris les mois", async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await monAnnee(page, info);
  await expect(page.locator(".bars")).not.toHaveClass(/opening/);
  await expect(page.locator(".bars .fill").first()).toHaveCSS("transform", "none");
});

test("classement entier : changer de tri fait glisser chaque ligne jusqu'à sa place, sans déplacer la vue", async ({ page }, info) => {
  await monAnnee(page, info);
  await choisir2025(page, info);
  await page.getByRole("button", { name: "Films et séries" }).click();
  const panneau = page.getByRole("dialog", { name: "Films et séries" });
  await expect(panneau.locator(".row").first()).toBeVisible();
  const premier = (await panneau.locator(".title").first().textContent())!;
  const haut = () => panneau.locator(".row", { hasText: premier }).first().evaluate((r) => r.getBoundingClientRect().top);
  const avant = await haut();
  // Juste après le clic, la ligne est encore presque où elle était ; puis elle arrive.
  const [pendant, animees] = await page.evaluate(async (titre) => {
    const d = document.querySelector('[role="dialog"]')!;
    d.querySelector<HTMLElement>(".seg button")!.click();
    await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    const ligne = [...d.querySelectorAll(".row")].find((r) => r.querySelector(".title")!.textContent === titre)!;
    return [ligne.getBoundingClientRect().top, [...d.querySelectorAll(".row")].filter((r) => r.getAnimations().length > 0).length] as const;
  }, premier);
  await expect.poll(async () => (await haut()) - avant).toBeGreaterThan(40);
  await expect.poll(() => panneau.locator(".row").evaluateAll((l) => l.filter((r) => r.getAnimations().length).length)).toBe(0);
  const apres = await haut();
  if (appareil(info) === "tv") {
    expect(pendant).toBe(apres);
    expect(animees).toBe(0);
  } else {
    expect(pendant).toBeLessThan(apres - 20);
    expect(animees).toBeGreaterThan(1);
  }
  expect(await panneau.locator(".rows").evaluate((l) => l.scrollTop)).toBe(0);
});
