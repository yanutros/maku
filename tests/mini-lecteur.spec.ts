// Mini lecteur (ordinateur, sous Windows) : la fenêtre de Maku devient une petite fenêtre toujours visible, puis revient.
// La fenêtre elle-même est tenue par Rust (commands/mini.rs, testé là-bas) : ici, la page change de taille à sa place.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

type Appel = { cmd: string } & Record<string, unknown>;
const appels = (page: Page, cmd: string) => page.evaluate((c) => ((window as unknown as { __mini?: { cmd: string }[] }).__mini ?? []).filter((a) => a.cmd === c), cmd) as Promise<Appel[]>;
const mini = (page: Page) => page.locator(".mini-player");
const bouton = (page: Page, name: string) => mini(page).getByRole("button", { name, exact: true });
const lecteur = (page: Page, valeurs: Record<string, unknown>) =>
  page.evaluate(async (v) => void Object.assign((await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player, v), valeurs);

async function demarrer(page: Page, info: TestInfo, vue: string) {
  test.skip(appareil(info) !== "pc", "ordinateur, sous Windows");
  await ouvrir(page, info, `${vue}&ordinateur`);
  // Les ordres envoyés au lecteur, et le déplacement confié à Windows.
  await page.evaluate(() => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> }; ordres: string[] };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.ordres = [];
    w.__TAURI_INTERNALS__.invoke = async (c, a, o) => {
      // Windows prend son temps pour rendre la grande fenêtre.
      if (c === "mini_close") await new Promise((r) => setTimeout(r, 400));
      if (c === "player_command") w.ordres.push((a as { args: unknown[] }).args.join());
      if (c === "plugin:window|start_dragging") w.ordres.push("deplacer");
      return invoke(c, a, o);
    };
  });
}
const ordres = (page: Page) => page.evaluate(() => (window as unknown as { ordres: string[] }).ordres);
const cacher = (page: Page) => page.evaluate(() => document.querySelector(".mini-player")!.dispatchEvent(new PointerEvent("pointerleave")));

test("musique : la pochette remplit la petite fenêtre, et la page se retrouve comme on l'a laissée", async ({ page }, info) => {
  await demarrer(page, info, "musique");
  await page.locator(".content").evaluate((e) => (e.scrollTop = 200));
  const avant = await page.locator(".content").evaluate((e) => e.scrollTop);
  expect(avant).toBeGreaterThan(0);
  await page.locator(".dock").getByRole("button", { name: "Ouvrir le mini lecteur" }).click();
  await expect(mini(page)).toBeVisible();
  expect((await appels(page, "mini_open"))[0]).toMatchObject({ ratio: 1, width: 280, place: null });
  await page.setViewportSize({ width: 280, height: 280 });
  // La pochette, d'un bord à l'autre ; rien du reste de Maku.
  expect(await page.locator(".mini-player .art").boundingBox()).toEqual({ x: 0, y: 0, width: 280, height: 280 });
  await expect(page.locator(".sidebar, .dock").first()).toBeHidden();
  await expect(page.locator(".app")).toHaveAttribute("inert", "");
  // La page cachée garde sa taille : ses rangées ne se refont pas pour 280 points.
  expect(await page.locator(".app").boundingBox()).toMatchObject({ width: 1280, height: 800 });
  // Tout tient dans la plus petite taille aussi.
  for (const cote of [280, 240]) {
    await page.setViewportSize({ width: cote, height: cote });
    for (const b of await mini(page).locator("button, .names, .scrub, .panel").all()) {
      const r = (await b.boundingBox())!;
      expect(r.x >= 0 && r.y >= 0 && r.x + r.width <= cote && r.y + r.height <= cote).toBe(true);
    }
  }
  // Les commandes viennent avec la souris, et partent avec elle.
  await page.mouse.move(120, 60);
  await expect(bouton(page, "Agrandir")).toHaveCSS("opacity", "1");
  await cacher(page);
  await expect(bouton(page, "Agrandir")).toHaveCSS("opacity", "0");
  await expect(mini(page).locator(".names")).toHaveCSS("opacity", "0");
  await page.mouse.move(130, 70);
  await bouton(page, "Agrandir").click();
  await expect(mini(page)).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  expect(await appels(page, "mini_close")).toHaveLength(1);
  expect(await page.locator(".content").evaluate((e) => e.scrollTop)).toBe(avant);
  await expect(page.locator(".dock")).toBeVisible();
  // Sa place est retenue, pour la fois suivante.
  await page.locator(".dock").getByRole("button", { name: "Ouvrir le mini lecteur" }).click();
  await expect.poll(async () => (await appels(page, "mini_open")).at(-1)).toMatchObject({ place: { x: 900, y: 500, width: 300 } });
  // La croix arrête la musique et rend la grande fenêtre.
  await page.mouse.move(120, 60);
  await bouton(page, "Arrêter").click();
  await expect(mini(page)).toHaveCount(0);
  expect(await appels(page, "mini_close")).toHaveLength(2);
});

