// Style de l'interface (Réglages → Interface) : classique, ou des vitres floutées partout (src/glass.css).
import { expect, test, type Page } from "@playwright/test";
import { appareil, deplier, ouvrir } from "./outils";

const verre = (page: Page, look = "glass") => page.evaluate(async (l) => (await import(/* @vite-ignore */ "/src/lib/look.svelte.ts" as string)).setLook(l), look);
/** La matière d'une vitre. Sous Chromium, un filtre propre à sa taille la courbe : seuls comptent ses réglages, écrits à la
 *  fin de son nom. */
const flou = async (page: Page, s: string, pseudo?: string) => {
  const lire = () => page.locator(s).first().evaluate((e, p) => getComputedStyle(e, p).backdropFilter, pseudo);
  // Le temps que son filtre soit prêt.
  if (await page.evaluate(() => !!document.querySelector("svg[data-glass]"))) await expect.poll(lire).not.toBe("");
  return (await lire()).replace(/url\("#glass-\d+-\d+-\d+-(\d+)-(\d+)"\)/, "blur brightness $1 $2");
};
const courbeSiPc = async (page: Page, info: Parameters<typeof appareil>[0]) => { if (appareil(info) === "pc") await courbes(page); };
/** Attend que chaque vitre visible ait son filtre. */
const courbes = (page: Page) => expect.poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("aside.desk, header .search, main .btn")].filter((e) => e.offsetWidth && !e.style.getPropertyValue("--glass-bend")).length)).toBe(0);

test("le style se choisit dans Interface, s'applique aussitôt et se retient ; classique d'origine", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de flous au téléviseur");
  await ouvrir(page, info, "reglages-interface");
  await deplier(page, "Apparence");
  const racine = page.locator("html");
  const choix = page.getByRole("combobox", { name: "Style de l'interface" });
  await expect(choix.locator("option")).toHaveText(["Classique", "Liquid Glass"]);
  await expect(choix).toHaveValue("classic");
  await expect(racine).not.toHaveAttribute("data-look");
  await choix.selectOption("glass");
  await expect(racine).toHaveAttribute("data-look", "glass");
  expect(await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/look.svelte.ts?neuf" as string)).look.style)).toBe("glass");
  await choix.selectOption("classic");
  await expect(racine).not.toHaveAttribute("data-look");
  expect(await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/look.svelte.ts?neuf2" as string)).look.style)).toBe("classic");
});

test("le style retenu est là dès l'ouverture de Maku", async ({ page }, info) => {
  await ouvrir(page, info, "accueil");
  await page.addInitScript(() => localStorage.setItem("maku.look", "glass"));
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-look", "glass");
});

test("téléviseur : ni réglage, ni vitres, même si le style avait été retenu", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur seulement");
  await ouvrir(page, info, "reglages-interface");
  await expect(page.getByText("Langue", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Style de l'interface")).toHaveCount(0);
  await deplier(page, "Apparence");
  await expect(page.getByText("Couleur", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Style de l'interface")).toHaveCount(0);
  const fond = () => page.locator(".btn").first().evaluate((e) => [getComputedStyle(e).backgroundImage, getComputedStyle(e).backgroundColor, getComputedStyle(e).boxShadow].join());
  const avant = await fond();
  await verre(page);
  expect(await fond()).toBe(avant);
});

test("fiche : menu, recherche, boutons et panneaux deviennent des vitres, sans que rien ne bouge", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de flous au téléviseur");
  await ouvrir(page, info, "fiche");
  await expect(page.locator(".panels > .panel").first()).toBeVisible();
  const places = () => page.evaluate(() => [...document.querySelectorAll(".btn, header .search, .desk, .panels > .panel, select")].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(); }));
  const avant = await places();
  await verre(page);
  expect(await places()).toEqual(avant);
  const vitres: [string, string?][] = [[".actions .btn.round"], [".actions .btn.primary"], [".panels > .panel"]];
  if (appareil(info) !== "telephone") vitres.push(["header .search"], [".desk", "::before"]);
  for (const [s, p] of vitres) expect(await flou(page, s, p), s).toContain("blur");
  // Le menu d'un titre aussi, au-dessus des panneaux.
  await page.locator(".actions .btn.round").last().click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  expect(await flou(page, '[role="menu"]')).toContain("blur");
  await menu.getByRole("menuitem").last().click({ trial: true });
});

test("réglages : une seule vitre par panneau, pas de cadre dans le cadre", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de flous au téléviseur");
  await ouvrir(page, info, "reglages-interface");
  await deplier(page, "Apparence");
  await verre(page);
  // Une carte rangée dans un panneau vitré ne porte pas de second reflet.
  const doubles = await page.evaluate(() => {
    const vitre = (e: Element) => getComputedStyle(e).boxShadow.includes("inset");
    return [...document.querySelectorAll(".settings .card, .settings .fold")].filter((e) => vitre(e) && ((p) => p && vitre(p))(e.parentElement?.closest(".fold"))).length;
  });
  expect(doubles).toBe(0);
  expect(await page.locator(".settings .fold").first().evaluate((e) => getComputedStyle(e).boxShadow)).toContain("inset");
});

