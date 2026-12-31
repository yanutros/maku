// Menu de gauche sur ordinateur : ses petites animations (LiveIcon, lib/glide.ts, Logo, Sidebar).
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

const ordinateur = (nom: string) => ["pc", "safari"].includes(nom);
const entree = (page: Page, nom: string) => page.locator("aside button.item", { hasText: nom });
const lecteur = (page: Page, reglage: object) =>
  page.evaluate(async (r) => {
    Object.assign((await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player, r);
  }, reglage);
const attente = (page: Page, n: number) =>
  page.evaluate(async (v) => {
    (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).nav.pendingRequests = v;
  }, n);

/** La démo fige les animations CSS (captures stables) : elles sont rendues à la page. */
const animer = (page: Page) =>
  page.evaluate(() => {
    for (const s of document.querySelectorAll("head > style")) if (s.textContent!.startsWith("*,*::before,*::after{transition:none")) s.remove();
  });

/** Note les animations lancées par le code, avec leur élément et leur départ. */
async function noter(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { faites: { classe: string; depart: string }[] };
    w.faites = [];
    const anime = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      w.faites.push({ classe: this.className.toString(), depart: String((frames as Keyframe[])[0]?.transform ?? "") });
      return anime.call(this, frames, options);
    };
  });
}
const faites = (page: Page, classe: string) =>
  page.evaluate((c) => (window as unknown as { faites: { classe: string; depart: string }[] }).faites.filter((f) => f.classe.split(" ").includes(c)).map((f) => f.depart), classe);

test("les icônes du menu ont les mêmes tracés que les autres, et font leur geste une fois, jusqu'au bout", async ({ page }, info) => {
  test.skip(!ordinateur(appareil(info)), "ordinateur");
  await ouvrir(page, info, "accueil");
  await animer(page);
  const icone = entree(page, "Films").locator("svg.live");
  // Au repos : les tracés d'Icon.svelte, tous là.
  const [traces, film] = await icone.evaluate(async (s) => {
    const { PATHS } = await import(/* @vite-ignore */ "/src/components/Icon.svelte" as string);
    return [[...s.querySelectorAll("path")].map((p) => p.getAttribute("d")).join(""), PATHS.film];
  });
  expect(traces).toBe(film);
  await icone.evaluate((s) => {
    const w = window as unknown as { gestes: number };
    w.gestes = 0;
    s.addEventListener("animationstart", () => w.gestes++);
  });
  await entree(page, "Films").hover();
  await expect(icone).toHaveClass(/\bgo\b/);
  // La souris repart aussitôt : le geste se finit quand même.
  await page.mouse.move(900, 500);
  await expect(icone).toHaveClass(/\bgo\b/);
  await expect(icone).not.toHaveClass(/\bgo\b/);
  expect(await page.evaluate(() => (window as unknown as { gestes: number }).gestes)).toBe(1);
  // Et il recommence au passage suivant.
  await entree(page, "Films").hover();
  await expect(icone).toHaveClass(/\bgo\b/);
});

test("la pastille de la page ouverte glisse jusqu'à la nouvelle entrée, puis la copie disparaît", async ({ page }, info) => {
  test.skip(!ordinateur(appareil(info)), "ordinateur");
  await noter(page);
  await ouvrir(page, info, "accueil");
  const [de, a] = [(await entree(page, "Accueil").boundingBox())!.y, (await entree(page, "Films").boundingBox())!.y];
  await entree(page, "Films").click();
  await expect(entree(page, "Films")).toHaveClass(/active/);
  await expect.poll(() => faites(page, "glide")).toHaveLength(1);
  const depart = Number((await faites(page, "glide"))[0].match(/-?[\d.]+/)![0]);
  expect(Math.abs(depart - (de - a))).toBeLessThan(1);
  await expect(page.locator("aside .glide")).toHaveCount(0);
  await expect(entree(page, "Films")).toHaveCSS("background-image", /gradient/);
  // Rouvrir la même page ne fait rien glisser.
  await entree(page, "Films").click();
  await page.waitForTimeout(200);
  expect(await faites(page, "glide")).toHaveLength(1);
});

test("deux clics rapprochés : la pastille repart d'où elle est, sans laisser de copie", async ({ page }, info) => {
  test.skip(!ordinateur(appareil(info)), "ordinateur");
  await noter(page);
  await ouvrir(page, info, "accueil");
  const y = async (nom: string) => (await entree(page, nom).boundingBox())!.y;
  const [accueil, films, musique] = [await y("Accueil"), await y("Films"), await y("Musique")];
  await page.evaluate(async () => {
    const clic = (nom: string) => [...document.querySelectorAll<HTMLElement>("aside button.item")].find((b) => b.textContent!.includes(nom))!.click();
    clic("Films");
    while (!document.querySelector("aside .glide")) await new Promise(requestAnimationFrame);
    // Arrêtée en chemin, entre les deux premières entrées.
    const trajet = document.querySelector("aside .glide")!.getAnimations()[0];
    trajet.pause();
    trajet.currentTime = 60;
    clic("Musique");
  });
  await expect(entree(page, "Musique")).toHaveClass(/active/);
  await expect.poll(() => faites(page, "glide")).toHaveLength(2);
  const depart = musique + Number((await faites(page, "glide"))[1].match(/-?[\d.]+/)![0]);
  expect(depart).toBeGreaterThan(accueil + 2);
  expect(depart).toBeLessThan(films - 2);
  await expect(page.locator("aside .glide")).toHaveCount(0);
  await expect(page.locator("aside .item.active")).toHaveCount(1);
});

