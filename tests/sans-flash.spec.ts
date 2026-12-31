// Rien ne clignote : ce qui joue reste affiché en attendant la suite du serveur, et la fenêtre ne change de taille que cachée.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

type Invoke = (c: string, a: unknown, o: unknown) => Promise<unknown>;
type W = { __TAURI_INTERNALS__: { invoke: Invoke }; suite: string[]; vues: string[]; fini: boolean };

/** Exécute `lance` (`p` : le lecteur) avec un serveur lent, et rend ce que `voir` a montré, image par image, avant sa réponse. */
const attente = (page: Page, commandes: string[], lance: string, voir: string) =>
  page.evaluate(
    async ({ commandes, lance, voir }) => {
      const w = window as unknown as W;
      const p = await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string);
      const invoke = w.__TAURI_INTERNALS__.invoke;
      let recu = false;
      w.__TAURI_INTERNALS__.invoke = async (c, a, o) => {
        if (commandes.includes(c)) await new Promise((r) => setTimeout(r, 400)).then(() => (recu = true));
        return invoke(c, a, o);
      };
      const lire = new Function("return " + voir) as () => unknown;
      const vues = new Set([JSON.stringify(lire())]);
      new Function("p", lance)(p);
      while (!recu) {
        await new Promise(requestAnimationFrame);
        if (!recu) vues.add(JSON.stringify(lire()));
      }
      w.__TAURI_INTERNALS__.invoke = invoke;
      return [...vues].map((v) => JSON.parse(v) as unknown);
    },
    { commandes, lance, voir },
  );

test("changer de musique : la file affichée et « Suivant » ne bougent pas en attendant la nouvelle", async ({ page }, info) => {
  await ouvrir(page, info, "musique");
  const tv = appareil(info) === "tv";
  await page.evaluate(async () => ((await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player.expanded = true));
  if (appareil(info) === "pc") {
    await page.evaluate(async () => ((await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player.expanded = false));
    await page.locator(".dock").getByRole("button", { name: "File d'attente" }).click();
    await expect(page.locator(".queue .q").nth(3)).toBeVisible();
  }
  await page.waitForTimeout(400);
  // La file ouverte de la barre, celle de l'écran de lecture, et les boutons grisés.
  const voir = `[document.querySelectorAll(".q").length, [...document.querySelectorAll("button:disabled")].length, document.querySelector(".queue-head .muted")?.textContent ?? ""]`;
  const vues = (await attente(page, ["play_music", "music_queue"], `p.playMusic("1208")`, voir)) as [number, number, string][];
  if (tv || appareil(info) === "pc") expect(vues[0][0]).toBeGreaterThan(3);
  expect(vues).toHaveLength(1);
});

test("changer la qualité d'une vidéo : son titre et sa progression restent", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "le même lecteur partout");
  await ouvrir(page, info, "lecteur&ordinateur");
  const vues = (await attente(page, ["play"], `p.setQuality(4000)`, `[document.querySelector(".overlay strong")?.textContent, document.querySelector(".overlay").innerText.match(/\\d+:\\d+(:\\d+)?/)?.[0]]`)) as [string, string][];
  expect(vues).toHaveLength(1);
  expect(vues[0][0]).toBeTruthy();
  expect(vues[0][1]).toContain("41:12");
});

/** Note, dans l'ordre, les ordres donnés à la fenêtre et ce que la page montre alors. */
const suivre = (page: Page, vue: string) =>
  page.evaluate((vue) => {
    const w = window as unknown as W;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.suite = [];
    w.__TAURI_INTERNALS__.invoke = async (c, a, o) => {
      const x = a as { hidden?: boolean; value?: boolean; ratio?: number };
      // Windows met un instant à changer la fenêtre : la page s'est redessinée d'ici là.
      if (c === "mini_open") await new Promise((r) => setTimeout(r, 80));
      const la = document.querySelector(vue) ? "ouvert" : "fermé";
      if (c === "mini_veil") w.suite.push(x.hidden ? "cacher" : "montrer");
      if (c === "plugin:window|set_fullscreen") w.suite.push(`plein écran ${x.value}`);
      if (c === "mini_open") w.suite.push(`forme ${x.ratio}, liste ${la}`);
      return invoke(c, a, o);
    };
  }, vue);
const suite = (page: Page) => page.evaluate(() => (window as unknown as W).suite);

test("fin d'un film ou d'un livre en plein écran : la fenêtre rapetisse cachée", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "plein écran de l'ordinateur");
  await ouvrir(page, info, "lecteur&ordinateur");
  await suivre(page, ".overlay");
  await page.keyboard.press("f");
  await expect.poll(() => suite(page)).toEqual(["plein écran true"]);
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).stop());
  await expect.poll(() => suite(page)).toEqual(["plein écran true", "cacher", "plein écran false", "montrer"]);

  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/books.svelte.ts" as string)).leaveReaderFullscreen());
  await expect.poll(async () => (await suite(page)).slice(4)).toEqual(["cacher", "plein écran false", "montrer"]);
});

test("« Fermer » une vidéo en plein écran : un seul passage, fenêtre cachée", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "plein écran de l'ordinateur");
  await ouvrir(page, info, "lecteur&ordinateur");
  await suivre(page, ".overlay");
  await page.keyboard.press("f");
  await expect.poll(() => suite(page)).toEqual(["plein écran true"]);
  await page.locator(".overlay").getByRole("button", { name: "Fermer" }).first().click();
  await expect(page.locator(".overlay")).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await suite(page)).toEqual(["plein écran true", "cacher", "plein écran false", "montrer"]);
});

test("mini lecteur ouvert depuis une vidéo en plein écran : un seul passage, qui sort du plein écran", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "ordinateur, sous Windows");
  await ouvrir(page, info, "lecteur&ordinateur");
  await suivre(page, ".overlay");
  await page.keyboard.press("f");
  await expect.poll(() => suite(page)).toEqual(["plein écran true"]);
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/miniPlayer.svelte.ts" as string)).openMini());
  await page.waitForTimeout(300);
  expect((await suite(page)).map((s) => s.split(",")[0].replace(/ [\d.]+$/, ""))).toEqual(["plein écran true", "cacher", "forme", "montrer"]);
});

test("mini lecteur : la fenêtre se raccourcit avant que la liste ne parte, la pochette ne s'étire pas", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "ordinateur, sous Windows");
  await ouvrir(page, info, "musique&ordinateur");
  await page.locator(".dock").getByRole("button", { name: "Ouvrir le mini lecteur" }).click();
  await expect(page.locator(".mini-player")).toBeVisible();
  await suivre(page, ".mini-player .drawer, .mini-player.listed");
  const liste = () => page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/miniPlayer.svelte.ts" as string)).toggleList());
  await liste();
  await liste();
  expect((await suite(page)).filter((s) => s.startsWith("forme"))).toEqual(["forme 0.5, liste ouvert", "forme 1, liste ouvert"]);
  await expect(page.locator(".mini-player .drawer")).toHaveCount(0);
});
