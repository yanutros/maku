// Barre de navigation du téléphone : classique, ou en verre (clair ou teinté) au choix dans les Réglages.
import { expect, test, type Page } from "@playwright/test";
import { appareil, deplier, navigation, ouvrir } from "./outils";

test.beforeEach(({}, info) => test.skip(appareil(info) !== "telephone", "menu du téléphone"));

const choisir = (page: Page, style: string) =>
  page.evaluate(async (s) => (await import(/* @vite-ignore */ "/src/lib/navBar.svelte.ts" as string)).setNavBar(s), style);
const go = (page: Page, vue: unknown) => page.evaluate(async (v) => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go(v), vue);
const boite = async (page: Page, s: string) => (await page.locator(s).boundingBox())!;
const onglet = (page: Page, i: number) => page.locator("nav.tabs button").nth(i);
const ouvert = (page: Page) => page.locator("nav.tabs button").evaluateAll((l) => l.findIndex((b) => b.classList.contains("active")));
/**
 * Couleurs d'une colonne de l'écran, un point par pixel. L'écran est pris en entier : dans une capture découpée au
 * milieu de la barre, Chromium n'applique pas le filtre de la vitre.
 */
async function colonne(page: Page, x: number, haut: number, hauteur: number): Promise<number[][]> {
  const png = (await page.screenshot()).toString("base64");
  return page.evaluate(async ([p, x, haut, hauteur]) => {
    const i = new Image();
    i.src = `data:image/png;base64,${p}`;
    await i.decode();
    const c = document.createElement("canvas");
    [c.width, c.height] = [i.width, i.height];
    const g = c.getContext("2d")!;
    g.drawImage(i, 0, 0);
    const k = i.width / innerWidth;
    return Array.from({ length: hauteur as number }, (_, y) => [...g.getImageData(Math.round((x as number) * k), Math.round(((haut as number) + y + 0.5) * k), 1, 1).data].slice(0, 3));
  }, [png, x, haut, hauteur] as const);
}
/** La pastille est posée sur un onglet, et la bulle est rentrée. */
async function posee(page: Page, i: number) {
  await expect.poll(async () => {
    const [a, b] = [await boite(page, ".tabs .spot"), (await onglet(page, i).boundingBox())!];
    return Math.abs(a.x - b.x) + Math.abs(a.width - b.width);
  }).toBeLessThan(1.5);
  await expect(page.locator(".tabs .lens")).toBeHidden();
}

