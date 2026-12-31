// Lecteur de musique flottant : la barre de musique, tirée hors de sa place, devient une carte qu'on pose où l'on veut.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

const barre = (page: Page) => page.locator(".dock .bar");
const carte = (page: Page) => page.locator(".float-player");
const bouton = (page: Page, name: string) => carte(page).getByRole("button", { name, exact: true });
const lecteur = (page: Page) => page.evaluate(async () => { const { player } = await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string); return { expanded: player.expanded as boolean, active: player.active as boolean }; });
const replier = (page: Page) => page.evaluate(async () => { (await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player.expanded = false; });
const boite = async (page: Page, s: string) => (await page.locator(s).boundingBox())!;

async function tirer(page: Page, de: [number, number], a: [number, number], lacher = true) {
  await page.mouse.move(...de);
  await page.mouse.down();
  // D'un coup : une souris vive sort de la barre dès son premier mouvement.
  await page.mouse.move(de[0] + (a[0] - de[0]) / 2, de[1] + (a[1] - de[1]) / 2);
  await page.mouse.move(...a, { steps: 3 });
  if (lacher) await page.mouse.up();
}
/** Un endroit vide de la barre (au téléphone, le titre). */
async function prise(page: Page): Promise<[number, number]> {
  await expect(barre(page)).toBeVisible();
  const b = await boite(page, ".dock .bar");
  return [b.x + b.width * 0.24, b.y + b.height / 2 - 6];
}
/** La carte par son coin vide, à côté du titre. */
async function coin(page: Page): Promise<[number, number]> {
  await page.waitForTimeout(300);
  const b = await boite(page, ".float-player");
  return [b.x + 8, b.y + b.height - 12];
}
async function detacher(page: Page, a?: [number, number]) {
  const { width } = page.viewportSize()!;
  await tirer(page, await prise(page), a ?? [width - 5, 0]);
  await expect(carte(page)).toBeVisible();
  await expect(barre(page)).toBeHidden();
}

test("tirée hors de sa place, la barre devient une carte, là où on la pose, de page en page et au lancement suivant", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas à la télé");
  await ouvrir(page, info, "accueil");
  const { width, height } = page.viewportSize()!;
  await tirer(page, await prise(page), [width * 0.6, height * 0.4], false);
  // La carte suit la souris, et la place de la barre se montre.
  await expect(carte(page)).toBeVisible();
  await expect(page.getByText("Lâcher ici pour remettre la barre")).toBeVisible();
  await page.waitForTimeout(300);
  const c = await boite(page, ".float-player");
  expect(Math.abs(c.x + c.width / 2 - Math.max(12 + c.width / 2, Math.min(width - 12 - c.width / 2, width * 0.6)))).toBeLessThan(2);
  expect(Math.abs(c.y + 30 - height * 0.4)).toBeLessThan(2);
  await page.mouse.up();
  await expect(page.getByText("Lâcher ici pour remettre la barre")).toHaveCount(0);
  await expect(barre(page)).toBeHidden();
  expect((await lecteur(page)).expanded).toBe(false);

  // Le coin en haut à droite, au plus près du bord et jamais au-delà.
  await tirer(page, await coin(page), [width - 1, 1]);
  await page.waitForTimeout(100);
  const haut = await boite(page, ".float-player");
  expect(Math.abs(haut.x + haut.width - (width - 12))).toBeLessThan(1);
  expect(Math.abs(haut.y - 12)).toBeLessThan(1);

  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "settings", page: "interface" }));
  await page.waitForTimeout(300);
  expect(await boite(page, ".float-player")).toEqual(haut);
  expect(await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight])).toEqual([0, 0]);
  // Une autre taille de fenêtre : un coin reste un coin.
  await page.setViewportSize({ width: width - 40, height: height - 60 });
  const petit = await boite(page, ".float-player");
  expect(Math.abs(petit.x + petit.width - (width - 52))).toBeLessThan(1);
  expect(await page.evaluate(async () => { const { floatPlayer: f } = await import(/* @vite-ignore */ "/src/lib/floatPlayer.svelte.ts?neuf" as string); return [f.on, f.x, f.y]; })).toEqual([true, 1, 0]);
});

test("double-clic sur un endroit vide de la carte : elle redevient la barre ; pas sur ses boutons ni dans sa file", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas à la télé");
  await ouvrir(page, info, "accueil");
  await detacher(page);
  await bouton(page, "Suivant").dblclick();
  if (appareil(info) !== "telephone") {
    await bouton(page, "File d'attente").click();
    await carte(page).locator(".queue-head").dblclick();
    await bouton(page, "File d'attente").click();
  }
  await expect(carte(page)).toBeVisible();
  await page.mouse.dblclick(...(await coin(page)));
  await expect(carte(page)).toHaveCount(0);
  await expect(barre(page)).toBeVisible();
});

