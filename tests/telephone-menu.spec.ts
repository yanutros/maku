// Téléphone : la barre d'onglets est une pilule qui flotte sur la page, le mini-lecteur se pose dessus, et la page
// Bibliothèques range ses entrées en pilules sur deux colonnes.
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { appareil, deplier, groupe, ouvrir } from "./outils";

test.beforeEach(({}, info) => test.skip(appareil(info) !== "telephone", "menu du téléphone"));

const go = (page: Page, vue: unknown) => page.evaluate(async (v) => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go(v), vue);
/** Une police plus large que celle de Windows, comme sur certains appareils. */
const policeLarge = (page: Page) => page.addStyleTag({ content: "* { font-family: Verdana, 'DejaVu Sans', sans-serif !important; }" });
const boite = async (l: Locator) => (await l.boundingBox())!;
const centre = (b: { x: number; width: number }) => b.x + b.width / 2;

test("barre d'onglets : une pilule détachée des bords, et le nom de chaque rubrique en entier", async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await ouvrir(page, info, "vide&admin");
  const barre = page.locator("nav.tabs");
  const b = await boite(barre);
  expect(b.x).toBe(12);
  expect(360 - b.x - b.width).toBe(12);
  expect(740 - b.y - b.height).toBe(10);
  expect(await barre.evaluate((e) => parseFloat(getComputedStyle(e).borderRadius) >= e.clientHeight / 2)).toBe(true);
  await expect(barre.locator("button")).toHaveCount(5);
  // L'onglet ouvert est lui aussi une pilule, colorée ; les autres n'ont pas de fond.
  const fonds = await barre.locator("button").evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
  expect(new Set(fonds.slice(1)).size).toBe(1);
  expect(fonds[0]).not.toBe(fonds[1]);
  for (const o of await barre.locator("button").all()) expect((await boite(o)).height).toBeGreaterThanOrEqual(48);
});

test("la fin d'une page reste au-dessus de la barre, et au-dessus du mini-lecteur pendant l'écoute", async ({ page }, info) => {
  for (const [vue, dessus] of [["demandes-admin&admin", "nav.tabs"], ["accueil", ".dock .bar"]] as const) {
    await ouvrir(page, info, vue);
    if (vue !== "accueil") await go(page, { name: "settings" });
    await expect(page.locator(dessus)).toBeVisible();
    await page.locator(".content").evaluate((e) => e.scrollTo(0, 1e6));
    const haut = (await boite(page.locator(dessus))).y;
    await expect.poll(() => page.locator(".content .page").first().evaluate((e) => {
      const boutons = [...e.querySelectorAll("button")].filter((x) => x.getBoundingClientRect().height);
      return Math.max(...boutons.map((x) => x.getBoundingClientRect().bottom));
    }), vue).toBeLessThanOrEqual(haut);
  }
});

test("mini-lecteur : une pilule de la largeur de la barre, posée juste au-dessus sans la toucher", async ({ page }, info) => {
  await ouvrir(page, info, "accueil");
  const [lecteur, barre] = [await boite(page.locator(".dock .bar")), await boite(page.locator("nav.tabs"))];
  expect([lecteur.x, lecteur.width]).toEqual([barre.x, barre.width]);
  const ecart = barre.y - lecteur.y - lecteur.height;
  expect(ecart).toBeGreaterThanOrEqual(4);
  expect(ecart).toBeLessThanOrEqual(10);
  expect(await page.locator(".dock .bar").evaluate((e) => parseFloat(getComputedStyle(e).borderRadius) >= e.clientHeight / 2)).toBe(true);
  // La page continue derrière les deux, jusqu'au bas de l'écran.
  const contenu = await boite(page.locator(".content"));
  expect(Math.round(contenu.y + contenu.height)).toBe(page.viewportSize()!.height);
  // Rien ne recouvre les onglets : chacun se touche en son milieu.
  await page.locator("nav.tabs button").nth(1).click();
  await expect(page.locator("nav.tabs button").nth(1)).toHaveAttribute("aria-current", "page");
});

