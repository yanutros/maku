import { expect, test } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

test("contraste : le texte le plus pâle reste lisible sur chaque fond", async ({ page }, info) => {
  await ouvrir(page, info, "accueil");
  const fonds = await page.evaluate(() => {
    // Luminance relative et rapport de contraste (WCAG 2).
    const canal = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const sonde = document.createElement("span");
    document.body.append(sonde);
    const luminance = (variable: string) => {
      sonde.style.color = `var(${variable})`;
      const [r, g, b] = (getComputedStyle(sonde).color.match(/[\d.]+/g) ?? []).map((n) => canal(Number(n) / 255));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const rapport = (texte: string, fond: string) => {
      const [a, b] = [luminance(texte), luminance(fond)];
      return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100;
    };
    const releve: Record<string, { page: number; carte: number; menu: number; secondaire: number }> = {};
    for (const fond of ["nuit", "graphite", "minuit", "marine", "ardoise", "noir", "moka"]) {
      if (fond === "nuit") delete document.documentElement.dataset.background;
      else document.documentElement.dataset.background = fond;
      releve[fond] = {
        page: rapport("--text-faint", "--bg"),
        carte: rapport("--text-faint", "--bg-elev"),
        menu: rapport("--text-faint", "--bg-sidebar"),
        // Le texte secondaire reste plus marqué que le plus pâle.
        secondaire: rapport("--text-dim", "--bg-elev"),
      };
    }
    sonde.remove();
    return releve;
  });
  expect(Object.keys(fonds)).toHaveLength(7);
  for (const [fond, r] of Object.entries(fonds)) {
    for (const surface of ["page", "carte", "menu"] as const) expect(r[surface], `${fond}, ${surface}`).toBeGreaterThanOrEqual(4.5);
    expect(r.secondaire, `${fond}, texte secondaire`).toBeGreaterThan(r.carte + 1);
  }
});

test("animations réduites : transitions écourtées, défilements directs, bandeau à l'arrêt", async ({ page }, info) => {
  await ouvrir(page, info, "accueil");
  // La démonstration fige elle-même les animations (captures nettes) : ce gel est retiré, pour voir la règle de
  // l'application.
  await page.evaluate(() => [...document.head.querySelectorAll("style")].find((s) => s.textContent?.startsWith("*,*::before,*::after{transition:none"))!.remove());
  const releve = () =>
    page.evaluate(async () => {
      const { smooth, span, reducedMotion } = await import("/src/lib/motion.ts");
      const bouton = document.querySelector(".btn.primary, button")!;
      const sonde = document.createElement("div");
      sonde.style.cssText = "transition: opacity 300ms; animation: none 2s infinite; scroll-behavior: smooth";
      document.body.append(sonde);
      const style = getComputedStyle(sonde);
      const mesure = {
        reduit: reducedMotion(),
        defilement: smooth(),
        duree: span(150),
        transition: parseFloat(style.transitionDuration) < 0.001,
        animation: parseFloat(style.animationDuration) < 0.001 && style.animationIterationCount === "1",
        css: style.scrollBehavior,
        bouton: bouton instanceof HTMLElement,
      };
      sonde.remove();
      return mesure;
    });
  expect(await releve()).toEqual({ reduit: false, defilement: "smooth", duree: 150, transition: false, animation: false, css: "smooth", bouton: true });
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await releve()).toEqual({ reduit: true, defilement: "auto", duree: 0, transition: true, animation: true, css: "auto", bouton: true });
});

test("animations réduites : le bandeau de l'accueil ne change plus tout seul", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de bandeau tournant au téléviseur");
  await ouvrir(page, info, "accueil");
  const points = page.locator(".hero .dots button, .dots button");
  await expect(points.nth(1)).toBeVisible();
  const actif = () => points.evaluateAll((list) => list.findIndex((b) => b.classList.contains("active")));
  // Le bandeau se met en pause sous la souris : elle le quitte après chaque clic.
  const quitter = async () => {
    await page.mouse.move(2, 2);
    await page.locator(".hero").first().dispatchEvent("mouseleave");
  };
  // Un point touché relance le compte à rebours (5 s) : sans réglage, le bandeau passe au suivant.
  await points.nth(1).click();
  await quitter();
  expect(await actif()).toBe(1);
  await expect.poll(actif, { timeout: 9000, message: "sans réglage, le bandeau tourne" }).not.toBe(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await points.nth(1).click();
  await quitter();
  await page.waitForTimeout(6500);
  expect(await actif(), "animations réduites : il reste où on l'a mis").toBe(1);
  // La jauge du point actif ne se remplit pas non plus.
  expect(await page.locator(".dots .fill").evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
});
