// Réglages des sous-titres pendant la lecture : couleur, position, taille, décalage et synchronisation automatique par
// le serveur (Plex). Chacun part au lecteur aussitôt ; ce que la piste ou le serveur ne permet pas est grisé, avec la raison.
import { expect, test, type Page } from "@playwright/test";
import { appareil, deplier, ouvrir, retour, touche } from "./outils";

type Appel = { cmd: string; args: Record<string, unknown> };
const LECTEUR = "/src/lib/player.svelte.ts";

/** Vidéo lue par mpv, avec deux sous-titres dans leur format, le second affiché ; les appels au Rust sont notés. */
async function lecteur(page: Page, codec = "subrip", etat: Record<string, unknown> = {}) {
  await expect.poll(() => page.evaluate(async (m) => (await import(/* @vite-ignore */ m)).player.subSearch, LECTEUR)).not.toBeNull();
  await page.evaluate(
    async ({ m, codec, etat }) => {
      const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> }; appels: unknown[] };
      const invoke = w.__TAURI_INTERNALS__.invoke;
      w.appels = [];
      w.__TAURI_INTERNALS__.invoke = (c, a, o) => (w.appels.push({ cmd: c, args: a }), invoke(c, a, o));
      const { player } = await import(/* @vite-ignore */ m);
      Object.assign(player, { tracks: [{ id: 1, type: "sub", lang: "fr", codec }, { id: 2, type: "sub", lang: "en", codec }], sid: 2, ...etat });
    },
    { m: LECTEUR, codec, etat },
  );
}

const appels = (page: Page, cmd: string) => page.evaluate((cmd) => (window as unknown as { appels: Appel[] }).appels.filter((a) => a.cmd === cmd).map((a) => a.args), cmd);
/** Ce que mpv a reçu, dans l'ordre : [propriété, valeur]. */
const recu = async (page: Page) => (await appels(page, "player_command")).map((a) => (a.args as unknown[]).slice(1));

async function panneau(page: Page) {
  await page.locator('.overlay .pill[aria-label="Sous-titres"]').first().click();
  await page.locator(".overlay .menu").getByRole("button", { name: "Réglages des sous-titres" }).click();
  return page.locator(".overlay .style");
}

test("couleur, position, taille et décalage partent au lecteur, et sont gardés", async ({ page }, info) => {
  await ouvrir(page, info, "lecteur");
  await lecteur(page);
  const p = await panneau(page);
  // Rien de choisi : mpv garde ses propres réglages (mpv.conf), rien ne lui est envoyé.
  expect(await recu(page)).toEqual([]);
  await p.getByRole("radio", { name: "Jaune" }).click();
  await p.getByRole("radio", { name: "Haut" }).click();
  await p.getByRole("button", { name: "Plus grand" }).click();
  await p.getByRole("button", { name: "Plus tard" }).click();
  await p.getByRole("button", { name: "Plus tard" }).click();
  await expect.poll(() => recu(page)).toEqual([["sub-color", "#ffff00"], ["sub-align-y", "top"], ["sub-scale", 1.5], ["sub-delay", 0.1], ["sub-delay", 0.2]]);
  await expect(p.getByRole("radio", { name: "Jaune" })).toHaveAttribute("aria-checked", "true");
  await expect(p.locator("output")).toHaveText("Grande");
  await expect(p.locator(".value")).toHaveText("+0,2 s");
  // Le panneau tient dans l'écran.
  const b = (await p.boundingBox())!;
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  // Un appui sur la valeur remet à zéro.
  await p.locator(".value").click();
  await expect.poll(async () => (await recu(page)).at(-1)).toEqual(["sub-delay", 0]);
  expect(await page.evaluate(() => ["Color", "Position", "Size"].map((k) => localStorage.getItem("maku.sub" + k)))).toEqual(["#ffff00", "top", "150"]);
});