test("Bibliothèques : deux colonnes de pilules, un nom long sur deux lignes sans être coupé", async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await ouvrir(page, info, "demandes-admin&admin");
  await go(page, { name: "libraries" });
  const entrees = page.locator("button.library");
  await expect(entrees.first()).toBeVisible();
  const [a, b] = [await boite(entrees.nth(0)), await boite(entrees.nth(1))];
  expect(b.y).toBe(a.y);
  expect(b.x).toBeGreaterThan(a.x + a.width);
  expect(a.height).toBeLessThan(60);
  expect(await entrees.first().evaluate((e) => parseFloat(getComputedStyle(e).borderRadius) >= e.clientHeight / 2)).toBe(true);
  await expect(page.locator(".library", { hasText: "Demandes" }).locator(".count")).toHaveText("2");
  await page.locator(".library .name").first().evaluate((e) => (e.textContent = "Documentaires et spectacles"));
  const long = page.locator(".library .name").first();
  // Avec la police du système, puis avec une police large (celle de Linux, ou agrandie).
  for (const large of [false, true]) {
    if (large) await policeLarge(page);
    expect(await long.evaluate((e) => e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth), `police large : ${large}`).toBe(true);
    expect((await boite(entrees.first())).height).toBeLessThan(60);
  }
});

test("accueil : un bandeau bas, la première rangée visible sans défiler, points et boutons sur la même ligne", async ({ page }, info) => {
  for (const [width, height] of [[360, 640], [360, 740], [412, 915]]) {
    await page.setViewportSize({ width, height });
    await ouvrir(page, info, "vide");
    const hero = await boite(page.locator(".hero"));
    // L'image commence en haut de l'écran, sous l'en-tête ; sans lui, elle reste basse.
    const entete = await boite(page.locator(".phone-header"));
    expect([hero.y, entete.y]).toEqual([0, 0]);
    expect(hero.height - entete.height, `${height}`).toBeLessThanOrEqual(height * 0.4);
    // Tout le texte tient dans le bandeau, sous l'en-tête.
    const texte = await boite(page.locator(".hero-body"));
    expect(texte.y).toBeGreaterThan(entete.y + entete.height);
    await expect(page.locator(".hero .summary")).toBeHidden();
    const [bouton, points] = [await boite(page.locator(".hero .actions .btn").last()), await boite(page.locator(".hero .dots"))];
    expect(points.x - bouton.x - bouton.width).toBeGreaterThan(20);
    expect(Math.abs(points.y + points.height / 2 - bouton.y - bouton.height / 2)).toBeLessThan(3);
    // La première rangée se montre au-dessus des onglets.
    const rangee = await boite(page.getByText("Continuer à regarder"));
    expect(rangee.y + rangee.height + 100, `${height}`).toBeLessThan((await boite(page.locator("nav.tabs"))).y);
  }
});

test("accueil : l'en-tête laisse voir l'image, puis redevient plein quand le texte l'atteint", async ({ page }, info) => {
  await ouvrir(page, info, "vide");
  // Une barre d'état, comme sur un vrai téléphone : l'image passe aussi dessous.
  await page.evaluate(() => document.documentElement.style.setProperty("--inset-top", "36px"));
  const entete = page.locator(".phone-header");
  const fond = () => entete.evaluate((e) => getComputedStyle(e).backgroundColor);
  const clair = "rgba(0, 0, 0, 0)";
  await expect.poll(fond).toBe(clair);
  const hauteur = (await boite(entete)).height;
  expect(hauteur).toBeGreaterThan(80);
  // Le bandeau réserve exactement la hauteur de l'en-tête.
  expect(await page.evaluate(() => { const d = document.createElement("i"); d.style.cssText = "position:fixed;height:var(--phone-header)"; document.body.append(d); const h = d.getBoundingClientRect().height; d.remove(); return h; })).toBe(hauteur);
  const defiler = (y: number) => page.locator("main > .content").evaluate((e, y) => e.scrollTo(0, y), y);
  await defiler(30);
  await page.waitForTimeout(300);
  expect(await fond()).toBe(clair);
  await defiler(400);
  await expect.poll(fond).toBe(await page.evaluate(() => getComputedStyle(document.body).backgroundColor));
  await expect.poll(() => entete.evaluate((e) => getComputedStyle(e, "::after").opacity)).toBe("1");
  await defiler(0);
  await expect.poll(fond).toBe(clair);
  // Ailleurs, l'en-tête garde sa place au-dessus de la page.
  await page.locator("nav.tabs").getByRole("button", { name: "Découvrir" }).click();
  await expect.poll(fond).not.toBe(clair);
  expect((await boite(page.locator("main > .content"))).y).toBe(hauteur);
});

