// Barre de musique de l'ordinateur et de la tablette : posée sur la page, classique ou en verre (Réglages → Interface).
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

test.beforeEach(({}, info) => test.skip(!["pc", "safari"].includes(appareil(info)), "ordinateur et tablette"));

const style = (page: Page, s: string) => page.evaluate(async (s) => (await import(/* @vite-ignore */ "/src/lib/navBar.svelte.ts" as string)).setNavBar(s), s);
const aller = (page: Page, vue: unknown) =>
  page.evaluate(async (v) => {
    (await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player.expanded = false;
    (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go(v);
  }, vue);
const bas = (page: Page, s: string) => page.locator(s).first().evaluate((e) => Math.round(e.getBoundingClientRect().bottom));
const vitre = (page: Page) => page.locator(".dock .pane");
const filtre = (page: Page) => vitre(page).evaluate((e) => getComputedStyle(e).backdropFilter);
const pret = (page: Page, info: Parameters<typeof appareil>[0]) => expect.poll(() => filtre(page)).toContain(appareil(info) === "pc" ? "#music-glass" : "blur");

for (const forme of ["", "&device=tablet"]) {
  test(`${forme ? "tablette" : "ordinateur"} : trois barres de musique au choix, visibles aussitôt et retenues`, async ({ page }, info) => {
    await ouvrir(page, info, `ecoute${forme}`);
    await aller(page, { name: "settings", page: "interface" });
    const choix = page.getByRole("combobox", { name: "Barre de musique", exact: true });
    await expect(choix.locator("option")).toHaveText(["Classique", "Liquid Glass Clair", "Liquid Glass Teinté"]);
    await expect(choix).toHaveValue("classic");
    // Le réglage du téléphone, lui, n'est pas là.
    await expect(page.getByRole("combobox", { name: "Navigation et musique" })).toHaveCount(0);
    await expect(vitre(page)).toHaveCount(0);
    const avant = await page.locator(".dock .bar").boundingBox();
    const arrondi = (s: string) => page.locator(s).evaluate((e) => getComputedStyle(e).borderRadius);
    const formes = [await arrondi(".dock .bar"), await arrondi(".dock .cover")];
    await choix.selectOption("clear");
    await expect(vitre(page)).toBeVisible();
    // Même place et même forme qu'en classique : les coins, la pochette, et la vitre elle-même.
    expect(await page.locator(".dock .bar").boundingBox()).toEqual(avant);
    expect(await vitre(page).boundingBox()).toEqual(avant);
    expect([await arrondi(".dock .bar"), await arrondi(".dock .cover")]).toEqual(formes);
    expect(await arrondi(".dock .pane")).toBe(formes[0]);
    await choix.selectOption("tinted");
    expect(await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/navBar.svelte.ts?neuf" as string)).navBar.style)).toBe("tinted");
    await choix.selectOption("classic");
    await expect(vitre(page)).toHaveCount(0);
  });
}

for (const s of ["classic", "clear"]) test(`${s} : la page passe derrière la barre et sur ses côtés, sans fond ni dégradé, et sa fin reste au-dessus`, async ({ page }, info) => {
  await page.setViewportSize({ width: 1100, height: 700 });
  await ouvrir(page, info, "ecoute");
  await aller(page, { name: "home" });
  await style(page, s);
  if (s !== "classic") await pret(page, info);
  // Jusqu'au bas de la fenêtre.
  expect(await bas(page, "main .content")).toBe(700);
  expect(await page.locator(".dock").evaluate((d) => [getComputedStyle(d, "::before").content, getComputedStyle(d).backgroundColor, getComputedStyle(d).backgroundImage])).toEqual(["none", "rgba(0, 0, 0, 0)", "none"]);
  const barre = (await page.locator(".dock .bar").boundingBox())!;
  // Autour de la barre, on touche la page ; dessus, la barre.
  const touche = (x: number, y: number) => page.evaluate(([x, y]) => (document.elementFromPoint(x, y)?.closest(".dock") ? "barre" : document.elementFromPoint(x, y)?.closest("main .content") ? "page" : "autre"), [x, y]);
  expect(await touche(barre.x + barre.width / 2, barre.y - 4)).toBe("page");
  expect(await touche(barre.x + barre.width / 2, barre.y + barre.height + 6)).toBe("page");
  expect(await touche(barre.x + 1, barre.y + 1)).toBe("page");
  expect(await touche(barre.x + 200, barre.y + 40)).toBe("barre");
  // Rien n'élargit ni n'allonge la fenêtre : elle glisserait.
  expect(await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight])).toEqual([0, 0]);
  // La dernière rangée se lit en entier, au-dessus de la barre.
  await page.locator("main .content").evaluate((e) => e.scrollTo(0, 1e6));
  const fin = () => page.locator("main .content .page").first().evaluate((e) => e.getBoundingClientRect().bottom);
  await expect.poll(fin).toBeLessThanOrEqual(barre.y);
  // Sans grand vide non plus : le défilement va bien jusqu'au bout.
  expect(barre.y - (await fin())).toBeLessThan(60);
});

test("verre : ce qui passe derrière la barre se voit à travers, et le titre reste lisible sur une page blanche", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "la déformation n'existe que dans Chromium");
  await ouvrir(page, info, "ecoute");
  await aller(page, { name: "home" });
  const barre = (await page.locator(".dock .bar").boundingBox())!;
  const point = async (fond: string) => {
    await page.evaluate((f) => {
      const d = document.querySelector<HTMLElement>("#fond-essai") ?? Object.assign(document.createElement("div"), { id: "fond-essai" });
      d.style.cssText = `position:fixed;inset:0;z-index:29;background:${f}`;
      document.querySelector(".dock")!.before(d);
    }, fond);
    const png = (await page.screenshot()).toString("base64");
    return page.evaluate(async ([p, x, y]) => {
      const i = new Image();
      i.src = `data:image/png;base64,${p}`;
      await i.decode();
      const c = Object.assign(document.createElement("canvas"), { width: i.width, height: i.height });
      const g = c.getContext("2d")!;
      g.drawImage(i, 0, 0);
      const k = i.width / innerWidth;
      return [...g.getImageData(Math.round((x as number) * k), Math.round((y as number) * k), 1, 1).data].slice(0, 3);
    }, [png, barre.x + barre.width * 0.27, barre.y + 12] as const);
  };
  const ecart = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
  for (const s of ["clear", "tinted"]) {
    await style(page, s);
    await expect.poll(() => filtre(page)).toMatch(s === "clear" ? /-2"/ : /-5"/);
    const [noir, blanc, rouge] = [await point("#000"), await point("#fff"), await point("#f00")];
    expect(ecart(noir, blanc), s).toBeGreaterThan(s === "clear" ? 40 : 15);
    expect(rouge[0], s).toBeGreaterThan(noir[0] + 10);
    const lum = blanc.map((v) => (v / 255 <= 0.04045 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    expect(1.05 / (0.2126 * lum[0] + 0.7152 * lum[1] + 0.0722 * lum[2] + 0.05), s).toBeGreaterThan(4.5);
  }
});

test("verre : la vitre suit la fenêtre qu'on redimensionne", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "la déformation n'existe que dans Chromium");
  await ouvrir(page, info, "ecoute");
  await style(page, "clear");
  await pret(page, info);
  // Le temps de refaire le filtre (150 ms au moins), un flou le remplace : un verre trop court laisserait un bout sans rien.
  // Une image ou deux par changement de taille : le temps que la vitre se mesure.
  await page.evaluate(() => {
    const w = window as unknown as { __faux: number };
    w.__faux = 0;
    const v = document.querySelector<HTMLElement>(".dock .pane")!;
    const voir = () => {
      const n = v.style.backdropFilter.match(/music-glass-(\d+)-/)?.[1];
      if (n && Number(n) !== v.offsetWidth) w.__faux++;
      suite();
    };
    // Juste après une image : la vitre a eu le temps de se mesurer.
    const suite = () => requestAnimationFrame(() => setTimeout(voir));
    suite();
  });
  for (const largeur of [1000, 1400]) {
    await page.setViewportSize({ width: largeur, height: 760 });
    const barre = (await page.locator(".dock .bar").boundingBox())!;
    await expect.poll(() => filtre(page)).toContain(`#music-glass-${Math.round(barre.width)}-`);
    expect(await page.evaluate(() => document.querySelector(getComputedStyle(document.querySelector(".dock .pane")!).backdropFilter.match(/#[\w-]+/)![0])!.getAttribute("width"))).toBe(String(Math.round(barre.width)));
  }
  expect(await page.evaluate(() => (window as unknown as { __faux: number }).__faux)).toBeLessThanOrEqual(6);
});

test("l'enregistrement des réglages du serveur reste au-dessus de la barre", async ({ page }, info) => {
  // Fenêtre basse : l'enregistrement est retenu au bas de la page.
  await page.setViewportSize({ width: 1100, height: 480 });
  await ouvrir(page, info, "ecoute&admin");
  await aller(page, { name: "admin", page: "settings" });
  await expect(page.locator(".prefs .pref").first()).toBeVisible();
  const barre = (await page.locator(".dock .bar").boundingBox())!;
  const champ = page.locator(".pref input:not(.switch)").first();
  if (await champ.count()) await champ.fill("7");
  else await page.locator(".pref .switch").first().click();
  const envoi = page.locator(".savebar");
  await expect(envoi).toBeVisible();
  const b = (await envoi.boundingBox())!;
  expect(b.y + b.height).toBeLessThanOrEqual(barre.y);
});

test("ce qu'on atteint au clavier s'arrête au-dessus de la barre, jamais derrière", async ({ page }, info) => {
  await page.setViewportSize({ width: 1100, height: 700 });
  await ouvrir(page, info, "ecoute");
  await aller(page, { name: "home" });
  await expect(page.locator("main .content [data-key]").first()).toBeVisible();
  const barre = (await page.locator(".dock .bar").boundingBox())!;
  // La première affiche sous le bas de la fenêtre, amenée au plus court comme le fait le navigateur.
  const cible = await page.evaluateHandle(() => [...document.querySelectorAll("main .content [data-key]")].find((e) => e.getBoundingClientRect().top > innerHeight)!);
  await cible.evaluate((e) => e.scrollIntoView({ block: "nearest", behavior: "instant" }));
  const bord = await cible.evaluate((e) => e.getBoundingClientRect().bottom);
  expect(bord).toBeLessThanOrEqual(barre.y);
  expect(bord).toBeGreaterThan(barre.y - 40);
});

test("verre : le bord bombé suit la forme de la vitre, coins compris", async ({ page }, info) => {
  await ouvrir(page, info, "ecoute");
  const carte = (radius?: number) =>
    page.evaluate(async (radius) => {
      const [w, h] = [300, 86];
      const d = (await import(/* @vite-ignore */ "/src/lib/liquidGlass.ts" as string)).displacement(w, h, { rim: 36, radius });
      const en = (x: number, y: number) => [d[(y * w + x) * 4] - 128, d[(y * w + x) * 4 + 1] - 128];
      return { gauche: en(2, 43), basGauche: en(2, 49), haut: en(150, 2), profond: en(150, 14), coin: en(8, 8), milieu: en(150, 43) };
    }, radius);
  const droite = await carte(22);
  // Bord gauche droit sur toute sa hauteur : à l'horizontale seulement. Coin : en biais. Milieu plat.
  expect(droite.gauche[0]).toBeGreaterThan(20);
  expect(droite.basGauche[0]).toBe(droite.gauche[0]);
  expect(Math.abs(droite.gauche[1])).toBeLessThanOrEqual(1);
  expect(droite.haut[1]).toBeGreaterThan(20);
  // Le bombé va bien plus loin que l'arrondi des coins : le verre se voit sur toute la barre, pas sur un liseré.
  expect(droite.profond[1]).toBeGreaterThan(10);
  // Au ras de l'arrondi du coin, le verre dévie aussi fort que sur les côtés.
  expect(droite.coin[0]).toBeGreaterThan(65);
  expect(droite.coin[0]).toBe(droite.coin[1]);
  expect(droite.milieu).toEqual([0, 0]);
  // Pilule (téléphone) : le même bord tourne déjà à cette hauteur.
  const pilule = await carte();
  expect(pilule.basGauche[0]).not.toBe(pilule.gauche[0]);
});

test("verre : la page est courbée sur presque toute la hauteur de la barre", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "la déformation n'existe que dans Chromium");
  await ouvrir(page, info, "ecoute");
  await style(page, "clear");
  await pret(page, info);
  // Une ligne blanche sur fond noir passe derrière la vitre : à travers un verre plat, elle ressortirait à sa hauteur.
  const barre = (await page.locator(".dock .bar").boundingBox())!;
  const x = Math.round(barre.x + barre.width * 0.27);
  // Toute la hauteur de la barre d'un coup : la photo d'un pixel isolé ne passerait pas par le filtre.
  const clarte = async (y: number) => {
    const png = (await page.screenshot({ clip: { x, y: Math.round(barre.y), width: 1, height: Math.round(barre.height) } })).toString("base64");
    return page.evaluate(async ([p, part]) => {
      const i = new Image();
      i.src = `data:image/png;base64,${p}`;
      await i.decode();
      const c = Object.assign(document.createElement("canvas"), { width: i.width, height: i.height });
      const g = c.getContext("2d")!;
      g.drawImage(i, 0, 0);
      const d = g.getImageData(0, Math.round((part as number) * i.height), 1, 1).data;
      return d[0] + d[1] + d[2];
    }, [png, y / barre.height] as const);
  };
  const ligne = (y: number) =>
    page.evaluate((haut) => {
      const d = document.querySelector<HTMLElement>("#ligne") ?? Object.assign(document.createElement("div"), { id: "ligne" });
      d.style.cssText = `position:fixed;inset:0;z-index:29;background:linear-gradient(#000 ${haut}px,#fff ${haut}px ${haut + 6}px,#000 ${haut + 6}px)`;
      document.querySelector(".dock")!.before(d);
    }, barre.y + y);
  await ligne(-50);
  const vide = await clarte(10);
  // À 10 px du bord, on voit déjà ce qui est 8 px plus loin : un bord bombé plus mince n'irait pas le chercher.
  await ligne(16);
  expect(await clarte(10)).toBeGreaterThan(vide + 80);
  // Au milieu, presque plat : la ligne est à sa place.
  await ligne(40);
  expect(await clarte(43)).toBeGreaterThan(vide + 80);
});
