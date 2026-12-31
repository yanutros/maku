// Réglages → Lecteur, Interface et Services : chaque groupe est un bandeau replié sous son nom, et la page tient dans l'écran.
import { expect, test, type Page } from "@playwright/test";
import { appareil, deplier, groupe, ouvrir, retour } from "./outils";

const NOMS = ["Apparence", "Boutons de la barre", "Notes des films et séries", "Accueil", "Bibliothèques du menu"];
const tete = (page: Page, nom: string) => page.locator(".fold .head", { hasText: nom });
const ouverts = (page: Page) => page.locator('.fold .head[aria-expanded="true"] .name').allTextContents();

test("téléphone : les panneaux sont des pilules repliées, toutes à l'écran ; en ouvrir un referme l'autre", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "réglages du téléphone");
  await page.setViewportSize({ width: 360, height: 740 });
  await ouvrir(page, info, "reglages-interface&admin&kavita");
  await expect(page.locator(".fold .name")).toHaveText(NOMS);
  expect(await ouverts(page)).toEqual([]);
  const barre = (await page.locator("nav.tabs").boundingBox())!.y;
  for (const f of await page.locator(".fold").all()) {
    const [b, rayon] = [(await f.boundingBox())!, await f.evaluate((e) => parseFloat(getComputedStyle(e).borderTopLeftRadius))];
    expect(b.y + b.height).toBeLessThan(barre);
    expect(b.height).toBeGreaterThanOrEqual(48);
    expect(rayon).toBeGreaterThanOrEqual(b.height / 2 - 1);
  }
  // Repliés, leurs réglages ne se voient pas et ne se sélectionnent pas.
  const couleurs = page.getByRole("radiogroup", { name: "Couleur" });
  await expect(couleurs).toHaveCount(0);
  await expect(page.locator(".fold .body").first()).toHaveJSProperty("inert", true);

  for (const nom of NOMS) {
    const fleche = async () => { const b = (await tete(page, nom).locator(".chevron").boundingBox())!; return Math.round(b.x); };
    const avant = await fleche();
    await deplier(page, nom);
    expect(await ouverts(page)).toEqual([nom]);
    // La flèche garde sa place à côté du bouton de remise à zéro, et rien n'est coupé.
    expect(await fleche()).toBe(avant);
    await expect.poll(() => page.locator(".fold.open .inner").evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
    const [n, r] = [await tete(page, nom).locator(".name").boundingBox(), page.locator(".fold.open .action .btn")];
    if (await r.count()) expect(n!.x + n!.width).toBeLessThanOrEqual((await r.boundingBox())!.x);
    await expect(page.locator(".fold:not(.open) .action")).toHaveCount(0);
    // Son nom reste à l'écran, même quand le panneau du dessus vient de se refermer.
    await expect.poll(async () => (await tete(page, nom).boundingBox())!.y).toBeGreaterThan(48);
  }
  await tete(page, NOMS[4]).click();
  expect(await ouverts(page)).toEqual([]);
});

test("téléphone : le panneau ouvert se retrouve en revenant, et un choix commencé y reste une fois replié", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "réglages du téléphone");
  await ouvrir(page, info, "reglages-interface&admin");
  await deplier(page, "Boutons de la barre");
  const apercu = page.locator(".preview button > span");
  await page.getByRole("button", { name: "Déplacer Découvrir vers la droite" }).or(page.locator(".current .btn").last()).first().click();
  const change = await apercu.allTextContents();
  expect(change.indexOf("Découvrir")).toBe(3);
  await deplier(page, "Apparence");
  await deplier(page, "Boutons de la barre");
  expect(await apercu.allTextContents()).toEqual(change);
  await page.locator("nav.tabs button").first().click();
  await expect(page.locator(".fold")).toHaveCount(0);
  await page.locator("nav.tabs button").last().click();
  await page.locator(".settings .menu button", { hasText: "Interface" }).click();
  await expect.poll(() => ouverts(page)).toEqual(["Boutons de la barre"]);
});

const onglet = (page: Page, nom: string) => page.locator(".settings :is(nav.menu button, [role=tab])").filter({ hasText: nom });

