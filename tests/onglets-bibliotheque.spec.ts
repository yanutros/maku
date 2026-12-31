// Bibliothèques de films, de séries et de musique : la page ne répète pas le nom de la bibliothèque (le menu le
// montre), et ses onglets montent sur la ligne de la recherche. De même pour les livres et les téléchargements.
import { expect, test } from "@playwright/test";
import { appareil, navigation, ouvrir } from "./outils";

for (const [vue, nom, onglet] of [
  ["films", "Films", "Bibliothèque"],
  ["series", "Séries TV", "Bibliothèque"],
  ["musique", "Musique", "Bibliothèque"],
] as const) {
  test(`${vue} : pas de titre de bibliothèque dans la page, les onglets sur la ligne de la recherche`, async ({ page }, info) => {
    const a = appareil(info);
    await ouvrir(page, info, vue);
    await navigation(page);
    // Téléphone : les onglets de la musique sont dans la barre du bas (voir onglets-musique-telephone.spec.ts).
    // (« .shelves » : la seconde barre de la musique, voir bibliotheque-musique.spec.ts.)
    const onglets = page.locator(a === "telephone" && vue === "musique" ? "nav.tabs" : ".tabs[role=tablist]:not(.shelves)");
    await expect(onglets).toHaveCount(1);
    await expect(onglets).toBeVisible();
    // Le nom de la bibliothèque n'est plus un titre de la page.
    await expect(page.locator("main .content h1", { hasText: nom })).toHaveCount(0);

    if (a === "tv") {
      // Téléviseur : pas de barre de recherche ; les onglets ouvrent la page, à la place du titre.
      await expect(page.locator(".tv-head > :first-child")).toHaveClass(/tabs/);
      return;
    }
    await page.getByRole("tab", { name: onglet }).click();
    // L'onglet ouvert ne porte que son nom : pas de nombre de titres à côté.
    await expect(onglets.locator("[role=tab][aria-selected=true]")).toHaveText(onglet);

    if (a === "telephone") {
      // Téléphone : le nom est dans l'en-tête, à la place de celui de Maku et dans son écriture (majuscules
      // condensées, couleur du thème), et les onglets tiennent dans l'écran.
      await expect(page.locator(".phone-header .brand")).toHaveText(nom);
      const ecriture = (sel: string) =>
        page.locator(sel).evaluate((e) => {
          const c = getComputedStyle(e);
          return [c.fontFamily, c.color, c.textTransform, c.fontSize, c.letterSpacing].join(" | ");
        });
      const ici = await ecriture(".phone-header .brand .wordmark");
      expect(ici).toContain("Bebas Neue");
      expect(ici).toContain("uppercase");
      // Les accents des majuscules et le halo ne sont pas rognés : la coupe des noms trop longs se fait plus loin.
      const marge = await page.locator(".phone-header .brand .wordmark").evaluate((e) => parseFloat(getComputedStyle(e).paddingTop));
      expect(marge).toBeGreaterThanOrEqual(12);
      // Un nom trop long se termine par « … » sans pousser la loupe hors de l'écran.
      if (vue === "films") {
        await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "section", key: "1", title: "Une bibliothèque au nom vraiment très long", kind: "movie" }));
        await expect(page.locator(".phone-header .brand")).toHaveText(/très long/);
        const l = (await page.locator(".phone-header .icon-btn").last().boundingBox())!;
        expect(l.x + l.width).toBeLessThanOrEqual(page.viewportSize()!.width);
        // La marge du nom déborde alors sur la loupe : celle-ci reste sous le doigt, bord gauche compris.
        expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest(".icon-btn"), { x: l.x + 3, y: l.y + l.height / 2 })).toBe(true);
        expect(await page.locator(".phone-header .brand .wordmark").evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
        await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "section", key: "1", title: "Films", kind: "movie" }));
        await expect(page.locator(".phone-header .brand")).toHaveText("Films");
        await page.getByRole("tab", { name: onglet }).click();
      }
      // Sur l'accueil, la même écriture dit « MAKU ».
      const accueil = await page.context().newPage();
      await ouvrir(accueil, info, "accueil");
      await expect(accueil.locator(".phone-header .brand")).toHaveText("MAKU");
      expect(await accueil.locator(".phone-header .brand .wordmark").evaluate((e) => { const c = getComputedStyle(e); return [c.fontFamily, c.color, c.textTransform, c.fontSize, c.letterSpacing].join(" | "); })).toBe(ici);
      await accueil.close();
      const o = (await onglets.boundingBox())!;
      const largeur = page.viewportSize()!.width;
      expect(o.x).toBeGreaterThanOrEqual(0);
      expect(o.x + o.width).toBeLessThanOrEqual(largeur);
      // Ils tiennent dans la bande ; avec une police plus large (celle du système, qui change d'un appareil à
      // l'autre), la bande défile au doigt, sans que la page défile de côté, et chaque onglet reste atteignable.
      if (await onglets.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)) {
        const dernier = (await onglets.locator("[role=tab]").last().boundingBox())!;
        expect(dernier.x + dernier.width).toBeLessThanOrEqual(o.x + o.width + 0.5);
      } else {
        expect(await onglets.evaluate((e) => getComputedStyle(e).overflowX)).toBe("auto");
        await onglets.locator("[role=tab]").last().click();
        await expect(onglets.locator("[role=tab]").last()).toBeInViewport({ ratio: 1 });
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      return;
    }

    // Ordinateur : dans la barre du haut, à droite de la recherche, même hauteur et même ligne qu'elle.
    await expect(page.locator("main > header .tabs:not(.shelves)")).toHaveCount(1);
    const recherche = page.locator("main > header .search");
    const mesures = async () => ({ r: (await recherche.boundingBox())!, o: (await onglets.boundingBox())!, p: (await page.locator("main .content .page").boundingBox())! });
    let { r, o, p } = await mesures();
    expect(Math.abs(o.height - r.height)).toBeLessThan(1);
    expect(Math.abs(o.y - r.y)).toBeLessThan(1);
    expect(o.x).toBeGreaterThanOrEqual(r.x + r.width + 8);
    // Leur bord droit est celui du contenu de la page (40 px de marge).
    expect(Math.abs(o.x + o.width - (p.x + p.width - 40))).toBeLessThan(1);
    // La page défile dessous : ils ne bougent pas.
    await page.locator("main .content").evaluate((e) => e.scrollTo({ top: 400, behavior: "instant" }));
    expect(Math.abs((await onglets.boundingBox())!.y - o.y)).toBeLessThan(1);
    await page.locator("main .content").evaluate((e) => e.scrollTo({ top: 0, behavior: "instant" }));

    // Fenêtre étroite : la recherche garde au moins 200 px ; les onglets restent à sa droite s'ils y tiennent, sinon
    // ils passent dessous (selon la police du système, plus ou moins large). Rien ne se chevauche, et la page
    // commence sous la barre.
    await page.setViewportSize({ width: 960, height: 700 });
    await expect.poll(async () => (await page.locator("main > header").boundingBox())!.height).toBeGreaterThan(68);
    ({ r, o } = await mesures());
    if (o.y < r.y + r.height) expect(o.x).toBeGreaterThanOrEqual(r.x + r.width + 12 - 0.5);
    else expect(o.y).toBeGreaterThanOrEqual(r.y + r.height);
    expect(o.x + o.width).toBeLessThanOrEqual(960 - 40 + 1);
    expect(r.width).toBeGreaterThanOrEqual(200);
    const barre = (await page.locator("main > header").boundingBox())!;
    const premier = (await page.locator("main .content .page > *").first().boundingBox())!;
    expect(premier.y).toBeGreaterThanOrEqual(barre.y + barre.height - 14 + 8);

    // Ailleurs (l'accueil), la barre du haut n'a plus d'onglets et la page reprend sa place.
    await page.locator("aside").getByText("Accueil", { exact: true }).click();
    await expect(page.locator("main > header .tabs")).toHaveCount(0);
    await expect(page.locator("main .content")).not.toHaveClass(/tabbed/);
  });
}