test("ramenée en bas, ou par son bouton, la carte redevient la barre ; en bas dans un coin, elle reste une carte", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas à la télé");
  await ouvrir(page, info, "accueil");
  const { width, height } = page.viewportSize()!;
  await detacher(page);
  if (appareil(info) !== "telephone") {
    await tirer(page, await coin(page), [width - 1, height - 1]);
    await expect(carte(page)).toBeVisible();
    const b = await boite(page, ".float-player");
    expect(Math.abs(b.y + b.height - (height - 12))).toBeLessThan(1);
  }
  await tirer(page, await coin(page), [width / 2, height - 40], false);
  await expect(page.locator(".float-zone.over")).toBeVisible();
  await page.mouse.up();
  await expect(carte(page)).toHaveCount(0);
  await expect(barre(page)).toBeVisible();
  await page.waitForTimeout(700);
  await detacher(page);
  await bouton(page, "Remettre en barre").click();
  await expect(carte(page)).toHaveCount(0);
  await expect(barre(page)).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("maku.floatPlayer")!).on)).toBe(false);
});

test("un appui n'est pas un déplacement, et un déplacement n'est pas un appui", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas à la télé");
  await ouvrir(page, info, "accueil");
  const [x, y] = await prise(page);
  await tirer(page, [x, y], [x + 3, y - 3], false);
  await expect(page.locator(".float-zone")).toHaveCount(0);
  await page.mouse.up();
  await expect(barre(page)).toBeVisible();
  await expect(carte(page)).toHaveCount(0);
  await replier(page);
  await detacher(page, [200, 200]);
  await page.waitForTimeout(300);
  // Tenue par la pochette, qui ouvre d'habitude l'écran de lecture.
  const p = await boite(page, ".float-player .cover");
  await tirer(page, [p.x + 20, p.y + 20], [p.x + 60, p.y + 120]);
  await page.waitForTimeout(100);
  expect((await lecteur(page)).expanded).toBe(false);
  expect(Math.abs((await boite(page, ".float-player .cover")).y - p.y - 100)).toBeLessThan(2);
  // Une commande ne déplace pas la carte.
  const avant = await boite(page, ".float-player");
  const s = await boite(page, ".float-player .seek");
  await tirer(page, [s.x + 20, s.y + 8], [s.x + 60, s.y + 60]);
  expect(await boite(page, ".float-player")).toEqual(avant);
});

test("un long titre est coupé, avec assez de place pour un titre courant, et rien ne dépasse de la carte", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas à la télé");
  await ouvrir(page, info, "accueil");
  await detacher(page);
  await page.waitForTimeout(300);
  const titre = (title: string, artist: string) => page.evaluate(async ([title, artist]) => {
    Object.assign((await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).current(), { title, artist });
  }, [title, artist]);
  /** Ce qui sort de la carte, à gauche ou à droite, et si le titre est coupé. */
  const mesure = () => carte(page).evaluate((c) => {
    const r = c.getBoundingClientRect();
    const hors = [...c.querySelectorAll(".head *, .line-slot *, .transport *")].filter((e) => {
      const b = e.getBoundingClientRect();
      return b.width > 0 && (b.left < r.left || b.right > r.right);
    });
    // Coupé par « … », pas tranché net.
    const t = c.querySelector(".title .link")!;
    return { hors: hors.map((e) => e.className.toString()), coupe: t.scrollWidth > t.clientWidth && getComputedStyle(t).textOverflow === "ellipsis", dansLaFenetre: r.left >= 12 && r.right <= innerWidth - 12 };
  });
  const { width, height } = page.viewportSize()!;
  // Aussi sur un petit téléphone.
  for (const w of [width, ...(appareil(info) === "telephone" ? [340] : [])]) {
    await page.setViewportSize({ width: w, height });
    await titre("Une chanson au titre vraiment interminable, en concert", "Un orchestre au nom tout aussi interminable");
    await expect.poll(mesure).toEqual({ hors: [], coupe: true, dansLaFenetre: true });
  }
  await page.setViewportSize({ width, height });
  // La place du titre plutôt qu'un titre courant : sa longueur dépend de la police du système.
  expect(await carte(page).locator(".title").evaluate((e) => e.clientWidth)).toBeGreaterThanOrEqual(155);
  await titre("Matin", "Rivage");
  await expect.poll(mesure).toEqual({ hors: [], coupe: false, dansLaFenetre: true });
});

