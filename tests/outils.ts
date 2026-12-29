// Outils communs aux tests : ouvrir Maku en démo sur le bon appareil, piloter la télécommande, et les règles
// d'affichage tirées des bugs déjà corrigés.
import { expect, type Page, type TestInfo } from "@playwright/test";

export type Appareil = "pc" | "tv" | "telephone" | "safari";

export function appareil(info: TestInfo): Appareil {
  return info.project.name as Appareil;
}

/**
 * Ouvre Maku en démo sur une vue (`accueil`, `fiche`, `series`, `stats`, `lecteur`…). Le téléviseur et le
 * téléphone sont imposés par `?device=` ; le reste vient de la taille de la fenêtre.
 */
export async function ouvrir(page: Page, info: TestInfo, vue = "accueil", options: { simple?: boolean } = {}) {
  const device = { tv: "tv", telephone: "phone" }[appareil(info) as string];
  await page.addInitScript(
    ({ simple }) => {
      // Préférences remises à zéro à chaque test (thème jaune, barre de navigation choisie).
      localStorage.clear();
      if (simple) localStorage.setItem("plexr.sidebar", JSON.stringify({ collapsed: true, simple: true, order: [], hidden: [] }));
    },
    { simple: options.simple ?? false },
  );
  // Heure figée : « Se termine à … » et les dates restent les mêmes d'un passage à l'autre (les minuteries, elles,
  // tournent normalement).
  await page.clock.setFixedTime(new Date("2026-11-08T20:00:00+01:00"));
  await page.goto(`/?demo=${vue}${device ? `&device=${device}` : ""}`);
  // Page montée (pas forcément visible : pendant une vidéo, elle est masquée derrière le lecteur).
  await page.locator("main").waitFor({ state: "attached" });
  // Données de la démo affichées, images comprises.
  await page.waitForLoadState("networkidle");
}

/** Une touche de télécommande (flèches, OK = Entrée), puis le temps du défilement. */
export async function touche(page: Page, key: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "Enter", fois = 1) {
  for (let i = 0; i < fois; i++) {
    await page.keyboard.press(key);
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(350);
}

/** Bouton Retour de la télécommande (Android : retour dans l'historique). */
export async function retour(page: Page) {
  await page.goBack();
  await page.waitForTimeout(500);
}

/** L'élément sélectionné est entièrement à l'écran, cadre compris (8 px autour). */
export async function selectionVisible(page: Page) {
  const r = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    const b = el.getBoundingClientRect();
    return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, w: innerWidth, h: innerHeight, tag: el.outerHTML.slice(0, 120) };
  });
  expect(r, "un élément doit être sélectionné").not.toBeNull();
  expect(r!.top, `haut coupé : ${r!.tag}`).toBeGreaterThanOrEqual(0);
  expect(r!.bottom, `bas coupé : ${r!.tag}`).toBeLessThanOrEqual(r!.h);
  expect(r!.left, `gauche coupé : ${r!.tag}`).toBeGreaterThanOrEqual(0);
  expect(r!.right, `droite coupé : ${r!.tag}`).toBeLessThanOrEqual(r!.w);
}

/** Couleur d'un pixel de la page (capture), pour vérifier qu'un fond va bien jusqu'au bord. */
export async function pixel(page: Page, x: number, y: number) {
  const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
  // PNG d'un pixel : décodé par le navigateur lui-même.
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return { r, g, b };
  }, png.toString("base64"));
}

/**
 * La page `nom` est ouverte. Elle ne répète plus son nom : il est dans l'en-tête au téléphone, et c'est l'entrée
 * active du menu à l'ordinateur.
 */
export async function pageOuverte(page: Page, info: TestInfo, nom: string) {
  if (appareil(info) === "telephone") await expect(page.locator(".phone-header .brand")).toHaveText(nom);
  else await expect(page.locator("aside button.item.active")).toContainText(nom);
  await expect(page.locator("main .content h1", { hasText: nom })).toHaveCount(0);
}

