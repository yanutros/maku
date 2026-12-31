// Musique entre appareils (Maku Server) : le téléphone montre et pilote la musique du PC, et la musique passe d'un appareil
// à l'autre. `&appareils` : un PC joue ; `&appareils=tel` : un téléphone joue ; `&appareils=libre` : un PC où rien ne joue.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

type Sent = { action: string; to?: string; from?: string; value?: number | null; music?: Record<string, unknown> | null; [k: string]: unknown };
type Demo = { version: number; devices: { playing: Record<string, unknown> | null; [k: string]: unknown }[]; commands: unknown[]; sent: Sent[]; states: { playing: Record<string, unknown> | null }[] };
const demo = <T, A>(page: Page, f: (r: Demo, a: A) => T, arg?: A) =>
  page.evaluate(([code, a]) => new Function("r", "a", `return (${code})(r, a)`)((window as unknown as { __remote: Demo }).__remote, a), [String(f), arg] as const) as Promise<T>;
const sent = (page: Page) => demo(page, (r) => r.sent);
/** Une commande reçue d'un autre appareil. */
const receive = (page: Page, c: object) =>
  demo(page, (r, c) => void r.commands.push({ from: r.devices[0].id, value: null, target: null, music: null, ...c }), c);
const bar = (page: Page) => page.locator(".dock .bar");

test.describe("téléphone", () => {
  test.beforeEach(({}, info) => test.skip(appareil(info) !== "telephone"));

  test("montre la musique du PC et la pilote", async ({ page }, info) => {
    await ouvrir(page, info, "vide&appareils");
    await expect(bar(page).locator(".title")).toHaveText("Rivages");
    await expect(bar(page).locator(".sub")).toHaveText("Sur PC");
    await expect(bar(page).locator(".cover img")).toBeVisible();

    await bar(page).getByRole("button", { name: "Pause", exact: true }).click();
    await expect(bar(page).getByRole("button", { name: "Lecture", exact: true })).toBeVisible();
    await bar(page).getByRole("button", { name: "Suivant" }).click();
    await expect(bar(page).locator(".title")).not.toHaveText("Rivages");
    expect((await sent(page)).map((s) => [s.action, s.to, s.value])).toEqual([["toggle", "demo-ordinateur", 1], ["next", "demo-ordinateur", null]]);

    // Lecteur ouvert : l'artiste y est, avec l'appareil et son volume.
    await bar(page).locator(".meta").click();
    const open = page.locator(".now-playing");
    await expect(open.locator(".sub").first()).toContainText("Les Nuits Pastel");
    await expect(open.getByRole("button", { name: /Sur PC/ })).toBeVisible();
    await open.getByRole("slider", { name: "Volume de l’autre appareil" }).fill("35");
    await expect.poll(async () => (await sent(page)).at(-1)).toMatchObject({ action: "volume", value: 35 });
  });

  test("ce que dit le PC remplace l'affichage, sauf ce qui vient d'être changé ici", async ({ page }, info) => {
    await ouvrir(page, info, "vide&appareils");
    await bar(page).getByRole("button", { name: "Pause", exact: true }).click();
    // Une nouvelle partie avant que le PC n'obéisse : la pause affichée ne saute pas.
    await demo(page, (r) => void r.version++);
    await page.waitForTimeout(300);
    await expect(bar(page).getByRole("button", { name: "Lecture", exact: true })).toBeVisible();
    // Le PC n'a jamais obéi : l'affichage finit par dire vrai.
    await expect(bar(page).getByRole("button", { name: "Pause", exact: true })).toBeVisible({ timeout: 4000 });
    // La musique du PC s'arrête : la barre s'en va.
    await demo(page, (r) => void ((r.devices[0].playing = null), r.version++));
    await expect(bar(page)).toHaveCount(0);
  });

  test("une musique choisie ici part sur le PC", async ({ page }, info) => {
    await ouvrir(page, info, "vide&appareils");
    await expect(bar(page)).toBeVisible();
    await page.evaluate(async () => (await import("/src/lib/player.svelte.ts" as string)).playMusic("album-test", { shuffle: true }));
    const last = (await sent(page)).at(-1)!;
    expect(last).toMatchObject({ action: "play", to: "demo-ordinateur", music: { ratingKey: "album-test", shuffle: true } });
    await expect(bar(page).locator(".sub")).toHaveText("Sur PC");
  });

  test("« Écouter ici » reprend la file au même endroit, et le PC se tait", async ({ page }, info) => {
    await ouvrir(page, info, "vide&appareils");
    // Comme sur Android : la page joue elle-même la musique.
    await page.evaluate(async () => void ((await import("/src/lib/player.svelte.ts" as string)).player.web = true));
    await bar(page).getByRole("button", { name: "Appareils" }).click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitemradio")).toHaveText([/Ce téléphone\s*Écouter ici/, /PC\s*En lecture/]);
    await menu.getByRole("menuitemradio", { name: "Ce téléphone" }).click();
    await expect(bar(page).locator(".sub")).toContainText("Les Nuits Pastel");
    await expect(bar(page).locator(".title")).toHaveText("Rivages");
    const orders = await sent(page);
    expect(orders.map((s) => s.action)).toEqual(["take", "(reprise ici)", "stop"]);
    expect(orders[1]).toMatchObject({ index: 1, launch: false });
    expect(orders[1].positionMs).toBeGreaterThan(61_000);
    expect(orders[1].positionMs).toBeLessThan(75_000);
    expect(orders[2]).toMatchObject({ to: "demo-ordinateur", value: 1 });
    expect(await page.evaluate(async () => (await import("/src/lib/player.svelte.ts" as string)).player.position)).toBeGreaterThan(61);
  });

  test("sans autre appareil, rien ne change dans la barre", async ({ page }, info) => {
    await ouvrir(page, info, "musique");
    await expect(bar(page)).toBeVisible();
    await expect(bar(page).getByRole("button", { name: "Appareils" })).toHaveCount(0);
  });
});

