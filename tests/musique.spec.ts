// Musique : boutons Aléatoire et Répéter du lecteur, « Écouter tout » et « Mix of Three » dans l'onglet Playlists.
import { expect, test } from "@playwright/test";
import { appareil, navigation, ouvrir, pixel, retour, touche } from "./outils";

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

  await navigation(page);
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
  await navigation(page);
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

test("barre de musique : sur Mes statistiques, la page se fond dans le fond d'ambiance, sans bande sombre", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "safari", "la barre de l'ordinateur ; au téléphone elle flotte sur la page");
  // Fenêtre basse : le Top 10 doit dépasser du bas de la page, pour y poser une affiche à cheval.
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 620 });
  await ouvrir(page, info, "ecoute");
  await page.evaluate(async () => {
    (await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player.expanded = false;
    (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "stats" });
  });
  await expect(page.locator(".top img").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  // Le dégradé de la barre vers la couleur unie du fond n'est pas posé : il ferait une bande sombre sur le fond coloré.
  expect(await page.locator(".dock").evaluate((d) => getComputedStyle(d, "::before").display)).toBe("none");
  // À sa place, une copie du fond d'ambiance collée au bas de la page, de plus en plus opaque.
  const fondu = page.locator(".backdrop-fade");
  const mesures = () =>
    page.evaluate(() => {
      const r = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      const [f, zone, copie, fond] = [r(".backdrop-fade"), r("main .content"), r(".backdrop-fade .ambient"), r(".backdrop .ambient")];
      const st = getComputedStyle(document.querySelector(".backdrop-fade")!);
      return { clics: st.pointerEvents, hauteurPage: document.querySelector("main .content")!.scrollHeight, haut: f.top, bas: f.bottom, largeur: f.width, coupe: zone.bottom, zone: zone.width, masque: st.maskImage || st.webkitMaskImage, memeFond: [copie.x, copie.y, copie.width, copie.height].join() === [fond.x, fond.y, fond.width, fond.height].join(), barre: r(".dock .bar").top };
    });
  await expect(fondu).toBeVisible();
  // Une affiche du Top 10 à cheval sur le bas de la page, rendue toute blanche pour trancher sur le fond.
  await page.evaluate(() => {
    const zone = document.querySelector("main .content")!;
    const image = document.querySelector<HTMLElement>(".top img")!;
    image.style.filter = "brightness(0) invert(1)";
    const img = image.getBoundingClientRect();
    zone.scrollTop += img.top + img.height / 2 - zone.getBoundingClientRect().bottom;
  });
  const m = await mesures();
  expect([m.bas, m.bas - m.haut]).toEqual([m.coupe, 18]);
  expect(m.masque).toContain("linear-gradient(rgba(0, 0, 0, 0)");
  expect(m.memeFond).toBe(true);
  // Elle ne prend ni place dans la page, ni les clics.
  expect(m.clics).toBe("none");
  await fondu.evaluate((e) => (e.style.display = "none"));
  expect(await page.evaluate(() => document.querySelector("main .content")!.scrollHeight)).toBe(m.hauteurPage);
  await fondu.evaluate((e) => (e.style.display = ""));
  expect(m.barre - m.coupe).toBe(8);
  const affiche = (await page.locator(".top img").first().boundingBox())!;
  expect(affiche.y).toBeLessThan(m.coupe - 40);
  expect(affiche.y + affiche.height).toBeGreaterThan(m.coupe + 20);
  const proche = (a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }) => Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b));
  const x = Math.round(affiche.x + affiche.width / 2);
  // Sous l'affiche : au ras de la coupe, la page a la couleur du fond qu'on voit juste dessous, entre elle et la barre.
  const [dessus, dessous, plusHaut] = [await pixel(page, x, m.coupe - 1), await pixel(page, x, m.coupe + 3), await pixel(page, x, m.coupe - 30)];
  expect(proche(dessus, dessous)).toBeLessThanOrEqual(20);
  // L'affiche, elle, est bien là un peu plus haut : c'est elle qui s'éteint.
  expect(proche(plusHaut, dessous)).toBeGreaterThan(120);
  // Dans la marge de la page, sans rien devant le fond : aucune bande, la couleur ne change pas à la coupe.
  const marge = Math.round(affiche.x - 60);
  expect(proche(await pixel(page, marge, m.coupe - 3), await pixel(page, marge, m.coupe + 3))).toBeLessThanOrEqual(6);
  // « En cours de lecture » ouverte : elle passe derrière la barre, sans fondu.
  await page.evaluate(async () => ((await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player.expanded = true));
  await expect(fondu).toBeHidden();
});

test("barre de musique : sur Mes statistiques sans fond d'ambiance, le dégradé ordinaire de la barre reste", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "la barre de l'ordinateur");
  await ouvrir(page, info, "ecoute&sansfond");
  await page.evaluate(async () => {
    (await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player.expanded = false;
    (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "stats" });
  });
  await expect(page.locator(".top")).toBeVisible();
  await expect(page.locator(".backdrop .ambient")).toHaveCount(0);
  await expect(page.locator(".backdrop-fade")).toHaveCount(0);
  expect(await page.locator(".dock").evaluate((d) => getComputedStyle(d, "::before").display)).not.toBe("none");
});