test("devant une image toute blanche, le menu, la recherche et les boutons restent lisibles", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "mesuré une fois, dans Chromium");
  await ouvrir(page, info, "fiche");
  await verre(page);
  await courbes(page);
  await page.addStyleTag({ content: ".backdrop, .backdrop * { background: #fff !important; opacity: 1 !important; filter: none !important } .actions { background: #fff !important }" });
  const mesure = async (s: string, texte: string) => {
    const el = page.locator(s).first();
    await el.scrollIntoViewIfNeeded();
    const couleur = await page.locator(texte).first().evaluate((e) => getComputedStyle(e).color);
    const b = (await el.boundingBox())!;
    const png = (await page.screenshot()).toString("base64");
    return page.evaluate(async ([p, x, y, couleur]) => {
      const i = new Image();
      i.src = `data:image/png;base64,${p}`;
      await i.decode();
      const c = Object.assign(document.createElement("canvas"), { width: i.width, height: i.height });
      const g = c.getContext("2d")!;
      g.drawImage(i, 0, 0);
      const k = i.width / innerWidth;
      const fond = [...g.getImageData(Math.round((x as number) * k), Math.round((y as number) * k), 1, 1).data];
      g.fillStyle = couleur as string;
      g.fillRect(0, 0, 1, 1);
      const encre = [...g.getImageData(0, 0, 1, 1).data];
      const lum = (v: number[]) => [0.2126, 0.7152, 0.0722].reduce((t, f, n) => t + f * (v[n] / 255 <= 0.04045 ? v[n] / 3294.6 : ((v[n] / 255 + 0.055) / 1.055) ** 2.4), 0);
      return (Math.max(lum(fond), lum(encre)) + 0.05) / (Math.min(lum(fond), lum(encre)) + 0.05);
    }, [png, b.x + b.width - 24, b.y + b.height / 2, couleur] as const);
  };
  expect(await mesure(".desk", ".desk .item span")).toBeGreaterThan(4.5);
  expect(await mesure("header .search", "header .search")).toBeGreaterThan(4.5);
  expect(await mesure(".actions .btn.round", ".actions .btn.round")).toBeGreaterThan(3);
  // Le bouton principal laisse passer l'image, assombrie : son texte se lit encore.
  expect(await mesure(".actions .btn.primary", ".actions .btn.primary")).toBeGreaterThan(3);
});

test("calendrier et livres : leurs outils ont la même vitre que la recherche", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "barre du haut de l'ordinateur");
  await ouvrir(page, info, "accueil&kavita&relay");
  await verre(page);
  await courbeSiPc(page, info);
  const modele = await flou(page, "header .search");
  expect(modele).toContain("brightness");
  const aller = (v: unknown) => page.evaluate(async (v) => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go(v), v);
  await aller({ name: "section", key: "kavita:1", title: "Mangas", kind: "book" });
  await expect(page.locator(".books .search")).toBeVisible();
  await courbeSiPc(page, info);
  for (const s of [".books .search", ".books .modes", ".books .back"]) expect(await flou(page, s), s).toBe(modele);
  await ouvrir(page, info, "calendrier");
  await verre(page);
  await expect(page.locator("#topbar-tools .stepper")).toBeVisible();
  await courbeSiPc(page, info);
  for (const s of ["#topbar-tools .stepper", "#topbar-slot .switch"]) expect(await flou(page, s), s).toBe(modele);
});