test("musique : la liste s'ouvre sous la pochette, se réordonne, et une autre playlist se lance", async ({ page }, info) => {
  await demarrer(page, info, "musique");
  await page.locator(".dock").getByRole("button", { name: "Ouvrir le mini lecteur" }).click();
  await page.setViewportSize({ width: 280, height: 280 });
  await page.mouse.move(120, 60);
  await bouton(page, "File d'attente").click();
  // La fenêtre s'allonge : deux carrés l'un sur l'autre.
  await expect.poll(async () => (await appels(page, "mini_open")).at(-1)).toMatchObject({ ratio: 0.5, place: null });
  await page.setViewportSize({ width: 280, height: 560 });
  expect(await mini(page).locator(".stage").boundingBox()).toEqual({ x: 0, y: 0, width: 280, height: 280 });
  const titres = () => mini(page).locator(".row strong").allTextContents();
  const avant = await titres();
  expect(avant.length).toBeGreaterThan(3);
  // Rien ne déborde, même dans la plus petite fenêtre.
  for (const cote of [240, 280]) {
    await page.setViewportSize({ width: cote, height: cote * 2 });
    expect(await mini(page).locator(".drawer, .rows").evaluateAll((l) => l.every((e) => e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().bottom <= innerHeight))).toBe(true);
  }
  // Un titre pris par sa poignée passe devant son voisin, sans être lancé ni déplacer la fenêtre.
  const lignes = mini(page).locator(".row");
  await mini(page).locator(".rows").evaluate((e) => (e.scrollTop = 0));
  await lignes.nth(1).hover();
  const [a, b] = [(await lignes.nth(1).locator(".grip").boundingBox())!, (await lignes.nth(0).boundingBox())!];
  await page.mouse.move(a.x + 16, a.y + 17);
  await page.mouse.down();
  await page.mouse.move(a.x + 16, b.y + 10, { steps: 6 });
  await page.mouse.up();
  await expect.poll(titres).toEqual([avant[1], avant[0], ...avant.slice(2)]);
  expect(await ordres(page)).toEqual([]);
  // Un clic lance le titre ; il ne met pas en pause.
  await lignes.nth(1).click();
  await page.waitForTimeout(300);
  expect(await ordres(page)).toEqual(["set_property,playlist-pos,1"]);

  await mini(page).getByRole("tab", { name: "Playlists" }).click();
  await page.evaluate(() => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> }; lancees: unknown[] };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.lancees = [];
    w.__TAURI_INTERNALS__.invoke = (c, x, o) => (c === "play_music" && w.lancees.push((x as { shuffle: boolean }).shuffle), invoke(c, x, o));
  });
  await mini(page).getByRole("button", { name: /^Concentration/ }).click();
  // Le mini lecteur reste ouvert, sur les titres de la playlist.
  await expect(mini(page).getByRole("tab", { name: "À suivre" })).toHaveAttribute("aria-selected", "true");
  await expect(lignes.first()).toBeVisible();
  await mini(page).getByRole("tab", { name: "Playlists" }).click();
  await mini(page).getByRole("button", { name: "Aléatoire : Concentration" }).click();
  expect(await page.evaluate(() => (window as unknown as { lancees: unknown[] }).lancees)).toEqual([false, true]);
  expect(await appels(page, "mini_close")).toHaveLength(0);

  // Échap referme la liste d'abord, et la fenêtre reprend sa place d'avant ; puis la grande fenêtre.
  await page.keyboard.press("Escape");
  await expect(mini(page).locator(".drawer")).toHaveCount(0);
  await expect.poll(async () => (await appels(page, "mini_open")).at(-1)).toMatchObject({ ratio: 1, place: { x: 900, y: 500, width: 300 } });
  await page.keyboard.press("Escape");
  await expect(mini(page)).toHaveCount(0);
});