test("le décalage est celui du sous-titre : une autre piste part de zéro, la première retrouve le sien", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même code partout");
  await ouvrir(page, info, "lecteur");
  await lecteur(page);
  const p = await panneau(page);
  await p.getByRole("button", { name: "Plus tôt" }).click();
  await expect(p.locator(".value")).toHaveText("−0,1 s");
  const piste = (sid: number | null) => page.evaluate(async ({ m, sid }) => void ((await import(/* @vite-ignore */ m)).player.sid = sid), { m: LECTEUR, sid });
  await piste(1);
  await expect(p.locator(".value")).toHaveText("0,0 s");
  await piste(2);
  await expect(p.locator(".value")).toHaveText("−0,1 s");
  expect(await recu(page)).toEqual([["sub-delay", -0.1], ["sub-delay", 0], ["sub-delay", -0.1]]);
  // Sans sous-titre affiché : rien à décaler.
  await piste(null);
  await expect(p.getByRole("button", { name: "Plus tôt" })).toHaveAttribute("aria-disabled", "true");
});

test("le doigt ou la souris maintenus, le décalage défile ; relâchés, il s'arrête", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "à la souris");
  await ouvrir(page, info, "lecteur");
  await lecteur(page);
  const p = await panneau(page);
  await p.getByRole("button", { name: "Plus tard" }).hover();
  await page.mouse.down();
  await expect.poll(async () => (await recu(page)).length).toBeGreaterThan(4);
  await page.mouse.up();
  const apres = await recu(page);
  await page.waitForTimeout(400);
  expect(await recu(page)).toEqual(apres);
});

for (const [codec, regle, note] of [
  ["hdmv_pgs_subtitle", { Couleur: false, Position: false, Taille: false, Décalage: true }, "Ce sous-titre est une image"],
  ["ass", { Couleur: false, Position: false, Taille: true, Décalage: true }, "sa propre mise en forme"],
] as const)
  test(`${codec} : seul ce que la piste permet se règle, et la raison est dite`, async ({ page }, info) => {
    test.skip(appareil(info) !== "pc", "même code partout");
    await ouvrir(page, info, "lecteur");
    await lecteur(page, codec);
    const p = await panneau(page);
    await expect(p.locator(".note")).toContainText(note);
    for (const [nom, actif] of Object.entries(regle)) await expect(p.locator(".line").filter({ has: page.getByText(nom, { exact: true }) }), nom).toHaveClass(actif ? /^(?!.*\boff\b)/ : /\boff\b/);
    await expect(p.getByRole("radio", { name: "Jaune" })).toBeDisabled();
  });

test("Plex : synchronisation automatique, le serveur essayé d'abord, puis la vidéo repart avec le sous-titre calé", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "la télécommande a son test");
  await ouvrir(page, info, "lecteur");
  await lecteur(page);
  const p = await panneau(page);
  const bouton = p.getByRole("switch", { name: /Synchronisation automatique/ });
  await expect(bouton).toHaveAttribute("aria-checked", "false");
  await bouton.click();
  await expect.poll(() => appels(page, "play")).toHaveLength(1);
  expect(await appels(page, "subtitle_sync_check")).toEqual([{ ratingKey: expect.any(String), mediaIndex: 0, stream: 22 }]);
  // Le Rust connaît le réglage avant que la vidéo ne reparte, au même endroit.
  const ordre = await page.evaluate(() => (window as unknown as { appels: Appel[] }).appels.map((a) => a.cmd));
  expect(ordre.indexOf("ui_pref_set")).toBeLessThan(ordre.indexOf("play"));
  expect((await appels(page, "play"))[0]).toMatchObject({ subtitleStream: 22, startMs: (41 * 60 + 12) * 1000 });
  expect((await appels(page, "ui_pref_set"))[0]).toEqual({ key: "maku.subSync", value: "1" });
});