test("livres : pas de nom de bibliothèque, la recherche à la place de celle des autres pages", async ({ page }, info) => {
  const a = appareil(info);
  test.skip(a === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavita");
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "section", key: "kavita:1", title: "Mangas", kind: "book" }));
  const livres = page.locator(".page.books");
  await expect(livres.locator(".modes")).toBeVisible();
  await expect(livres.locator(".search")).toHaveCount(a === "telephone" ? 0 : 1);
  await expect(livres.locator("h1")).toHaveCount(0);
  if (a === "telephone") {
    await expect(page.locator(".phone-header .brand")).toHaveText("Mangas");
    // La loupe de l'en-tête cherche dans ces livres (voir plus bas) ; pas de loupe sur la fiche d'une série.
    const loupe = page.locator(".phone-header").getByRole("button", { name: "Rechercher" });
    await expect(loupe).toHaveCount(1);
    await expect(page.locator(".phone-header").getByRole("button", { name: "Retour" })).toBeVisible();
    await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "book", id: 12 }));
    await expect(page.locator(".phone-header")).toBeVisible();
    await expect(loupe).toHaveCount(0);
    await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "section", key: "1", title: "Films", kind: "movie" }));
    await expect(loupe).toHaveCount(1);
    return;
  }
  const boite = async (s: string) => (await page.locator(s).first().boundingBox())!;
  const [retour, recherche, tri] = [await boite(".books .back"), await boite(".books .search"), await boite(".books .modes")];
  // Fond, flou et bord d'un élément : le retour et la recherche des livres ont l'allure de ceux de la barre du haut.
  const allure = (sel: string) =>
    page.locator(sel).first().evaluate((e) => {
      const c = getComputedStyle(e);
      return [c.backgroundColor, c.backdropFilter, c.borderTopColor, c.borderTopWidth, c.borderTopLeftRadius].join(" ");
    });
  const [allureRetour, allureRecherche] = [await allure(".books .back"), await allure(".books .search")];
  // Le retour et la recherche là où les montre la barre du haut des autres pages ; le tri à droite, comme les onglets.
  await page.locator("aside").getByText("Films", { exact: true }).click();
  await expect(page.locator("main > header .tabs")).toHaveCount(1);
  const [retourFilms, rechercheFilms, onglets] = [await boite("main > header button"), await boite("main > header .search"), await boite("main > header .tabs")];
  expect(allureRetour).toBe(await allure("main > header button"));
  expect(allureRecherche).toBe(await allure("main > header .search"));
  expect(Math.abs(retour.x - retourFilms.x)).toBeLessThan(1);
  expect(Math.abs(retour.y - retourFilms.y)).toBeLessThan(1);
  expect(Math.abs(recherche.x - rechercheFilms.x)).toBeLessThan(2);
  expect(Math.abs(recherche.y - rechercheFilms.y)).toBeLessThan(1);
  expect(Math.abs(recherche.height - rechercheFilms.height)).toBeLessThan(1);
  expect(Math.abs(tri.y - onglets.y)).toBeLessThan(1);
  expect(Math.abs(tri.height - onglets.height)).toBeLessThan(1);
  expect(tri.x).toBeGreaterThan(recherche.x + recherche.width);
});

