// Jellyfin et Emby : ce que l'administrateur envoie depuis son tableau de bord (jellyfin_remote.rs) arrive à la page.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir, retour } from "./outils";

const recevoir = (page: Page, payload: unknown) =>
  page.evaluate(async (payload) => {
    await (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: "server-command", payload });
  }, payload);
const lecteur = (page: Page) => page.evaluate(async () => (({ active, paused }) => ({ active, paused }))((await import("/src/lib/player.svelte.ts")).player));
const message = (suite: object = {}) => ({ kind: "message", server: "Maison", title: null, text: "Le serveur redémarre à 22 h.", ms: 5000, ...suite });

/** Note les commandes envoyées au lecteur ; rend de quoi les lire. */
async function commandes(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __sent: string[]; __TAURI_INTERNALS__: { invoke: (c: string, a?: { args?: unknown[] }, o?: unknown) => Promise<unknown> } };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__sent = [];
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      if (c === "player_command") w.__sent.push(JSON.stringify(a?.args));
      return invoke(c, a, o);
    };
  });
  return () => page.evaluate(() => (window as unknown as { __sent: string[] }).__sent.filter((x) => x.includes("cycle") || x.includes("seek")));
}

test("message de l'administrateur : lisible par-dessus le film, qui continue", async ({ page }, info) => {
  await ouvrir(page, info, "lecteur");
  await expect.poll(async () => (await lecteur(page)).active).toBe(true);
  await recevoir(page, message());
  const carte = page.locator(".toasts .toast");
  await expect(carte).toContainText("Message de Maison");
  await expect(carte).toContainText("Le serveur redémarre à 22 h.");
  // Rien ne le couvre : c'est bien lui que l'on voit à cet endroit.
  await page.waitForTimeout(400);
  const dessus = await carte.locator(".title").evaluate((el) => {
    const r = el.getBoundingClientRect();
    return !!document.elementFromPoint(r.x + 8, r.y + r.height / 2)?.closest(".toast");
  });
  expect(dessus).toBe(true);
  // En haut : ni les commandes du film ni ses sous-titres ne sont couverts. Au centre, ou sur toute la largeur.
  const boite = (await carte.boundingBox())!;
  const ecran = page.viewportSize()!;
  expect(boite.y + boite.height).toBeLessThan(ecran.height / 3);
  expect(Math.abs(boite.x + boite.width / 2 - ecran.width / 2)).toBeLessThan(2);
  if (appareil(info) === "tv") expect(await carte.locator(".text").evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(22);
  expect((await lecteur(page)).active).toBe(true);
});

test("message avec une durée : il reste exactement ce temps, et garde son titre", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "la même horloge partout");
  await page.clock.install();
  await ouvrir(page, info, "reglages");
  await recevoir(page, message({ title: "Maintenance" }));
  const carte = page.locator(".toasts .toast", { hasText: "Maintenance" });
  await expect(carte).toBeVisible();
  await page.clock.runFor(4_500);
  await expect(carte).toBeVisible();
  await page.clock.runFor(1_500);
  await expect(carte).toHaveCount(0);
  await recevoir(page, message({ title: "Maintenance", ms: 90_000 }));
  await page.clock.runFor(88_000);
  await expect(carte).toBeVisible();
  await page.clock.runFor(4_000);
  await expect(carte).toHaveCount(0);
});

const panneau = (page: Page) => page.getByRole("alertdialog");
/** Le panneau ignore ce qui arrive dans son premier instant. */
const lu = (page: Page) => page.waitForTimeout(700);

test("message sans durée : un panneau au centre, fond flouté, jusqu'à « OK »", async ({ page }, info) => {
  await ouvrir(page, info, "reglages");
  await recevoir(page, message({ ms: null }));
  await recevoir(page, message({ ms: null, title: "Maintenance", text: "Second message." }));
  await expect(panneau(page)).toContainText("Message de Maison");
  await expect(panneau(page)).toContainText("Le serveur redémarre à 22 h.");
  await expect(page.locator(".toasts .toast")).toHaveCount(0);
  const ok = page.getByRole("button", { name: "OK", exact: true });
  await expect(ok).toBeFocused();
  const boite = (await panneau(page).boundingBox())!;
  const ecran = page.viewportSize()!;
  expect(Math.abs(boite.x + boite.width / 2 - ecran.width / 2)).toBeLessThan(2);
  expect(Math.abs(boite.y + boite.height / 2 - ecran.height / 2)).toBeLessThan(2);
  // Flouté partout, téléviseur compris (le flou y est retiré ailleurs).
  expect(await page.locator(".server-backdrop").evaluate((el) => getComputedStyle(el).backdropFilter)).toContain("blur(");
  // À côté du panneau : rien ne se ferme.
  await lu(page);
  await page.mouse.click(5, 5);
  await expect(panneau(page)).toContainText("Le serveur redémarre à 22 h.");
  await ok.click();
  // Le suivant attend son tour, puis son propre « OK ».
  await expect(panneau(page)).toContainText("Second message.");
  await expect(panneau(page)).toContainText("Maintenance");
  await expect(panneau(page)).toContainText("Maison");
  await lu(page);
  await ok.click();
  await expect(panneau(page)).toHaveCount(0);
});

