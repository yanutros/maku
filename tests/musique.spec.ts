// Musique : boutons Aléatoire et Répéter du lecteur, « Écouter tout » et « Mix of Three » dans l'onglet Playlists.
import { expect, test } from "@playwright/test";
import { appareil, ouvrir, retour, touche } from "./outils";

test("lecteur : Aléatoire mélange la suite, Répéter passe de la file au titre puis à rien", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "lecteur intégré (la démo n'a pas mpv)");
  await ouvrir(page, info, "ecoute"); // « En cours de lecture » ouvert
  const lecteur = page.locator(".now-playing");
  const repeter = lecteur.getByRole("button", { name: /^Répéter/ });
  await expect(repeter).toHaveAccessibleName("Répéter : non");
  await repeter.click();
  await expect(repeter).toHaveAccessibleName("Répéter la file");
  await repeter.click();
  await expect(repeter).toHaveAccessibleName("Répéter le titre");
  await repeter.click();
  await expect(repeter).toHaveAccessibleName("Répéter : non");

  const aleatoire = lecteur.getByRole("button", { name: "Aléatoire" });
  await aleatoire.click();
  await expect(aleatoire).toHaveAttribute("aria-pressed", "true");
  await aleatoire.click();
  await expect(aleatoire).toHaveAttribute("aria-pressed", "false");
});

test("Mix of Three : trois playlists choisies lancent le mix, qui reste dans la rangée des playlists", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "souris et doigt (sur TV, les mêmes actions sont des jaquettes)");
  await ouvrir(page, info, "musique");
  // Chaque lecture lancée : ce qui part au lecteur (la démo ne lit rien).
  await page.evaluate(() => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> }; launched: unknown[] };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.launched = [];
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      if (c === "play_music" || c === "music_queue") w.launched.push(a);
      return invoke(c, a, o);
    };
  });
  const launched = () => page.evaluate(() => (window as unknown as { launched: { ratingKey: string; keys: string[] | null; shuffle: boolean }[] }).launched);

  await page.getByRole("tab", { name: "Playlists" }).click();
  await page.getByRole("button", { name: "Écouter tout" }).click();
  await expect.poll(async () => (await launched()).length).toBe(1);
  const all = (await launched())[0];
  expect(all.keys?.length, "toutes les playlists").toBe(4);
  expect(all.shuffle).toBe(true);

  await page.getByRole("button", { name: "Mix of Three" }).click();
  const picks = page.locator("button.pick");
  await picks.nth(0).click();
  await picks.nth(2).click();
  await expect(page.getByText("Choisis 3 playlists : 2 sur 3")).toBeVisible();
  await picks.nth(3).click();
  await expect.poll(async () => (await launched()).length).toBe(2);
  const mix = (await launched())[1];
  expect(mix.ratingKey).toMatch(/^mix:/);
  expect(mix.keys?.length).toBe(3);
  expect(mix.shuffle).toBe(true);

  // Le mix est dans la rangée des playlists de l'onglet Recommandé.
  await page.getByRole("tab", { name: "Recommandé" }).click();
  await expect(page.locator('[data-key^="mix-"]')).toHaveCount(1);
  // Comme une playlist, sa pochette ouvre sa fiche : les titres de ses trois playlists.
  await page.locator('[data-key^="mix-"] .meta').click(); // (la pochette se soulève au survol : le titre, lui, reste en place)
  await expect(page.getByRole("heading", { name: "Mix of Three" })).toBeVisible();
  await expect(page.locator(".tracks .row:not(.header)").first()).toBeVisible();
});