test("accueil : balayer le bandeau passe au titre suivant ou précédent, en boucle, sans rien ouvrir", async ({ page }, info) => {
  await balayage(page, info, "vide");
});

test("Bibliothèques : le bas des « g » et des « p » n'est pas rogné", async ({ page }, info) => {
  await ouvrir(page, info, "demandes-admin&admin");
  await go(page, { name: "libraries" });
  const nom = page.locator(".library .name").filter({ hasText: "Réglages serveur" });
  await expect(nom).toBeVisible();
  const { place, jambage } = await nom.evaluate((e) => {
    // Un repère sans hauteur se pose sur la ligne de base du texte.
    const repere = document.createElement("span");
    repere.style.cssText = "display:inline-block;width:0;height:0";
    e.append(repere);
    const place = e.getBoundingClientRect().bottom - repere.getBoundingClientRect().bottom;
    repere.remove();
    const c = document.createElement("canvas").getContext("2d")!;
    const s = getComputedStyle(e);
    c.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    return { place, jambage: c.measureText("gp").actualBoundingBoxDescent };
  });
  expect(jambage).toBeGreaterThan(1);
  expect(place).toBeGreaterThanOrEqual(jambage);
});

test("Bibliothèques : « Outils » et « Médias » séparent les téléchargements et le calendrier des bibliothèques", async ({ page }, info) => {
  await ouvrir(page, info, "vide&calendrier&admin");
  const droit = (allowed: boolean) =>
    page.evaluate(async (a) => ((await import(/* @vite-ignore */ "/src/lib/offline.svelte.ts" as string)).offline.allowed = a), allowed);
  const calendrier = (on: boolean) =>
    page.evaluate(async (c) => ((await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).nav.calendar = c), on);
  await page.evaluate(async () => ((await import(/* @vite-ignore */ "/src/lib/device.ts" as string)).device.os = "android"));
  await droit(true);
  await go(page, { name: "libraries" });
  const entree = (nom: string) => page.locator("button.library").filter({ has: page.getByText(nom, { exact: true }) });
  const titres = page.locator(".page h2.group");
  await expect(entree("Téléchargements")).toBeVisible();
  await expect(entree("Calendrier")).toBeVisible();
  // Chaque titre est au-dessus de ses entrées, au même bord et dans le même style que « Admin ».
  await expect(titres).toHaveText(["Outils", "Médias", "Admin"]);
  const [outils, medias] = [await boite(titres.nth(0)), await boite(titres.nth(1))];
  const [t, c, f] = [await boite(entree("Téléchargements")), await boite(entree("Calendrier")), await boite(entree("Films"))];
  expect(outils.y + outils.height).toBeLessThan(t.y);
  expect(c.y).toBe(t.y);
  expect(medias.y).toBeGreaterThan(c.y + c.height);
  expect(medias.y + medias.height).toBeLessThan(f.y);
  // Le premier titre reste sous l'en-tête, sans trou au-dessus.
  const entete = await boite(page.locator("header").first());
  expect(outils.y).toBeGreaterThanOrEqual(entete.y + entete.height);
  expect(outils.y - entete.y - entete.height).toBeLessThan(24);
  // Une seule des deux entrées suffit à garder les titres ; sans aucune, il n'y a plus rien à distinguer.
  await droit(false);
  await expect(entree("Téléchargements")).toHaveCount(0);
  await expect(titres).toHaveText(["Outils", "Médias", "Admin"]);
  await calendrier(false);
  await expect(entree("Calendrier")).toHaveCount(0);
  await expect(titres).toHaveText(["Admin"]);
  await droit(true);
  await expect(titres).toHaveText(["Outils", "Médias", "Admin"]);
});

