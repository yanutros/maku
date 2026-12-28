// iPad et iPhone : la vidéo passe par le lecteur de l'application (AetherEngine, MakuPlayer.swift), toujours avec le
// fichier d'origine. Le serveur ne convertit jamais : ni qualité réduite, ni secours, ni fichier retenu.
// Le lecteur est simulé : le pont (`webkit.messageHandlers.makuPlayer`) note chaque message de la page.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

type Message = { name: string; value: string };
type W = { __messages: Message[]; __plexrVideo: (e: unknown) => void };

async function ios(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as W;
    w.__messages = [];
    const makuPlayer = { postMessage: (m: Message) => void w.__messages.push(m) };
    Object.defineProperty(window, "webkit", { value: { messageHandlers: { makuPlayer } }, configurable: true });
  });
}

const messages = (page: Page, name: string) => page.evaluate((n) => (window as unknown as W).__messages.filter((m) => m.name === n).map((m) => m.value), name);
const ouverts = async (page: Page) => (await messages(page, "open")).map((v) => JSON.parse(v) as { url: string; offsetMs: number; aid: number | null });
const signal = (page: Page, e: unknown) => page.evaluate((e) => (window as unknown as W).__plexrVideo(e), e);
const active = (page: Page) => page.evaluate(async () => (await import("/src/lib/player.svelte.ts")).player.active);

test.beforeEach(({}, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "même lecteur partout : un moteur Chrome et celui de Safari suffisent");
});

test("le fichier d'origine s'ouvre dans le lecteur de l'application, qui reçoit les commandes", async ({ page }, info) => {
  await ios(page);
  await ouvrir(page, info, "lecteur&ios");
  await expect.poll(async () => (await ouverts(page)).map((o) => o.url)).toEqual(["demo://original"]);
  await expect(page.locator("video"), "la page ne lit pas la vidéo elle-même").toHaveCount(0);

  await page.evaluate(async () => {
    const { mpv } = await import("/src/lib/player.svelte.ts");
    await mpv("cycle", "pause");
    await mpv("seek", 90, "absolute");
    await mpv("set_property", "sid", "no");
  });
  expect(await messages(page, "toggle")).toHaveLength(1);
  expect(await messages(page, "seek")).toEqual(["90000"]);
  expect(await messages(page, "sid")).toEqual(["no"]);

  await signal(page, { position: 90000, duration: 3600000, paused: true });
  expect(await page.evaluate(async () => (({ position, paused }) => ({ position, paused }))((await import("/src/lib/player.svelte.ts")).player))).toEqual({ position: 90, paused: true });
});

test("téléphone : le film passe en paysage, et l'écran revient debout à la fermeture", async ({ page }, info) => {
  await ios(page);
  await ouvrir(page, info, "lecteur&ios&device=phone");
  await expect.poll(() => messages(page, "landscape")).toEqual(["1"]);
  await page.evaluate(async () => (await import("/src/lib/player.svelte.ts")).stop());
  await expect.poll(() => messages(page, "landscape")).toEqual(["1", "0"]);
  expect(await messages(page, "close")).not.toHaveLength(0);
});

test("couleur, position, taille et décalage des sous-titres partent au lecteur de l'application", async ({ page }, info) => {
  await ios(page);
  await ouvrir(page, info, "lecteur&ios");
  await expect.poll(async () => (await ouverts(page)).length).toBe(1);
  await signal(page, { position: 1000, duration: 3600000, paused: false, tracks: [{ id: 1, type: "sub", lang: "fr", codec: "subrip" }], sid: 1 });
  await page.evaluate(async () => {
    const { saveSubtitleSize, setSubtitleColor, setSubtitlePosition } = await import("/src/lib/player/subtitles.svelte.ts");
    const { shiftSubtitles } = await import("/src/lib/player.svelte.ts");
    setSubtitleColor("#ffff00");
    setSubtitlePosition("top");
    saveSubtitleSize(150);
    shiftSubtitles(-300);
  });
  await expect.poll(async () => JSON.parse((await messages(page, "subStyle")).at(-1) ?? "null")).toEqual({ color: "#ffff00", size: 150, position: "top" });
  await expect.poll(async () => (await messages(page, "subDelay")).at(-1)).toBe("-300");
});

test("un appui long sur une commande n'ouvre pas la sélection de texte d'iOS", async ({ page }, info) => {
  await ios(page);
  await ouvrir(page, info, "lecteur&ios");
  // Safari n'applique `user-select` qu'avec son préfixe.
  const selection = await page.locator(".overlay").first().evaluate((e) => getComputedStyle(e).getPropertyValue("-webkit-user-select"));
  expect(selection).toBe("none");
});

test("jamais de conversion : ni qualité réduite, ni fichier retenu, ni menu de qualité", async ({ page }, info) => {
  await ios(page);
  await ouvrir(page, info, "lecteur&ios");
  await expect.poll(async () => (await ouverts(page)).length).toBe(1);
  await expect(page.getByRole("button", { name: "Sous-titres" }).first()).toBeAttached();
  await expect(page.getByRole("button", { name: "Qualité" })).toHaveCount(0);
  await page.locator(".overlay").getByRole("button", { name: "Réglages", exact: true }).first().click();
  await expect(page.locator('[data-panel="sub"]')).toBeVisible();
  await expect(page.locator('[data-panel="quality"]')).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Relancée avec une qualité réduite retenue, puis comme un fichier déjà converti : toujours l'original.
  await page.evaluate(async () => {
    const { player, play, stop } = await import("/src/lib/player.svelte.ts");
    const { fileKey, rememberConversion } = await import("/src/lib/player/converted.ts");
    const { nav } = await import("/src/lib/nav.svelte.ts");
    const key = player.ratingKey;
    stop();
    player.quality = 4000;
    await play(key);
    stop();
    player.quality = 0;
    rememberConversion(fileKey(nav.serverId, key, 0), "full");
    await play(key);
  });
  expect((await ouverts(page)).map((o) => o.url)).toEqual(["demo://original", "demo://original", "demo://original"]);
});

test("fichier illisible : la lecture s'arrête et le dit, sans demander de conversion", async ({ page }, info) => {
  await ios(page);
  await ouvrir(page, info, "lecteur&ios");
  await expect.poll(async () => (await ouverts(page)).length).toBe(1);
  await signal(page, { error: "softwarePipelineFailed", network: false });
  await expect(page.getByText("Cet appareil n'arrive pas à lire ce fichier.")).toBeVisible();
  await expect.poll(() => active(page)).toBe(false);
  expect((await ouverts(page)).map((o) => o.url)).toEqual(["demo://original"]);
  expect(await page.evaluate(() => localStorage.getItem("maku.converted"))).toBeNull();
});

test("serveur coupé : le fichier d'origine est rouvert au même endroit, puis la lecture s'arrête", async ({ page }, info) => {
  await ios(page);
  await ouvrir(page, info, "lecteur&ios");
  await expect.poll(async () => (await ouverts(page)).length).toBe(1);
  await signal(page, { position: 600000, duration: 3600000, paused: false });
  await signal(page, { error: "vodSourceFailed", network: true });
  await expect.poll(async () => (await ouverts(page)).at(-1)).toMatchObject({ url: "demo://original", offsetMs: 600000 });
  expect(await ouverts(page)).toHaveLength(2);
  await signal(page, { error: "vodSourceFailed", network: true });
  await expect(page.getByText("Le serveur ne donne plus le fichier.")).toBeVisible();
  await expect.poll(() => active(page)).toBe(false);
  expect(await ouverts(page)).toHaveLength(2);
});
