// Android : un fichier que l'appareil ne lit pas tel quel (format refusé, mémoire de l'appareil qui s'effondre) passe
// à la conversion du serveur, et la fois suivante y part directement. « Originale » le relit tel quel.
// Le lecteur natif est simulé : le pont d'Android (`MakuBridge`) note chaque fichier ouvert.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

type W = { __opened: { url: string; offsetMs: number }[]; __plexrVideo: (e: unknown) => void };

async function android(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as W & { MakuBridge: unknown };
    w.__opened = [];
    // Les méthodes du pont dont le test ne dépend pas (thème de l'icône, barres système…) ne font rien.
    const known: Record<string, (...a: string[]) => unknown> = {
      claim: () => true,
      videoOpen: (_key, json) => w.__opened.push(JSON.parse(json)),
      isTv: () => false,
      insets: () => "0,0",
    };
    w.MakuBridge = new Proxy(known, { get: (t, name: string) => t[name] ?? (() => undefined) });
  });
}

const opened = (page: Page) => page.evaluate(() => (window as unknown as W).__opened.map((o) => o.url));
const remembered = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("maku.converted") ?? "[]"));
const signal = (page: Page, e: unknown) => page.evaluate((e) => (window as unknown as W).__plexrVideo(e), e);

/** La même vidéo, relancée comme on la relancerait depuis sa fiche. */
async function relancer(page: Page) {
  await page.evaluate(async () => {
    const m = await import("/src/lib/player.svelte.ts");
    const key = m.player.ratingKey;
    m.stop();
    await m.play(key);
  });
}

test("format refusé : conversion, retenue pour la lecture suivante, et « Originale » relit le fichier", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "le lecteur d'Android est le même partout ; une fois suffit");
  await android(page);
  await ouvrir(page, info, "lecteur&android");
  await expect.poll(() => opened(page)).toEqual(["demo://original"]);

  // Seul le son est refusé : le serveur ne convertit que lui, puis tout quand ça ne suffit pas.
  await signal(page, { unsupported: "audio" });
  await expect.poll(() => opened(page)).toEqual(["demo://original", "demo://conversion?copy=1"]);
  expect(await remembered(page)).toEqual([[expect.stringMatching(/^plex:demo\|.+\|0$/), "audio"]]);
  await signal(page, { error: "décodeur" });
  await expect.poll(() => opened(page)).toHaveLength(3);
  expect((await opened(page))[2]).toBe("demo://conversion?copy=0");
  expect((await remembered(page))[0][1], "la conversion complète remplace celle du son seul").toBe("full");

  // Lecture suivante : directement la conversion complète, sans essayer le fichier d'origine.
  await relancer(page);
  await expect.poll(() => opened(page)).toHaveLength(4);
  expect((await opened(page))[3]).toBe("demo://conversion?copy=0");

  // Le menu de qualité le dit, et « Lire le fichier d'origine » oublie le fichier.
  await page.locator(".overlay .pill").last().click();
  await page.getByRole("button", { name: "Qualité" }).click();
  await expect(page.getByText("Cet appareil ne lit pas ce fichier tel quel")).toBeVisible();
  await page.getByRole("button", { name: "Lire le fichier d'origine" }).click();
  await expect.poll(() => opened(page)).toHaveLength(5);
  expect((await opened(page))[4]).toBe("demo://original");
  expect(await remembered(page)).toEqual([]);
});