test("dialogue de modification : la page est floutée derrière lui", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "safari", "menu contextuel de l'ordinateur");
  await ouvrir(page, info, "musique");
  await verre(page);
  await page.locator(".card").first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Modifier" }).click();
  await expect(page.locator(".overlay > .dialog")).toBeVisible();
  expect(await flou(page, ".overlay:has(> .dialog)")).toContain("blur(22px)");
});

test("affiches : lecture et « ⋮ » au survol sont des vitres rondes, et la carte ouverte a le même bouton que le bandeau", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "survol à la souris");
  await ouvrir(page, info, "films");
  await verre(page);
  const carte = page.locator(".card:has(.img > .play)").first();
  await carte.scrollIntoViewIfNeeded();
  // Sans survol, pas de flou : une page compte des dizaines d'affiches.
  expect(await carte.locator(".play").evaluate((e) => getComputedStyle(e).backdropFilter)).toBe("none");
  await carte.hover();
  for (const s of [".play", ".more"]) {
    const v = await carte.locator(s).evaluate((e) => { const c = getComputedStyle(e); return { flou: c.backdropFilter, rayon: c.borderTopLeftRadius, ombre: c.boxShadow }; });
    expect(v.flou, s).toContain("blur");
    expect(v.rayon, s).toBe("50%");
    expect(v.ombre, s).toContain("inset");
  }
  // Le disque reste au centre de l'affiche.
  const [a, b] = [(await carte.locator(".img").boundingBox())!, (await carte.locator(".play").boundingBox())!];
  expect(Math.abs(a.x + a.width / 2 - b.x - b.width / 2)).toBeLessThan(2);
  expect(Math.abs(a.y + a.height / 2 - b.y - b.height / 2)).toBeLessThan(2);
  const fond = (s: string) => page.locator(s).first().evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(await fond(".resume")).toBe(await fond(".btn.primary"));
});

// Chaque bouton qui réagit à la souris en classique doit y réagir aussi en verre : une vitre dont la règle l'emporte sur
// celle du survol resterait figée sans que rien d'autre ne le montre.
for (const vue of ["accueil&kavita&relay", "fiche", "films", "calendrier", "stats&admin"])
  test(`${vue} : aucun bouton ne perd sa teinte au survol en verre`, async ({ page }, info) => {
    test.skip(appareil(info) !== "pc", "survol à la souris, mesuré une fois");
    await ouvrir(page, info, vue);
    await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; animation: none !important }" });
    await expect(page.locator("main button").first()).toBeVisible();
    // Un exemplaire de chaque sorte de bouton, là où la souris l'atteint vraiment.
    const boutons = await page.evaluate(() => {
      const vus = new Set<string>();
      return [...document.querySelectorAll<HTMLElement>("button, .pick, select")].flatMap((e, i) => {
        const r = e.getBoundingClientRect();
        const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
        const nom = [...e.classList, "dans", ...(e.parentElement?.classList ?? [])].filter((c) => !c.startsWith("s-") && !c.startsWith("svelte-")).join(" ");
        if (!r.width || (e as HTMLButtonElement).disabled || vus.has(nom) || !e.contains(document.elementFromPoint(x, y))) return [];
        vus.add(nom);
        e.dataset.essai = String(i);
        return [{ i, nom, x, y }];
      });
    });
    const allure = (i: number) =>
      page.evaluate((i) => {
        const e = document.querySelector(`[data-essai="${i}"]`);
        if (!e) return "";
        const lire = (x: Element, p?: string) => { const c = getComputedStyle(x, p); return [c.backgroundColor, c.backgroundImage, c.color, c.borderTopColor, c.boxShadow].join(); };
        return [lire(e), lire(e, "::after"), ...[...e.children].map((x) => lire(x))].join();
      }, i);
    const reagissent = async () => {
      const oui: string[] = [];
      for (const b of boutons) {
        await page.mouse.move(0, 0);
        const avant = await allure(b.i);
        await page.mouse.move(b.x, b.y);
        const apres = await allure(b.i);
        // Remplacé entre-temps (l'accueil tourne) : rien à comparer.
        if (!avant || !apres || avant !== apres) oui.push(b.nom);
      }
      return oui;
    };
    const classique = await reagissent();
    expect(classique.length).toBeGreaterThan(4);
    await verre(page, "glass");
    const la = await reagissent();
    expect(classique.filter((n) => !la.includes(n))).toEqual([]);
  });

