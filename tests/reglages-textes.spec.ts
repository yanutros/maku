// Réglages : des descriptions de deux lignes au plus, dans les cinq langues, quel que soit le serveur et l'appareil (au
// téléphone, sur un petit écran de 360 px), et une seule par réglage.
import { expect, test, type Page } from "@playwright/test";
import { appareil, deplier, ouvrir } from "./outils";

const onglets = (page: Page) => page.locator(".settings :is(nav.menu button, [role=tab])");
const DESCRIPTIONS = ".settings :is(p.muted, span.muted.small, p.relay-note)";

/** Pont Android simulé : le son vers l'ampli et le journal de diagnostic n'existent que là. */
const android = (page: Page) =>
  page.addInitScript(() => {
    const rien = () => "";
    (window as unknown as { MakuBridge: unknown }).MakuBridge = {
      claim: () => true, videoOpen: rien, isTv: () => false, insets: () => "0,0", audioPassthrough: () => '{"formats":[],"channels":2}',
      diagLog: rien, diagText: rien, setIconTheme: rien, mediaStop: rien, mediaUpdate: rien, setVideoMode: rien, leave: rien,
    };
  });

/** Les descriptions de la page, avec leur nombre de lignes à l'écran. */
const lignes = (page: Page) =>
  page.locator(DESCRIPTIONS).evaluateAll((els) =>
    els.map((el) => ({ texte: el.textContent!.trim().replace(/\s+/g, " "), lignes: Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)) })),
  );

for (const langue of ["fr", "en", "es", "de", "nl"])
  for (const serveur of ["admin&kavitarelay&relay (Android)", "jellyfin&kavita&admin", "emby&kavita", "jellyfin&plugin", "unifie&admin"])
    test(`deux lignes au plus par description (${langue}, ${serveur})`, async ({ page }, info) => {
      const telephone = appareil(info) === "telephone";
      test.skip(appareil(info) === "safari", "même page que l'ordinateur");
      if (telephone) await page.setViewportSize({ width: 360, height: 800 });
      const surAndroid = serveur.endsWith(" (Android)");
      if (surAndroid) await android(page);
      await ouvrir(page, info, `reglages&${serveur.replace(" (Android)", "")}`);
      // Après la remise à zéro d'`ouvrir` : la langue du test.
      await page.addInitScript((l) => localStorage.setItem("plexr.language", l), langue);
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("lang", langue);
      await expect(onglets(page)).toHaveCount(4);
      let vues = 0;
      for (let i = 0; i < 4; i++) {
        await onglets(page).nth(i).click();
        await page.waitForTimeout(250);
        const lues = await lignes(page);
        expect(lues.filter((l) => l.lignes > 2)).toEqual([]);
        // Lecteur d'un téléphone Android : son vers l'ampli, épisode suivant, paroles et journal.
        if (i === 1 && surAndroid && telephone) {
          expect(lues).toHaveLength(4);
          await expect(page.locator(".settings .seg")).toHaveCount(2); // l'ampli et l'épisode suivant
        }
        vues += lues.length;
        // Téléviseur : chaque groupe a sa page.
        for (const id of await page.locator("[data-fold]").evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.fold))) {
          await page.locator(`[data-fold="${id}"]`).click();
          const dedans = await lignes(page);
          expect(dedans.filter((l) => l.lignes > 2)).toEqual([]);
          vues += dedans.length;
          await page.locator(".sub-back").click();
        }
      }
      expect(vues).toBeGreaterThan(8);
    });

test("tablette : deux lignes au plus par description", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "tablette, simulée une fois");
  await page.setViewportSize({ width: 768, height: 1024 });
  await ouvrir(page, info, "reglages&admin&kavita&device=tablet");
  await expect(onglets(page)).toHaveCount(4);
  for (let i = 0; i < 4; i++) {
    await onglets(page).nth(i).click();
    await page.waitForTimeout(250);
    expect((await lignes(page)).filter((l) => l.lignes > 2)).toEqual([]);
  }
});

test("la couleur, la barre de lecture, les notes et les langues par défaut se passent d'explication", async ({ page }, info) => {
  await ouvrir(page, info, "reglages-interface");
  const ligne = (titre: string) => page.locator(".settings .line").filter({ has: page.locator("strong", { hasText: new RegExp(`^${titre.replaceAll(" ", "\\s")}$`) }) });
  const seuls = async (titres: string[]) => {
    for (const titre of titres) {
      await expect(ligne(titre)).toHaveCount(1);
      await expect(ligne(titre).locator(".muted")).toHaveCount(0);
    }
  };
  await deplier(page, "Apparence");
  await seuls(["Couleur"]);
  await deplier(page, "Notes des films et séries");
  await seuls(["Rotten Tomatoes : presse", "Rotten Tomatoes : spectateurs", "Allociné : presse", "Allociné : spectateurs"]);
  if (appareil(info) !== "tv") await seuls(["Barre de lecture"]);
  if (appareil(info) === "pc") {
    await seuls(["Menu toujours replié", "Réinitialiser le menu"]);
    await expect(ligne("Réinitialiser le menu").getByRole("button", { name: "Réinitialiser le menu" })).toHaveText("Réinitialiser");
  }
  await onglets(page).nth(1).click();
  await seuls(["Langue du son par défaut", "Sous-titres par défaut"]);
  if (appareil(info) === "pc") {
    // Deux cartes basses côte à côte, sous les deux hautes.
    const place = async (titre: string) => (await ligne(titre).boundingBox())!;
    const [mpv, suivant, son, sousTitres] = [await place("Chemin de mpv"), await place("Épisode suivant automatique"), await place("Langue du son par défaut"), await place("Sous-titres par défaut")];
    expect(suivant.y).toBe(mpv.y);
    expect(sousTitres.y).toBe(son.y);
    expect(son.y).toBeGreaterThan(mpv.y);
    expect(son.height).toBeLessThan(mpv.height);
  }
});
