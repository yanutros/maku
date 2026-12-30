import { expect, test } from "@playwright/test";
import { appareil, deplier, ouvrir } from "./outils";

// Un seul thème de formes : boutons, listes déroulantes, champs d'une ligne et badges sont ronds (pilule ou cercle),
// jamais un rectangle aux coins à peine arrondis.
const ROND = ".btn, select, input:not([type=checkbox], [type=radio], [type=range], [type=file], .switch), .badge:not(img), .seg button, .chip, .rb-group button, .rb-chip, aside .item, .tag, .corner, .settings .lib";

for (const vue of ["vide&admin", "fiche", "serie", "films", "seerr", "decouvrir", "reglages", "reglages-interface", "demandes-admin&admin", "lecteur-fige", "telechargements"]) {
  test(`Thème rond : ${vue}`, async ({ page }, info) => {
    await ouvrir(page, info, vue);
    await expect(page.locator(ROND).first()).toBeAttached();
    const carres = await page.locator(ROND).evaluateAll((els) =>
      els.flatMap((champ) => {
        // Un champ sans cadre ni fond ne se voit pas : c'est la pilule qui l'entoure qui doit être ronde (lui a des coins
        // droits, sinon l'arrondi rogne le curseur).
        const c = getComputedStyle(champ);
        const invisible = champ.tagName === "INPUT" && parseFloat(c.borderTopWidth) === 0 && c.backgroundColor === "rgba(0, 0, 0, 0)";
        const el = invisible ? champ.parentElement! : champ;
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) return [];
        const s = getComputedStyle(el);
        // Un rayon en pourcentage (50 %) fait un cercle ; en pixels, il doit couvrir la moitié du petit côté.
        const rayons = [s.borderTopLeftRadius, s.borderTopRightRadius, s.borderBottomRightRadius, s.borderBottomLeftRadius];
        const rond = rayons.every((v) => (v.endsWith("%") ? parseFloat(v) >= 50 : parseFloat(v) >= Math.min(r.width, r.height) / 2 - 0.5));
        return rond ? [] : [`${el.tagName.toLowerCase()}.${el.className} « ${(el.textContent ?? "").trim().slice(0, 30)} » ${rayons[0]} pour ${Math.round(r.width)}×${Math.round(r.height)}`];
      }),
    );
    expect(carres).toEqual([]);
  });
}

test("Thème rond : la flèche d'une liste déroulante tient à l'intérieur de l'arrondi", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "la télé a ses propres listes, sans flèche du système");
  await ouvrir(page, info, "reglages-interface");
  await deplier(page, "Apparence");
  const liste = page.locator("select").first();
  await expect(liste).toBeVisible();
  const s = await liste.evaluate((el) => {
    const c = getComputedStyle(el);
    return { fleche: c.appearance, image: c.backgroundImage, droite: parseFloat(c.paddingRight), position: c.backgroundPositionX, repete: c.backgroundRepeat };
  });
  // La flèche du système, collée au bord droit, déborde sur la courbe : la nôtre est posée à 14 px du bord, et le
  // texte s'arrête avant elle.
  expect(["none", "base-select"]).toContain(s.fleche);
  expect(s.image).toContain("svg");
  expect(s.repete).toBe("no-repeat");
  expect(s.position).toBe("calc(100% - 14px)");
  expect(s.droite).toBeGreaterThanOrEqual(34);
});

test("Thème rond : la liste ouverte d'un déroulant est un cadre arrondi, aux lignes en pilule", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "la télé a ses propres listes");
  await ouvrir(page, info, "reglages-interface");
  await deplier(page, "Apparence");
  test.skip(!(await page.evaluate(() => CSS.supports("appearance: base-select"))), "ce moteur garde la liste du système");
  // Celle des langues : assez de choix pour en prendre un plus loin. Son nom change avec la langue choisie.
  const liste = page.locator("select").filter({ has: page.locator('option[value="fr"]') });
  await liste.click();
  const choix = liste.locator("option");
  await expect(choix.first()).toBeVisible();
  // Le cadre : arrondi, sous la liste (la page a la place), jamais par-dessus elle.
  const cadre = await liste.evaluate((el) => {
    const c = getComputedStyle(el, "::picker(select)");
    return { rayon: parseFloat(c.borderTopLeftRadius), apparence: c.appearance };
  });
  expect(cadre.apparence).toBe("base-select");
  expect(cadre.rayon).toBeGreaterThanOrEqual(16);
  const bas = (await liste.boundingBox())!;
  const premier = (await choix.first().boundingBox())!;
  expect(premier.y).toBeGreaterThanOrEqual(bas.y + bas.height);
  // Les lignes : en pilule, celle du choix en cours teintée.
  for (const c of await choix.all()) {
    const b = (await c.boundingBox())!;
    expect(parseFloat(await c.evaluate((el) => getComputedStyle(el).borderTopLeftRadius))).toBeGreaterThanOrEqual(b.height / 2 - 0.5);
  }
  expect(await choix.first().evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  // Et la liste fonctionne toujours : un clic choisit.
  const voulu = (await choix.nth(2).getAttribute("value"))!;
  expect(await liste.inputValue()).not.toBe(voulu);
  await choix.nth(2).click();
  await expect(liste).toHaveValue(voulu);
});