test("flèches des panneaux « À la une » : couleur du thème au survol, comme en classique", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "survol à la souris, mesuré une fois");
  await ouvrir(page, info, "films");
  await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; animation: none !important }" });
  const fleche = page.locator("button.nav").last();
  await fleche.scrollIntoViewIfNeeded();
  const fond = () => fleche.evaluate((e) => getComputedStyle(e).backgroundColor);
  await fleche.hover();
  const classique = await fond();
  await verre(page);
  expect(await fond()).toBe(classique);
  await page.mouse.move(0, 0);
  expect(await fond()).not.toBe(classique);
});

test("menu et demandes : ligne survolée, page ouverte, compte et états sont des vitres entières, avec leur bord", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "menu de l'ordinateur");
  await ouvrir(page, info, "accueil&kavita&relay&admin");
  await verre(page);
  await page.locator("aside .item", { hasText: "Demandes" }).click();
  await page.getByRole("tab", { name: "Toutes" }).or(page.getByRole("button", { name: "Toutes", exact: true })).first().click();
  const bord = (s: string) => page.locator(s).first().evaluate((e) => getComputedStyle(e).boxShadow);
  await page.locator("aside .item", { hasText: "Films" }).first().hover();
  await expect.poll(() => bord("aside .item:hover")).toContain("inset");
  // La pastille de la page ouverte glisse encore : l'entrée ne prend son bord qu'à son arrivée.
  await expect.poll(() => bord("aside .item.active")).toContain("inset");
  for (const s of ["aside .profile", ".req .state"]) expect(await bord(s), s).toContain("inset");
  // La goutte dorée suffit à montrer la page ouverte : plus de trait sur le côté.
  expect(await page.locator("aside .item.active").evaluate((e) => getComputedStyle(e, "::before").display)).toBe("none");
  // Chaque état garde sa couleur.
  expect(await flou(page, ".req .state")).toContain("blur");
  const teinte = (s: string) => page.locator(s).first().evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(await teinte(".req .state.pending")).not.toBe(await teinte(".req .state.processing"));
  // Refuser et supprimer : le même verre, en rouge.
  const rouge = await page.evaluate(() => {
    const b = Object.assign(document.createElement("button"), { className: "btn danger" });
    document.querySelector("main")!.append(b);
    const c = getComputedStyle(b);
    const r = [c.backdropFilter, c.boxShadow].join();
    b.remove();
    return r;
  });
  expect(rouge).toContain("blur");
  expect(rouge).toContain("inset");
  await page.locator("aside .item", { hasText: "Découvrir" }).click();
  await expect(page.locator(".badge.status").first()).toBeVisible();
  for (const s of [".badge.ok", ".badge.info"]) expect(await flou(page, s), s).toContain("brightness");
  expect(await bord(".img > .type")).toContain("inset");
  expect(await teinte(".badge.ok")).not.toBe(await teinte(".badge.info"));
});

test("livres : recherche d'une seule teinte, « Reprise » en simple texte, « ⋮ » des volumes en verre", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "survol à la souris");
  await ouvrir(page, info, "accueil&kavita");
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "book", id: 301 }));
  await verre(page);
  // Le champ ne dessine rien dans sa pilule, qui porte seule la vitre.
  const champ = page.locator("#topbar-tools .find");
  await expect(champ).toBeVisible();
  const fond = await champ.locator("input").evaluate((e) => { const c = getComputedStyle(e); return [c.backgroundColor, c.borderTopWidth]; });
  expect(fond).toEqual(["rgba(0, 0, 0, 0)", "0px"]);
  for (const s of ["#topbar-tools .find", "#topbar-slot .modes"]) expect(await flou(page, s), s).toContain("brightness");
  // Le bord prend la couleur du thème quand on y écrit.
  const bord = () => champ.evaluate((e) => getComputedStyle(e).borderTopColor);
  expect(await bord()).toBe("rgba(0, 0, 0, 0)");
  await champ.locator("input").focus();
  await expect.poll(bord).not.toBe("rgba(0, 0, 0, 0)");
  const plus = page.locator(".has-more").first();
  await plus.scrollIntoViewIfNeeded();
  await plus.hover();
  const bouton = plus.locator("button.more");
  expect(await bouton.evaluate((e) => { const c = getComputedStyle(e); return c.backdropFilter + c.boxShadow; })).toMatch(/blur.*inset/);
  // Une information n'est pas un bouton, même si son nom de classe est celui du bouton « Reprendre » de l'accueil.
  const reprise = await page.evaluate(() => {
    const e = Object.assign(document.createElement("span"), { className: "resume" });
    document.querySelector("main")!.append(e);
    const c = getComputedStyle(e);
    const r = [c.backgroundColor, c.backgroundImage, c.boxShadow, c.backdropFilter];
    e.remove();
    return r;
  });
  expect(reprise).toEqual(["rgba(0, 0, 0, 0)", "none", "none", "none"]);
});