test("barre de musique : un long titre finit par « … », sans être tranché", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas à la télé");
  await ouvrir(page, info, "accueil");
  await expect(barre(page)).toBeVisible();
  const avant = await boite(page, ".dock .bar .meta");
  await page.evaluate(async () => {
    Object.assign((await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).current(), { title: "Une chanson au titre vraiment interminable, enregistrée en concert un soir d'été au bord de la mer" });
  });
  const lien = barre(page).locator(".title .link");
  await expect.poll(() => lien.evaluate((e) => e.scrollWidth > e.clientWidth && getComputedStyle(e).textOverflow)).toBe("ellipsis");
  const [l, m] = [(await lien.boundingBox())!, await boite(page, ".dock .bar .meta")];
  expect(l.x + l.width).toBeLessThanOrEqual(m.x + m.width + 0.5);
  // La ligne garde sa hauteur.
  expect(Math.abs(m.height - avant.height)).toBeLessThan(1);
});

test("les commandes de la carte : lecture, espace une seule fois, file, volume, écran de lecture, arrêt", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas à la télé");
  await ouvrir(page, info, "accueil");
  await detacher(page);
  await page.waitForTimeout(300);
  const tel = appareil(info) === "telephone";
  // Les ordres de pause envoyés au lecteur.
  await page.evaluate(() => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> }; pauses: number };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.pauses = 0;
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      if (c === "player_command" && (a as { args: unknown[] }).args.join() === "cycle,pause") w.pauses++;
      return invoke(c, a, o);
    };
  });
  const pauses = () => page.evaluate(() => (window as unknown as { pauses: number }).pauses);
  await carte(page).locator(".play").click();
  expect(await pauses()).toBe(1);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Space");
  expect(await pauses()).toBe(2);
  if (tel) {
    // Écran tactile : pas de survol, tout se voit.
    await expect(bouton(page, "Aléatoire")).toHaveCSS("opacity", "1");
    await expect(bouton(page, "File d'attente")).toHaveCount(0);
  } else {
    await page.mouse.move(600, 500);
    await expect(bouton(page, "Aléatoire")).toHaveCSS("opacity", "0");
    await carte(page).hover();
    await expect(bouton(page, "Aléatoire")).toHaveCSS("opacity", "1");
    await bouton(page, "File d'attente").click();
    const [file, c] = [await boite(page, ".float-player .queue"), await boite(page, ".float-player")];
    // Carte en haut : la file dessous.
    expect(file.y).toBeGreaterThanOrEqual(c.y + c.height);
    await page.keyboard.press("Escape");
    await expect(carte(page).locator(".queue")).toHaveCount(0);
    await bouton(page, "Volume").click();
    await expect(carte(page).getByRole("slider", { name: "Volume" })).toBeVisible();
    await expect(carte(page).locator(".seek")).toHaveCount(0);
    // En bas, la file s'ouvre au-dessus.
    await tirer(page, await coin(page), [page.viewportSize()!.width - 1, page.viewportSize()!.height - 1]);
    await bouton(page, "File d'attente").click();
    await page.waitForTimeout(300);
    const [f2, c2] = [await boite(page, ".float-player .queue"), await boite(page, ".float-player")];
    expect(f2.y + f2.height).toBeLessThanOrEqual(c2.y);
    expect(f2.y).toBeGreaterThanOrEqual(0);
  }
  // L'écran de lecture, avec la barre et ses commandes à l'ordinateur ; replié, la carte revient.
  await carte(page).locator(".cover").click();
  await expect(page.locator(".now-playing")).toBeVisible();
  await expect(carte(page)).toHaveCount(0);
  if (!tel) await expect(barre(page)).toBeVisible();
  await replier(page);
  await expect(carte(page)).toBeVisible();
  await expect(barre(page)).toBeHidden();
  await carte(page).hover();
  await bouton(page, "Arrêter").click();
  await expect(carte(page)).toHaveCount(0);
  expect((await lecteur(page)).active).toBe(false);
});

