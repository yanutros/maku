// « Signaler un problème » depuis la vidéo : le relevé technique pris à l'instant du clic, montré puis envoyé.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, ouvrir, touche } from "./outils";

const fenetre = (page: Page) => page.getByRole("dialog", { name: "Signaler un problème" });
const bouton = (page: Page) => page.locator(".overlay").getByRole("button", { name: "Signaler un problème" });
/** Un bouton à la télé ; ailleurs, une ligne des Réglages du lecteur. */
const signaler = async (page: Page, info: TestInfo) => {
  if (appareil(info) !== "tv") await page.locator('.overlay .pill[aria-label="Réglages"]').click();
  await bouton(page).click();
};
const releve = async (page: Page) => Object.fromEntries(await fenetre(page).locator("dl").evaluate((dl) => [...dl.querySelectorAll("dt")].map((dt) => [dt.textContent, dt.nextElementSibling!.textContent])));
const envois = (page: Page) => page.evaluate(() => (window as unknown as { __seerrIssues?: { message: string; kind: number }[] }).__seerrIssues ?? []);

/** Change l'état du lecteur, comme le ferait mpv ou le lecteur d'Android. */
const lecteur = (page: Page, etat: object) =>
  page.evaluate(async (etat) => {
    const { player } = await import("/src/lib/player/state.svelte.ts" as string);
    Object.assign(player, etat);
  }, etat);

async function film(page: Page, info: TestInfo, options = "") {
  await ouvrir(page, info, "lecteur" + options);
  await lecteur(page, {
    tracks: [
      { id: 1, type: "audio", lang: "fre", codec: "eac3", "demux-channel-count": 6 },
      { id: 4, type: "sub", lang: "fre", codec: "subrip", external: true },
    ],
    aid: 1,
    sid: null,
  });
}