test("musique : au bord de l'écran, la liste fait remonter la fenêtre, qui reprend ensuite sa place", async ({ page }, info) => {
  await demarrer(page, info, "musique");
  await page.locator(".dock").getByRole("button", { name: "Ouvrir le mini lecteur" }).click();
  await page.evaluate(() => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> }; place: unknown };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.place = { x: 1600, y: 700, width: 300 };
    w.__TAURI_INTERNALS__.invoke = async (c, x, o) => {
      const r = await invoke(c, x, o);
      // Ce que fait Rust : la fenêtre allongée ne dépasse pas de l'écran.
      if (c === "mini_open") w.place = (x as { place: unknown }).place ?? { x: 1600, y: 440, width: 300 };
      return c === "mini_place" ? w.place : r;
    };
  });
  const dernier = async () => (await appels(page, "mini_open")).at(-1);
  const place = (v: unknown) => page.evaluate((p) => void ((window as unknown as { place: unknown }).place = p), v);
  await page.mouse.move(120, 60);
  await bouton(page, "File d'attente").click();
  await expect.poll(dernier).toMatchObject({ ratio: 0.5 });
  await bouton(page, "File d'attente").click();
  await expect.poll(dernier).toMatchObject({ ratio: 1, place: { x: 1600, y: 700, width: 300 } });
  // Déplacée entre-temps, elle reste où on l'a mise.
  await bouton(page, "File d'attente").click();
  await expect.poll(dernier).toMatchObject({ ratio: 0.5 });
  await page.waitForTimeout(100);
  await place({ x: 200, y: 100, width: 300 });
  await bouton(page, "File d'attente").click();
  await expect.poll(dernier).toMatchObject({ ratio: 1, place: { x: 200, y: 100, width: 300 } });
});

test("vidéo : les proportions de l'image, un clic met en pause, glisser déplace, double-clic agrandit", async ({ page }, info) => {
  await demarrer(page, info, "lecteur");
  await lecteur(page, { aspect: 2.39, paused: false });
  await page.mouse.move(600, 300);
  await page.locator(".overlay").getByRole("button", { name: "Ouvrir le mini lecteur" }).click();
  await expect(mini(page)).toBeVisible();
  await expect(page.locator(".overlay")).toHaveCount(0);
  expect((await appels(page, "mini_open"))[0]).toMatchObject({ ratio: 2.39, width: 420, place: null });
  // La plus petite fenêtre d'un film très large : rien ne se chevauche.
  await page.setViewportSize({ width: 359, height: 150 });
  const [haut, milieu, bas] = await Promise.all([".corner.end", ".middle", ".panel"].map(async (s) => (await mini(page).locator(s).boundingBox())!));
  expect(haut.y + 30).toBeLessThanOrEqual(milieu.y + 9);
  expect(milieu.y + milieu.height).toBeLessThanOrEqual(bas.y);
  expect(bas.y + bas.height).toBeLessThanOrEqual(150);
  // mpv dessine sous la page : rien d'opaque devant lui.
  await expect(mini(page)).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

  await page.setViewportSize({ width: 420, height: 236 });
  await page.mouse.click(60, 120);
  await expect.poll(() => ordres(page)).toEqual(["cycle,pause"]);
  // Tenue par l'image, la fenêtre suit la souris ; ce n'est pas un clic.
  await page.mouse.move(60, 120);
  await page.mouse.down();
  await page.mouse.move(90, 140, { steps: 3 });
  await page.mouse.up();
  await page.waitForTimeout(350);
  expect(await ordres(page)).toEqual(["cycle,pause", "deplacer"]);
  // La progression se règle sans déplacer la fenêtre.
  const s = (await mini(page).locator(".seek").boundingBox())!;
  await page.mouse.move(s.x + 20, s.y + 8);
  await page.mouse.down();
  await page.mouse.move(s.x + 80, s.y + 8, { steps: 3 });
  await page.mouse.up();
  expect((await ordres(page)).slice(2)).toEqual([expect.stringMatching(/^seek,.*,absolute$/)]);
  // Une image d'autres proportions (épisode suivant) : la fenêtre s'y adapte.
  await lecteur(page, { aspect: 1.5 });
  await expect.poll(async () => (await appels(page, "mini_open")).at(-1)).toMatchObject({ ratio: 1.5 });
  await page.mouse.dblclick(60, 120);
  await expect(mini(page)).toHaveCount(0);
  await expect(page.locator(".overlay")).toBeVisible();
  // Le double-clic n'a pas mis en pause au passage.
  await page.waitForTimeout(300);
  expect((await ordres(page)).filter((o) => o === "cycle,pause")).toHaveLength(1);
});

