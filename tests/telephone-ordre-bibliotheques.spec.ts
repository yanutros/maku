// Téléphone, onglet Bibliothèques : une bibliothèque maintenue puis glissée change de place, sur une ou deux colonnes.
// De vrais touchers : le navigateur choisit lui-même entre l'appui, le défilement et le geste.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

test.beforeEach(({}, info) => test.skip(appareil(info) !== "telephone", "onglet du téléphone"));

const MEDIAS = ["Films", "Séries TV", "Musique", "Mangas", "Romans", "BD"];
const noms = (page: Page) => page.locator(".movable .library .name").allTextContents();
const entree = (page: Page, nom: string) => page.locator(".movable button.library").filter({ has: page.getByText(nom, { exact: true }) });
const vue = (page: Page) => page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).nav.view.name as string);

async function bibliotheques(page: Page, info: TestInfo, options: { colonnes?: 1 | 2; masquees?: string[] } = {}) {
  await ouvrir(page, info, "vide&kavita&calendrier&admin");
  await page.evaluate(async ({ colonnes, masquees }) => {
    const charger = (f: string) => import(/* @vite-ignore */ f);
    (await charger("/src/lib/libraryColumns.svelte.ts")).setLibraryColumns(colonnes);
    (await charger("/src/lib/sidebar.svelte.ts")).sidebar.hidden = masquees;
    (await charger("/src/lib/nav.svelte.ts")).go({ name: "libraries" });
  }, { colonnes: options.colonnes ?? 2, masquees: options.masquees ?? [] });
  await expect(entree(page, "BD")).toBeVisible();
}

/** Un doigt sur une bibliothèque : posé, déplacé jusqu'à une autre, relevé. */
async function doigt(page: Page, nom: string) {
  const cdp = await page.context().newCDPSession(page);
  const centre = async (n: string) => {
    const b = (await entree(page, n).boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  let ici = await centre(nom);
  const envoyer = (type: "touchStart" | "touchMove" | "touchEnd") =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [ici] });
  const aller = async (cible: { x: number; y: number }) => {
    const depart = ici;
    for (let i = 1; i <= 8; i++) {
      ici = { x: depart.x + ((cible.x - depart.x) * i) / 8, y: depart.y + ((cible.y - depart.y) * i) / 8 };
      await envoyer("touchMove");
    }
  };
  await envoyer("touchStart");
  return { centre, aller, lever: () => envoyer("touchEnd") };
}

const soulevee = (page: Page) => page.locator(".movable .reorder-lifted");

for (const colonnes of [2, 1] as const) {
  test(`${colonnes} colonne(s) : maintenue puis glissée, les autres s'écartent, l'ordre est gardé`, async ({ page }, info) => {
    await bibliotheques(page, info, { colonnes });
    expect(await noms(page)).toEqual(MEDIAS);
    const avant = await Promise.all(MEDIAS.map(async (n) => (await entree(page, n).boundingBox())!));
    const d = await doigt(page, "Films");
    await expect(soulevee(page)).toHaveText("Films");
    await d.aller(await d.centre("Mangas"));
    // Avant de lâcher : les trois suivantes ont avancé d'un rang, les autres n'ont pas bougé.
    for (const [n, place] of [["Séries TV", 0], ["Musique", 1], ["Mangas", 2], ["Romans", 4]] as const) {
      await expect.poll(async () => {
        const b = (await entree(page, n).boundingBox())!;
        return [Math.round(b.x - avant[place].x), Math.round(b.y - avant[place].y)];
      }, n).toEqual([0, 0]);
    }
    await d.lever();
    const apres = ["Séries TV", "Musique", "Mangas", "Films", "Romans", "BD"];
    await expect.poll(() => noms(page)).toEqual(apres);
    await expect(soulevee(page)).toHaveCount(0);
    // Le geste n'ouvre pas la bibliothèque ; l'ordre est enregistré, et les Réglages montrent le même.
    await page.waitForTimeout(400);
    expect(await vue(page)).toBe("libraries");
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("plexr.sidebar")!).order[3])).toBe("1");
    await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "settings", page: "interface" }));
    await expect(page.locator(".libs .lib-name")).toHaveText(apres);
  });
}

