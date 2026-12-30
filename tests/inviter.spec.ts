// Réglages › Services : l'encart de l'administrateur, pour régler Maku chez ses utilisateurs.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { appareil, deplier, groupe, ouvrir } from "./outils";

const encart = (page: Page) => page.getByRole("region", { name: "Invitation de tes utilisateurs" });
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
  test.skip(appareil(info) === "tv", "vérifié plus bas : le téléviseur ne l'a pas");
  await services(page, info, "&admin");
  await expect(encart(page).getByRole("heading", { level: 3 })).toHaveText([/Les adresses de ton serveur/, /Ton invitation à partager/]);
  await expect(encart(page).getByRole("img", { name: "QR code" })).toBeVisible();
  const [haut, rapide] = [(await encart(page).boundingBox())!, (await page.getByText("Configuration rapide").boundingBox())!];
  expect(haut.y + haut.height).toBeLessThan(rapide.y);
  await services(page, info);
  await expect(encart(page)).toHaveCount(0);
});

test("invitation : sans adresse, l'encart dit quoi remplir ; une seule suffit pour le QR code", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas d'invitation à préparer au téléviseur");
  await services(page, info, "&admin&sansservices");
  await expect(encart(page)).toContainText("Remplis une adresse");
  await expect(encart(page).getByRole("button")).toHaveCount(0);
  await seerr(page).evaluate((e: HTMLInputElement) => {
    e.value = "https://demandes.exemple.test/";
    e.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(encart(page).getByRole("img", { name: "QR code" })).toBeVisible();
});

test("invitation : copiée, son bandeau la dit prête et garde ses adresses, jusqu'à ce que celles du serveur changent", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "au téléviseur, le QR code se photographie : rien à copier");
  const copies = await pressePapiers(page);
  await services(page, info, "&admin");
  const titre = groupe(page, "Invitation de tes utilisateurs").titre;
  await expect(titre).not.toContainText("Prête");
  await seerr(page).fill("https://demandes.exemple.test/");
  await bouton(page, "Copier le code").click();
  await expect(page.getByText("Code d'invitation copié")).toBeVisible();
  expect(await lire(page, (await copies())[0])).toEqual({ seerr: "https://demandes.exemple.test", tracearr: "https://tracearr.exemple.fr" });
  // Rien ne bouge sous le doigt : l'image peut encore être copiée.
  await expect(bouton(page, "Copier l'image")).toBeVisible();

  await expect(titre).toContainText("Prête");
  await services(page, info, "&admin");
  await expect(titre).toContainText("Prête");
  await expect(seerr(page)).toHaveValue("https://demandes.exemple.test/");
  // Le même appareil, avec d'autres adresses.
  await services(page, info, "&admin&sansservices");
  await expect(encart(page)).toContainText("Remplis une adresse");
  await expect(titre).not.toContainText("Prête");
});

test("téléviseur : pas d'invitation à préparer, même pour l'administrateur", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await services(page, info, "&admin");
  await expect(page.getByText("Configuration rapide")).toBeVisible();
  await expect(encart(page)).toHaveCount(0);
});
