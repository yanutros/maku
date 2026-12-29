// Téléphone : la barre de navigation et la barre de musique partagent la même place en bas de l'écran.
import { expect, test, type Page } from "@playwright/test";
import { appareil, doigt, ouvrir, preparerDoigt } from "./outils";

test.beforeEach(async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "bas de l'écran du téléphone");
  await preparerDoigt(page);
});

const nav = (page: Page) => page.locator("nav.tabs");
const musique = (page: Page) => page.locator(".dock .bar");
const style = (page: Page, s: string) => page.evaluate(async (s) => (await import(/* @vite-ignore */ "/src/lib/look.svelte.ts" as string)).setLook(s), s);
const lancer = (page: Page) =>
  page.evaluate(async () => {
    const { playMusic } = await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string);
    await playMusic("album-1");
  });
/** Une seule barre à l'écran, posée à sa place. */
async function seule(page: Page, laquelle: "nav" | "musique") {
  const [la, autre] = laquelle === "nav" ? [nav(page), musique(page)] : [musique(page), nav(page)];
  await expect(autre).toBeHidden();
  await expect(la).toBeVisible();
  await expect.poll(async () => (await la.boundingBox())!.x).toBe(12);
}
/** Un glissé de `dx` px sur la barre, sans maintien. */
async function glisser(page: Page, dx: number, x = 180) {
  const y = page.viewportSize()!.height - 40;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + 3, { steps: 6 });
  await page.mouse.up();
}

test("lancer une musique met sa barre à la place de la navigation, à la même taille ; l'arrêter la rend", async ({ page }, info) => {
  await ouvrir(page, info, "vide");
  await page.setViewportSize({ width: 360, height: 740 });
  await seule(page, "nav");
  await expect(page.locator(".phone-dock > .dots")).toHaveCount(0);
  const place = (await nav(page).boundingBox())!;
  const fin = () => page.locator(".content").evaluate((e) => getComputedStyle(e).paddingBottom);
  const avant = await fin();
  await lancer(page);
  await seule(page, "musique");
  expect(await musique(page).boundingBox()).toEqual(place);
  // La page ne perd plus de hauteur pendant l'écoute.
  expect(await fin()).toBe(avant);
  // La navigation d'abord, puis une autre musique lancée : sa barre revient.
  await glisser(page, -150);
  await seule(page, "nav");
  await lancer(page);
  await seule(page, "musique");
  await page.getByRole("button", { name: "Arrêter" }).click();
  await seule(page, "nav");
  await expect(musique(page)).toHaveCount(0);
  await expect(page.locator(".phone-dock > .dots")).toHaveCount(0);
  // Arrêtée, la navigation ne glisse plus.
  await glisser(page, -150);
  await seule(page, "nav");
});

for (const s of ["classic", "glass"]) {
  test(`${s} : un glissé passe d'une barre à l'autre, sans fin dans les deux sens, sans rien toucher au passage`, async ({ page }, info) => {
    await ouvrir(page, info, "musique");
    await style(page, s);
    await page.setViewportSize({ width: 360, height: 740 });
    const etat = () => page.evaluate(async () => {
      const { player } = await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string);
      return [player.paused, player.index, player.active, player.expanded, document.querySelector("nav.tabs button.active")?.textContent?.trim()];
    });
    const avant = await etat();
    await seule(page, "musique");
    for (const sens of [-1, 1]) {
      for (const voulue of ["nav", "musique", "nav", "musique"] as const) {
        await glisser(page, sens * 150);
        await seule(page, voulue);
      }
    }
    // Sur la navigation, un glissé direct ne soulève pas la bulle ; et le bouton d'où il part n'est pas touché.
    await glisser(page, 150);
    await seule(page, "nav");
    expect(await page.evaluate(() => {
      const b = document.querySelectorAll<HTMLElement>("nav.tabs button")[3];
      const dock = document.querySelector<HTMLElement>(".phone-dock")!;
      dock.setPointerCapture = () => {};
      const x = b.getBoundingClientRect().x + 20;
      const geste = (type: string, clientX: number) => b.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 1, clientX, clientY: 700 }));
      geste("pointerdown", x);
      geste("pointermove", x - 60);
      geste("pointermove", x - 150);
      const bulle = document.querySelectorAll("nav.tabs .near").length;
      geste("pointerup", x - 150);
      b.click();
      return bulle;
    })).toBe(0);
    await seule(page, "musique");
    expect(await etat()).toEqual(avant);
    // La nouvelle barre suit le doigt, du côté qu'il découvre (8 px disent d'abord que c'est un glissé).
    const y = 700;
    for (const [dx, cote] of [[-100, 1], [100, -1]]) {
      await page.mouse.move(180, y);
      await page.mouse.down();
      await page.mouse.move(180 + dx, y, { steps: 5 });
      const [m, n] = [(await musique(page).boundingBox())!, (await nav(page).boundingBox())!];
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), "rien n'élargit la page").toBe(0);
      expect(m.x).toBeCloseTo(12 + dx + cote * 8, 0);
      expect(n.x).toBeCloseTo(12 + dx + cote * 368, 0);
      // Doigt arrêté avant d'avoir assez glissé : rien ne change.
      await page.waitForTimeout(150);
      await page.mouse.up();
      await seule(page, "musique");
    }
    expect(await etat()).toEqual(avant);
  });
}

