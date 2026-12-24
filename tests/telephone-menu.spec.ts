// Téléphone : la barre d'onglets est une pilule qui flotte sur la page, le mini-lecteur se pose dessus, et la page
// Bibliothèques range ses entrées en pilules sur deux colonnes.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

test.beforeEach(({}, info) => test.skip(appareil(info) !== "telephone", "menu du téléphone"));

const go = (page: Page, vue: unknown) => page.evaluate(async (v) => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go(v), vue);
const boite = async (l: Locator) => (await l.boundingBox())!;
const centre = (b: { x: number; width: number }) => b.x + b.width / 2;

test("barre d'onglets : une pilule détachée des bords, et le nom de chaque rubrique en entier", async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await ouvrir(page, info, "vide&admin");
  const barre = page.locator("nav.tabs");
  const b = await boite(barre);
  expect(b.x).toBe(12);
  expect(360 - b.x - b.width).toBe(12);
  expect(740 - b.y - b.height).toBe(10);
  expect(await barre.evaluate((e) => parseFloat(getComputedStyle(e).borderRadius) >= e.clientHeight / 2)).toBe(true);
  await expect(barre.locator("button")).toHaveCount(5);
  // L'onglet ouvert est lui aussi une pilule, colorée ; les autres n'ont pas de fond.
  const fonds = await barre.locator("button").evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
  expect(new Set(fonds.slice(1)).size).toBe(1);
  expect(fonds[0]).not.toBe(fonds[1]);
  for (const o of await barre.locator("button").all()) expect((await boite(o)).height).toBeGreaterThanOrEqual(48);
});

test("la fin d'une page reste au-dessus de la barre, et au-dessus du mini-lecteur pendant l'écoute", async ({ page }, info) => {
  for (const [vue, dessus] of [["demandes-admin&admin", "nav.tabs"], ["accueil", ".dock .bar"]] as const) {
    await ouvrir(page, info, vue);
    if (vue !== "accueil") await go(page, { name: "settings" });
    await expect(page.locator(dessus)).toBeVisible();
    await page.locator(".content").evaluate((e) => e.scrollTo(0, 1e6));
    const haut = (await boite(page.locator(dessus))).y;
    await expect.poll(() => page.locator(".content .page").first().evaluate((e) => {
      const boutons = [...e.querySelectorAll("button")].filter((x) => x.getBoundingClientRect().height);
      return Math.max(...boutons.map((x) => x.getBoundingClientRect().bottom));
    }), vue).toBeLessThanOrEqual(haut);
  }
});

test("mini-lecteur : une pilule de la largeur de la barre, posée juste au-dessus sans la toucher", async ({ page }, info) => {
  await ouvrir(page, info, "accueil");
  const [lecteur, barre] = [await boite(page.locator(".dock .bar")), await boite(page.locator("nav.tabs"))];
  expect([lecteur.x, lecteur.width]).toEqual([barre.x, barre.width]);
  const ecart = barre.y - lecteur.y - lecteur.height;
  expect(ecart).toBeGreaterThanOrEqual(4);
  expect(ecart).toBeLessThanOrEqual(10);
  expect(await page.locator(".dock .bar").evaluate((e) => parseFloat(getComputedStyle(e).borderRadius) >= e.clientHeight / 2)).toBe(true);
  // La page continue derrière les deux, jusqu'au bas de l'écran.
  const contenu = await boite(page.locator(".content"));
  expect(Math.round(contenu.y + contenu.height)).toBe(page.viewportSize()!.height);
  // Rien ne recouvre les onglets : chacun se touche en son milieu.
  await page.locator("nav.tabs button").nth(1).click();
  await expect(page.locator("nav.tabs button").nth(1)).toHaveAttribute("aria-current", "page");
});

test("Bibliothèques : deux colonnes de pilules, un nom long sur deux lignes sans être coupé", async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await ouvrir(page, info, "demandes-admin&admin");
  await go(page, { name: "libraries" });
  const entrees = page.locator("button.library");
  await expect(entrees.first()).toBeVisible();
  const [a, b] = [await boite(entrees.nth(0)), await boite(entrees.nth(1))];
  expect(b.y).toBe(a.y);
  expect(b.x).toBeGreaterThan(a.x + a.width);
  expect(a.height).toBeLessThan(60);
  expect(await entrees.first().evaluate((e) => parseFloat(getComputedStyle(e).borderRadius) >= e.clientHeight / 2)).toBe(true);
  await expect(page.locator(".library", { hasText: "Demandes" }).locator(".count")).toHaveText("2");
  await page.locator(".library .name").first().evaluate((e) => (e.textContent = "Documentaires et spectacles"));
  const long = page.locator(".library .name").first();
  expect(await long.evaluate((e) => e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth)).toBe(true);
  expect((await boite(entrees.first())).height).toBeLessThan(60);
});