test("coupure du serveur : le fichier est rouvert au même endroit ; converti si elle dure, sans être retenu", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "le lecteur d'Android est le même partout ; une fois suffit");
  await android(page);
  await ouvrir(page, info, "lecteur&android");
  await expect.poll(() => opened(page)).toEqual(["demo://original"]);
  await signal(page, { position: 3511000, duration: 3765000, paused: false, aid: 2, sid: 3, tracks: [{ id: 3, type: "sub", lang: "fr" }] });

  // Le fichier d'origine, au même endroit, avec les pistes en cours : pas de conversion.
  const coupure = { error: "Source error", network: true };
  await signal(page, coupure);
  await expect.poll(() => opened(page)).toEqual(["demo://original", "demo://original"]);
  const dernier = () => page.evaluate(() => (window as unknown as W).__opened.at(-1));
  expect(await dernier()).toMatchObject({ offsetMs: 3511000, aid: 2, sid: 3, paused: false });

  // Le serveur coupe encore : il convertit, mais l'appareil sait lire ce fichier, rien n'est retenu.
  await signal(page, coupure);
  await expect.poll(() => opened(page)).toHaveLength(3);
  expect((await opened(page))[2]).toBe("demo://conversion?copy=0");
  expect(await remembered(page)).toEqual([]);
  await page.locator(".overlay .pill").last().click();
  await page.getByRole("button", { name: "Qualité" }).click();
  await expect(page.getByText("Le serveur ne donnait plus ce fichier")).toBeVisible();
  await page.getByRole("button", { name: "Lire le fichier d'origine" }).click();
  await expect.poll(() => opened(page)).toHaveLength(4);
  expect((await opened(page))[3]).toBe("demo://original");
});

test("lecture arrêtée par l'administrateur : son message, sans conversion, et la vidéo se relance", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "le lecteur d'Android est le même partout ; une fois suffit");
  await android(page);
  await ouvrir(page, info, "lecteur&android");
  await expect.poll(() => opened(page)).toEqual(["demo://original"]);
  const arreter = (texte: string | undefined) => page.evaluate((t) => ((window as unknown as { __terminated?: string }).__terminated = t), texte);
  const active = () => page.evaluate(async () => (await import("/src/lib/player.svelte.ts")).player.active);
  const etats = () => page.evaluate(() => ((window as unknown as { __timelines?: { playback: string }[] }).__timelines ?? []).map((t) => t.playback));

  // Plex refuse le fichier : la réponse à la progression dit pourquoi. Rien n'est rouvert ni converti.
  await arreter("En pause depuis trop longtemps.");
  await signal(page, { error: "Response code: 503", network: true });
  await expect.poll(active).toBe(false);
  await expect(page.getByText("Lecture arrêtée par le serveur")).toBeVisible();
  await expect(page.getByText("En pause depuis trop longtemps.")).toBeVisible();
  expect(await opened(page)).toEqual(["demo://original"]);
  expect(await remembered(page)).toEqual([]);
  // L'arrêt est envoyé : c'est lui qui fait oublier à Plex la lecture arrêtée.
  await expect.poll(async () => (await etats()).at(-1)).toBe("stopped");

  await arreter(undefined);
  await relancer(page);
  await expect.poll(() => opened(page)).toEqual(["demo://original", "demo://original"]);
  expect(await active()).toBe(true);

  // Sans attendre que le fichier soit refusé : dès la progression suivante (ici, une pause). Sans message : une phrase.
  await arreter("");
  await signal(page, { paused: false });
  await signal(page, { paused: true });
  await expect.poll(active).toBe(false);
  await expect(page.getByText("Son administrateur a mis fin à cette lecture.")).toBeVisible();
});

test("ordinateur : lecture arrêtée par l'administrateur, avec son message", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "mpv n'existe que sur ordinateur");
  await ouvrir(page, info, "lecteur");
  const active = () => page.evaluate(async () => (await import("/src/lib/player.svelte.ts")).player.active);
  await expect.poll(active).toBe(true);
  const envoyer = (autre: boolean) =>
    page.evaluate(async (autre) => {
      const { player } = await import("/src/lib/player.svelte.ts");
      player.session ||= "s";
      const payload = { session: autre ? "ancienne" : player.session, text: "Maintenance ce soir." };
      await (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__.invoke("plugin:event|emit", { event: "player-terminated", payload });
    }, autre);
  // Une lecture précédente : rien à arrêter.
  await envoyer(true);
  await page.waitForTimeout(200);
  expect(await active()).toBe(true);
  await envoyer(false);
  await expect.poll(active).toBe(false);
  await expect(page.getByText("Maintenance ce soir.")).toBeVisible();
});

