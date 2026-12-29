// Page d'un artiste : ses titres populaires, sa dernière sortie, ses albums, ses singles et ses proches.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

async function artiste(page: Page, info: TestInfo, nom: string, options = "") {
  await ouvrir(page, info, `vide${options}`);
  await page.evaluate(async (nom) => {
    const w = window as unknown as { ecoutes: unknown[]; __TAURI_INTERNALS__: { invoke: (c: string, a: Record<string, unknown>, o?: unknown) => Promise<{ items: { title: string; ratingKey: string }[] }> } };
    const vrai = w.__TAURI_INTERNALS__.invoke;
    w.ecoutes = [];
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      if (c === "play_music" || c === "music_queue") w.ecoutes.push({ keys: (a.keys as string[] | null)?.length, start: a.start });
      return vrai(c, a, o);
    };
    const { items } = await vrai("plex_section_items", { key: "3", kind: 8, start: 0, size: 50 });
    (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "item", ratingKey: items.find((i) => i.title === nom)!.ratingKey });
  }, nom);
  await expect(page.getByRole("heading", { name: nom, level: 1 })).toBeVisible();
}
const titres = (page: Page) => page.locator(".detail h2");
const rangee = (page: Page, nom: string) => page.locator(".detail section", { has: page.getByRole("heading", { name: nom, exact: true }) });

test("artiste : titres populaires, dernière sortie, puis chaque sorte de disque et les artistes proches", async ({ page }, info) => {
  await artiste(page, info, "Les Nuits Pastel");
  await expect(titres(page)).toHaveText(["Titres populaires", "Dernière sortie", "Albums", "Singles et EP", "Lives", "Compilations", "Apparaît dans", "Artistes similaires", "Au son proche"]);
  await expect(rangee(page, "Albums").locator(".card .title")).toHaveText(["Lumières de Juin"]);
  // Du plus récent au plus ancien, avec l'année à la place du nom de l'artiste.
  await expect(rangee(page, "Singles et EP").locator(".card .title")).toHaveText(["Feux de Paille", "Marée Haute", "Vents Contraires"]);
  await expect(rangee(page, "Singles et EP").locator(".card .sub")).toHaveText(["2026", "2024", "2021"]);
  await expect(page.locator(".info > .meta")).toContainText("3 albums");
  await expect(page.locator(".info > .meta")).toContainText("3 singles et EP");
  const sortie = page.locator(".latest-card");
  await expect(sortie).toContainText("Feux de Paille");
  await expect(sortie).toContainText("Single ou EP · 2026");
  // À côté des titres quand la page est large, dessous sinon ; rien ne déborde.
  const [liste, carte] = [(await page.locator(".popular").boundingBox())!, (await page.locator(".latest").boundingBox())!];
  if (appareil(info) === "telephone") expect(carte.y).toBeGreaterThan(liste.y + liste.height);
  else {
    expect(carte.y).toBe(liste.y);
    const pochette = (await sortie.locator("img").boundingBox())!;
    expect(pochette.width).toBeGreaterThan(250);
    expect(Math.abs(pochette.width - pochette.height)).toBeLessThan(1);
  }
  expect(carte.x + carte.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await sortie.click();
  await expect(page.getByRole("heading", { name: "Feux de Paille", level: 1 })).toBeVisible();
});

test("« Apparaît dans » : ses playlists, qui s'ouvrent ; aucune rangée pour un artiste qui n'est dans aucune", async ({ page }, info) => {
  await artiste(page, info, "Les Nuits Pastel");
  const cartes = rangee(page, "Apparaît dans").locator(".card");
  await expect(cartes.locator(".title")).toHaveText(["Chill du dimanche", "Route des vacances", "Concentration", "Soirée entre amis"]);
  await cartes.first().locator(".meta").click();
  await expect(page.getByRole("heading", { name: "Chill du dimanche", level: 1 })).toBeVisible();
  await artiste(page, info, "Mira Solène");
  await expect(rangee(page, "Artistes similaires")).toBeVisible();
  await expect(titres(page).getByText("Apparaît dans")).toHaveCount(0);
});

test("artiste qui n'a que des singles : la page n'est pas vide", async ({ page }, info) => {
  await artiste(page, info, "Les Voyageurs du Soir");
  await expect(rangee(page, "Singles et EP").locator(".card")).toHaveCount(2);
  await expect(titres(page).getByText("Albums", { exact: true })).toHaveCount(0);
  await expect(page.locator(".info > .meta")).not.toContainText("album");
  await expect(page.locator(".popular .track")).toHaveCount(5);
});

test("titres populaires : cinq, puis tous ; en lancer un enchaîne sur les suivants", async ({ page }, info) => {
  await artiste(page, info, "Les Nuits Pastel");
  const lignes = page.locator(".popular .track");
  await expect(lignes).toHaveCount(5);
  await expect(lignes.locator(".num")).toHaveText(["1", "2", "3", "4", "5"]);
  await page.getByRole("button", { name: "Afficher plus" }).click();
  await expect(lignes).toHaveCount(20);
  await page.getByRole("button", { name: "Afficher moins" }).click();
  await expect(lignes).toHaveCount(5);
  const cle = await lignes.nth(2).getAttribute("data-key");
  await lignes.nth(2).locator(".cover").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { ecoutes: unknown[] }).ecoutes)).toEqual([{ keys: 20, start: cle }]);
});