test("téléchargements : la page ne répète pas son nom", async ({ page }, info) => {
  const a = appareil(info);
  test.skip(a === "tv", "pas de téléchargements au téléviseur");
  await ouvrir(page, info, a === "telephone" ? "telechargements" : "telechargements&ordinateur");
  const telechargements = page.locator(".page.downloads");
  await expect(telechargements).toBeVisible();
  await expect(telechargements.locator("h1")).toHaveCount(0);
  await expect(telechargements.getByText("Téléchargements", { exact: true })).toHaveCount(0);
  // Téléphone : le nom est dans l'en-tête, à la place de celui de Maku.
  if (a === "telephone") await expect(page.locator(".phone-header .brand")).toHaveText("Téléchargements");
  else await expect(page.locator("aside button.item.active, aside button.item[aria-current]").filter({ hasText: "Téléchargements" })).toHaveCount(1);
});

test("ordinateur : les filtres d'une bibliothèque et les boutons des playlists sont dans la barre du haut", async ({ page }, info) => {
  // Deux bibliothèques et deux largeurs de fenêtre : plus de 30 s dans Safari quand la machine est chargée.
  test.slow();
  test.skip(appareil(info) !== "pc" && appareil(info) !== "safari", "barre du haut : ordinateur");
  const boite = async (s: string) => (await page.locator(s).first().boundingBox())!;
  for (const [vue, onglet, outils, bouton] of [
    ["films&admin", "Bibliothèque", ".bar", ".pick"],
    ["musique", "Playlists", ".mix-bar", ".btn"],
  ] as const) {
    await page.setViewportSize({ width: 1700, height: 800 });
    await ouvrir(page, info, vue);
    await page.getByRole("tab", { name: onglet }).click();
    const dansLaBarre = `main > header #topbar-tools ${outils}`;
    await expect(page.locator(dansLaBarre)).toHaveCount(1);
    await expect(page.locator(`main .content ${outils}`)).toHaveCount(0);
    // Sur la ligne de la recherche, entre elle et les onglets ; chaque bouton a sa hauteur. (La barre se met en
    // place une fois ses éléments mesurés : on attend qu'elle soit posée.)
    await expect.poll(async () => Math.abs((await boite(dansLaBarre)).y - (await boite("main > header .search")).y)).toBeLessThan(1);
    await expect.poll(async () => Math.round((await boite(dansLaBarre)).x - (await boite("main > header .search")).x - (await boite("main > header .search")).width)).toBe(12);
    let [recherche, o, onglets] = [await boite("main > header .search"), await boite(dansLaBarre), await boite("main > header .tabs")];
    expect(Math.abs(o.y - recherche.y)).toBeLessThan(1);
    expect(Math.round(o.x - (recherche.x + recherche.width))).toBe(12);
    expect(o.x + o.width).toBeLessThanOrEqual(onglets.x - 12);
    for (const b of await page.locator(`${dansLaBarre} ${bouton}`).all()) expect(Math.abs((await b.boundingBox())!.height - recherche.height)).toBeLessThan(1);
    // Le bouton plein (« Écouter tout ») ne paraît pas plus haut que ses voisins : sa couleur s'arrête à son bord.
    for (const b of await page.locator(`${dansLaBarre} .btn.primary`).all()) expect(await b.evaluate((e) => getComputedStyle(e).backgroundClip)).toBe("padding-box");
    // La page commence juste sous la barre : la place des outils est rendue.
    await expect.poll(async () => Math.round((await page.locator("main .content .page > *").first().boundingBox())!.y)).toBe(76);

    // Fenêtre plus étroite : les outils passent sous la recherche, les onglets restent sur sa ligne, la page suit.
    await page.setViewportSize({ width: 1180, height: 800 });
    await expect.poll(async () => (await boite(dansLaBarre)).y).toBeGreaterThan(recherche.y + recherche.height);
    [recherche, o, onglets] = [await boite("main > header .search"), await boite(dansLaBarre), await boite("main > header .tabs")];
    expect(Math.abs(onglets.y - recherche.y)).toBeLessThan(1);
    expect(Math.abs(o.x - (await boite("main > header button")).x)).toBeLessThan(1);
    await expect.poll(async () => (await page.locator("main .content .page > *").first().boundingBox())!.y).toBeGreaterThanOrEqual(o.y + o.height + 8);
  }
});

