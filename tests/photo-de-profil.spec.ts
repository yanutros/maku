import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

/** Une image deux fois plus large que haute : rouge à gauche, bleue à droite. */
async function image(page: Page) {
  const data = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 1200;
    c.height = 600;
    const x = c.getContext("2d")!;
    x.fillStyle = "#f00";
    x.fillRect(0, 0, 600, 600);
    x.fillStyle = "#00f";
    x.fillRect(600, 0, 600, 600);
    return c.toDataURL("image/png").split(",")[1];
  });
  return { name: "moi.png", mimeType: "image/png", buffer: Buffer.from(data, "base64") };
}

/** Couleurs à gauche et à droite de la dernière image envoyée, avec sa taille. */
const envoyee = (page: Page) =>
  page.evaluate(async () => {
    const img = new Image();
    img.src = `data:image/jpeg;base64,${(window as unknown as { __photos: string[] }).__photos.at(-1)}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const x = c.getContext("2d")!;
    x.drawImage(img, 0, 0);
    const teinte = (px: number) => (x.getImageData(px, 320, 1, 1).data[0] > 128 ? "rouge" : "bleu");
    return [img.width, img.height, teinte(40), teinte(600)];
  });

test("photo de profil : choisie, cadrée, envoyée, puis retirée", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas au téléviseur");
  await ouvrir(page, info, "reglages&photo");
  const bouton = page.getByRole("button", { name: "Changer la photo de profil" });
  await bouton.click();
  const fenetre = page.getByRole("dialog");
  await expect(fenetre).toContainText("toutes tes applications Plex");
  await expect(fenetre.getByRole("button", { name: "Retirer" })).toHaveCount(0);

  // Le milieu au départ ; l'image glissée vers la droite, le cadre va à gauche et s'arrête au bord.
  await fenetre.locator("input[type=file]").setInputFiles(await image(page));
  const rond = fenetre.locator(".crop");
  const b = (await rond.boundingBox())!;
  await page.mouse.move(b.x + 30, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 30 + b.width * 0.9, b.y + b.height / 2, { steps: 6 });
  await page.mouse.up();
  await fenetre.getByRole("button", { name: "Enregistrer" }).click();
  await expect(fenetre).toHaveCount(0);
  expect(await envoyee(page)).toEqual([640, 640, "rouge", "rouge"]);
  await expect(page.locator(".photo img.avatar")).toBeVisible();
  // Le menu la montre aussitôt.
  if (appareil(info) === "pc") await expect(page.locator("aside .profile img.avatar")).toBeVisible();

  await bouton.click();
  await fenetre.getByRole("button", { name: "Retirer" }).click();
  await expect(fenetre).toHaveCount(0);
  await expect(page.locator(".photo img.avatar")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __photos: unknown[] }).__photos.at(-1))).toBeNull();
});

test("photo de profil : sans rien toucher, le milieu de l'image ; agrandie au clavier et au curseur", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas au téléviseur");
  await ouvrir(page, info, "reglages&photo&jellyfin");
  await page.getByRole("button", { name: "Changer la photo de profil" }).click();
  const fenetre = page.getByRole("dialog");
  await expect(fenetre).toContainText("Elle change sur Maison seulement.");
  await fenetre.locator("input[type=file]").setInputFiles(await image(page));
  await fenetre.getByRole("button", { name: "Enregistrer" }).click();
  await expect(fenetre).toHaveCount(0);
  expect(await envoyee(page)).toEqual([640, 640, "rouge", "bleu"]);

  await page.getByRole("button", { name: "Changer la photo de profil" }).click();
  await fenetre.locator("input[type=file]").setInputFiles(await image(page));
  await fenetre.getByRole("slider").fill("4");
  await fenetre.locator(".crop").focus();
  for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowLeft");
  await fenetre.getByRole("button", { name: "Enregistrer" }).click();
  await expect(fenetre).toHaveCount(0);
  expect(await envoyee(page)).toEqual([640, 640, "bleu", "bleu"]);
});

test("photo de profil : un refus se lit dans la fenêtre, un mauvais fichier aussi", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas au téléviseur");
  await ouvrir(page, info, "reglages&photo=refus");
  await page.getByRole("button", { name: "Changer la photo de profil" }).click();
  const fenetre = page.getByRole("dialog");
  await fenetre.locator("input[type=file]").setInputFiles({ name: "x.png", mimeType: "image/png", buffer: Buffer.from("pas une image") });
  await expect(fenetre).toContainText("Cette image ne s'ouvre pas.");
  await fenetre.locator("input[type=file]").setInputFiles(await image(page));
  await fenetre.getByRole("button", { name: "Enregistrer" }).click();
  await expect(fenetre).toContainText("Plex a refusé cette image.");
  await page.keyboard.press("Escape");
  await expect(fenetre).toHaveCount(0);
});

test("photo de profil : rien à changer sans le droit, ni au téléviseur", async ({ page }, info) => {
  await ouvrir(page, info, appareil(info) === "tv" ? "reglages&photo" : "reglages&photo=non");
  await expect(page.locator(".hero .big")).toHaveText("Camille");
  await expect(page.getByRole("button", { name: "Changer la photo de profil" })).toHaveCount(0);
});