test("TV : le petit lecteur de la musique en cours se rejoint par bas, se commande, et rend la sélection", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info);
  // Sur TV, la musique lancée ouvre le lecteur plein écran : Retour le referme, le petit lecteur reste.
  await retour(page);
  const mini = page.getByRole("toolbar", { name: "En cours de lecture" });
  await expect(mini).toBeVisible();
  await expect(mini).toContainText(/\d+:\d\d \/ \d+:\d\d/);

  // Bas jusqu'en bas de l'accueil : la sélection entre dans le petit lecteur, sur Pause.
  await touche(page, "ArrowDown", 8);
  await expect(mini.getByRole("button", { name: "Pause" })).toBeFocused();
  await touche(page, "ArrowRight");
  await expect(mini.getByRole("button", { name: "Suivant" })).toBeFocused();
  await touche(page, "ArrowRight");
  await expect(mini.getByRole("button", { name: "Arrêter" })).toBeFocused();
  await touche(page, "ArrowLeft", 3);
  await expect(mini.getByRole("button", { name: "En cours de lecture" })).toBeFocused();

  // Haut rend la sélection à la jaquette d'où l'on venait ; Retour aussi.
  const jaquette = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.cell ?? null);
  await touche(page, "ArrowUp");
  const depart = await jaquette();
  expect(depart).not.toBeNull();
  await touche(page, "ArrowDown");
  await expect(mini.getByRole("button", { name: "Pause" })).toBeFocused();
  await retour(page);
  expect(await jaquette()).toBe(depart);

  // OK sur le titre ouvre le lecteur plein écran ; Arrêter coupe la musique et le petit lecteur disparaît.
  await touche(page, "ArrowDown");
  await touche(page, "ArrowLeft");
  await touche(page, "Enter");
  const plein = page.getByRole("dialog", { name: "En cours de lecture" });
  await expect(plein).toBeVisible();
  await retour(page);
  await expect(plein).toHaveCount(0);
  await touche(page, "ArrowDown");
  await touche(page, "ArrowRight", 2);
  await touche(page, "Enter");
  await expect(mini).toHaveCount(0);
  expect(await jaquette()).toBe(depart);
});

test("barre de musique : le halo de la pochette a son propre calque", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "la TV a son petit lecteur, sans cette barre");
  await ouvrir(page, info, "ecoute");
  // Sans calque à lui, le WebKit de macOS repeint le halo à part sous les commandes, en rectangles plus clairs.
  const halo = page.locator(".bar .ambient");
  await expect(halo).toHaveCount(1);
  expect(await halo.evaluate((e) => getComputedStyle(e).transform)).not.toBe("none");
});

test("barre de musique : la page se fond au-dessus d'elle au lieu d'être coupée net", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "la TV a son petit lecteur, sans cette barre");
  await ouvrir(page, info, "ecoute");
  const dock = page.locator(".dock");
  await expect(dock.locator(".bar")).toHaveCount(1);
  // Le dégradé posé par la barre sur le bas de la page : où il est, et ses couleurs.
  const bande = () =>
    dock.evaluate((d) => {
      const c = getComputedStyle(d, "::before");
      const visible = c.content !== "none" && c.display !== "none";
      const bas = d.getBoundingClientRect().bottom - parseFloat(c.bottom);
      const fond = getComputedStyle(document.body).backgroundColor;
      return {
        visible,
        haut: bas - parseFloat(c.height),
        bas,
        barre: d.querySelector(".bar")!.getBoundingClientRect().top,
        page: document.querySelector("main .content")?.getBoundingClientRect().bottom ?? 0,
        degrade: c.backgroundImage,
        fond,
        flou: c.backdropFilter ?? "none",
      };
    });
  // « En cours de lecture » est ouverte : elle passe derrière la barre, sans dégradé sur elle.
  await expect(dock).toHaveClass(/expanded/);
  expect((await bande()).visible).toBe(false);
  await page.evaluate(async () => ((await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player.expanded = false));
  await expect(dock).not.toHaveClass(/expanded/);
  if (appareil(info) === "telephone") {
    // Téléphone : la barre flotte sur la page, qui continue derrière elle : pas de dégradé, même vue refermée.
    expect((await bande()).visible).toBe(false);
    return;
  }
  const b = await bande();
  expect(b.visible).toBe(true);
  // La page s'arrête au-dessus de la barre : le dégradé couvre ses 12 à 20 derniers pixels, et descend jusqu'à la barre.
  expect(b.barre - b.page).toBeGreaterThan(0);
  expect(Math.abs(b.bas - b.barre)).toBeLessThan(1);
  expect(b.page - b.haut).toBeGreaterThanOrEqual(12);
  expect(b.page - b.haut).toBeLessThanOrEqual(20);
  // Du transparent à la couleur du fond, atteinte à la coupe : plus rien de la page n'y est visible. Sans flou
  // d'arrière-plan, qui ne s'appliquait pas partout sur une bande aussi fine.
  expect(b.degrade).toContain("linear-gradient");
  expect(b.degrade.startsWith("linear-gradient(rgba(0, 0, 0, 0)")).toBe(true);
  const dernier = /, ([^,]*(?:\([^)]*\))?) ([\d.]+)px\)$/.exec(b.degrade)!;
  // Dernière couleur : pleine (ni transparence ni mélange), atteinte au plus tard à la coupe.
  expect(dernier[1]).not.toMatch(/rgba|\/|color-mix/);
  expect(b.haut + Number(dernier[2])).toBeLessThanOrEqual(b.page + 0.5);
  expect(b.flou).toBe("none");
});