test("ordinateur et tablette : les mêmes bandeaux, de la largeur de la page ; en ouvrir un referme l'autre", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "ordinateur, et tablette simulée");
  await page.setViewportSize({ width: 1600, height: 1000 });
  for (const [options, noms] of [["", NOMS.slice(0, 1).concat(NOMS.slice(2, 4))], ["&device=tablet", NOMS.slice(0, 1).concat(NOMS.slice(2))]] as [string, string[]][]) {
    await ouvrir(page, info, "reglages-interface" + options);
    await expect(page.locator(".fold .name")).toHaveText(noms);
    expect(await ouverts(page)).toEqual([]);
    const page_ = (await page.locator(".settings .panel > .banner").boundingBox())!;
    for (const f of await page.locator(".fold").all()) {
      const b = (await f.boundingBox())!;
      expect([b.x, b.width].map(Math.round)).toEqual([page_.x, page_.width].map(Math.round));
      expect(await f.evaluate((e) => parseFloat(getComputedStyle(e).borderTopLeftRadius))).toBeGreaterThanOrEqual(b.height / 2 - 1);
    }
    for (const nom of noms) {
      await deplier(page, nom);
      expect(await ouverts(page)).toEqual([nom]);
    }
  }
});

test("Lecteur : quatre bandeaux, chacun avec ses réglages", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "au téléviseur, des lignes (essai suivant)");
  await ouvrir(page, info, "reglages");
  await onglet(page, "Lecteur").click();
  const groupes: [string, string[]][] = [
    ["Son", ["Langue du son par défaut"]],
    ["Sous-titres", ["Sous-titres par défaut", "Couleur des sous-titres", "Position des sous-titres", "Taille des sous-titres"]],
    ["Épisodes et musique", ["Épisode suivant automatique", "Paroles (lrclib.net)"]],
    ["Avancé", ["Chemin de mpv"]],
  ];
  await expect(page.locator(".fold .name")).toHaveText(groupes.map(([nom]) => nom));
  expect(await ouverts(page)).toEqual([]);
  for (const [nom, reglages] of groupes) {
    await deplier(page, nom);
    await expect(page.locator(".fold.open .line strong")).toHaveText(reglages);
  }
});

test("téléviseur : Lecteur en lignes, chacune ouvre ses réglages ; Retour ferme la liste, puis le groupe", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  // Comme sur un vrai téléviseur Android : la sortie du son et le journal existent.
  await page.addInitScript(() => {
    (window as unknown as { PlexrDevice: object }).PlexrDevice = { isTv: () => true, setIconTheme() {}, videoOpen() {}, audioPassthrough: () => "", diagText: () => "journal" };
  });
  await ouvrir(page, info, "reglages");
  await onglet(page, "Lecteur").focus();
  const groupes: [string, string, string[]][] = [
    ["sound", "Son", ["Son vers l'ampli ou la barre de son", "Langue du son par défaut"]],
    ["subtitles", "Sous-titres", ["Sous-titres par défaut", "Couleur des sous-titres", "Position des sous-titres", "Taille des sous-titres"]],
    ["playback", "Épisodes et musique", ["Épisode suivant automatique", "Paroles (lrclib.net)"]],
    ["advanced", "Avancé", ["Journal de diagnostic"]],
  ];
  await expect(page.locator(".sub-row .name")).toHaveText(groupes.map(([, nom]) => nom));
  await expect(page.locator(".settings .line")).toHaveCount(0);
  const noms = page.locator(".sub-body .line strong");
  for (const [id, nom, reglages] of groupes) {
    const ligne = page.locator(`[data-fold=${id}]`);
    await ligne.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".sub-title")).toContainText(nom);
    for (const r of reglages) await expect(noms.filter({ hasText: r })).toHaveCount(1);
    // La télécommande est déjà sur le premier réglage.
    expect(await page.evaluate(() => !!document.activeElement?.closest(".sub-body"))).toBe(true);
    // Sur le choix en cours : un OK de trop n'y change rien.
    if (id === "playback") await expect(page.getByRole("radio", { name: "30 s" })).toBeFocused();
    if (id === "subtitles") {
      await page.keyboard.press("Enter");
      await expect(page.locator(".sub-title")).toBeVisible();
      await expect(page.getByRole("listbox")).toBeVisible();
      await retour(page);
      await expect(page.getByRole("listbox")).toHaveCount(0);
      await expect(page.locator(".sub-title")).toContainText(nom);
    }
    await retour(page);
    await expect(ligne).toBeFocused();
  }
});

