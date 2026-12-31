// Téléphone : sur une fiche, l'image ou la couleur de la page continue derrière l'en-tête, transparent, au lieu d'être
// coupée net sous le logo ; le contenu qui défile s'y éteint peu à peu.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

type Fiche = "film" | "serie" | "saison" | "collection" | "album" | "artiste" | "playlist" | "livre" | "seerr";

const aller = (page: Page, quoi: Fiche) =>
  page.evaluate(async (quoi) => {
    const { go } = await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string);
    const { api } = await import(/* @vite-ignore */ "/src/lib/api.ts" as string);
    if (quoi === "livre") return go({ name: "book", id: 11 });
    if (quoi === "seerr") {
      const [m] = await api.seerrSearch("a");
      return go({ name: "seerr", mediaType: m.mediaType, tmdbId: m.tmdbId });
    }
    const premier = async (section: string, kind: string) =>
      (await api.sectionHubs(section)).flatMap((h: { items: { kind: string; ratingKey: string }[] }) => h.items).find((i: { kind: string }) => i.kind === kind);
    const serie = () => premier("2", "show");
    const item = {
      film: () => premier("1", "movie"),
      serie,
      saison: async () => (await api.children((await serie()).ratingKey))[0],
      collection: async () => (await api.collections("1"))[0],
      album: () => premier("3", "album"),
      artiste: () => premier("3", "artist"),
      playlist: async () => (await api.playlists("3"))[0],
    }[quoi];
    go({ name: "item", ratingKey: (await item()).ratingKey });
  }, quoi);

for (const quoi of ["film", "serie", "saison", "collection", "album", "artiste", "playlist", "livre", "seerr"] as const) {
  test(`en-tête du téléphone : le fond passe derrière (${quoi})`, async ({ page }, info) => {
    test.skip(appareil(info) !== "telephone", "en-tête du téléphone");
    await ouvrir(page, info, "accueil&kavita");
    await aller(page, quoi);
    const entete = page.locator(".phone-header");
    const bande = page.locator(".under-header");
    await expect(bande).toHaveCount(1);
    expect(await entete.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
    // Chaque calque du fond part du haut de l'écran, et la bande en porte une copie exacte, à la même place.
    const calques = (dans: string) =>
      page.locator(dans).evaluateAll((els) =>
        els.map((e) => {
          const b = e.getBoundingClientRect();
          const s = getComputedStyle(e);
          return [s.position, b.x, b.y, b.width, b.height, s.backgroundImage, s.opacity, e.querySelector("img")?.src ?? ""].join("|");
        }),
      );
    const fonds = ":is(.backdrop, .banner)";
    const originaux = await calques(`.content > ${fonds}`);
    expect(originaux.length).toBe(quoi === "artiste" ? 2 : 1);
    for (const c of originaux) expect(c).toMatch(/^fixed\|0\|0\|/);
    expect(await calques(`.under-header > ${fonds}`)).toEqual(originaux);
    // En haut de la page, rien n'est voilé ; dès qu'elle défile, son haut s'éteint juste sous l'en-tête.
    await expect(bande).toHaveCSS("opacity", "0");
    await page.locator(".content").evaluate((e) => (e.scrollTop = 120));
    await expect(bande).toHaveCSS("opacity", "1");
    // L'image d'un artiste reste en place et s'efface à mesure.
    if (quoi === "artiste") await expect.poll(() => page.locator(".content > .banner").evaluate((e) => Number(getComputedStyle(e).opacity))).toBeLessThan(0.4);
    const [tete, voile] = [(await entete.boundingBox())!, (await bande.boundingBox())!];
    expect(Math.abs(voile.y - tete.y - tete.height)).toBeLessThanOrEqual(1);
    await expect.poll(async () => JSON.stringify(await calques(`.under-header > ${fonds}`)) === JSON.stringify(await calques(`.content > ${fonds}`))).toBe(true);
    await page.locator(".content").evaluate((e) => (e.scrollTop = 0));
    await expect(bande).toHaveCSS("opacity", "0");
  });
}

test("en-tête du téléphone : plein sur les pages au fond uni", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "en-tête du téléphone");
  await ouvrir(page, info, "decouvrir");
  await expect(page.locator(".phone-header .brand")).toHaveText("Découvrir");
  expect(await page.locator(".phone-header").evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  await expect(page.locator(".under-header")).toHaveCount(0);
});