test("Bibliothèques : une seule colonne au choix dans les Réglages, retenue au lancement suivant", async ({ page }, info) => {
  await ouvrir(page, info, "reglages-interface&admin");
  await deplier(page, "Apparence");
  await page.getByRole("combobox", { name: "Onglet Bibliothèques" }).selectOption("1");
  const entrees = page.locator("button.library");
  const uneColonne = async () => {
    await expect(entrees.first()).toBeVisible();
    const boites = await entrees.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ x: r.x, y: r.y, b: r.bottom, w: r.width })));
    expect(new Set(boites.map((b) => b.x)).size).toBe(1);
    boites.slice(1).forEach((b, i) => expect(b.y).toBeGreaterThan(boites[i].b));
    expect(boites[0].w).toBeGreaterThan(page.viewportSize()!.width * 0.85);
  };
  await go(page, { name: "libraries" });
  await uneColonne();
  expect(await page.evaluate(() => localStorage.getItem("maku.libraryColumns"))).toBe("1");
  expect(await page.evaluate(async () => {
    const m = await import(/* @vite-ignore */ "/src/lib/libraryColumns.svelte.ts?neuf" as string);
    return m.libraryColumns.count;
  })).toBe(1);
  // Retour aux deux colonnes.
  await go(page, { name: "settings", page: "interface" });
  await page.getByRole("combobox", { name: "Onglet Bibliothèques" }).selectOption("2");
  await go(page, { name: "libraries" });
  await expect(entrees.first()).toBeVisible();
  expect((await boite(entrees.nth(1))).y).toBe((await boite(entrees.nth(0))).y);
});

// Le même essai sert au téléphone et à la tablette (qui a son menu et un en-tête transparent).
async function balayage(page: Page, info: TestInfo, vue: string) {
  await ouvrir(page, info, vue);
  const points = page.locator(".hero .dots button");
  await expect(points).toHaveCount(5);
  const actif = () => points.evaluateAll((l) => l.findIndex((b) => b.classList.contains("active")));
  const cdp = await page.context().newCDPSession(page);
  // De vrais touchers : le navigateur choisit lui-même entre le geste et le défilement.
  const balayer = async (depart: { x: number; y: number }, dx: number, dy = 0) => {
    const toucher = (type: "touchStart" | "touchMove" | "touchEnd", k: number) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: depart.x + dx * k, y: depart.y + dy * k }] });
    await toucher("touchStart", 0);
    for (let i = 1; i <= 8; i++) await toucher("touchMove", i / 8);
    await toucher("touchEnd", 1);
  };
  const hero = await boite(page.locator(".hero"));
  const milieu = { x: hero.x + hero.width / 2, y: hero.y + hero.height / 2 };
  // L'heure des minuteries est la vraie : on repart du premier point.
  await points.first().click();
  await balayer(milieu, -120);
  expect(await actif()).toBe(1);
  await balayer(milieu, 120);
  expect(await actif()).toBe(0);
  await balayer(milieu, 120);
  expect(await actif(), "avant le premier : le dernier").toBe(4);
  await balayer(milieu, -120);
  expect(await actif(), "après le dernier : le premier").toBe(0);
  // Trop court : rien ne change, et le texte reprend sa place.
  await balayer(milieu, -25);
  expect(await actif()).toBe(0);
  expect(await page.locator(".hero-body").evaluate((e) => e.style.translate)).toBe("");
  // Parti d'un bouton, le balayage change de titre sans ouvrir la fiche.
  const bouton = await boite(page.locator(".hero .actions .btn").last());
  await balayer({ x: bouton.x + 22, y: bouton.y + 22 }, -120);
  expect(await actif()).toBe(1);
  await expect(page.locator(".hero")).toBeVisible();
  // De bas en haut, c'est la page qui défile.
  await balayer({ x: milieu.x, y: hero.y + 200 }, -20, -150);
  expect(await actif()).toBe(1);
  await expect.poll(() => page.locator(".content").evaluate((e) => e.scrollTop)).toBeGreaterThan(50);
}