test("le soleil se lève au survol du logo, puis redevient un seul tracé", async ({ page }, info) => {
  test.skip(!ordinateur(appareil(info)), "ordinateur");
  await ouvrir(page, info, "accueil");
  await animer(page);
  const bandes = page.locator("aside .brand .logo path");
  await expect(bandes).toHaveCount(1);
  await page.locator("aside .brand .logo").hover();
  await expect(bandes).toHaveCount(4);
  await expect(bandes).toHaveCount(1);
});

test("musique en cours : trois barres à côté de la bibliothèque, immobiles en pause, absentes sans musique", async ({ page }, info) => {
  test.skip(!ordinateur(appareil(info)), "ordinateur");
  await ouvrir(page, info, "accueil");
  await animer(page);
  const barres = entree(page, "Musique").locator(".beat");
  await lecteur(page, { active: true, video: false, paused: false });
  await expect(barres.locator("i")).toHaveCount(3);
  const bougent = () => barres.evaluate((b) => b.getAnimations({ subtree: true }).filter((a) => a.playState === "running" && "animationName" in a).length);
  expect(await bougent()).toBe(3);
  await lecteur(page, { paused: true });
  await expect.poll(bougent).toBe(0);
  await expect(page.locator("aside .beat")).toHaveCount(1);
  // Le bouton ⋮ prend leur place au survol.
  await entree(page, "Musique").hover();
  await expect(barres).toHaveCSS("opacity", "0");
  await lecteur(page, { active: false });
  await expect(barres).toHaveCount(0);
});

test("la pastille des demandes rebondit quand leur nombre augmente, pas quand il baisse", async ({ page }, info) => {
  test.skip(!ordinateur(appareil(info)), "ordinateur");
  await noter(page);
  await ouvrir(page, info, "accueil&admin");
  const pastille = entree(page, "Demandes").locator(".count");
  await expect(pastille).toBeVisible();
  await page.waitForTimeout(300);
  const avant = (await faites(page, "count")).length;
  await attente(page, 7);
  await expect(pastille).toHaveText(/^\d+$/);
  await expect.poll(async () => (await faites(page, "count")).length).toBe(avant + 1);
  await attente(page, 5);
  await page.waitForTimeout(200);
  expect((await faites(page, "count")).length).toBe(avant + 1);
});

test("« réduire les animations » : rien ne bouge dans le menu", async ({ page }, info) => {
  test.skip(!ordinateur(appareil(info)), "ordinateur");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await noter(page);
  await ouvrir(page, info, "accueil&admin");
  await animer(page);
  await lecteur(page, { active: true, video: false, paused: false });
  await page.locator("aside .brand .logo").hover();
  await entree(page, "Films").hover();
  await expect(page.locator("aside svg.go")).toHaveCount(0);
  await expect(page.locator("aside .brand .logo path")).toHaveCount(1);
  await entree(page, "Films").click();
  await expect(entree(page, "Films")).toHaveClass(/active/);
  expect(await faites(page, "glide")).toEqual([]);
  expect(await faites(page, "count")).toEqual([]);
  await expect(page.locator("aside .beat i").first()).toHaveCSS("animation-name", "none");
});

test("téléviseur : le menu garde ses icônes, sans rien animer", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "accueil");
  await expect(page.locator("aside .item svg").first()).toBeVisible();
  await expect(page.locator("aside svg.live, aside .beat, aside .glide")).toHaveCount(0);
});

test("menu replié : les barres prennent la place de la note, qui revient sous la souris", async ({ page }, info) => {
  test.skip(!ordinateur(appareil(info)), "ordinateur");
  await ouvrir(page, info, "accueil");
  await lecteur(page, { active: true, video: false, paused: false });
  await page.getByRole("button", { name: "Replier le menu" }).click();
  const musique = page.locator("aside .item:has(.beat)");
  const [note, barres] = [musique.locator("svg"), musique.locator(".beat")];
  await expect(note).toHaveCSS("opacity", "0");
  await expect(barres).toHaveCSS("opacity", "1");
  // Exactement au même endroit.
  const [n, b] = [(await note.boundingBox())!, (await barres.boundingBox())!];
  expect(Math.abs(n.x + n.width / 2 - (b.x + b.width / 2))).toBeLessThan(1);
  expect(Math.abs(n.y + n.height / 2 - (b.y + b.height / 2))).toBeLessThan(1);
  await musique.hover();
  await expect(note).toHaveCSS("opacity", "1");
  await expect(barres).toHaveCSS("opacity", "0");
  // Musique arrêtée : la note reste seule.
  await page.mouse.move(900, 500);
  await lecteur(page, { active: false });
  await expect(page.locator("aside .beat")).toHaveCount(0);
  await expect(page.locator('aside .item[title="Musique"] svg')).toHaveCSS("opacity", "1");
});
