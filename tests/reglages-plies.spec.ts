// Réglages → Interface et Services au téléphone : chaque groupe est un panneau replié sous son nom, et la page tient dans l'écran.
import { expect, test, type Page } from "@playwright/test";
import { appareil, deplier, groupe, ouvrir } from "./outils";

const NOMS = ["Apparence", "Boutons de la barre", "Notes des films et séries", "Accueil", "Bibliothèques du menu"];
const tete = (page: Page, nom: string) => page.locator(".fold .head", { hasText: nom });
const ouverts = (page: Page) => page.locator('.fold .head[aria-expanded="true"] .name').allTextContents();

test("téléphone : les panneaux sont des pilules repliées, toutes à l'écran ; en ouvrir un referme l'autre", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "réglages du téléphone");
  await page.setViewportSize({ width: 360, height: 740 });
  await ouvrir(page, info, "reglages-interface&admin&kavita");
  await expect(page.locator(".fold .name")).toHaveText(NOMS);
  expect(await ouverts(page)).toEqual([]);
  const barre = (await page.locator("nav.tabs").boundingBox())!.y;
  for (const f of await page.locator(".fold").all()) {
    const [b, rayon] = [(await f.boundingBox())!, await f.evaluate((e) => parseFloat(getComputedStyle(e).borderTopLeftRadius))];
    expect(b.y + b.height).toBeLessThan(barre);
    expect(b.height).toBeGreaterThanOrEqual(48);
    expect(rayon).toBeGreaterThanOrEqual(b.height / 2 - 1);
  }
  // Repliés, leurs réglages ne se voient pas et ne se sélectionnent pas.
  const couleurs = page.getByRole("radiogroup", { name: "Couleur" });
  await expect(couleurs).toHaveCount(0);
  await expect(page.locator(".fold .body").first()).toHaveJSProperty("inert", true);

  for (const nom of NOMS) {
    const fleche = async () => { const b = (await tete(page, nom).locator(".chevron").boundingBox())!; return Math.round(b.x); };
    const avant = await fleche();
    await deplier(page, nom);
    expect(await ouverts(page)).toEqual([nom]);
    // La flèche garde sa place à côté du bouton de remise à zéro, et rien n'est coupé.
    expect(await fleche()).toBe(avant);
    await expect.poll(() => page.locator(".fold.open .inner").evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
    const [n, r] = [await tete(page, nom).locator(".name").boundingBox(), page.locator(".fold.open .action .btn")];
    if (await r.count()) expect(n!.x + n!.width).toBeLessThanOrEqual((await r.boundingBox())!.x);
    await expect(page.locator(".fold:not(.open) .action")).toHaveCount(0);
    // Son nom reste à l'écran, même quand le panneau du dessus vient de se refermer.
    await expect.poll(async () => (await tete(page, nom).boundingBox())!.y).toBeGreaterThan(48);
  }
  await tete(page, NOMS[4]).click();
  expect(await ouverts(page)).toEqual([]);
});

test("téléphone : le panneau ouvert se retrouve en revenant, et un choix commencé y reste une fois replié", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "réglages du téléphone");
  await ouvrir(page, info, "reglages-interface&admin");
  await deplier(page, "Boutons de la barre");
  const apercu = page.locator(".preview button > span");
  await page.getByRole("button", { name: "Déplacer Découvrir vers la droite" }).or(page.locator(".current .btn").last()).first().click();
  const change = await apercu.allTextContents();
  expect(change.indexOf("Découvrir")).toBe(3);
  await deplier(page, "Apparence");
  await deplier(page, "Boutons de la barre");
  expect(await apercu.allTextContents()).toEqual(change);
  await page.locator("nav.tabs button").first().click();
  await expect(page.locator(".fold")).toHaveCount(0);
  await page.locator("nav.tabs button").last().click();
  await page.locator(".settings .menu button", { hasText: "Interface" }).click();
  await expect.poll(() => ouverts(page)).toEqual(["Boutons de la barre"]);
});

test("ordinateur et tablette : les groupes restent ouverts, sous leur titre", async ({ page }, info) => {
  test.skip(appareil(info) === "telephone" || appareil(info) === "tv", "tous les autres");
  await ouvrir(page, info, "reglages-interface");
  await expect(page.locator(".fold")).toHaveCount(0);
  await expect(page.getByRole("radiogroup", { name: "Couleur" })).toBeAttached();
  await expect(page.getByRole("heading", { name: "Apparence" })).toHaveCount(0);
  await expect(page.locator(".settings .tile .group-title").first()).toHaveText(/Notes des films et séries/);
});

test("téléphone : Services se range pareil ; une coche dit ce qui est relié, et un panneau ouvert se montre en entier", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "réglages du téléphone");
  await page.setViewportSize({ width: 360, height: 740 });
  await ouvrir(page, info, "reglages&admin&relay&kavita");
  await page.locator(".settings .menu button", { hasText: "Services" }).click();
  const services = ["Invitation de tes utilisateurs", "Configuration rapide", "Maku Server local détecté", "Seerr", "Tracearr", "Kavita", "Logos des titres (TMDB)"];
  await expect(page.locator(".fold .name")).toHaveText(services);
  expect(await ouverts(page)).toEqual([]);
  // Les noms tiennent, coche comprise (même police partout : celle de secours de la CI est bien plus large).
  await page.addStyleTag({ content: `body, h2 { font-family: Arial, "Liberation Sans" !important; }` });
  expect(await page.locator(".fold .name").evaluateAll((l) => l.filter((e) => e.scrollWidth > e.clientWidth).length)).toBe(0);
  const relies = page.locator(".fold", { has: page.locator(".state") }).locator(".name");
  await expect(relies).toHaveText(["Maku Server local détecté", "Seerr", "Tracearr", "Kavita"]);
  await expect(tete(page, "Seerr")).toHaveAccessibleName(/Seerr.*Connecté/);
  for (const nom of ["Kavita", "Logos des titres (TMDB)"]) {
    await deplier(page, nom);
    const barre = (await page.locator("nav.tabs").boundingBox())!.y;
    await expect.poll(async () => { const b = (await page.locator(".fold.open").boundingBox())!; return b.y + b.height; }).toBeLessThan(barre);
  }
  // Un seul titre par panneau.
  await deplier(page, "Configuration rapide");
  await expect(page.getByText("Configuration rapide", { exact: true })).toHaveCount(1);
});

test("téléphone : « Configurer » depuis Découvrir ou les statistiques ouvre le panneau du service", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "réglages du téléphone");
  await ouvrir(page, info, "reglages&admin&sansservices&relay");
  const go = (vue: unknown) => page.evaluate(async (v) => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go(v), vue);
  for (const [vue, nom] of [["stats", "Tracearr"], ["discover", "Seerr"]]) {
    await go({ name: vue });
    await page.locator(".setup[data-step] .actions .btn").last().click();
    await expect.poll(() => ouverts(page)).toEqual([nom]);
    await expect(groupe(page, nom).carte).toBeVisible();
  }
});
