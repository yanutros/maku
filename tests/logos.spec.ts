// Logos des titres : celui choisi dans « Modifier › Logo » passe avant celui du service en ligne.
import { expect, test } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

const choisi = (couleur: string) => new RegExp(encodeURIComponent(`fill='${couleur}'`).replace(/[()']/g, "."));

// La fenêtre « Modifier » n'existe que sur ordinateur.
test.beforeEach(({}, info) => test.skip(appareil(info) !== "pc" && appareil(info) !== "safari"));

for (const [nom, rang, couleur] of [
  ["un autre logo", 1, "#f4c542"],
  // Le même qu'avant : l'adresse ne change pas, mais il est désormais choisi.
  ["celui du serveur", 0, "#fff"],
] as const)
  test(`Modifier › Logo : ${nom} remplace celui du service en ligne`, async ({ page }, info) => {
    await ouvrir(page, info, "fiche&admin&logos");
    const logo = page.locator("h1 .title-logo").first();
    await expect(logo).toHaveAttribute("src", /EN%20LIGNE/);

    await page.getByTitle("Modifier les informations").first().click();
    const fenetre = page.getByRole("dialog");
    await fenetre.getByRole("button", { name: "Logo", exact: true }).click();
    const choix = fenetre.locator(".images.logos .choice");
    await expect(choix).toHaveCount(3);
    await expect(choix.nth(0)).toHaveClass(/selected/);
    // Entiers, et non recadrés.
    expect(await choix.nth(0).locator("img").evaluate((el) => getComputedStyle(el).objectFit)).toBe("contain");

    await choix.nth(rang).click();
    await expect(choix.nth(rang)).toHaveClass(/selected/);
    await expect(page.getByText("Logo mis à jour")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(fenetre).toHaveCount(0);
    await expect(logo).toHaveAttribute("src", choisi(couleur));
  });

test("saison : le logo de sa série, qui ne se choisit pas là", async ({ page }, info) => {
  await ouvrir(page, info, "episode&admin&logos");
  // Celui du serveur, même sans logo en ligne (Jellyfin, Emby, ou choisi par l'administrateur).
  await expect(page.locator(".show-logo .title-logo")).toHaveAttribute("src", /SERIE/);
  await page.getByTitle("Modifier les informations").first().click();
  const fenetre = page.getByRole("dialog");
  await expect(fenetre.locator(".tabs button").first()).toBeVisible();
  await expect(fenetre.getByRole("button", { name: "Logo", exact: true })).toHaveCount(0);
});