test("téléviseur sans journal : pas de ligne « Avancé », qui ouvrirait une page vide", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "reglages");
  await onglet(page, "Lecteur").focus();
  await expect(page.locator(".sub-row .name")).toHaveText(["Son", "Sous-titres", "Épisodes et musique"]);
});

test("ordinateur : les réglages d'un bandeau se rangent deux par deux, sur une seule colonne quand la place manque", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "ordinateur");
  await ouvrir(page, info, "reglages");
  await onglet(page, "Lecteur").click();
  await deplier(page, "Sous-titres");
  const places = () => page.locator(".fold.open .line").evaluateAll((l) => l.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y)]; }));
  await page.setViewportSize({ width: 1500, height: 900 });
  const [a, b, c, d] = await places();
  expect([b[1], c[0], d[0], d[1]]).toEqual([a[1], a[0], b[0], c[1]]);
  expect(b[0]).toBeGreaterThan(a[0]);
  await page.setViewportSize({ width: 900, height: 900 });
  expect(new Set((await places()).map(([x]) => x)).size).toBe(1);
});

test("ordinateur : un bandeau ouvert se montre au-dessus de la barre de musique", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même code partout");
  await page.setViewportSize({ width: 1280, height: 720 });
  await ouvrir(page, info, "ecoute&admin");
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "settings", page: "interface" }));
  // La lecture en plein écran, refermée : reste sa barre.
  await page.evaluate(async () => void ((await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).player.expanded = false));
  const barre = page.locator(".dock > .bar");
  await expect(barre).toBeVisible();
  await deplier(page, "Accueil");
  const haut = (await barre.boundingBox())!.y;
  await expect.poll(async () => { const b = (await page.locator(".fold.open").boundingBox())!; return b.y + b.height; }).toBeLessThan(haut);
});

test("téléphone : Services se range pareil ; une coche dit ce qui est relié, et un panneau ouvert se montre en entier", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "réglages du téléphone");
  await page.setViewportSize({ width: 360, height: 740 });
  await ouvrir(page, info, "reglages&admin&relay&kavita");
  await page.locator(".settings .menu button", { hasText: "Services" }).click();
  const services = ["Invitation de tes utilisateurs", "Configuration rapide", "Maku Server local détecté", "Seerr", "Tracearr", "Kavita", "Logos des titres (TMDB)"];
  await expect(page.locator(".fold .name")).toHaveText(services);
  expect(await ouverts(page)).toEqual([]);
  // Les noms tiennent, coche comprise (même police partout : celle de secours de la CI est bien plus large).
  await page.addStyleTag({ content: `body, h2 { font-family: Arial, "Liberation Sans" !important; }` });
  expect(await page.locator(".fold .name").evaluateAll((l) => l.filter((e) => e.scrollWidth > e.clientWidth).length)).toBe(0);
  const relies = page.locator(".fold", { has: page.locator(".state") }).locator(".name");
  await expect(relies).toHaveText(["Maku Server local détecté", "Seerr", "Tracearr", "Kavita"]);
  await expect(tete(page, "Seerr")).toHaveAccessibleName(/Seerr.*Connecté/);
  for (const nom of ["Kavita", "Logos des titres (TMDB)"]) {
    await deplier(page, nom);
    const barre = (await page.locator("nav.tabs").boundingBox())!.y;
    await expect.poll(async () => { const b = (await page.locator(".fold.open").boundingBox())!; return b.y + b.height; }).toBeLessThan(barre);
  }
  // Un seul titre par panneau.
  await deplier(page, "Configuration rapide");
  await expect(page.getByText("Configuration rapide", { exact: true })).toHaveCount(1);
});

test("téléphone : « Configurer » depuis Découvrir ou les statistiques ouvre le panneau du service", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "réglages du téléphone");
  await ouvrir(page, info, "reglages&admin&sansservices&relay");
  const go = (vue: unknown) => page.evaluate(async (v) => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go(v), vue);
  for (const [vue, nom] of [["stats", "Tracearr"], ["discover", "Seerr"]]) {
    await go({ name: vue });
    await page.locator(".setup[data-step] .actions .btn").last().click();
    await expect.poll(() => ouverts(page)).toEqual([nom]);
    await expect(groupe(page, nom).carte).toBeVisible();
  }
});