// Android ouvrait sa propre fenêtre grise au milieu de l'écran, sur téléphone.
for (const [nom, vue, largeur] of [["téléphone", "fiche&device=phone", 360], ["tablette", "fiche&device=tablet", 1280]] as const) {
  test(`Thème rond : pistes d'une fiche sur ${nom}, la liste s'ouvre dans la page, entière, et Retour la referme`, async ({ page }, info) => {
    test.skip(appareil(info) !== (nom === "téléphone" ? "telephone" : "pc"), "un essai par appareil");
    await page.setViewportSize({ width: largeur, height: 800 });
    await ouvrir(page, info, vue);
    // Une police large : la liste touchait le bord de l'écran sur tablette.
    await page.addStyleTag({ content: "* { font-family: Verdana, 'DejaVu Sans', sans-serif !important; }" });
    const liste = page.locator(".panel.media select").first();
    // Un libellé long, comme en donnent les serveurs.
    await liste.evaluate((el: HTMLSelectElement) => (el.options[1].textContent = "Français (Canada) (Français (Canada) EAC3 5.1 avec Atmos)"));
    const avant = await liste.inputValue();
    await liste.scrollIntoViewIfNeeded();
    await liste.click();
    const choix = liste.locator("option");
    await expect(choix.first()).toBeVisible();
    for (const c of await choix.all()) {
      const b = (await c.boundingBox())!;
      expect(b.height).toBeGreaterThanOrEqual(44);
      expect(b.x).toBeGreaterThan(8);
      expect(b.x + b.width).toBeLessThan(largeur - 8);
      expect(await c.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    await page.goBack();
    await expect(page.locator("select:open")).toHaveCount(0);
    // Toujours sur la fiche, et rien n'a été choisi.
    await expect(liste).toBeVisible();
    await expect(liste).toHaveValue(avant);
    await liste.click();
    await choix.nth(1).click();
    await expect(liste).not.toHaveValue(avant);
  });
}

test("Thème rond : au téléphone, la liste d'un réglage à droite ne touche pas le bord", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "propre au téléphone");
  await page.setViewportSize({ width: 360, height: 800 });
  await ouvrir(page, info, "reglages");
  await page.locator(".settings .menu button", { hasText: "Lecteur" }).click();
  await deplier(page, "Sous-titres");
  const liste = page.getByRole("combobox", { name: "Sous-titres par défaut" });
  await liste.click();
  const premier = liste.locator("option").first();
  await expect(premier).toBeVisible();
  const [champ, b] = [(await liste.boundingBox())!, (await premier.boundingBox())!];
  expect(b.x + b.width).toBeLessThanOrEqual(champ.x + champ.width);
  expect(b.x).toBeGreaterThan(8);
});

test("Thème rond : fermée, une liste déroulante au libellé trop long reste sur une ligne", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "la télé a ses propres listes");
  await ouvrir(page, info, "reglages-interface");
  await deplier(page, "Apparence");
  const liste = page.locator("select").first();
  await expect(liste).toBeVisible();
  const haut = (await liste.boundingBox())!.height;
  // Un champ bien trop étroit pour son libellé : il garde sa hauteur, au lieu de passer sur deux lignes.
  await liste.evaluate((el: HTMLSelectElement) => {
    el.options[el.selectedIndex].textContent = "Un libellé bien trop long pour ce champ";
    el.style.width = "120px";
    el.style.minWidth = "0";
  });
  expect((await liste.boundingBox())!.height).toBe(haut);
  // Et le libellé s'arrête avant la flèche : rien n'est dessiné dans la marge de droite.
  const coupe = await liste.evaluate((el) => {
    const c = getComputedStyle(el);
    // Safari coupe de lui-même, par des points de suspension.
    if (c.appearance !== "base-select" || !CSS.supports("overflow-clip-margin: content-box")) return true;
    return c.overflowX === "clip" && c.overflowClipMargin === "content-box";
  });
  expect(coupe).toBe(true);
});

test("Tableau de bord : chaque liste montre son libellé en entier", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "largeur d'ordinateur : sur téléphone, les listes rétrécissent ensemble");
  await page.setViewportSize({ width: 1600, height: 1000 });
  await ouvrir(page, info, "vide&admin");
  await page.locator("button.item", { hasText: "Dashboard" }).click();
  const listes = page.locator(".block-head select");
  await expect(listes.first()).toBeVisible();
  // Largeur réelle contre largeur qu'il faut au libellé : « Tous les utilisateurs » était coupé par l'arrondi.
  const manque = await listes.evaluateAll((l) =>
    (l as HTMLSelectElement[]).map((s) => {
      const reel = s.getBoundingClientRect().width;
      s.style.flex = "none";
      s.style.width = "max-content";
      const voulu = s.getBoundingClientRect().width;
      s.style.flex = s.style.width = "";
      return Math.round(voulu - reel);
    }),
  );
  expect(manque.length).toBeGreaterThanOrEqual(6);
  expect(Math.max(...manque)).toBeLessThanOrEqual(0);
});
