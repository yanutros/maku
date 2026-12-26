// Du titre à son album, de son nom à l'artiste : dans les listes sur ordinateur, dans la lecture en cours partout.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

/** Retient les lectures lancées. */
const ecouter = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { lances: number; __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o?: unknown) => unknown } };
    const vrai = w.__TAURI_INTERNALS__.invoke;
    w.lances = 0;
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      if (c === "play_music" || c === "music_queue") w.lances++;
      return vrai(c, a, o);
    };
  });
const lances = (page: Page) => page.evaluate(() => (window as unknown as { lances: number }).lances);
const page_ = (page: Page, sorte: "Album" | "Artiste") => expect(page.locator(".detail .eyebrow").first()).toHaveText(sorte);
const nomme = (page: Page, nom: string) => expect(page.getByRole("heading", { name: nom, level: 1 })).toBeVisible();

async function playlist(page: Page) {
  await page.evaluate(async () => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a?: unknown) => Promise<{ ratingKey: string }[]> } };
    const [p] = await w.__TAURI_INTERNALS__.invoke("plex_playlists", {});
    (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "item", ratingKey: p.ratingKey });
  });
  await expect(page.locator(".detail .eyebrow").first()).toHaveText("Playlist");
}

/** Clic au début du texte, là où il est écrit. */
const surLeTexte = (l: Locator) => l.click({ position: { x: 8, y: 8 } });

test("ordinateur : dans une liste, le titre et l'album ouvrent l'album, l'artiste sa page, le reste lance", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "liens des listes : ordinateur");
  await ouvrir(page, info, "musique");
  await ecouter(page);
  const listes: [string, () => Promise<void>, string, string | null][] = [
    ["Titres du moment", async () => {}, ".columns .track", null],
    ["playlist", () => playlist(page), ".tracks .row:not(.header)", ".album"],
  ];
  for (const [nom, aller, ligne, colonne] of listes) {
    const revenir = async () => {
      await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).back());
      await expect(page.locator(ligne).first(), nom).toBeVisible();
      // La page retrouve son défilement : la ligne ne bouge plus.
      await page.waitForTimeout(400);
    };
    await aller();
    const l = page.locator(ligne).first();
    const artiste = await l.locator(".a .link").innerText();
    await surLeTexte(l.locator(".t .link"));
    await page_(page, "Album");
    await revenir();
    await surLeTexte(l.locator(".a .link"));
    await page_(page, "Artiste");
    await nomme(page, artiste);
    await revenir();
    if (colonne) {
      const album = await l.locator(`${colonne} .link`).innerText();
      await surLeTexte(l.locator(`${colonne} .link`));
      await nomme(page, album);
      await revenir();
    }
    expect(await lances(page), "un lien ne lance rien").toBe(0);
    // À droite du texte : la lecture, sans quitter la page.
    const [bord, t] = [(await l.boundingBox())!, (await l.locator(".t .link").boundingBox())!];
    await l.click({ position: { x: t.x + t.width + 25 - bord.x, y: t.y + t.height / 2 - bord.y } });
    await expect.poll(() => lances(page)).toBe(1);
    await expect(l).toBeVisible();
    await page.evaluate(() => ((window as unknown as { lances: number }).lances = 0));
  }
});

test("ordinateur : sur la page d'un album, le titre se lance ; sur celle d'un artiste, il ouvre son album", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "liens des listes : ordinateur");
  await ouvrir(page, info, "ecoute");
  await page.keyboard.press("Escape");
  await expect(page.locator(".now-playing")).toHaveCount(0);
  await ecouter(page);
  const album = await page.getByRole("heading", { level: 1 }).innerText();
  await surLeTexte(page.locator(".tracks .row:not(.header) .t").first());
  await expect.poll(() => lances(page)).toBe(1);
  await nomme(page, album);
  await page.locator(".info > .artist").click();
  await page_(page, "Artiste");
  // L'artiste de ses propres titres ne mène nulle part ; leur nom, à leur album.
  await expect(page.locator(".popular .a .link")).toHaveCount(0);
  await surLeTexte(page.locator(".popular .t .link").first());
  await page_(page, "Album");
});

test("téléphone et télé : toucher un titre d'une liste le lance", async ({ page }, info) => {
  test.skip(!["telephone", "tv"].includes(appareil(info)), "sans souris");
  await ouvrir(page, info, "vide");
  await ecouter(page);
  await playlist(page);
  await expect(page.locator(".tracks .link")).toHaveCount(0);
  await surLeTexte(page.locator(".tracks .row:not(.header) .t").first());
  await expect.poll(() => lances(page)).toBe(1);
  await expect(page.locator(".detail .eyebrow").first()).toHaveText("Playlist");
});

test("lecture en cours : le titre et l'album ouvrent l'album, l'artiste sa page ; la musique continue", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "la télé a son propre écran de lecture");
  await ouvrir(page, info, "ecoute");
  const ecran = page.locator(".now-playing");
  const rouvrir = async () => {
    await page.evaluate(async () => {
      (await import(/* @vite-ignore */ "/src/lib/player/state.svelte.ts" as string)).player.expanded = true;
    });
    await expect(ecran).toBeVisible();
  };
  const [artiste, album] = await ecran.locator(".sub .link").allInnerTexts();
  await ecran.locator("h1 .link").click();
  await expect(ecran).toHaveCount(0);
  await page_(page, "Album");
  await nomme(page, album);
  await rouvrir();
  await ecran.locator(".sub .link").first().click();
  await expect(ecran).toHaveCount(0);
  await nomme(page, artiste);
  await rouvrir();
  await ecran.locator(".sub .link").nth(1).click();
  await nomme(page, album);
  await expect(page.locator(".dock .title")).not.toBeEmpty();
});

test("barre de musique : le titre ouvre l'album ; au téléphone, il ouvre l'écran de lecture", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "la télé a sa propre barre");
  await ouvrir(page, info, "ecoute");
  await page.evaluate(async () => {
    (await import(/* @vite-ignore */ "/src/lib/player/state.svelte.ts" as string)).player.expanded = false;
    (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "home" });
  });
  await expect(page.locator(".now-playing")).toHaveCount(0);
  await page.locator(".dock .title").click({ position: { x: 8, y: 8 } });
  if (appareil(info) === "telephone") await expect(page.locator(".now-playing")).toBeVisible();
  else await page_(page, "Album");
});

test("ordinateur : le nom de l'artiste sous la pochette d'un album ouvre sa page", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "ordinateur");
  await ouvrir(page, info, "musique");
  const lien = page.locator(".card .sub .link").first();
  const artiste = await lien.innerText();
  await surLeTexte(lien);
  await page_(page, "Artiste");
  await nomme(page, artiste);
});
