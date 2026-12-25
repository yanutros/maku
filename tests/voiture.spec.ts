// Musique du téléphone affichée dans la voiture et sur l'écran verrouillé (MediaService.kt) : la page lui dit si
// l'aléatoire est en marche, et obéit à son bouton. La file lancée depuis la voiture est vérifiée par ShuffleOrderTest.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

interface Fenetre {
  __etats: { title: string; shuffled: boolean }[];
  __plexrMedia(action: string): void;
}

const file = (page: Page) =>
  page.evaluate(async () => {
    const { player } = await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string);
    return { index: player.index as number, cles: (player.queue as { ratingKey: string }[]).map((t) => t.ratingKey), melangee: player.shuffled as boolean };
  });

test("le bouton aléatoire de la voiture mélange la suite, puis la remet dans l'ordre", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "service de musique d'Android");
  await page.addInitScript(() => {
    const w = window as unknown as Fenetre & { PlexrDevice: unknown };
    w.__etats = [];
    w.PlexrDevice = { isTv: () => false, setIconTheme: () => {}, mediaUpdate: (json: string) => w.__etats.push(JSON.parse(json)), mediaStop: () => {} };
  });
  await ouvrir(page, info, "ecoute");
  // Une file assez longue pour que le hasard ne la laisse pas dans l'ordre.
  await page.evaluate(async () => {
    const { player } = await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string);
    player.web = true;
    player.queue = Array.from({ length: 30 }, (_, i) => ({ ...player.queue[0], ratingKey: `t${i}`, title: `Titre ${i}` }));
    player.index = 3;
  });
  const dernier = () => page.evaluate(() => (window as unknown as Fenetre).__etats.at(-1));
  const appuyer = (action: string) => page.evaluate((a) => (window as unknown as Fenetre).__plexrMedia(a), action);
  await expect.poll(dernier).toMatchObject({ title: "Titre 3", shuffled: false });
  const avant = await file(page);

  await appuyer("shuffle");
  await expect.poll(dernier).toMatchObject({ title: "Titre 3", shuffled: true });
  const apres = await file(page);
  expect(apres.index).toBe(3);
  expect(apres.cles.slice(0, 4)).toEqual(avant.cles.slice(0, 4));
  expect(apres.cles).not.toEqual(avant.cles);
  expect([...apres.cles].sort()).toEqual([...avant.cles].sort());

  await appuyer("shuffle");
  await expect.poll(dernier).toMatchObject({ shuffled: false });
  expect((await file(page)).cles).toEqual(avant.cles);
});