test("en remontant aussi ; et une place à côté, sur la même ligne", async ({ page }, info) => {
  await bibliotheques(page, info);
  let d = await doigt(page, "BD");
  await expect(soulevee(page)).toHaveText("BD");
  await d.aller(await d.centre("Séries TV"));
  await d.lever();
  await expect.poll(() => noms(page)).toEqual(["Films", "BD", "Séries TV", "Musique", "Mangas", "Romans"]);
  d = await doigt(page, "Films");
  await expect(soulevee(page)).toHaveText("Films");
  await d.aller(await d.centre("BD"));
  await d.lever();
  await expect.poll(() => noms(page)).toEqual(["BD", "Films", "Séries TV", "Musique", "Mangas", "Romans"]);
});

test("un appui court ouvre la bibliothèque ; maintenue et relâchée sur place, elle ne s'ouvre pas", async ({ page }, info) => {
  await bibliotheques(page, info);
  // Le clic que certains navigateurs envoient après un appui long est annulé à la source, au lever du doigt ; pas
  // celui d'un appui court.
  await page.evaluate(() => {
    const w = window as unknown as { __annules: boolean[] };
    w.__annules = [];
    document.addEventListener("touchend", (e) => w.__annules.push(e.defaultPrevented));
  });
  const annules = () => page.evaluate(() => (window as unknown as { __annules: boolean[] }).__annules);
  let d = await doigt(page, "Films");
  await expect(soulevee(page)).toHaveText("Films");
  await d.lever();
  await expect.poll(annules).toEqual([true]);
  await page.waitForTimeout(500);
  expect(await vue(page)).toBe("libraries");
  expect(await noms(page)).toEqual(MEDIAS);
  d = await doigt(page, "Films");
  await d.lever();
  await expect.poll(() => vue(page)).toBe("section");
  expect(await annules()).toEqual([true, false]);
});

test("un glissement rapide fait défiler la page, sans rien déplacer", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 560 });
  await bibliotheques(page, info, { colonnes: 1 });
  const defile = () => page.locator(".content").evaluate((e) => e.scrollTop);
  expect(await defile()).toBe(0);
  const d = await doigt(page, "Musique");
  const c = await d.centre("Musique");
  await d.aller({ x: c.x, y: c.y - 160 });
  await page.waitForTimeout(500);
  await expect(soulevee(page)).toHaveCount(0);
  await d.lever();
  expect(await defile()).toBeGreaterThan(60);
  expect(await noms(page)).toEqual(MEDIAS);
  expect(await vue(page)).toBe("libraries");
});

test("liste plus haute que l'écran : elle défile quand le doigt approche de la barre d'onglets", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 560 });
  await bibliotheques(page, info, { colonnes: 1 });
  const d = await doigt(page, "Films");
  await expect(soulevee(page)).toHaveText("Films");
  const barre = (await page.locator("nav.tabs").boundingBox())!;
  await d.aller({ x: 195, y: barre.y - 6 });
  await expect.poll(() => page.locator(".content").evaluate((e) => e.scrollTop)).toBeGreaterThan(80);
  await expect.poll(async () => (await entree(page, "BD").boundingBox())!.y).toBeLessThan(barre.y - 60);
  await d.lever();
  await expect.poll(async () => (await noms(page)).indexOf("Films")).toBeGreaterThan(3);
});

test("une bibliothèque masquée garde sa place ; les outils et l'administration ne se déplacent pas", async ({ page }, info) => {
  await bibliotheques(page, info, { masquees: ["kavita:1"] });
  expect(await noms(page)).toEqual(MEDIAS.filter((n) => n !== "Mangas"));
  const d = await doigt(page, "BD");
  await expect(soulevee(page)).toHaveText("BD");
  await d.aller(await d.centre("Films"));
  await d.lever();
  await expect.poll(() => noms(page)).toEqual(["BD", "Films", "Séries TV", "Musique", "Romans"]);
  await page.evaluate(async () => ((await import(/* @vite-ignore */ "/src/lib/sidebar.svelte.ts" as string)).sidebar.hidden = []));
  await expect.poll(() => noms(page)).toEqual(["BD", "Films", "Séries TV", "Mangas", "Musique", "Romans"]);
  await expect(page.locator("button.library:not([data-index])").filter({ hasText: /Calendrier|Dashboard/ })).toHaveCount(2);
});