test("accueil : un bandeau bas, la première rangée visible sans défiler, points et boutons sur la même ligne", async ({ page }, info) => {
  for (const [width, height] of [[360, 640], [360, 740], [412, 915]]) {
    await page.setViewportSize({ width, height });
    await ouvrir(page, info, "vide");
    const hero = await boite(page.locator(".hero"));
    expect(hero.height, `${height}`).toBeLessThanOrEqual(height * 0.4);
    // Tout le texte tient dans le bandeau, sous l'en-tête.
    const texte = await boite(page.locator(".hero-body"));
    expect(texte.y).toBeGreaterThan(hero.y);
    await expect(page.locator(".hero .summary")).toBeHidden();
    const [bouton, points] = [await boite(page.locator(".hero .actions .btn").last()), await boite(page.locator(".hero .dots"))];
    expect(points.x - bouton.x - bouton.width).toBeGreaterThan(20);
    expect(Math.abs(points.y + points.height / 2 - bouton.y - bouton.height / 2)).toBeLessThan(3);
    // La première rangée se montre au-dessus des onglets.
    const rangee = await boite(page.getByText("Continuer à regarder"));
    expect(rangee.y + rangee.height + 100, `${height}`).toBeLessThan((await boite(page.locator("nav.tabs"))).y);
  }
});

test("accueil : balayer le bandeau passe au titre suivant ou précédent, en boucle, sans rien ouvrir", async ({ page }, info) => {
  await ouvrir(page, info, "vide");
  const points = page.locator(".hero .dots button");
  await expect(points).toHaveCount(5);
  const actif = () => points.evaluateAll((l) => l.findIndex((b) => b.classList.contains("active")));
  const cdp = await page.context().newCDPSession(page);
  // De vrais touchers : le navigateur choisit lui-même entre le geste et le défilement.
  const balayer = async (depart: { x: number; y: number }, dx: number, dy = 0) => {
    const toucher = (type: "touchStart" | "touchMove" | "touchEnd", k: number) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: depart.x + dx * k, y: depart.y + dy * k }] });
    await toucher("touchStart", 0);
    for (let i = 1; i <= 8; i++) await toucher("touchMove", i / 8);
    await toucher("touchEnd", 1);
  };
  const hero = await boite(page.locator(".hero"));
  const milieu = { x: hero.x + hero.width / 2, y: hero.y + 60 };
  // L'heure des minuteries est la vraie : on repart du premier point.
  await points.first().click();
  await balayer(milieu, -120);
  expect(await actif()).toBe(1);
  await balayer(milieu, 120);
  expect(await actif()).toBe(0);
  await balayer(milieu, 120);
  expect(await actif(), "avant le premier : le dernier").toBe(4);
  await balayer(milieu, -120);
  expect(await actif(), "après le dernier : le premier").toBe(0);
  // Trop court : rien ne change, et le texte reprend sa place.
  await balayer(milieu, -25);
  expect(await actif()).toBe(0);
  expect(await page.locator(".hero-body").evaluate((e) => e.style.translate)).toBe("");
  // Parti d'un bouton, le balayage change de titre sans ouvrir la fiche.
  const bouton = await boite(page.locator(".hero .actions .btn").last());
  await balayer({ x: bouton.x + 22, y: bouton.y + 22 }, -120);
  expect(await actif()).toBe(1);
  await expect(page.locator(".hero")).toBeVisible();
  // De bas en haut, c'est la page qui défile.
  await balayer({ x: milieu.x, y: hero.y + 200 }, -20, -150);
  expect(await actif()).toBe(1);
  await expect.poll(() => page.locator(".content").evaluate((e) => e.scrollTop)).toBeGreaterThan(50);
});

test("bandeau d'une bibliothèque : les points ne touchent pas les boutons, même dans sa carte plus étroite", async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await ouvrir(page, info, "vide");
  await go(page, { name: "section", key: "1", title: "Films", kind: "movie" });
  const [bouton, points] = [page.locator(".hero .actions .btn").last(), page.locator(".hero .dots")];
  await expect(points).toBeVisible();
  // Le texte entre en glissant : on attend qu'il soit en place.
  await page.waitForTimeout(700);
  expect((await boite(points)).x - (await boite(bouton)).x - 44).toBeGreaterThan(12);
});

test("musique : ses onglets se partagent la pilule avec l'accueil", async ({ page }, info) => {
  await ouvrir(page, info, "musique");
  const cases = page.locator("nav.tabs button");
  await expect(cases).toHaveCount(4);
  const [barre, premiere, derniere] = [await boite(page.locator("nav.tabs")), await boite(cases.first()), await boite(cases.last())];
  expect(premiere.x - barre.x).toBeLessThan(8);
  expect(barre.x + barre.width - derniere.x - derniere.width).toBeLessThan(8);
  // Chaque case a pris sa part de la place : aucune n'est restée à la seule largeur de son nom.
  const marges = await cases.evaluateAll((els) => els.map((e) => e.clientWidth - e.querySelector("span")!.offsetWidth));
  expect(Math.max(...marges) - Math.min(...marges)).toBeLessThan(12);
  expect(centre(derniere)).toBeGreaterThan(centre(premiere));
});
