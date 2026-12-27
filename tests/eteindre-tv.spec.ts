// Téléviseur : le bouton « Éteindre Maku », rond, à droite des rubriques des Réglages (MainActivity.kt, `quit`).
import { expect, test } from "@playwright/test";
import { appareil, ouvrir, touche } from "./outils";

test("Réglages : le bouton rond « Éteindre Maku » s'atteint après le dernier onglet, et arrête la musique puis Maku", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await page.setViewportSize({ width: 1280, height: 720 });
  await ouvrir(page, info, "reglages");
  await page.evaluate(() => {
    const w = window as unknown as { arrets: number; PlexrDevice: object };
    w.arrets = 0;
    w.PlexrDevice = { quit: () => w.arrets++ };
  });
  const arrets = () => page.evaluate(() => (window as unknown as { arrets: number }).arrets);
  const musique = () => page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player.active as boolean);
  const onglets = page.locator(".settings-tabs button");
  const bouton = page.getByRole("button", { name: "Éteindre Maku" });

  // Rond, de la hauteur de la barre, juste à sa droite.
  const barre = (await page.locator(".settings-tabs").boundingBox())!;
  const rond = (await bouton.boundingBox())!;
  expect(Math.abs(rond.width - rond.height)).toBeLessThan(1);
  expect(Math.abs(rond.height - barre.height)).toBeLessThan(1);
  expect(Math.abs(rond.y - barre.y)).toBeLessThan(1);
  expect(rond.x - (barre.x + barre.width)).toBeGreaterThan(8);
  expect(rond.x - (barre.x + barre.width)).toBeLessThan(30);

  await onglets.last().focus();
  await touche(page, "ArrowRight");
  await expect(bouton).toBeFocused();
  // Au bout de la ligne : droite et haut y restent, gauche revient au dernier onglet, bas entre dans la page.
  await touche(page, "ArrowRight");
  await touche(page, "ArrowUp");
  await expect(bouton).toBeFocused();
  await touche(page, "ArrowLeft");
  await expect(onglets.last()).toBeFocused();
  await touche(page, "ArrowRight");
  await touche(page, "ArrowDown");
  expect(await page.evaluate(() => !!document.activeElement?.closest("[data-nav-lines]"))).toBe(true);

  // Y passer n'éteint rien ; OK arrête la musique, puis Maku.
  expect(await arrets()).toBe(0);
  await page.evaluate(async () => ((await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player.active = true));
  await bouton.focus();
  await touche(page, "Enter");
  expect(await musique()).toBe(false);
  await expect.poll(arrets).toBe(1);
});

test("Réglages : « Éteindre Maku » n'existe que sur téléviseur", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "ordinateur et téléphone");
  await ouvrir(page, info, "reglages");
  await expect(page.locator(".settings")).toBeVisible();
  await expect(page.locator("[data-after-tabs]")).toHaveCount(0);
});