test("Plex : un compte à qui le serveur refuse la synchronisation le voit, et la lecture continue telle quelle", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même code partout");
  await ouvrir(page, info, "lecteur");
  await lecteur(page);
  await page.evaluate(() => void ((window as unknown as { __syncRefused: string }).__syncRefused = "Ton compte n'a pas le droit de gérer les sous-titres sur ce serveur."));
  const p = await panneau(page);
  await p.getByRole("switch").click();
  await expect(page.getByText("Ton compte n'a pas le droit de gérer les sous-titres")).toBeVisible();
  await expect(p.getByRole("switch")).toHaveAttribute("aria-checked", "false");
  expect(await appels(page, "play")).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("maku.subSync"))).toBeNull();
});

test("piste que le serveur ne sait pas caler : grisée ; Jellyfin et Emby : pas de synchronisation du tout", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même code partout");
  await ouvrir(page, info, "lecteur");
  await lecteur(page, "subrip", { sid: 1 });
  let p = await panneau(page);
  await expect(p.getByRole("switch")).toHaveAttribute("aria-disabled", "true");
  await expect(p.getByRole("switch")).toContainText("Pas possible avec ce sous-titre.");
  await p.getByRole("switch").click({ force: true });
  expect(await appels(page, "subtitle_sync_check")).toEqual([]);
  await ouvrir(page, info, "lecteur&plugin");
  await lecteur(page);
  p = await panneau(page);
  await expect(p.getByText("Décalage")).toBeVisible();
  await expect(p.getByRole("switch")).toHaveCount(0);
});

test("synchronisation activée : une piste que le serveur sait caler se redemande à lui, les autres changent sur place", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même code partout");
  await ouvrir(page, info, "lecteur");
  await lecteur(page, "subrip", { sid: null });
  await page.evaluate(async () => void ((await import(/* @vite-ignore */ "/src/lib/player/subtitles.svelte.ts" as string)).subStyle.sync = true));
  const choisir = async (nom: string) => {
    await page.locator('.overlay .pill[aria-label="Sous-titres"]').click();
    await page.locator(".overlay .menu").getByRole("button", { name: nom, exact: true }).click();
  };
  await choisir("FR");
  await expect.poll(() => recu(page)).toEqual([["sid", 1]]);
  expect(await appels(page, "play")).toEqual([]);
  await choisir("EN");
  await expect.poll(async () => (await appels(page, "play"))[0]).toMatchObject({ subtitleStream: 22 });
});

test("vidéo convertie : Plex refait l'image à la nouvelle taille ; Jellyfin et Emby n'ont rien à régler", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même code partout");
  const converti = { transcoded: true, serverSubs: [{ id: 22, label: "Anglais", selected: true }] };
  await ouvrir(page, info, "lecteur");
  await lecteur(page, "subrip", converti);
  let p = await panneau(page);
  await expect(p.locator(".note")).toContainText("seule la taille se règle");
  await p.getByRole("button", { name: "Plus grand" }).click();
  await expect.poll(async () => (await appels(page, "play")).length).toBe(1);
  expect((await appels(page, "ui_pref_set"))[0]).toEqual({ key: "maku.subSize", value: "150" });
  // L'apparence ne part pas à mpv : elle est dans l'image.
  expect((await recu(page)).filter(([k]) => String(k).startsWith("sub-"))).toEqual([]);
  await ouvrir(page, info, "lecteur&emby");
  await lecteur(page, "subrip", converti);
  p = await panneau(page);
  await expect(p.locator(".line.off")).toHaveCount(4);
  await expect(p.locator(".note")).toContainText("font partie de l'image");
});