test("depuis la vidéo : le relevé est rempli, montré et envoyé avec le mot de l'utilisateur", async ({ page }, info) => {
  await film(page, info);
  await lecteur(page, { rebuffers: 2, dropped: 14, hwdec: "d3d11va" });
  await signaler(page, info);
  await expect(fenetre(page).getByText("Mesure de la connexion…")).toHaveCount(0);
  // La vidéo avance encore : le relevé, lui, reste celui du clic.
  await lecteur(page, { position: 3000 });
  expect(await releve(page)).toEqual({
    Moment: "0:41:12 sur 2:08:00",
    Lecture: "Fichier d'origine, sans conversion",
    "Sous-titres": "Aucun à ce moment-là",
    Son: "FRE · 6 can. · EAC3",
    Chargement: "2 coupures depuis le début de la lecture · 14 min d'avance",
    Image: "Décodage matériel (d3d11va) · 14 images perdues",
    Fichier: expect.stringMatching(/^4K \(HEVC Main 10 HDR\) · MKV · 18[,.]4 Mb\/s · 24p$/),
    Connexion: "23 ms · réseau local",
    Appareil: expect.stringMatching(/^Windows/),
  });
  const deborde = await fenetre(page).evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(deborde).toBeLessThanOrEqual(0);

  await fenetre(page).getByRole("radio", { name: "Son" }).click();
  if (appareil(info) !== "tv") await fenetre(page).getByRole("textbox").fill("Plus de son d'un coup");
  await fenetre(page).getByRole("button", { name: "Envoyer" }).click();
  await expect(fenetre(page)).toHaveCount(0);
  const [envoi] = await envois(page);
  expect(envoi.kind).toBe(2);
  expect(envoi.message).toMatch(/^(Plus de son d'un coup|Son)\n\nAu moment du problème :\n\n- Moment : 0:41:12 sur 2:08:00\n- Lecture : /);
  expect(envoi.message).toContain("\n- Connexion : 23 ms · réseau local\n");
  // Le chemin du fichier sur le serveur n'est jamais dit.
  expect(envoi.message).not.toContain("secret");
  // Le film est toujours là.
  await expect(page.locator(".overlay")).toBeVisible();
});

test("sous-titres et conversion : dits tels qu'ils étaient ; un serveur muet aussi", async ({ page }, info) => {
  await film(page, info, "&serveur-muet");
  await lecteur(page, { sid: 4, rebuffers: 1 });
  await signaler(page, info);
  await expect(fenetre(page).getByText("Mesure de la connexion…")).toHaveCount(0);
  let dit = await releve(page);
  expect(dit["Sous-titres"]).toBe("FRE · SUBRIP · fichier à part");
  expect(dit.Chargement).toMatch(/^1 coupure /);
  expect(dit.Connexion).toBe("Le serveur ne répond pas · à distance");
  // Lecteur sans cette mesure (téléphone, télé) : la ligne n'existe pas.
  expect(dit.Image).toBeUndefined();
  await page.keyboard.press("Escape");
  await expect(fenetre(page)).toHaveCount(0);

  const tracks = [{ id: 7, label: "Français (PGS)", selected: false }, { id: 8, label: "Anglais (SRT)", selected: true }];
  await lecteur(page, { transcoded: true, quality: 4000, serverSubs: tracks, serverAudio: [{ id: 2, label: "Anglais (AC3)", selected: true }], streams: { audioStream: null, subtitleStream: 7 } });
  await signaler(page, info);
  dit = await releve(page);
  expect(dit.Lecture).toMatch(/^Convertie par le serveur \(transcodage\), qualité choisie : 4 Mb\/s · 720p$/);
  expect(dit["Sous-titres"]).toBe("Français (PGS)");
  expect(dit.Son).toBe("Anglais (AC3)");
  await page.keyboard.press("Escape");
  // Sous-titres coupés par l'utilisateur, et conversion décidée par l'appareil.
  await lecteur(page, { quality: 0, autoConverted: true, streams: { audioStream: null, subtitleStream: 0 } });
  await signaler(page, info);
  dit = await releve(page);
  expect(dit["Sous-titres"]).toBe("Aucun à ce moment-là");
  expect(dit.Lecture).toContain("l'appareil ne lit pas ce fichier tel quel");
});

test("le relevé se décoche, et les touches restent dans la fenêtre", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de message à taper");
  await film(page, info);
  await signaler(page, info);
  await fenetre(page).getByRole("radio", { name: "Image" }).click();
  // Espace, f, m : des raccourcis du lecteur, qui ne doivent pas agir pendant qu'on écrit.
  await page.evaluate(async () => {
    const core = (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => unknown } }).__TAURI_INTERNALS__;
    const vrai = core.invoke;
    const w = window as unknown as { __ordres: string[] };
    w.__ordres = [];
    core.invoke = (c, a) => (c.startsWith("player_") && w.__ordres.push(c), vrai(c, a));
  });
  await fenetre(page).getByRole("textbox").pressSequentially("flou au fond m");
  await expect(fenetre(page).getByRole("textbox")).toHaveValue("flou au fond m");
  expect(await page.evaluate(() => (window as unknown as { __ordres: string[] }).__ordres)).toEqual([]);
  await fenetre(page).getByRole("checkbox", { name: "Joindre les informations techniques" }).uncheck();
  await fenetre(page).getByRole("button", { name: "Envoyer" }).click();
  await expect(fenetre(page)).toHaveCount(0);
  expect((await envois(page))[0].message).toBe("flou au fond m");
});