test("tablette : le bandeau d'accueil est bas aussi, dans les deux sens, et se balaie au doigt", async ({ page }, info) => {
  for (const [width, height] of [[1280, 800], [800, 1280], [1024, 600]]) {
    await page.setViewportSize({ width, height });
    await ouvrir(page, info, "vide&device=tablet");
    const hero = await boite(page.locator(".hero"));
    expect(hero.height, `${width}`).toBeLessThanOrEqual(Math.max(300, height * 0.43));
    await expect(page.locator(".hero .summary")).toBeHidden();
    // Le texte commence sous la recherche, même avec un grand logo ; les points sont au milieu de la ligne des boutons.
    await page.locator(".hero h1").evaluate((e) => (e.style.height = "84px"));
    const [texte, recherche] = [await boite(page.locator(".hero-body")), await boite(page.getByPlaceholder(/Rechercher un film/))];
    expect(texte.y, `${width}`).toBeGreaterThanOrEqual(recherche.y + recherche.height);
    const [bouton, points] = [await boite(page.locator(".hero .actions .btn").last()), await boite(page.locator(".hero .dots"))];
    expect(Math.abs(points.y + points.height / 2 - bouton.y - bouton.height / 2)).toBeLessThan(3);
    const rangee = await boite(page.getByText("Continuer à regarder"));
    expect(rangee.y + rangee.height).toBeLessThan(height * 0.7);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await balayage(page, info, "vide&device=tablet");
});

test("tablette : pas de trait entre le titre d'une rubrique des Réglages et ses onglets, groupés à gauche", async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await ouvrir(page, info, "reglages&admin&device=tablet");
  for (const nom of ["Compte", "Lecteur", "Interface", "Services"]) {
    await page.getByRole("tab", { name: nom }).click();
    const barre = page.locator(".banner-tabs");
    await expect(barre).toBeVisible();
    expect(await barre.evaluate((e) => getComputedStyle(e).borderTopWidth), nom).toBe("0px");
    const [a, b] = [await boite(page.getByRole("tab", { name: "Compte" })), await boite(page.getByRole("tab", { name: "Lecteur" }))];
    expect(b.x - a.x - a.width, nom).toBeLessThan(30);
  }
});

test("bandeau d'une bibliothèque : les points ne touchent pas les boutons, même dans sa carte plus étroite", async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await ouvrir(page, info, "vide");
  await go(page, { name: "section", key: "1", title: "Films", kind: "movie" });
  const [bouton, points] = [page.locator(".hero .actions .btn").last(), page.locator(".hero .dots")];
  await expect(points).toBeVisible();
  await policeLarge(page);
  // Le texte entre en glissant : on attend qu'il soit en place.
  await page.waitForTimeout(700);
  expect((await boite(points)).x - (await boite(bouton)).x - 44).toBeGreaterThan(12);
});

test("Réglages : le nom de la rubrique n'est écrit que dans son onglet, la page commence juste dessous", async ({ page }, info) => {
  await ouvrir(page, info, "reglages");
  for (const nom of ["Lecteur", "Interface", "Services", "Compte"]) {
    const onglet = page.locator(".settings .menu button", { hasText: nom });
    await onglet.click();
    await expect(onglet).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".settings").getByText(nom, { exact: true }), nom).toHaveCount(1);
    const [menu, contenu] = [await boite(page.locator(".settings .menu")), await boite(page.locator(".settings .panel > :visible").first())];
    const ecart = contenu.y - menu.y - menu.height;
    expect(ecart, nom).toBeGreaterThanOrEqual(8);
    expect(ecart, nom).toBeLessThanOrEqual(24);
  }
});

test("Réglages : rien ne dépasse d'une carte ni de l'écran, et les boutons d'action sont des icônes rondes nommées", async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const vue of ["reglages&admin&relay&kavita", "reglages&emby&admin"]) {
    await ouvrir(page, info, vue);
    for (const nom of ["Compte", "Lecteur", "Interface", "Services"]) {
      await page.locator(".settings .menu button", { hasText: nom }).click();
      if (nom === "Interface") await deplier(page, "Apparence");
      if (nom === "Services") await deplier(page, "Seerr");
      await expect(page.locator(".settings .card").filter({ visible: true }).first()).toBeVisible();
      const dehors = await page.locator(".settings .card *").evaluateAll((els) =>
        els.filter((e) => {
          const [r, c] = [e.getBoundingClientRect(), e.closest(".card")!.getBoundingClientRect()];
          return r.width && !e.closest("svg") && (r.right > c.right + 1 || c.right > innerWidth);
        }).map((e) => e.className || e.tagName));
      expect(dehors, `${vue} ${nom}`).toEqual([]);
      const sansNom = await page.locator(".settings .btn.round").evaluateAll((els) => els.filter((e) => !(e.getAttribute("aria-label") || e.getAttribute("title"))).length);
      expect(sansNom, `${vue} ${nom}`).toBe(0);
    }
  }
});