test.describe("ordinateur", () => {
  test.beforeEach(({}, info) => test.skip(appareil(info) !== "pc"));

  test("dit ce qu'il joue et obéit au téléphone", async ({ page }, info) => {
    await ouvrir(page, info, "musique&ordinateur&appareils=libre");
    await expect(bar(page)).toBeVisible();
    await expect.poll(() => demo(page, (r) => r.states.at(-1)?.playing?.title)).toBe(await bar(page).locator(".title").innerText());
    // Ni adresse, ni pochette, ni jeton : rien d'autre que ceci.
    const said = await demo(page, (r) => Object.keys(r.states.at(-1)!.playing!).sort());
    expect(said).toEqual(["artist", "duration", "index", "keys", "muted", "offset", "paused", "position", "repeat", "shuffled", "title", "total", "volume"]);
    // Un saut dans le morceau est dit aussitôt aux autres.
    await page.evaluate(async () => void ((await import("/src/lib/player.svelte.ts" as string)).player.position = 95));
    await expect.poll(() => demo(page, (r) => r.states.at(-1)?.playing?.position)).toBe(95);

    const commands = await page.evaluate(() => {
      const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => unknown }; __mpv: unknown[] };
      const was = w.__TAURI_INTERNALS__.invoke;
      w.__mpv = [];
      w.__TAURI_INTERNALS__.invoke = (c, a) => (c === "player_command" && w.__mpv.push((a as { args: unknown }).args), was(c, a));
      return w.__mpv.length;
    });
    expect(commands).toBe(0);
    for (const c of [{ action: "toggle", value: 1 }, { action: "volume", value: 40 }, { action: "jump", value: 0 }, { action: "seek", value: 30 }]) await receive(page, c);
    const mpv = () => page.evaluate(() => (window as unknown as { __mpv: unknown[] }).__mpv);
    await expect.poll(mpv).toEqual([["cycle", "pause"], ["set_property", "volume", 40], ["set_property", "playlist-pos", 0], ["seek", 30, "absolute"]]);
  });

  test("sa musique passe au téléphone et revient", async ({ page }, info) => {
    await ouvrir(page, info, "musique&ordinateur&appareils=libre");
    const title = await bar(page).locator(".title").innerText();
    // L'autre appareil est un téléphone.
    await demo(page, (r) => void (Object.assign(r.devices[0], { kind: "phone" }), r.version++));
    await bar(page).getByRole("button", { name: "Appareils" }).click();
    await page.getByRole("menuitemradio", { name: "téléphone" }).click();
    await expect.poll(async () => (await sent(page)).at(-1)?.action).toBe("resume");
    const music = (await sent(page)).at(-1)!.music as { keys: string[]; index: number };
    expect(music.keys.length).toBeGreaterThan(1);
    // Toujours ici tant que le téléphone n'est pas prêt ; ensuite, la barre montre le sien, sans disparaître.
    await expect(bar(page).locator(".sub")).not.toContainText("Sur téléphone");
    await receive(page, { action: "stop", value: 1 });
    await expect(bar(page).locator(".sub")).toHaveText("Sur téléphone");
    await expect(bar(page).locator(".title")).toHaveText(title);
    // Le bouton ne chevauche pas les commandes.
    const here = bar(page).getByRole("button", { name: "Écouter ici" });
    const box = (await here.boundingBox())!;
    const first = (await bar(page).locator(".transport").boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(first.x + 1);
  });

  test("sa propre musique n'est pas remplacée par celle d'un autre appareil", async ({ page }, info) => {
    await ouvrir(page, info, "musique&ordinateur&appareils=libre");
    await expect.poll(() => demo(page, (r) => !!r.states.at(-1)?.playing)).toBe(true);
    await demo(page, (r) => void (Object.assign(r.devices[0], { kind: "phone", playing: { ...r.states.at(-1)!.playing } }), r.version++));
    await page.waitForTimeout(400);
    await expect(bar(page).locator(".sub")).not.toContainText("Sur téléphone");
    // Elle s'arrête : celle du téléphone prend la place, sans que le téléphone reçoive d'arrêt.
    await bar(page).getByRole("button", { name: "Arrêter" }).click();
    await expect(bar(page).locator(".sub")).toHaveText("Sur téléphone");
    expect((await sent(page)).filter((s) => s.action === "stop")).toEqual([]);
  });
});