test("menu : la roue dentée du compte reste à distance de l'arrondi", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "menu de l'ordinateur");
  await ouvrir(page, info, "accueil");
  const [compte, roue] = [(await page.locator("aside .profile").boundingBox())!, (await page.locator("aside .gear svg").boundingBox())!];
  expect(compte.x + compte.width - roue.x - roue.width).toBeGreaterThanOrEqual(15);
});

test("ordinateur : le menu, la recherche et les boutons courbent la page comme la barre de musique", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "seul Chromium sait déformer un arrière-plan");
  await ouvrir(page, info, "fiche");
  await expect(page.locator("svg[data-glass]")).toHaveCount(0);
  await verre(page);
  await courbes(page);
  // Chaque vitre a un filtre à sa taille, et ce filtre existe. Le menu le pose sur le calque de son fond.
  const etat = () => page.evaluate(() =>
    [["aside.desk", "::before"], ["header .search", ""], [".actions .btn.round", ""], [".actions .btn.primary", ""], [".panels > .panel", ""]].map(([s, p]) => {
      const e = document.querySelector<HTMLElement>(s)!;
      const id = getComputedStyle(e, p || undefined).backdropFilter.match(/#(glass-[\w-]+)/)?.[1] ?? "";
      return [s, id.startsWith(`glass-${e.offsetWidth}-${e.offsetHeight}-`), !!document.getElementById(id)].join(" ");
    }));
  const attendu = ["aside.desk", "header .search", ".actions .btn.round", ".actions .btn.primary", ".panels > .panel"].map((s) => `${s} true true`);
  await expect.poll(etat).toEqual(attendu);
  // Une vitre qui change de taille est refaite.
  await page.setViewportSize({ width: 1180, height: 700 });
  await expect.poll(etat).toEqual(attendu);
  // Ce que contient une vitre n'hérite pas de son filtre.
  expect(await page.locator("header .search input").evaluate((e) => getComputedStyle(e).getPropertyValue("--glass-bend"))).toBe("");
  // Une page ouverte ensuite reçoit le sien.
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "section", key: "1", title: "Films", kind: "movie" }));
  await expect(page.locator("header .slot > .tabs")).toBeVisible();
  await expect.poll(() => page.locator("header .slot > .tabs").evaluate((e) => getComputedStyle(e).backdropFilter)).toContain("#glass-");
  // Retour au classique : plus rien ne reste.
  await verre(page, "classic");
  await expect(page.locator("svg[data-glass]")).toHaveCount(0);
  expect(await page.evaluate(() => document.querySelectorAll('[style*="--glass-bend"]').length)).toBe(0);
});

test("des cartes légères : la puce graphique les reçoit à chaque image", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "seul Chromium sait déformer un arrière-plan");
  await ouvrir(page, info, "ecoute");
  await page.setViewportSize({ width: 1900, height: 1100 });
  await verre(page);
  await courbes(page);
  await expect(page.locator('filter[id^="music-glass"]')).toHaveCount(1);
  const points = await page.evaluate(() => Promise.all([...document.querySelectorAll("filter feImage")].map(async (f) => {
    const i = new Image();
    i.src = f.getAttribute("href")!;
    await i.decode();
    return i.naturalWidth * i.naturalHeight;
  })));
  expect(points.length).toBeGreaterThan(3);
  expect(Math.max(...points)).toBeLessThan(60000);
});