test("Android : le lecteur natif reçoit l'apparence et le décalage", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "le lecteur d'Android est le même partout ; une fois suffit");
  await page.addInitScript(() => {
    const w = window as unknown as { MakuBridge: unknown; envois: string[][] };
    w.envois = [];
    const known: Record<string, (...a: string[]) => unknown> = {
      claim: () => true,
      videoOpen: () => undefined,
      videoCommand: (_key, name, value) => w.envois.push([name, value]),
      isTv: () => false,
      insets: () => "0,0",
    };
    w.MakuBridge = new Proxy(known, { get: (t, name: string) => t[name] ?? (() => undefined) });
  });
  await ouvrir(page, info, "lecteur&android");
  await lecteur(page, "application/x-subrip", { native: true, web: true });
  const envois = () => page.evaluate(() => (window as unknown as { envois: string[][] }).envois.filter(([n]) => n.startsWith("sub")).map(([n, v]) => [n, JSON.parse(v)]));
  // Un nouveau lecteur garde les réglages d'avant : il reçoit toujours les bons, même d'origine.
  await expect.poll(envois).toEqual([["subStyle", { color: "#ffffff", size: 100, position: "bottom" }], ["subDelay", 0]]);
  const p = await panneau(page);
  await p.getByRole("radio", { name: "Milieu" }).click();
  await p.getByRole("button", { name: "Plus tard" }).click();
  await expect.poll(async () => (await envois()).slice(2)).toEqual([["subStyle", { color: "#ffffff", size: 100, position: "center" }], ["subDelay", 100]]);
  // Une piste ASS garde sa place.
  await page.evaluate(async (m) => {
    const { player } = await import(/* @vite-ignore */ m);
    player.tracks = [{ id: 1, type: "sub" }, { id: 2, type: "sub", codec: "text/x-ssa" }];
  }, LECTEUR);
  await expect.poll(async () => (await envois()).slice(4)).toEqual([["subStyle", { color: "#ffffff", size: 100, position: "bottom" }], ["subDelay", 0]]);
});

test("télécommande : chaque réglage s'atteint et se change, Retour ramène à la liste", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "à la télécommande");
  await ouvrir(page, info, "lecteur");
  await lecteur(page);
  await page.locator('.overlay .pill[aria-label="Sous-titres"]').focus();
  await touche(page, "Enter");
  await page.locator(".overlay .side").getByRole("button", { name: "Réglages des sous-titres" }).focus();
  await touche(page, "Enter");
  const nom = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent?.trim());
  await expect.poll(nom).toMatch(/^Synchronisation automatique/);
  const lignes: (string | null | undefined)[] = [];
  for (let i = 0; i < 4; i++) {
    await touche(page, "ArrowDown");
    lignes.push(await page.evaluate(() => document.activeElement?.closest(".line")?.firstElementChild?.textContent));
  }
  expect(lignes).toEqual(["Couleur", "Position", "Taille", "Décalage"]);
  // Tout à droite de la ligne : « Plus tard » ; la valeur suit, la sélection reste.
  await touche(page, "ArrowRight", 2);
  await expect.poll(nom).toBe("Plus tard");
  await touche(page, "Enter", 2);
  await expect(page.locator(".overlay .style .value")).toHaveText("+0,2 s");
  await expect.poll(nom).toBe("Plus tard");
  await retour(page);
  await expect.poll(nom).toBe("Réglages des sous-titres");
});

test("Réglages › Lecteur : la même apparence, choisie d'avance", async ({ page }, info) => {
  test.skip(appareil(info) === "tv" || appareil(info) === "safari", "listes du système : ordinateur et téléphone");
  await ouvrir(page, info, "reglages");
  const lien = appareil(info) === "telephone" ? page.locator(".settings .menu button", { hasText: "Lecteur" }) : page.getByRole("tab", { name: "Lecteur" });
  await lien.first().click();
  await deplier(page, "Sous-titres");
  await page.locator('[data-pref="subtitle-color"] select').selectOption({ label: "Jaune" });
  await page.locator('[data-pref="subtitle-position"] select').selectOption({ label: "Haut" });
  await page.locator('[data-pref="subtitle-size"] select').selectOption({ label: "Grande" });
  expect(await page.evaluate(() => ["Color", "Position", "Size"].map((k) => localStorage.getItem("maku.sub" + k)))).toEqual(["#ffff00", "top", "150"]);
});