test("téléphone : le doigt tire la barre vers le haut ; de côté, il passe toujours à la navigation", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "téléphone");
  await ouvrir(page, info, "accueil");
  const cdp = await page.context().newCDPSession(page);
  const doigt = async (points: [number, number][], avantDeLever = async () => {}) => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: points[0][0], y: points[0][1] }] });
    for (const [x, y] of points.slice(1)) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
    await avantDeLever();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  const [x, y] = await prise(page);
  // De côté, puis en montant : c'est toujours le glissé vers la navigation.
  await doigt([[x + 100, y], [x + 60, y], [x + 10, y - 60], [x - 60, y - 120], [x - 60, y - 500]]);
  await expect(page.locator("nav.tabs")).toBeVisible();
  await expect(barre(page)).toBeHidden();
  await expect(carte(page)).toHaveCount(0);
  await page.locator(".phone-dock .dots").click();
  await expect.poll(async () => (await boite(page, ".dock .bar")).x).toBe(12);
  // Une fois détachée, un mouvement de côté ne fait plus glisser les barres du bas.
  await doigt([[x, y], [x, y - 40], [x + 20, y - 200], [x + 160, y - 100]], async () => {
    await page.waitForTimeout(300);
    await expect(page.locator("nav.tabs")).toBeHidden();
  });
  await expect(carte(page)).toBeVisible();
  // La navigation reprend sa place, seule.
  await expect(page.locator("nav.tabs")).toBeVisible();
  await expect(barre(page)).toBeHidden();
  await expect(page.locator(".phone-dock .dots")).toHaveCount(0);
  // Jamais sur la navigation.
  await page.waitForTimeout(300);
  const c = await boite(page, ".float-player");
  await doigt([[c.x + 8, c.y + c.height - 12], [c.x + 8, 700], [6, page.viewportSize()!.height - 3]]);
  await expect(carte(page)).toBeVisible();
  const [bas, onglets] = [await boite(page, ".float-player"), await boite(page, "nav.tabs")];
  expect(bas.y + bas.height).toBeLessThanOrEqual(onglets.y);
});

test("tablette : la barre se détache aussi, avec toutes ses commandes sans survol", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "taille de la tablette");
  await ouvrir(page, info, "accueil&device=tablet");
  await detacher(page);
  await page.mouse.move(600, 500);
  await expect(bouton(page, "File d'attente")).toHaveCSS("opacity", "1");
});

test("télé : la barre flottante n'y est pas, même gardée sur l'appareil", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télé");
  await page.addInitScript(() => { const set = Storage.prototype.clear; Storage.prototype.clear = function () { set.call(this); this.setItem("maku.floatPlayer", '{"on":true,"x":1,"y":0}'); }; });
  await ouvrir(page, info, "accueil");
  await expect(carte(page)).toHaveCount(0);
});

test("file d'attente, dans la barre comme dans la carte : un clic lance le titre, la molette défile, tirer déplace", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "souris");
  await page.addInitScript(() => {
    const w = window as unknown as { __demoHooks: Record<string, unknown>; __ordres: unknown[] };
    w.__ordres = [];
    w.__demoHooks = { player_command: { delay: (a: unknown) => (w.__ordres.push(a), 0) } };
  });
  await ouvrir(page, info, "accueil");
  // Fenêtre basse : la file dépasse et défile.
  await page.setViewportSize({ width: 1280, height: 560 });
  const titres = () => page.locator(".queue .q-title").allTextContents();
  for (const flottante of [false, true]) {
    if (flottante) await detacher(page);
    const zone = page.locator(flottante ? ".float-player" : ".dock");
    await zone.getByRole("button", { name: "File d'attente", exact: true }).click();
    const liste = page.locator(".queue-list");
    await expect(liste).toBeVisible();
    await page.waitForTimeout(300);
    // La souris, et non un clic forcé sur l'élément : c'est ce qui se trouve sous elle qui répond.
    const ligne = async (i: number): Promise<[number, number]> => {
      const b = (await page.locator(".queue .q").nth(i).boundingBox())!;
      return [b.x + 120, b.y + b.height / 2];
    };
    await page.mouse.click(...(await ligne(2)));
    expect(JSON.stringify(await page.evaluate(() => (window as unknown as { __ordres: unknown[] }).__ordres.at(-1)))).toMatch(/playlist-pos.*2/);
    const avant = await titres();
    const suivante = await ligne(1);
    // Par la pochette, et sans attendre.
    const pochette = (await page.locator(".queue .q img").first().boundingBox())!;
    await page.mouse.move(pochette.x + 20, pochette.y + 20);
    await page.mouse.down();
    await page.mouse.move(...suivante, { steps: 4 });
    await page.mouse.up();
    await expect.poll(titres).toEqual([avant[1], avant[0], ...avant.slice(2)]);
    // Le relâchement ne lance pas le titre, et un clic appuyé longtemps reste un clic.
    const ordres = () => page.evaluate(() => JSON.stringify((window as unknown as { __ordres: unknown[] }).__ordres.filter((o) => JSON.stringify(o).includes("playlist-pos"))));
    const lances = await ordres();
    await page.mouse.move(...(await ligne(3)));
    await page.mouse.down();
    await page.waitForTimeout(400);
    expect(await ordres()).toBe(lances);
    await page.mouse.up();
    await expect.poll(ordres).toMatch(/3\D*$/);
    await page.mouse.wheel(0, 200);
    await expect.poll(() => liste.evaluate((l) => l.scrollTop)).toBeGreaterThan(20);
    await zone.getByRole("button", { name: "File d'attente", exact: true }).click();
    await expect(liste).toHaveCount(0);
  }
});