test("tablette : seuls le menu et la barre du haut courbent la page ; au téléphone, seulement ses barres", async ({ page }, info) => {
  test.skip(!["pc", "telephone"].includes(appareil(info)), "seul Chromium sait déformer un arrière-plan");
  const telephone = appareil(info) === "telephone";
  await ouvrir(page, info, telephone ? "fiche" : "fiche&device=tablet");
  await verre(page);
  await expect(page.locator(".actions .btn.round").first()).toBeVisible();
  if (telephone) return void (await expect(page.locator("svg[data-glass]")).toHaveCount(0));
  await expect.poll(() => page.locator("header .search").evaluate((e) => getComputedStyle(e).backdropFilter)).toContain("#glass-");
  expect(await page.locator(".actions .btn.round").first().evaluate((e) => getComputedStyle(e).backdropFilter)).toContain("blur");
});

test("liseré du verre : net et lumineux tout au bord, plus vif face à la lumière ; pas au téléphone", async ({ page }, info) => {
  test.skip(!["pc", "telephone"].includes(appareil(info)), "seul Chromium sait déformer un arrière-plan");
  await ouvrir(page, info, "musique");
  await verre(page);
  const bleu = await page.evaluate(async () => {
    const [w, h] = [300, 100];
    const { displacement } = await import(/* @vite-ignore */ "/src/lib/liquidGlass.ts" as string);
    const lire = (g: object) => { const d = displacement(w, h, { rim: 42, radius: 22, ...g }); return (x: number, y: number) => d[(y * w + x) * 4 + 2]; };
    const [avec, sans] = [lire({ crisp: 14 }), lire({})];
    return { bord: avec(150, 0), dedans: avec(150, 7), milieu: avec(150, 20), hautGauche: avec(7, 7), hautDroite: avec(292, 7), basDroite: avec(292, 92), sans: sans(150, 0) };
  });
  expect(bleu.bord).toBeGreaterThan(150);
  expect(bleu.dedans).toBeLessThan(bleu.bord / 2);
  expect(bleu.dedans).toBeGreaterThan(0);
  expect(bleu.milieu).toBe(0);
  expect(bleu.sans).toBe(0);
  // La lumière entre en haut à gauche et ressort en bas à droite.
  expect(bleu.hautGauche).toBeGreaterThan(bleu.hautDroite * 1.6);
  expect(Math.abs(bleu.basDroite - bleu.hautGauche)).toBeLessThan(12);

  const barre = page.locator('filter[id^="music-glass"]');
  await expect(barre).toHaveCount(1);
  await expect(barre.locator("feComposite")).toHaveCount(appareil(info) === "pc" ? 2 : 0);
  // Chaque passe se paie à chaque image : deux déviations, pas une de plus.
  await expect(barre.locator("feDisplacementMap")).toHaveCount(2);
});

test("verre : à l'écran, des rayures restent nettes dans le liseré et floues au milieu", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "seul Chromium sait déformer un arrière-plan");
  await ouvrir(page, info, "fiche");
  await verre(page);
  await courbes(page);
  const barre = (await page.locator("header .search").boundingBox())!;
  // Rayures verticales, fines : le flou du milieu les efface, pas le liseré.
  await page.evaluate(() => {
    const d = document.createElement("div");
    d.style.cssText = "position:fixed;inset:0;z-index:1;pointer-events:none;background:repeating-linear-gradient(90deg,#000 0 4px,#fff 4px 8px)";
    document.querySelector("main .content")!.prepend(d);
  });
  const png = (await page.screenshot()).toString("base64");
  const contraste = await page.evaluate(async ([p, x, y, h]) => {
    const i = new Image();
    i.src = `data:image/png;base64,${p}`;
    await i.decode();
    const c = Object.assign(document.createElement("canvas"), { width: i.width, height: i.height });
    const g = c.getContext("2d")!;
    g.drawImage(i, 0, 0);
    const k = i.width / innerWidth;
    const ligne = (dy: number) => { const v = [...g.getImageData(Math.round((+x + 385) * k), Math.round((+y + dy) * k), Math.round(40 * k), 1).data].filter((_, n) => n % 4 === 1); return Math.max(...v) - Math.min(...v); };
    return { bord: ligne(3), milieu: ligne(+h / 2) };
  }, [png, barre.x, barre.y, barre.height] as const);
  expect(contraste.bord).toBeGreaterThan(contraste.milieu * 2);
});