test("la vidéo attend pendant le signalement, et Échap ne ferme que la fenêtre", async ({ page }, info) => {
  await film(page, info);
  await lecteur(page, { paused: false });
  await page.evaluate(async () => {
    const core = (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => unknown } }).__TAURI_INTERNALS__;
    const { player } = await import("/src/lib/player/state.svelte.ts" as string);
    const vrai = core.invoke;
    const w = window as unknown as { __pauses: number };
    w.__pauses = 0;
    core.invoke = (c, a) => {
      if (c === "player_command" && JSON.stringify((a as { args: unknown }).args) === '["cycle","pause"]') {
        w.__pauses++;
        player.paused = !player.paused;
      }
      return vrai(c, a);
    };
  });
  const pauses = () => page.evaluate(() => (window as unknown as { __pauses: number }).__pauses);
  if (appareil(info) === "tv") {
    // À la télécommande : haut rejoint les sous-titres, le signalement est au bout de la rangée.
    await touche(page, "ArrowDown");
    await touche(page, "ArrowUp");
    await expect(page.locator(":focus")).toHaveAttribute("aria-label", "Sous-titres");
    await touche(page, "ArrowRight", 2);
    await expect(bouton(page)).toBeFocused();
    await touche(page, "Enter");
    await expect(fenetre(page).locator(":focus")).toHaveText("Image");
    await touche(page, "ArrowRight");
    await expect(fenetre(page).locator(":focus")).toHaveText("Son");
  } else {
    await page.mouse.move(300, 300);
    await signaler(page, info);
  }
  await expect(fenetre(page)).toBeVisible();
  expect(await pauses()).toBe(1);
  await page.keyboard.press("Escape");
  await expect(fenetre(page)).toHaveCount(0);
  await expect(page.locator(".overlay")).toBeAttached();
  await expect.poll(pauses).toBe(2);
  // Déjà en pause : elle y reste.
  await lecteur(page, { paused: true });
  await signaler(page, info);
  await expect(fenetre(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(fenetre(page)).toHaveCount(0);
  expect(await pauses()).toBe(2);
});

test("le bouton : jamais sans le droit de Seerr, et rien ne déborde", async ({ page }, info) => {
  await film(page, info);
  const reglages = page.locator('.overlay .pill[aria-label="Réglages"]');
  if (appareil(info) !== "tv") await reglages.click();
  await expect(bouton(page)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await ouvrir(page, info, "lecteur&sanssignaler");
  await expect(page.locator(".overlay .bar").first()).toBeVisible();
  if (appareil(info) !== "tv") await reglages.click();
  await expect(bouton(page)).toHaveCount(0);
});

test("une coupure de chargement est comptée, pas le chargement qui suit un saut", async ({ page }, info) => {
  await film(page, info, "&android");
  const coupures = await page.evaluate(async () => {
    const { player, mpv } = await import("/src/lib/player.svelte.ts" as string);
    Object.assign(player, { native: true, rebuffers: 0, buffering: true });
    const w = window as unknown as { __plexrVideo: (e: object) => void };
    const vu: number[] = [];
    const charge = (buffering: boolean) => (w.__plexrVideo({ buffering }), vu.push(player.rebuffers));
    // Démarrage, puis deux arrêts ; le même état redit deux fois ne compte qu'une fois.
    for (const b of [true, false, true, true, false, true, false]) charge(b);
    try {
      mpv("seek", 60, "absolute");
    } catch {
      // Pas de pont Android ici : seul le saut compte.
    }
    charge(true);
    return vu;
  });
  expect(coupures).toEqual([0, 0, 1, 1, 1, 2, 2, 2]);
});

test("envoyé avant la fin de la mesure : il l'attend ; petite fenêtre : les boutons restent visibles", async ({ page }, info) => {
  await film(page, info, "&serveur-muet");
  if (appareil(info) === "pc") await page.setViewportSize({ width: 1000, height: 560 });
  await signaler(page, info);
  const envoyer = fenetre(page).getByRole("button", { name: "Envoyer" });
  await expect(envoyer).toBeInViewport({ ratio: 1 });
  await fenetre(page).getByRole("radio", { name: "Autre" }).click();
  await envoyer.click();
  await expect(fenetre(page)).toHaveCount(0);
  expect((await envois(page))[0].message).toMatch(/- Connexion : Le serveur ne répond pas · à distance\n- Appareil : Windows/);
});