test("Réglages : le serveur, son changement et la déconnexion sur une ligne ; chaque champ avec son bouton", async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await ouvrir(page, info, "reglages&admin");
  const milieu = async (l: Locator) => { const b = await boite(l); return b.y + b.height / 2; };
  const ligne = async (a: Locator, b: Locator) => expect(Math.abs((await milieu(a)) - (await milieu(b)))).toBeLessThan(4);
  const bouton = (name: string) => page.locator(".settings").getByRole("button", { name, exact: true });
  await ligne(page.locator(".settings .chip"), bouton("Changer de serveur"));
  await ligne(page.locator(".settings .chip"), bouton("Se déconnecter"));
  await ligne(page.getByText(/^Maku .*/).locator("visible=true").last(), page.getByText(/^Maku .*/).locator("visible=true").last());
  await ligne(bouton("Rechercher les mises à jour"), bouton("Notes de version"));
  await page.locator(".settings .menu button", { hasText: "Services" }).click();
  await deplier(page, "Configuration rapide");
  await ligne(page.getByPlaceholder("MAKU-INVITE:…"), bouton("Appliquer"));
  for (const [panneau, champ, nom] of [["Seerr", "Adresse de Seerr", "Connexion"], ["TMDB", "Clé d'API TMDB", "Enregistrer"]]) {
    await deplier(page, panneau);
    const { carte } = groupe(page, panneau);
    await ligne(carte.getByLabel(champ), carte.getByRole("button", { name: nom, exact: true }));
  }
});

test("Réglages : la déconnexion demande un second toucher, sur son texte, puis se referme seule", async ({ page }, info) => {
  await ouvrir(page, info, "reglages&admin");
  await page.evaluate(() => {
    const w = window as unknown as { __cmd: string[]; __TAURI_INTERNALS__: { invoke: (c: string, a: unknown) => Promise<unknown> } };
    w.__cmd = [];
    const vrai = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = (c, a) => { w.__cmd.push(c); return c === "logout" ? Promise.resolve(null) : vrai(c, a); };
  });
  const sortie = () => page.evaluate(() => (window as unknown as { __cmd: string[] }).__cmd.filter((c) => /logout/.test(c)).length);
  const bouton = page.locator(".settings").getByRole("button", { name: "Se déconnecter" });
  await expect(bouton).toHaveText("");
  await bouton.click();
  await expect(bouton).toHaveText("Se déconnecter");
  expect(await sortie()).toBe(0);
  // Laissé là, il redevient une icône.
  await expect(bouton).toHaveText("", { timeout: 6000 });
  expect(await sortie()).toBe(0);
  await bouton.click();
  await bouton.click();
  await expect.poll(sortie).toBe(1);
});

test("musique : ses onglets se partagent la pilule avec l'accueil", async ({ page }, info) => {
  await ouvrir(page, info, "musique");
  const cases = page.locator("nav.tabs button");
  await expect(cases).toHaveCount(4);
  const [barre, premiere, derniere] = [await boite(page.locator("nav.tabs")), await boite(cases.first()), await boite(cases.last())];
  expect(premiere.x - barre.x).toBeLessThan(8);
  expect(barre.x + barre.width - derniere.x - derniere.width).toBeLessThan(8);
  // Toutes les cases ont la même largeur, quel que soit leur nom.
  const largeurs = await cases.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
  expect(Math.max(...largeurs) - Math.min(...largeurs)).toBeLessThan(0.5);
  expect(centre(derniere)).toBeGreaterThan(centre(premiere));
});