test("message sans durée pendant un film : les touches sont pour lui, pas pour le film", async ({ page }, info) => {
  test.skip(!["pc", "tv"].includes(appareil(info)), "clavier et télécommande");
  await ouvrir(page, info, "lecteur");
  await expect.poll(async () => (await lecteur(page)).active).toBe(true);
  const envoye = await commandes(page);
  await recevoir(page, message({ ms: null }));
  // « OK » appuyé à l'instant où il arrive, ou gardé enfoncé : il n'a pas été lu.
  await page.keyboard.press("Enter");
  await expect(panneau(page)).toBeVisible();
  await lu(page);
  for (const touche of ["ArrowRight", "ArrowLeft", "ArrowUp", "m", "f"]) await page.keyboard.press(touche);
  await expect(panneau(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "OK", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(panneau(page)).toHaveCount(0);
  expect(await envoye()).toEqual([]);
  // Retour (télécommande) vaut « OK », et ne quitte pas le film.
  await recevoir(page, message({ ms: null }));
  await lu(page);
  await retour(page);
  await expect(panneau(page)).toHaveCount(0);
  expect((await lecteur(page)).active).toBe(true);
});

test("message reçu hors de l'écran : il attend le retour dans Maku", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "musique de fond, téléphone en poche");
  await ouvrir(page, info, "reglages");
  const visible = (oui: boolean) =>
    page.evaluate((etat) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => etat });
      document.dispatchEvent(new Event("visibilitychange"));
    }, oui ? "visible" : "hidden");
  await visible(false);
  await recevoir(page, message());
  await page.waitForTimeout(200);
  await expect(page.locator(".toasts .toast")).toHaveCount(0);
  await visible(true);
  await expect(page.locator(".toasts .toast")).toHaveCount(1);
});

test("arrêt depuis le tableau de bord : dit s'il vient de l'administrateur, silencieux s'il vient de soi", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "les mêmes commandes partout");
  await ouvrir(page, info, "lecteur");
  await expect.poll(async () => (await lecteur(page)).active).toBe(true);
  await recevoir(page, { kind: "media", action: "stop", other: true });
  await expect.poll(async () => (await lecteur(page)).active).toBe(false);
  await expect(page.getByText("Lecture arrêtée par le serveur")).toBeVisible();
  // Plus rien ne joue : un second arrêt ne dit rien de plus.
  await recevoir(page, { kind: "media", action: "stop", other: true });
  await page.waitForTimeout(200);
  await expect(page.locator(".toasts .toast")).toHaveCount(1);
  await ouvrir(page, info, "lecteur");
  await expect.poll(async () => (await lecteur(page)).active).toBe(true);
  await recevoir(page, { kind: "media", action: "stop", other: false });
  await expect.poll(async () => (await lecteur(page)).active).toBe(false);
  await expect(page.locator(".toasts .toast")).toHaveCount(0);
});

test("pause depuis le tableau de bord : elle est transmise au lecteur", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "les mêmes commandes partout");
  await ouvrir(page, info, "lecteur");
  await expect.poll(async () => (await lecteur(page)).active).toBe(true);
  const envoye = await commandes(page);
  const enPause = (await lecteur(page)).paused;
  // Déjà dans l'état demandé : rien à faire.
  await recevoir(page, { kind: "media", action: enPause ? "pause" : "play", other: true });
  await page.waitForTimeout(200);
  expect(await envoye()).toEqual([]);
  await recevoir(page, { kind: "media", action: enPause ? "play" : "pause", other: true });
  await expect.poll(envoye).toEqual(['["cycle","pause"]']);
  await recevoir(page, { kind: "media", action: "seek:9000", other: true });
  await expect.poll(envoye).toEqual(['["cycle","pause"]', '["seek",9,"absolute"]']);
});