test("verre : pendant l'écoute, maintenir le doigt prend la bulle ; la barre reste en place et l'onglet visé s'ouvre", async ({ page }, info) => {
  await ouvrir(page, info, "musique");
  await style(page, "glass");
  await glisser(page, -150);
  await seule(page, "nav");
  const centre = async (nom: string) => { const b = (await nav(page).locator("button", { hasText: nom }).boundingBox())!; return [b.x + b.width / 2, b.y + b.height / 2] as const; };
  const [de, vers] = [await centre("Recommandé"), await centre("Playlists")];
  await page.mouse.move(...de);
  await page.mouse.down();
  // Elle se soulève sous le doigt, avant qu'il ne bouge.
  await expect(page.locator(".tabs .lens")).toHaveClass(/on/);
  await page.mouse.move(...vers, { steps: 8 });
  expect((await nav(page).boundingBox())!.x).toBe(12);
  await page.mouse.up();
  await expect(nav(page).locator("button.active")).toHaveText("Playlists");
  await seule(page, "nav");
  // La bulle relâchée, le glissé change de nouveau de barre.
  await expect(page.locator(".tabs .lens")).toBeHidden();
  await glisser(page, 150);
  await seule(page, "musique");
});

test("deux points disent qu'il y a une autre barre, et y mènent sans glisser ; animations réduites, elle change d'un coup", async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await ouvrir(page, info, "musique");
  await expect(page.locator(".phone-dock > .dots span")).toHaveCount(2);
  // Dès l'image suivante, la navigation est en place, seule.
  expect(await page.evaluate(async () => {
    document.querySelector<HTMLElement>(".phone-dock > .dots")!.click();
    await new Promise(requestAnimationFrame);
    return [...document.querySelectorAll(".phone-dock .slot")].map((e) => [getComputedStyle(e).visibility, e.getBoundingClientRect().x].join(" "));
  })).toEqual(["visible 0", "hidden 0"]);
  await page.getByRole("button", { name: "Afficher la musique" }).click();
  await seule(page, "musique");
  // Sous la barre, sans mordre dessus.
  const [p, b] = [(await page.locator(".phone-dock > .dots").boundingBox())!, (await musique(page).boundingBox())!];
  expect(p.y).toBeGreaterThanOrEqual(b.y + b.height - 0.5);
});

test("la barre de musique prend la matière choisie : classique, ou en verre qui courbe la page et la pochette", async ({ page }, info) => {
  await ouvrir(page, info, "musique");
  const vitre = page.locator(".dock .pane");
  await expect(vitre).toHaveCount(0);
  expect(await musique(page).evaluate((e) => getComputedStyle(e).backdropFilter)).toContain("blur");
  await style(page, "glass");
  await expect.poll(() => vitre.evaluate((e) => getComputedStyle(e).backdropFilter)).toContain("#music-glass");
  // Une vitre dans une barre déjà filtrée ne verrait plus la page.
  expect(await musique(page).evaluate((e) => getComputedStyle(e).backdropFilter)).toBe("none");
  // Le bouton de lecture est au-dessus de la vitre, et la lueur de la pochette derrière elle.
  expect(await page.evaluate(() => {
    const [v, l, h] = [".pane", ".transport", ".ambient"].map((x) => document.querySelector(`.dock ${x}`)!);
    return [!!(v.compareDocumentPosition(l) & 4), getComputedStyle(l).position, !!(h.compareDocumentPosition(v) & 4)];
  })).toEqual([true, "relative", true]);
  expect(await page.locator(".dock .play").evaluate((e) => getComputedStyle(e).backgroundImage)).toContain("linear-gradient");
  await style(page, "classic");
  await expect(vitre).toHaveCount(0);
});