test("titres populaires : à noter en étoiles, sur ordinateur seulement ; la note reste, même la liste repliée", async ({ page }, info) => {
  await artiste(page, info, "Les Nuits Pastel");
  const lignes = page.locator(".popular .track");
  await expect(lignes).toHaveCount(5);
  if (["tv", "telephone"].includes(appareil(info))) return expect(lignes.locator(".stars")).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => {
    const w = window as unknown as { notes: unknown[]; __TAURI_INTERNALS__: { invoke: (c: string, a: Record<string, unknown>, o?: unknown) => Promise<unknown> } };
    const vrai = w.__TAURI_INTERNALS__.invoke;
    w.notes = [];
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => (c === "plex_rate" ? (w.notes.push(a.rating), Promise.resolve(null)) : vrai(c, a, o));
  });
  const notes = () => page.evaluate(() => (window as unknown as { notes: unknown[] }).notes);
  await page.getByRole("button", { name: "Afficher plus" }).click();
  await expect(lignes).toHaveCount(20);
  const ligne = lignes.nth(7);
  const etoiles = ligne.locator(".stars");
  // Pas noté : au survol seulement. Noté : toujours là, et la lecture n'est pas lancée.
  await expect(etoiles).toHaveCSS("opacity", "0");
  await ligne.hover();
  await expect(etoiles).toHaveCSS("opacity", "1");
  await etoiles.getByRole("button").nth(3).click();
  await expect.poll(notes).toEqual([8]);
  await page.mouse.move(2, 2);
  await expect(etoiles.locator("button.on")).toHaveCount(4);
  await expect(etoiles).toHaveCSS("opacity", "1");
  expect(await page.evaluate(() => (window as unknown as { ecoutes: unknown[] }).ecoutes)).toEqual([]);
  // Avant la durée, sans la toucher.
  const [e, d] = [(await etoiles.boundingBox())!, (await ligne.locator(".dur").boundingBox())!];
  expect(e.x + e.width).toBeLessThanOrEqual(d.x);
  await page.getByRole("button", { name: "Afficher moins" }).click();
  await expect(lignes).toHaveCount(5);
  await page.getByRole("button", { name: "Afficher plus" }).click();
  await expect(etoiles.locator("button.on")).toHaveCount(4);
  // Recliquer sur la note l'efface.
  await ligne.hover();
  await etoiles.getByRole("button").nth(3).click();
  await expect.poll(notes).toEqual([8, null]);
  await page.mouse.move(2, 2);
  await expect(etoiles).toHaveCSS("opacity", "0");
  // Petite fenêtre : la place va au titre.
  await page.setViewportSize({ width: 820, height: 800 });
  await expect(ligne.locator(".stars-cell")).toBeHidden();
  await expect(ligne.locator(".dur")).toBeVisible();
});