test("vidéo : passer l'intro, l'épisode suivant, et la grande fenêtre à la fin", async ({ page }, info) => {
  await demarrer(page, info, "lecteur");
  await page.mouse.move(600, 300);
  await page.locator(".overlay").getByRole("button", { name: "Ouvrir le mini lecteur" }).click();
  await page.setViewportSize({ width: 420, height: 236 });
  await lecteur(page, { position: 30, markers: [{ kind: "intro", startMs: 20_000, endMs: 80_000 }] });
  // Le bouton reste, même sans la souris.
  await cacher(page);
  await bouton(page, "Passer l'intro").click();
  expect(await ordres(page)).toContain("seek,80,absolute");
  await lecteur(page, { markers: [], nextKey: "x", endScreen: true, upNext: { title: "La tempête", showTitle: "Le Phare", number: "S1 · E2", summary: null, durationMs: null, poster: null, thumb: null, backdrop: null } });
  await expect(mini(page).locator(".next-up")).toContainText("S1 · E2 · La tempête");
  await expect(bouton(page, "Lire · 30")).toBeVisible();
  await lecteur(page, { active: false });
  await expect(mini(page)).toHaveCount(0);
  expect(await appels(page, "mini_close")).toHaveLength(1);
});

test("il suit le style de l'interface : aucun flou en classique, des vitres en Liquid Glass", async ({ page }, info) => {
  await demarrer(page, info, "musique");
  // Ce qui coûte à la puce graphique : flous et filtres, sur la fenêtre et tout ce qu'elle contient.
  const effets = () =>
    mini(page).evaluate((m) => [m, ...m.querySelectorAll("*")].filter((e) => { const s = getComputedStyle(e); return s.backdropFilter !== "none" || s.filter !== "none"; }).length);
  for (const style of ["classic", "glass"]) {
    await page.evaluate(async (s) => (await import(/* @vite-ignore */ "/src/lib/look.svelte.ts" as string)).setLook(s), style);
    await page.locator(".dock").getByRole("button", { name: "Ouvrir le mini lecteur" }).click();
    await page.setViewportSize({ width: 280, height: 280 });
    await page.mouse.move(120, 60);
    await bouton(page, "File d'attente").click();
    await page.setViewportSize({ width: 280, height: 560 });
    await expect(mini(page).locator(".drawer")).toBeVisible();
    if (style === "classic") expect(await effets()).toBe(0);
    else expect(await effets()).toBeGreaterThan(4);
    // Au repos, la pochette seule, dans les deux styles.
    await cacher(page);
    await expect.poll(() => mini(page).locator(".panel").evaluate((p) => Math.max(...[p, ...p.children].map((e) => (e === p ? (getComputedStyle(p).backgroundImage === "none" ? 0 : +getComputedStyle(p).opacity) : +getComputedStyle(e).opacity * +getComputedStyle(p).opacity))))).toBe(0);
    await page.mouse.move(130, 70);
    await bouton(page, "Agrandir").click();
    await expect(mini(page)).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 800 });
  }
});

test("ailleurs que sous Windows, pas de mini lecteur", async ({ page }, info) => {
  await ouvrir(page, info, "musique");
  await page.waitForTimeout(500);
  await expect(page.getByRole("button", { name: "Ouvrir le mini lecteur" })).toHaveCount(0);
});