test("Réglages : trois barres au choix, visibles aussitôt et retenues au lancement suivant", async ({ page }, info) => {
  await ouvrir(page, info, "reglages-interface&admin");
  await deplier(page, "Apparence");
  const choix = page.getByRole("combobox", { name: "Navigation et musique", exact: true });
  await expect(choix.locator("option")).toHaveText(["Classique", "Liquid Glass Clair", "Liquid Glass Teinté"]);
  await expect(choix).toHaveValue("classic");
  await expect(page.locator(".tabs .pane")).toHaveCount(0);
  const avant = await boite(page, "nav.tabs");
  await choix.selectOption("clear");
  await expect(page.locator(".tabs .pane")).toBeVisible();
  const clair = await page.locator(".tabs .pane").evaluate((e) => getComputedStyle(e).backgroundColor);
  await choix.selectOption("tinted");
  expect(await page.locator(".tabs .pane").evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe(clair);
  // Même place, même taille : la page ne bouge pas.
  expect(await boite(page, "nav.tabs")).toEqual(avant);
  expect(await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/navBar.svelte.ts?neuf" as string)).navBar.style)).toBe("tinted");
  await choix.selectOption("classic");
  await expect(page.locator(".tabs .pane")).toHaveCount(0);
});

test("verre : ce qui passe derrière est courbé près du bord, et la pastille suit l'onglet ouvert", async ({ page }, info) => {
  await ouvrir(page, info, "vide&admin");
  await choisir(page, "clear");
  await posee(page, 0);
  await expect.poll(() => page.locator(".tabs .pane").evaluate((e) => getComputedStyle(e).backdropFilter)).toContain("#phone-glass");
  const b = await boite(page, "nav.tabs");
  const bleus = async () => (await colonne(page, b.x + b.width / 2, b.y, b.height)).filter((c) => c[2] > c[0]).length;
  // La limite entre les deux couleurs est placée à 6 px du bas de la barre : le bord bombé regarde plus haut, et ne voit que du rouge.
  await page.evaluate((bas) => {
    const d = document.createElement("div");
    d.style.cssText = `position:fixed;inset:0;z-index:29;background:linear-gradient(#f00 ${bas - 6}px,#00f ${bas - 6}px)`;
    document.querySelector(".phone-dock")!.before(d);
    document.querySelectorAll<HTMLElement>("nav.tabs button").forEach((b) => (b.style.opacity = "0"));
  }, b.y + b.height);
  // Le dernier pixel est le reflet du bord.
  expect(await bleus()).toBeLessThanOrEqual(1);
  await page.evaluate(() => document.querySelector<HTMLElement>("nav.tabs .pane")!.style.setProperty("backdrop-filter", "none"));
  expect(await bleus()).toBeGreaterThanOrEqual(5);
});

test("verre : toucher un onglet l'ouvre, y glisser le doigt soulève la bulle et ouvre celui où il se lève", async ({ page }, info) => {
  await ouvrir(page, info, "vide&admin");
  await choisir(page, "clear");
  await onglet(page, 1).click();
  await expect.poll(() => ouvert(page)).toBe(1);
  await posee(page, 1);
  const centre = async (i: number) => { const b = (await onglet(page, i).boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const [a, z] = [await centre(1), await centre(4)];
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(z.x, z.y, { steps: 8 });
  // Rien ne s'ouvre avant que le doigt se lève.
  await expect(page.locator(".tabs .lens")).toBeVisible();
  await expect(onglet(page, 4)).toHaveClass(/near/);
  expect(await ouvert(page)).toBe(1);
  await page.mouse.up();
  await expect.poll(() => ouvert(page)).toBe(4);
  await expect(page.locator("nav.tabs .near")).toHaveCount(0);
  await posee(page, 4);
  // Un geste interrompu n'ouvre rien, et la pastille revient.
  await page.mouse.move(z.x, z.y);
  await page.mouse.down();
  await page.mouse.move(a.x, a.y, { steps: 8 });
  await page.locator("nav.tabs").dispatchEvent("pointercancel", { isPrimary: true, bubbles: true });
  await page.mouse.up();
  expect(await ouvert(page)).toBe(4);
  await posee(page, 4);
});

test("verre : pas de pastille sur une fiche ; dans la musique, elle suit ses onglets", async ({ page }, info) => {
  await ouvrir(page, info, "musique");
  await navigation(page);
  await choisir(page, "tinted");
  const i = await ouvert(page);
  expect(i).toBeGreaterThan(0);
  await posee(page, i);
  await onglet(page, i === 3 ? 2 : 3).click();
  await posee(page, i === 3 ? 2 : 3);
  await go(page, { name: "person", id: "1", personName: "Ada Vell", photo: null });
  await expect.poll(() => ouvert(page)).toBe(-1);
  await expect(page.locator(".tabs .spot")).toHaveClass(/gone/);
});

test("verre : les noms des onglets se lisent sur un fond blanc comme sur un fond noir", async ({ page }, info) => {
  await ouvrir(page, info, "vide&admin");
  for (const style of ["clear", "tinted"]) {
    await choisir(page, style);
    await expect.poll(() => page.locator(".tabs .pane").evaluate((e) => getComputedStyle(e).backdropFilter)).toMatch(style === "clear" ? /-2"/ : /-5"/);
    for (const fond of ["#fff", "#000", "#ff0"]) {
      await page.evaluate((f) => {
        let d = document.querySelector<HTMLElement>("#fond-essai");
        if (!d) {
          d = document.createElement("div");
          d.id = "fond-essai";
          document.querySelector(".phone-dock")!.before(d);
        }
        d.style.cssText = `position:fixed;inset:0;z-index:29;background:${f}`;
      }, fond);
      const b = await boite(page, "nav.tabs");
      // Au bout de la barre, sans texte : le fond seul.
      const [r, g, bl] = (await colonne(page, b.x + b.width - 12, b.y + b.height / 2, 1))[0].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      const contraste = 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * bl + 0.05);
      expect(contraste, `${style} sur ${fond}`).toBeGreaterThan(4.5);
    }
  }
});

test("verre : sans déformation possible (iPhone), un flou la remplace ; animations réduites, la pastille se pose d'un coup", async ({ page }, info) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile/15E148" }));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await ouvrir(page, info, "vide&admin");
  await choisir(page, "clear");
  const filtre = await page.locator(".tabs .pane").evaluate((e) => getComputedStyle(e).backdropFilter);
  expect(filtre).toContain("blur");
  expect(filtre).not.toContain("url");
  await page.evaluate(() => {
    const w = window as unknown as { __vue: boolean };
    new MutationObserver(() => { if (document.querySelector(".tabs .lens.on")) w.__vue = true; }).observe(document.querySelector("nav.tabs")!, { subtree: true, attributes: true });
  });
  await onglet(page, 2).click();
  await posee(page, 2);
  expect(await page.evaluate(() => (window as unknown as { __vue?: boolean }).__vue ?? false)).toBe(false);
});

test("verre : le bouton ouvert est lui aussi une goutte de verre, bordée d'un reflet et qui courbe ce qu'il recouvre ; l'aperçu des Réglages en prend l'allure", async ({ page }, info) => {
  await ouvrir(page, info, "reglages-interface&admin");
  const pastille = page.locator(".tabs .spot");
  const fonds = new Set<string>();
  for (const style of ["clear", "tinted"]) {
    await choisir(page, style);
    await posee(page, 4);
    await expect.poll(() => pastille.evaluate((e) => getComputedStyle(e).backdropFilter)).toContain("#phone-spot");
    // Le filtre est à la mesure de la pastille.
    const [filtre, boiteP] = await pastille.evaluate((e) => [document.querySelector(getComputedStyle(e).backdropFilter.match(/#[\w-]+/)![0])!.getAttribute("width"), e.getBoundingClientRect().width] as const);
    expect(Math.abs(Number(filtre) - boiteP)).toBeLessThanOrEqual(1);
    expect(await pastille.evaluate((e) => getComputedStyle(e, "::after").backgroundImage)).toContain("linear-gradient");
    // La même dans la barre et dans l'aperçu.
    const fond = await pastille.evaluate((e) => getComputedStyle(e).backgroundImage);
    expect(await page.locator(".preview button.active").evaluate((e) => getComputedStyle(e).backgroundImage)).toBe(fond);
    fonds.add(fond);
  }
  // Claire ou teintée : deux verres différents.
  expect(fonds.size).toBe(2);
  expect([...fonds].every((f) => f.startsWith("linear-gradient"))).toBe(true);
  await choisir(page, "classic");
  await expect(page.locator(".preview button.active")).toHaveCSS("background-image", "none");
});

test("verre : la bulle part au toucher, jouée par la puce graphique ; la page ne s'ouvre qu'une fois la bulle posée", async ({ page }, info) => {
  await ouvrir(page, info, "vide&admin");
  await choisir(page, "clear");
  await posee(page, 0);
  const vu = await page.evaluate(async () => {
    const { nav } = await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string);
    const [bouton, bulle] = [document.querySelectorAll<HTMLElement>("nav.tabs button")[3], document.querySelector(".tabs .lens")!];
    const debut = performance.now();
    bouton.click();
    const trajets = () => bulle.getAnimations().filter((a) => !(a instanceof CSSTransition));
    const depart = { page: nav.view.name, trajets: trajets().length, colore: bouton.classList.contains("near") };
    const [trajet] = trajets();
    let enVol = 0;
    while (nav.view.name === "home") {
      if (bulle.classList.contains("on")) enVol++;
      await new Promise(requestAnimationFrame);
    }
    const [b, p] = [bouton.getBoundingClientRect(), bulle.getBoundingClientRect()];
    // Ouverte : la bulle est rentrée, à sa place ; le même trajet finit de la poser, sans repartir.
    const ouverte = { rentree: !bulle.classList.contains("on"), enPlace: Math.abs(b.x + b.width / 2 - p.x - p.width / 2) < 4, delai: performance.now() - debut };
    await new Promise(requestAnimationFrame);
    return { ...depart, ...ouverte, vole: enVol > 3, suite: trajets().length === 0 || trajets()[0] === trajet };
  });
  expect(vu).toMatchObject({ page: "home", trajets: 1, colore: true, vole: true, rentree: true, enPlace: true, suite: true });
  expect(vu.delai).toBeLessThan(700);
  await posee(page, 3);
  await expect.poll(() => ouvert(page)).toBe(3);
  await expect(page.locator("nav.tabs .near")).toHaveCount(0);
});

test("verre : deux onglets touchés coup sur coup, seul le dernier s'ouvre ; repris au doigt, aucun", async ({ page }, info) => {
  await ouvrir(page, info, "vide&admin");
  await choisir(page, "clear");
  await posee(page, 0);
  const vues = await page.evaluate(async () => {
    const { nav } = await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string);
    const boutons = document.querySelectorAll<HTMLElement>("nav.tabs button");
    boutons[4].click();
    await new Promise((ok) => setTimeout(ok, 60));
    boutons[2].click();
    const vues = new Set<string>();
    for (const t = performance.now(); performance.now() - t < 900; await new Promise(requestAnimationFrame)) vues.add(nav.view.name);
    return [...vues];
  });
  expect(vues).toEqual(["home", "discover"]);
  await posee(page, 2);
  // Touché, puis la barre reprise au doigt avant l'ouverture, et le geste interrompu : rien ne s'ouvre.
  await page.evaluate(() => {
    const [barre, boutons] = [document.querySelector("nav.tabs")!, document.querySelectorAll<HTMLElement>("nav.tabs button")];
    boutons[4].click();
    const b = boutons[4].getBoundingClientRect();
    const geste = (type: string, x: number) => boutons[4].dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 1, clientX: x, clientY: b.y + 20 }));
    (barre as HTMLElement).setPointerCapture = () => {};
    geste("pointerdown", b.x + 30);
    geste("pointermove", b.x);
    geste("pointercancel", b.x);
  });
  await page.waitForTimeout(700);
  expect(await ouvert(page)).toBe(2);
  await posee(page, 2);
});

test("verre : au doigt posé, l'écran passe à sa pleine cadence et la bulle est déjà dessinée ; tout est rendu ensuite", async ({ page }, info) => {
  await ouvrir(page, info, "vide&admin");
  await page.evaluate(() => {
    const w = window as unknown as { __cadence: boolean[]; PlexrDevice: unknown };
    w.__cadence = [];
    w.PlexrDevice = { smoothScreen: (on: boolean) => w.__cadence.push(on) };
  });
  await choisir(page, "clear");
  await posee(page, 0);
  const cadence = () => page.evaluate(() => (window as unknown as { __cadence: boolean[] }).__cadence);
  const bulle = page.locator(".tabs .lens");
  expect(await cadence()).toEqual([]);
  const b = (await onglet(page, 3).boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await expect.poll(cadence).toEqual([true]);
  // Dessinée, mais on ne la voit pas.
  await expect(bulle).toHaveCSS("visibility", "visible");
  expect(Number(await bulle.evaluate((e) => getComputedStyle(e).opacity))).toBeLessThan(0.01);
  await page.mouse.up();
  await expect.poll(() => ouvert(page)).toBe(3);
  await posee(page, 3);
  await expect.poll(cadence).toEqual([true, false]);
  await expect(bulle).toHaveCSS("visibility", "hidden");
});
