// Titres sans logo officiel : la police de l'application, lisible, sur tous les appareils et pour tous les contenus.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

/** Les titres en texte affichés à la place d'un logo : police, style, et ce qui dépasse de leur partie visible. */
const titres = (page: Page) =>
  page.locator(".title-text").evaluateAll((liste) =>
    liste
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        const style = getComputedStyle(el);
        const texte = document.createRange();
        texte.selectNodeContents(el);
        return {
          titre: el.textContent,
          police: style.fontFamily,
          italique: style.fontStyle,
          casse: style.textTransform,
          // Une ombre de texte serait rognée à la limite de lignes (rectangle sombre autour du titre).
          ombre: style.textShadow,
          // Ce que les lettres (jambages compris) prennent sous la partie visible ; rien à mesurer pour un texte plus long
          // que ses lignes permises (il finit par « … »).
          coupe: el.scrollHeight - el.clientHeight > parseFloat(style.lineHeight) / 2 ? 0 : Math.round(texte.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom),
        };
      }),
  );

async function verifier(page: Page, ou: string) {
  await expect(page.locator(".title-text").first(), ou).toBeAttached();
  await page.evaluate(() => document.fonts.ready);
  // Celle de tous les titres de l'application.
  const police = await page.evaluate(() => {
    const h1 = document.body.appendChild(document.createElement("h1"));
    const p = getComputedStyle(h1).fontFamily;
    h1.remove();
    return p;
  });
  const liste = await titres(page);
  expect(liste.length, `${ou} : au moins un titre sans logo`).toBeGreaterThan(0);
  for (const x of liste) {
    expect(x, `${ou} : ${x.titre}`).toMatchObject({ police, italique: "normal", casse: "none", ombre: "none" });
    expect(x.coupe, `${ou} : ${x.titre}, jambages coupés`).toBeLessThanOrEqual(0);
  }
}

for (const vue of ["accueil", "fiche", "series"])
  test(`sans logo, le titre garde la police de l'application : ${vue}`, async ({ page }, info) => {
    await ouvrir(page, info, vue);
    await verifier(page, vue);
  });

test("sans logo, le titre garde la police de l'application : livres, BD, mangas", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de Kavita au téléviseur");
  await ouvrir(page, info, "accueil&kavita");
  for (const id of [11, 21, 301]) {
    await page.evaluate(async (id) => (await import("/src/lib/nav.svelte.ts")).go({ name: "book", id }), id);
    await verifier(page, `série Kavita ${id}`);
  }
  // « À la une » d'une bibliothèque, sauf au téléphone.
  if (appareil(info) === "telephone") return;
  await page.evaluate(async () => (await import("/src/lib/nav.svelte.ts")).go({ name: "section", key: "kavita:1", title: "Mangas", kind: "book" }));
  await expect(page.getByRole("region", { name: "À la une" })).toBeVisible();
  await verifier(page, "À la une");
});

test("un titre long tient en entier sur la fiche d'un film", async ({ page }, info) => {
  await ouvrir(page, info, "fiche");
  // Texte élargi, comme avec les polices plus larges de Linux (là, elles le sont déjà).
  if (process.platform !== "linux") await page.addStyleTag({ content: ".title-text { letter-spacing: 0.1em !important; }" });
  const titre = page.locator("h1 .title-text");
  await expect(titre).toBeVisible();
  const coupe = await titre.evaluate((el) => {
    el.textContent = "Le Grand Voyage des gardiens de la forêt : la Compagnie";
    return el.scrollHeight - el.clientHeight;
  });
  expect(coupe).toBeLessThanOrEqual(1);
});