test("ordinateur : un filtre posé dans la barre du haut s'ouvre devant la page et s'applique", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "safari", "barre du haut : ordinateur");
  await ouvrir(page, info, "films");
  await page.getByRole("tab", { name: "Bibliothèque" }).click();
  await page.locator("main > header").getByRole("button", { name: "Tout" }).click();
  await page.getByRole("menuitemradio", { name: "Non vu" }).click();
  await expect(page.locator("main > header").getByRole("button", { name: "Non vu" })).toBeVisible();
  await expect(page.locator(".grid")).toHaveAttribute("data-total", "20");
  // Onglet sans filtres : la barre du haut les rend.
  await page.getByRole("tab", { name: "Recommandé" }).click();
  await expect(page.locator("main > header #topbar-tools > *")).toHaveCount(0);
});

test("livres au téléphone : une seule barre dans la page, la loupe de l'en-tête cherche dans cette bibliothèque", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "en-tête du téléphone");
  await ouvrir(page, info, "accueil&kavita");
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "section", key: "kavita:1", title: "Mangas", kind: "book" }));
  const entete = page.locator(".phone-header");
  await expect(page.locator(".page.books .modes")).toBeVisible();
  await expect(page.locator("main input[type=search]")).toHaveCount(0);
  await entete.getByRole("button", { name: "Rechercher" }).click();
  // Le champ prend la place du nom, prêt à écrire.
  const champ = entete.getByRole("searchbox", { name: "Rechercher dans Mangas" });
  await expect(champ).toBeFocused();
  await expect(champ).toHaveAttribute("placeholder", "Titre, auteur, genre…");
  await champ.fill("Tanaka");
  const resultats = page.locator(".content .grid [data-series]");
  await expect(resultats).toHaveCount(3);
  await expect(page.getByRole("heading", { name: "Résultats 3" })).toBeVisible();
  // Le menu d'une série : marquée lue, sa carte le montre aussitôt.
  const gardien = page.locator('.content [data-series="12"]');
  await gardien.dispatchEvent("contextmenu", { clientX: 100, clientY: 300 });
  await page.getByRole("menuitem", { name: "Marquer comme lu" }).click();
  await expect(gardien.locator(".done")).toBeVisible();
  // Une série, puis Retour : la recherche et ses résultats sont toujours là. Retour encore : la bibliothèque.
  await resultats.first().getByRole("button").first().click();
  await expect(entete.getByRole("button", { name: "Rechercher" })).toHaveCount(0);
  await entete.getByRole("button", { name: "Retour" }).click();
  await expect(champ).toHaveValue("Tanaka");
  await expect(resultats).toHaveCount(3);
  await entete.getByRole("button", { name: "Retour" }).click();
  await expect(entete.locator(".brand")).toHaveText("Mangas");
  await expect(page.locator(".page.books .modes")).toBeVisible();
  // Ailleurs, la loupe cherche toujours partout.
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "section", key: "1", title: "Films", kind: "movie" }));
  await entete.getByRole("button", { name: "Rechercher" }).click();
  await expect(entete.getByRole("searchbox")).toHaveAttribute("placeholder", "Rechercher un film, une série, un artiste…");
  await entete.getByRole("searchbox").fill("nuit");
  await expect(page.getByText("Dans ta bibliothèque", { exact: true })).toBeVisible();
});