test("la progression est détachée du bord de la barre, à l'aplomb du titre, sans toucher ni la pochette ni les boutons", async ({ page }, info) => {
  await ouvrir(page, info, "musique");
  for (const largeur of [320, 360, 412]) {
    await page.setViewportSize({ width: largeur, height: 740 });
    await seule(page, "musique");
    const b = async (s: string) => (await page.locator(`.dock ${s}`).boundingBox())!;
    const [barre, filet, titre, pochette, artiste, stop] = [await b(".bar"), await b(".line"), await b(".title"), await b(".cover"), await b(".sub"), await b(".stop svg")];
    expect(barre.y + barre.height - filet.y - filet.height).toBeGreaterThanOrEqual(6);
    expect(Math.abs(filet.x - titre.x)).toBeLessThanOrEqual(1.5);
    expect(filet.x).toBeGreaterThan(pochette.x + pochette.width);
    expect(filet.y).toBeGreaterThanOrEqual(artiste.y + artiste.height);
    expect(filet.y).toBeGreaterThan(stop.y + stop.height);
    // L'arrondi de la barre ne la coupe pas.
    expect(filet.x + filet.width).toBeLessThan(barre.x + barre.width - 16);
  }
});

test("verre : le titre de la musique se lit sur une page et une pochette blanches", async ({ page }, info) => {
  await ouvrir(page, info, "musique");
  await page.setViewportSize({ width: 360, height: 740 });
  await style(page, "glass");
  await expect.poll(() => page.locator(".dock .pane").evaluate((e) => getComputedStyle(e).backdropFilter)).toContain("#music-glass");
  await page.evaluate(() => {
    document.querySelector("#blanc")?.remove();
    const d = Object.assign(document.createElement("div"), { id: "blanc" });
    d.style.cssText = "position:fixed;inset:0;z-index:29;background:#fff";
    document.querySelector(".phone-dock")!.before(d);
    document.querySelector<HTMLElement>(".dock .ambient")!.style.backgroundImage = "linear-gradient(#fff,#fff)";
    document.querySelector<HTMLElement>(".dock .now")!.style.opacity = "0";
  });
  const png = (await page.screenshot()).toString("base64");
  const clarte = await page.evaluate(async (p) => {
    const i = new Image();
    i.src = `data:image/png;base64,${p}`;
    await i.decode();
    const c = Object.assign(document.createElement("canvas"), { width: i.width, height: i.height });
    const g = c.getContext("2d")!;
    g.drawImage(i, 0, 0);
    const k = i.width / innerWidth;
    const [r, v, b] = [...g.getImageData(100 * k, 700 * k, 1, 1).data].map((x) => (x / 255 <= 0.04045 ? x / 3294.6 : ((x / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * v + 0.0722 * b;
  }, png);
  expect(1.05 / (clarte + 0.05)).toBeGreaterThan(4.5);
});

/** Un glissé au doigt sur la barre du bas. */
async function auDoigt(page: Page) {
  const { glisser, toucher } = await doigt(page);
  return { glisser: (x: number, dx: number, pas = 5) => glisser(x, 700, dx, -5, pas), toucher };
}

for (const vue of ["musique", "vide"]) {
  test(`${vue} : au doigt, un glissé change de barre d'où qu'il parte, même s'il est bref`, async ({ page }, info) => {
    await ouvrir(page, info, vue);
    await page.setViewportSize({ width: 360, height: 740 });
    if (vue === "vide") await lancer(page);
    await seule(page, "musique");
    const { glisser } = await auDoigt(page);
    let barre: "nav" | "musique" = "musique";
    for (const [x, dx] of [[110, 80], [110, 80], [250, -80], [250, -80], [180, 80], [180, -80], [250, -60], [110, 60]]) {
      // Le dernier tour tient en un seul mouvement : l'écran était occupé.
      await glisser(x, dx, Math.abs(dx) === 60 ? 1 : 5);
      barre = barre === "nav" ? "musique" : "nav";
      await seule(page, barre);
    }
  });
}

test("entre les deux barres en mouvement, le doigt tient encore les barres, pas la page derrière", async ({ page }, info) => {
  await ouvrir(page, info, "musique");
  await page.setViewportSize({ width: 360, height: 740 });
  await seule(page, "musique");
  await page.mouse.move(180, 700);
  await page.mouse.down();
  await page.mouse.move(80, 700, { steps: 5 });
  const [m, n] = [(await musique(page).boundingBox())!, (await nav(page).boundingBox())!];
  const milieu = (m.x + m.width + n.x) / 2;
  expect(n.x - (m.x + m.width), "un espace les sépare").toBeGreaterThan(10);
  expect(await page.evaluate((x) => !!document.elementFromPoint(x, 700)?.closest(".phone-dock"), milieu)).toBe(true);
  await page.mouse.up();
});

test("deux glissés d'affilée, dans tous les sens, comptent tous les deux", async ({ page }, info) => {
  await ouvrir(page, info, "musique");
  await page.setViewportSize({ width: 360, height: 740 });
  await seule(page, "musique");
  const { glisser } = await auDoigt(page);
  const vers = (sens: number) => glisser(sens < 0 ? 250 : 110, sens * 70);
  // Deux glissés perdus rendraient aussi la barre du départ : les changements sont comptés.
  await page.evaluate(() => {
    const w = window as unknown as { __changements: number };
    w.__changements = 0;
    new MutationObserver((l) => (w.__changements += l.length)).observe(document.querySelector(".phone-dock > .dots")!, { attributes: true, attributeFilter: ["aria-label"] });
  });
  const changements = () => page.evaluate(() => {
    const w = window as unknown as { __changements: number };
    const n = w.__changements;
    w.__changements = 0;
    return n;
  });
  for (const [un, deux] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
    for (const attente of [0, 90, 250]) {
      await vers(un);
      await page.waitForTimeout(attente);
      await vers(deux);
      await page.waitForTimeout(550);
      await seule(page, "musique");
      expect(await changements(), `${un} puis ${deux}, ${attente} ms après`).toBe(2);
    }
  }
});

test("de retour sur la musique, ses boutons servent aussitôt, et une seule fois", async ({ page }, info) => {
  await ouvrir(page, info, "musique");
  await page.setViewportSize({ width: 360, height: 740 });
  await seule(page, "musique");
  const { glisser, toucher } = await auDoigt(page);
  const lecture = musique(page).locator(".ctl.play");
  const b = (await lecture.boundingBox())!;
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  await page.evaluate(() => {
    const w = window as unknown as { __clics: string[] };
    w.__clics = [];
    document.querySelector(".phone-dock")!.addEventListener("click", (e) => w.__clics.push((e.target as Element).closest("button")?.className.split(" ").slice(0, 2).join(" ") ?? "?"));
  });
  const clics = () => page.evaluate(() => (window as unknown as { __clics: string[] }).__clics.splice(0));
  for (const sens of [-1, 1]) {
    for (const attente of [0, 100, 220]) {
      await glisser(sens < 0 ? 250 : 110, sens * 80);
      await seule(page, "nav");
      await glisser(sens < 0 ? 250 : 110, sens * 80);
      await page.waitForTimeout(attente);
      await toucher(x, y);
      await page.waitForTimeout(150);
      expect(await clics(), `${attente} ms après`).toEqual(["ctl play"]);
      await seule(page, "musique");
    }
  }
});

for (const s of ["classic", "glass"]) {
  test(`${s} : barre posée après un glissé, le premier appui compte, sur elle comme sur la page`, async ({ page }, info) => {
    await ouvrir(page, info, "vide");
    await style(page, s);
    await page.setViewportSize({ width: 360, height: 740 });
    await lancer(page);
    await seule(page, "musique");
    const { glisser } = await auDoigt(page);
    const clics = () => page.evaluate(() => (window as unknown as { __clics: number }).__clics);
    await page.evaluate(() => {
      const w = window as unknown as { __clics: number };
      w.__clics = 0;
      window.addEventListener("click", (e) => e.isTrusted && w.__clics++, true);
    });
    // Le navigateur prenait le glissé pour un défilement lancé, et l'appui suivant pour un doigt qui l'arrête.
    await glisser(250, -90);
    await seule(page, "nav");
    await page.waitForTimeout(700);
    await nav(page).locator("button", { hasText: "Biblio" }).tap();
    await expect.poll(() => page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).nav.view.name)).toBe("libraries");
    expect(await clics()).toBe(1);
    await glisser(250, -90);
    await seule(page, "musique");
    await page.waitForTimeout(700);
    await musique(page).locator(".ctl.play").tap();
    await expect.poll(clics).toBe(2);
    await glisser(110, 90);
    await seule(page, "nav");
    await page.waitForTimeout(700);
    await page.touchscreen.tap(180, 620);
    await expect.poll(clics).toBe(3);
  });
}