test("coupure pendant une conversion : elle est relancée une fois, puis la lecture s'arrête", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "le lecteur d'Android est le même partout ; une fois suffit");
  await android(page);
  await ouvrir(page, info, "lecteur&android");
  await page.evaluate(async () => (await import("/src/lib/player.svelte.ts")).setQuality(4000));
  await expect.poll(() => opened(page)).toHaveLength(2);
  await signal(page, { error: "Response code: 404", network: true });
  await expect.poll(() => opened(page)).toEqual(["demo://original", "demo://conversion?copy=0", "demo://conversion?copy=0"]);
  await signal(page, { error: "Response code: 404", network: true });
  await expect.poll(() => page.evaluate(async () => (await import("/src/lib/player.svelte.ts")).player.active)).toBe(false);
  expect(await opened(page)).toHaveLength(3);
});

test("mémoire de l'appareil qui s'effondre : conversion sans rien demander, puis arrêt si elle s'effondre encore", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "le lecteur d'Android est le même partout ; une fois suffit");
  await android(page);
  await ouvrir(page, info, "lecteur&android");
  await expect.poll(() => opened(page)).toEqual(["demo://original"]);

  await signal(page, { memory: { free: 164, dropped: 462 } });
  await expect.poll(() => opened(page)).toEqual(["demo://original", "demo://conversion?copy=0"]);
  await expect(page.getByText("La mémoire de l'appareil s'épuisait")).toBeVisible();
  expect((await remembered(page))[0][1]).toBe("full");
  const active = () => page.evaluate(async () => (await import("/src/lib/player.svelte.ts")).player.active);
  expect(await active()).toBe(true);

  // Déjà entièrement convertie : plus d'autre décodeur à essayer, la lecture s'arrête avant que l'appareil ne fige.
  await signal(page, { memory: { free: 150, dropped: 300 } });
  await expect.poll(active).toBe(false);
  await expect(page.getByText("La lecture est arrêtée pour que l'appareil ne se fige pas.")).toBeVisible();
});

test("qualité réduite choisie : la conversion n'est pas retenue", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "le lecteur d'Android est le même partout ; une fois suffit");
  await android(page);
  await ouvrir(page, info, "lecteur&android");
  await page.evaluate(async () => (await import("/src/lib/player.svelte.ts")).setQuality(4000));
  await expect.poll(() => opened(page)).toEqual(["demo://original", "demo://conversion?copy=0"]);
  // Image figée, conversion demandée : avec une qualité choisie, ce n'est pas le fichier qui est en cause.
  await page.evaluate(async () => (await import("/src/lib/player.svelte.ts")).unstall("transcode"));
  await expect.poll(() => opened(page)).toHaveLength(3);
  expect(await remembered(page)).toEqual([]);
});

test("qualité baissée en cours de film : la conversion attend que le serveur ait appris la fin de l'ancienne lecture", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "le lecteur d'Android est le même partout ; une fois suffit");
  await android(page);
  await ouvrir(page, info, "lecteur&android");
  await expect.poll(() => opened(page)).toHaveLength(1);
  // Un serveur lent à répondre à « lecture arrêtée » : Plex coupe alors toute conversion déjà demandée.
  await page.evaluate(async () => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> }; ordre: string[] };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.ordre = [];
    w.__TAURI_INTERNALS__.invoke = async (c, a, o) => {
      if (c === "video_stream") w.ordre.push("conversion");
      if (c === "report_timeline" && (a as { playback: string }).playback === "stopped") {
        await new Promise((r) => setTimeout(r, 500));
        w.ordre.push("fin reçue");
      }
      return invoke(c, a, o);
    };
    (await import("/src/lib/player.svelte.ts")).setQuality(4000);
  });
  const ordre = () => page.evaluate(() => (window as unknown as { ordre: string[] }).ordre);
  await expect.poll(async () => (await ordre()).length).toBe(2);
  expect(await ordre()).toEqual(["fin reçue", "conversion"]);
});