/** Écart entre deux couleurs (0 = identiques). */
export function ecart(a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }) {
  return Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);
}

/** Un groupe de Réglages → Interface ou Services : son titre (celui du panneau au téléphone) et sa carte. */
export function groupe(page: Page, nom: string) {
  const titre = page.locator(".settings :is(.fold > h2, h2.group-title, .sub-row, .sub-title)", { hasText: nom }).first();
  return { titre, carte: titre.locator("xpath=..").locator("section.card") };
}

/** Ouvre un groupe de Réglages : replié au téléphone, sur sa propre page au téléviseur ; ailleurs (ou déjà ouvert), ne fait rien. */
export async function deplier(page: Page, nom: string) {
  const tete = page.locator(".fold .head", { hasText: nom });
  await page.locator(".settings .panel").waitFor();
  if (await page.locator("html.tv").count()) {
    // Un autre groupe occupe la page : retour à la liste.
    if ((await page.locator(".sub-back").count()) && !(await page.locator(".sub-title", { hasText: nom }).count())) await page.locator(".sub-back").click();
    const ligne = page.locator(".sub-row", { hasText: nom });
    await ligne.or(page.locator(".sub-title", { hasText: nom })).first().waitFor({ timeout: 1500 }).catch(() => {});
    if (await ligne.count()) await ligne.click();
    return;
  }
  if (!(await tete.count())) return;
  if ((await tete.getAttribute("aria-expanded")) === "false") await tete.click();
  await expect.poll(() => page.locator(".fold.open .body").evaluate((e) => getComputedStyle(e).visibility === "visible" && !e.getAnimations().length)).toBe(true);
}

/** Au téléphone, pendant l'écoute : revient à la barre de navigation, qui partage sa place avec celle de la musique.
 *  Ailleurs, ne fait rien. */
export async function navigation(page: Page) {
  if (!(await page.locator(".phone-dock").count())) return;
  const bouton = page.getByRole("button", { name: "Afficher la navigation" });
  if (await bouton.count()) await bouton.click();
  await expect.poll(() => page.locator(".phone-dock .slot").first().evaluate((e) => [getComputedStyle(e).visibility, e.getBoundingClientRect().x].join(" "))).toBe("visible 0");
}

/** À appeler avant `ouvrir` : garde l'heure des événements du navigateur, que l'heure figée de la page remplacerait. */
export const preparerDoigt = (page: Page) =>
  page.addInitScript(() => void ((window as unknown as { __heure?: PropertyDescriptor }).__heure = Object.getOwnPropertyDescriptor(Event.prototype, "timeStamp")));

/** Un doigt, avec les vrais événements tactiles du navigateur : il peut reprendre le geste, ce que la souris ne montre pas. */
export async function doigt(page: Page) {
  await page.evaluate(() => Object.defineProperty(Event.prototype, "timeStamp", (window as unknown as { __heure: PropertyDescriptor }).__heure));
  const cdp = await page.context().newCDPSession(page);
  const envoyer = (type: "touchStart" | "touchMove" | "touchEnd", timestamp: number, x = 0, y = 0) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }], timestamp });
  return {
    /** Un glissé vif : 12 ms par point, à son heure, et envoyé d'un coup. Une machine lente en ferait sinon un geste lent,
     *  ou un appui maintenu. */
    async glisser(x: number, y: number, dx: number, dy = 0, pas = 5) {
      const debut = Date.now() / 1000;
      await Promise.all([
        envoyer("touchStart", debut, x, y),
        ...Array.from({ length: pas }, (_, n) => n + 1).map((i) => envoyer("touchMove", debut + i * 0.012, x + (dx * i) / pas, y + (dy * i) / pas)),
        envoyer("touchEnd", debut + pas * 0.012 + 0.004),
      ]);
    },
    async toucher(x: number, y: number) {
      const debut = Date.now() / 1000;
      await envoyer("touchStart", debut, x, y);
      await page.waitForTimeout(40);
      await envoyer("touchEnd", debut + 0.04);
    },
  };
}