test("titres populaires : pas d'étoiles sur tablette", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc");
  await artiste(page, info, "Les Nuits Pastel", "&device=tablet");
  await expect(page.locator(".popular .track")).toHaveCount(5);
  await expect(page.locator(".popular .stars")).toHaveCount(0);
});

test("serveur sans popularité ni artistes proches : « Titres », et pas de rangée vide", async ({ page }, info) => {
  await artiste(page, info, "Les Nuits Pastel", "&sans-popularite");
  await expect(titres(page)).toHaveText(["Titres", "Dernière sortie", "Albums", "Singles et EP", "Lives", "Compilations", "Apparaît dans"]);
});

const LONG = "Une longue histoire de tournées et de studios. ".repeat(60) + "\nFin de l'histoire.";
/** Les fiches ouvertes ensuite ont une longue présentation. */
const longueHistoire = (page: Page) =>
  page.evaluate((texte) => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o?: unknown) => Promise<object> } };
    const vrai = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (c, a, o) => {
      const r = await vrai(c, a, o);
      return c === "plex_metadata" ? { ...r, summary: texte } : r;
    };
  }, LONG);

test("présentation : une seule ligne, et « Plus » au bout l'ouvre en entier par-dessus la page", async ({ page }, info) => {
  await artiste(page, info, "Les Nuits Pastel");
  const plus = page.getByRole("button", { name: "Plus", exact: true });
  await longueHistoire(page);
  await rangee(page, "Artistes similaires").locator(".card .meta").first().click();
  const resume = page.locator(".detail .summary");
  await expect(resume).toContainText("Une longue histoire");
  const ligne = (await resume.boundingBox())!;
  expect(ligne.height).toBeLessThan(30);
  // Téléviseur : la ligne seule, sans bouton.
  if (appareil(info) === "tv") return expect(plus).toHaveCount(0);
  const bouton = (await plus.boundingBox())!;
  expect(bouton.x).toBeGreaterThanOrEqual(ligne.x + ligne.width);
  expect(bouton.x + bouton.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(Math.abs(bouton.y + bouton.height / 2 - ligne.y - ligne.height / 2)).toBeLessThan(3);
  const titre = await page.getByRole("heading", { level: 1 }).innerText();
  const panneau = page.getByRole("dialog", { name: titre });
  const fermeture = [() => page.keyboard.press("Escape"), () => panneau.getByRole("button", { name: "Fermer" }).click(), () => page.mouse.click(5, 5)];
  for (const fermer of fermeture) {
    await plus.click();
    await expect(panneau).toContainText("Fin de l'histoire.");
    // Tout l'écran est flouté derrière, menu compris, et la fenêtre tient dedans.
    const voile = panneau.locator("..");
    expect(await voile.boundingBox()).toMatchObject({ x: 0, y: 0, width: page.viewportSize()!.width, height: page.viewportSize()!.height });
    expect(await voile.evaluate((e) => getComputedStyle(e).backdropFilter || getComputedStyle(e).getPropertyValue("-webkit-backdrop-filter"))).toContain("blur");
    expect(await page.evaluate(() => !!document.elementFromPoint(20, innerHeight - 40)?.closest(".veil"))).toBe(true);
    const cadre = (await panneau.boundingBox())!;
    expect(cadre.y).toBeGreaterThanOrEqual(0);
    expect(cadre.y + cadre.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    await fermer();
    await expect(panneau).toHaveCount(0);
    // Fermer la fenêtre ne quitte pas la page.
    await expect(page.getByRole("heading", { name: titre, level: 1 })).toBeVisible();
  }
});

test("présentation courte : pas de bouton « Plus »", async ({ page }, info) => {
  await artiste(page, info, "Aube Électrique");
  if (appareil(info) === "telephone") await page.setViewportSize({ width: 700, height: 900 });
  await expect(page.locator(".detail .summary")).toBeVisible();
  await expect(page.getByRole("button", { name: "Plus", exact: true })).toHaveCount(0);
});

test("artiste et album : l'image part du haut du texte", async ({ page }, info) => {
  await artiste(page, info, "Les Nuits Pastel");
  await longueHistoire(page);
  for (const [rang, nom] of [["Artistes similaires", "Orbital Café"], ["Albums", null]] as const) {
    const carte = rangee(page, rang).locator(".card");
    await (nom ? carte.filter({ hasText: nom }) : carte.first()).locator(".meta").click();
    if (nom) await expect(page.getByRole("heading", { name: nom, level: 1 })).toBeVisible();
    else await expect(page.locator(".eyebrow")).toHaveText("Album");
    const [image, haut] = [(await page.locator(".head .cover").boundingBox())!, (await page.locator(".info .eyebrow").boundingBox())!];
    // Au téléphone, l'image est au-dessus du texte.
    if (appareil(info) === "telephone") expect(image.y + image.height).toBeLessThanOrEqual(haut.y);
    else expect(Math.abs(image.y - haut.y)).toBeLessThanOrEqual(4);
  }
});

test("le fond d'une page passe derrière le menu de gauche, sans cassure à son bord", async ({ page }, info) => {
  test.skip(appareil(info) === "telephone" || appareil(info) === "tv", "menu à gauche, ordinateur et tablette");
  /** Lignes où la couleur saute juste au bord du menu (caché le temps de la mesure). */
  const cassures = async () => {
    const x = await page.evaluate(() => Math.round(document.querySelector("main")!.getBoundingClientRect().left));
    const png = await page.screenshot({ clip: { x: x - 4, y: 0, width: 8, height: page.viewportSize()!.height }, scale: "css" });
    return page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      [c.width, c.height] = [img.width, img.height];
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, img.width, img.height).data;
      let n = 0;
      for (let y = 0; y < img.height; y++) {
        const saut = (k: number) => Math.max(...[0, 1, 2].map((i) => Math.abs(d[(y * img.width + k) * 4 + i] - d[(y * img.width + k + 1) * 4 + i])));
        if (saut(3) > 3 && saut(2) < 2 && saut(4) < 2) n++;
      }
      return n;
    }, png.toString("base64"));
  };
  const verifier = async (nom: string) => {
    await page.addStyleTag({ content: "aside, aside * { visibility: hidden !important; }" });
    await page.waitForTimeout(1500);
    for (const y of [0, 200]) {
      await page.evaluate((y) => (document.querySelector("main .content")!.scrollTop = y), y);
      await page.waitForTimeout(200);
      expect(await cassures(), `${nom}, défilé de ${y}`).toBeLessThan(5);
    }
  };
  await artiste(page, info, "Les Nuits Pastel");
  await verifier("artiste");
  for (const vue of ["ecoute", "fiche", "seerr", "stats"]) {
    await ouvrir(page, info, vue);
    await page.evaluate(async (m) => (await import(/* @vite-ignore */ m)).stop(), "/src/lib/player.svelte.ts");
    await verifier(vue);
  }
});

test("portrait rond d'un artiste : le bouton lecture seul, sans « ⋮ », sur sa page comme dans la bibliothèque", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "le téléviseur a ses propres cases");
  const ronds = page.locator("main .card.round");
  const verifier = async () => {
    await expect(ronds.first()).toBeVisible();
    await expect(ronds.first().locator(".play")).toBeAttached();
    await expect(ronds.locator(".more")).toHaveCount(0);
  };
  await artiste(page, info, "Les Nuits Pastel");
  await verifier();
  // Les pochettes carrées gardent le leur, et le clic droit ouvre toujours le menu d'un artiste.
  await expect(rangee(page, "Albums").locator(".card .more").first()).toBeAttached();
  if (appareil(info) === "telephone") return;
  await ronds.first().click({ button: "right" });
  await expect(page.locator(".menu[role=menu]")).toBeVisible();
  await ouvrir(page, info, "musique");
  await page.evaluate(async (m) => (await import(/* @vite-ignore */ m)).stop(), "/src/lib/player.svelte.ts");
  await page.locator('main [role="tab"]', { hasText: "Bibliothèque" }).first().click();
  await page.locator('main [role="tab"]', { hasText: "Artistes" }).first().click();
  await verifier();
});
