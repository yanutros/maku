// Rien de cliquable n'est recouvert par la marge invisible d'une rangée. Une rangée qui défile déborde de 38 px sous
// ses cartes (la place de leur ombre) et de 16 px au-dessus ; son fondu la fait passer devant ce qui l'entoure. Le
// bouton « Personnaliser l'accueil », les flèches de la rangée suivante et les onglets de la musique ne se cliquaient
// plus que par un coin.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

/** Les boutons, liens et champs visibles dont un point au moins est sous une rangée (`.bleed-fade`) qui n'est pas la leur. */
const recouverts = (page: Page) =>
  page.evaluate(async () => {
    const visible = (e: HTMLElement) => {
      for (let n: HTMLElement | null = e; n; n = n.parentElement) {
        const s = getComputedStyle(n);
        if (s.display === "none" || s.visibility === "hidden" || +s.opacity === 0 || s.pointerEvents === "none") return false;
      }
      return !(e as HTMLButtonElement).disabled;
    };
    const trouves: string[] = [];
    let vus = 0;
    for (const e of document.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, [role=button]")) {
      if (!visible(e)) continue;
      e.scrollIntoView({ block: "center", inline: "center" });
      await new Promise((suite) => requestAnimationFrame(suite));
      const q = e.getBoundingClientRect();
      if (q.width < 4 || q.height < 4) continue;
      vus++;
      let dessous = 0;
      for (const fx of [0.15, 0.5, 0.85]) {
        for (const fy of [0.15, 0.5, 0.85]) {
          const [x, y] = [q.left + q.width * fx, q.top + q.height * fy];
          if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
          const devant = document.elementFromPoint(x, y);
          if (devant?.matches(".bleed-fade") && !devant.contains(e)) dessous++;
        }
      }
      if (dessous) trouves.push(`${(e.textContent || e.getAttribute("aria-label") || e.className).trim().slice(0, 40)} (${dessous} points sur 9)`);
    }
    return { vus, trouves: [...new Set(trouves)] };
  });

// Les vues de la démo qui ont des rangées, ou ce qui en tient lieu ; « vide » : l'accueil sans musique en cours.
for (const vue of ["accueil", "vide", "fiche", "serie", "musique", "decouvrir", "seerr", "stats", "films", "series"]) {
  test(`rien de cliquable sous la marge d'une rangée (${vue})`, async ({ page }, info) => {
    await ouvrir(page, info, vue);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1500);
    const { vus, trouves } = await recouverts(page);
    // La page est bien là : sans rien à examiner, ce test ne prouverait rien.
    expect(vus).toBeGreaterThan(5);
    expect(trouves).toEqual([]);
  });
}

test("accueil : « Personnaliser l'accueil » se clique partout, pas seulement par un coin", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas de bouton sur le téléviseur : l'accueil y a sa propre page");
  await ouvrir(page, info, "vide");
  const bouton = page.locator(".customize .btn");
  await bouton.scrollIntoViewIfNeeded();
  const cadre = (await bouton.boundingBox())!;
  // En haut à gauche : la partie que la rangée du dessus recouvrait (à l'intérieur de l'arrondi du bouton).
  await page.mouse.click(cadre.x + 16, cadre.y + 5);
  await expect(page.locator(".settings, [data-view=settings]").first().or(page.getByText("Rangées de l'accueil").first())).toBeVisible();
});
