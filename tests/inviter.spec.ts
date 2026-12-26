// Réglages › Services : l'encart de l'administrateur, pour régler Maku chez ses utilisateurs.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, deplier, groupe, ouvrir } from "./outils";

const encart = (page: Page) => page.getByRole("region", { name: /Configure Maku pour tes utilisateurs|Invitation de tes utilisateurs/ });
const seerr = (page: Page) => encart(page).getByLabel("Adresse de Seerr");
const bouton = (page: Page, name: string) => encart(page).getByRole("button", { name, exact: true });

async function services(page: Page, info: TestInfo, options = "") {
  await ouvrir(page, info, "reglages" + options);
  await page.locator(".settings :is(nav.menu button, [role=tab])").filter({ hasText: "Services" }).click();
  await expect(groupe(page, "Tracearr").titre).toBeVisible();
  if (/admin/.test(options)) await deplier(page, "Invitation de tes utilisateurs");
}

/** Le presse-papiers, remplacé : les navigateurs de test ne l'accordent pas tous. */
async function pressePapiers(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __copie: string[] };
    w.__copie = [];
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async (s: string) => void w.__copie.push(s), write: async () => void w.__copie.push("image") } });
  });
  return () => page.evaluate(() => (window as unknown as { __copie: string[] }).__copie);
}
const lire = (page: Page, code: string) =>
  page.evaluate(async (c) => (await import(/* @vite-ignore */ "/src/lib/invite.ts" as string)).decodeInvite(c), code);

test("invitation : en tête de Services pour l'administrateur, absente pour les autres", async ({ page }, info) => {
  await services(page, info, "&admin");
  if (appareil(info) !== "telephone") await expect(encart(page)).toContainText("Administrateur");
  await expect(encart(page).getByRole("heading", { level: 3 })).toHaveText([/Les adresses de ton serveur/, /Ton invitation à partager/]);
  await expect(encart(page).getByRole("img", { name: "QR code" })).toBeVisible();
  // Safari mesure mal les blocs d'une page en colonnes : l'ordre y est celui de la page.
  if (appareil(info) !== "safari") {
    const [haut, rapide] = [(await encart(page).boundingBox())!, (await page.getByText("Configuration rapide").boundingBox())!];
    expect(haut.y + haut.height).toBeLessThan(rapide.y);
    // Ordinateur : toute la largeur de la page, au-dessus des deux colonnes.
    const bandeau = appareil(info) === "pc" ? (await page.locator(".settings .panel > .banner").boundingBox())! : haut;
    expect(Math.abs(haut.width - bandeau.width)).toBeLessThan(2);
  }
  await services(page, info);
  await expect(encart(page)).toHaveCount(0);
});

test("invitation : sans adresse, l'encart dit quoi remplir ; une seule suffit pour le QR code", async ({ page }, info) => {
  await services(page, info, "&admin&sansservices");
  await expect(encart(page)).toContainText("Remplis une adresse");
  await expect(encart(page).getByRole("button")).toHaveCount(0);
  await seerr(page).evaluate((e: HTMLInputElement) => {
    e.value = "https://demandes.exemple.test/";
    e.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(encart(page).getByRole("img", { name: "QR code" })).toBeVisible();
  // Au téléphone, c'est son panneau qui se replie.
  if (appareil(info) !== "telephone") await expect(bouton(page, "Réduire")).toBeVisible();
});

test("invitation : copiée, elle est réduite à la visite suivante, avec ses adresses ; Modifier la rouvre", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "au téléviseur, le QR code se photographie : rien à copier");
  const copies = await pressePapiers(page);
  await services(page, info, "&admin");
  await seerr(page).fill("https://demandes.exemple.test/");
  await bouton(page, "Copier le code").click();
  await expect(page.getByText("Code d'invitation copié")).toBeVisible();
  expect(await lire(page, (await copies())[0])).toEqual({ seerr: "https://demandes.exemple.test", tracearr: "https://tracearr.exemple.fr" });
  // Rien ne bouge sous le doigt : l'image peut encore être copiée.
  await expect(bouton(page, "Copier l'image")).toBeVisible();

  if (appareil(info) === "telephone") {
    // Son panneau, replié, dit qu'elle est prête ; ouvert, il a gardé les adresses.
    await expect(groupe(page, "Invitation de tes utilisateurs").titre).toContainText("Prête");
    await services(page, info, "&admin");
    await expect(groupe(page, "Invitation de tes utilisateurs").titre).toContainText("Prête");
    await expect(seerr(page)).toHaveValue("https://demandes.exemple.test/");
    return;
  }
  await services(page, info, "&admin");
  await expect(encart(page)).toContainText("Prête");
  await expect(seerr(page)).toHaveCount(0);
  expect((await encart(page).boundingBox())!.height).toBeLessThan(120);
  await bouton(page, "Copier le code").click();
  await expect.poll(async () => (await copies()).length).toBe(1);
  expect(await lire(page, (await copies())[0])).toEqual({ seerr: "https://demandes.exemple.test", tracearr: "https://tracearr.exemple.fr" });
  await expect(encart(page)).toContainText("Prête");
  await bouton(page, "Modifier").click();
  await expect(seerr(page)).toHaveValue("https://demandes.exemple.test/");
});

test("invitation : déjà partagée, elle se rouvre si les adresses du serveur ont changé", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même code partout");
  await services(page, info, "&admin");
  await bouton(page, "Réduire").click();
  await expect(encart(page)).toContainText("Prête");
  await services(page, info, "&admin");
  await expect(encart(page)).toContainText("Prête");
  // Le même appareil, avec d'autres adresses.
  await services(page, info, "&admin&sansservices");
  await expect(encart(page)).toContainText("Remplis une adresse");
});

test("invitation au téléviseur : la télécommande réduit l'encart, puis le rouvre, sans perdre sa place", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await services(page, info, "&admin");
  await expect(bouton(page, "Copier le code")).toHaveCount(0);
  await bouton(page, "Réduire").focus();
  await page.keyboard.press("Enter");
  await expect(bouton(page, "Modifier")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(bouton(page, "Réduire")).toBeFocused();
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
  await expect(page.locator(":focus")).toBeInViewport();
});
