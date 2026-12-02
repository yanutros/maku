// Un épisode fini est marqué vu, même quand on quitte son générique avant 90 % de sa durée (« Passer le générique » puis
// l'épisode suivant). Le lecteur d'Android est simulé par son pont ; celui de l'ordinateur (mpv) par ses commandes.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

type Envoi = { ratingKey: string; playback: string; timeMs: number; watched?: boolean };

async function android(page: Page) {
  await page.addInitScript(() => {
    const known: Record<string, (...a: string[]) => unknown> = { claim: () => true, videoOpen: () => undefined, isTv: () => false, insets: () => "0,0" };
    (window as unknown as { MakuBridge: unknown }).MakuBridge = new Proxy(known, { get: (t, name: string) => t[name] ?? (() => undefined) });
  });
}

/** Un épisode de 1 000 s dont le générique commence à `generique` s, arrêté sur `position` s, avec une suite. */
const episode = (page: Page, generique: number, position: number) =>
  page.evaluate(
    async ({ generique, position }) => {
      const { player } = await import("/src/lib/player.svelte.ts");
      Object.assign(player, {
        position,
        duration: 1000,
        markers: [{ kind: "credits", startMs: generique * 1000, endMs: 990_000 }],
        nextKey: "suivant",
        upNext: { title: "Suivant", showTitle: null, number: null, summary: null, durationMs: null, poster: null, thumb: null, backdrop: null },
      });
    },
    { generique, position },
  );

const arrets = (page: Page) =>
  page.evaluate(() => ((window as unknown as { __timelines?: Envoi[] }).__timelines ?? []).filter((t) => t.playback === "stopped").map((t) => !!t.watched));
const mpv = (page: Page) => page.evaluate(() => (window as unknown as { __mpv?: string[] }).__mpv ?? []);
const arreter = (page: Page) => page.evaluate(async () => (await import("/src/lib/player.svelte.ts")).stop());

test("Android : « Passer le générique » puis l'épisode suivant marque l'épisode vu, même avant 90 %", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "le lecteur d'Android est le même partout ; une fois suffit");
  await android(page);
  await ouvrir(page, info, "lecteur&android");
  await episode(page, 850, 855);
  await page.getByRole("button", { name: "Passer le générique" }).click();
  const fin = page.getByRole("dialog", { name: "Épisode suivant" });
  await expect(fin).toBeVisible();
  await fin.getByRole("button", { name: "Lire" }).last().click();
  await expect.poll(() => arrets(page)).toEqual([true]);
});

test("Android : quitter pendant le générique marque vu ; avant, non ; un faux générique au début non plus", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "le lecteur d'Android est le même partout ; une fois suffit");
  for (const [generique, position, vu] of [
    [850, 900, true],
    [850, 840, false],
    [100, 500, false],
  ] as const) {
    await android(page);
    await ouvrir(page, info, "lecteur&android");
    await page.evaluate(() => ((window as unknown as { __timelines: unknown[] }).__timelines = []));
    await episode(page, generique, position);
    await arreter(page);
    await expect.poll(() => arrets(page), `générique à ${generique} s, arrêt à ${position} s`).toEqual([vu]);
  }
});

test("Android : changer de qualité pendant le générique ne marque pas l'épisode vu", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "le lecteur d'Android est le même partout ; une fois suffit");
  await android(page);
  await ouvrir(page, info, "lecteur&android");
  await page.evaluate(() => ((window as unknown as { __timelines: unknown[] }).__timelines = []));
  await episode(page, 850, 870);
  await page.evaluate(async () => void (await import("/src/lib/player.svelte.ts")).setQuality(4000));
  await expect.poll(() => arrets(page)).toEqual([false]);
});

test("sans repères du serveur, la lecture s'arrête normalement", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "une fois suffit");
  await android(page);
  await ouvrir(page, info, "lecteur&android");
  await episode(page, 850, 855);
  await page.evaluate(async () => Object.assign((await import("/src/lib/player.svelte.ts")).player, { markers: null }));
  await arreter(page);
  await expect.poll(() => arrets(page)).toEqual([false]);
});

test("ordinateur : mpv apprend que l'épisode est fini avant d'être arrêté ; pas s'il est quitté plus tôt", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "lecteur de l'ordinateur");
  await ouvrir(page, info, "lecteur");
  await page.evaluate(() => ((window as unknown as { __mpv: string[] }).__mpv = []));
  await episode(page, 850, 855);
  await arreter(page);
  await expect.poll(() => mpv(page)).toEqual(["player_finished", "player_stop"]);
  await ouvrir(page, info, "lecteur");
  await page.evaluate(() => ((window as unknown as { __mpv: string[] }).__mpv = []));
  await episode(page, 850, 400);
  await arreter(page);
  await expect.poll(() => mpv(page)).toEqual(["player_stop"]);
});
