// Configuration rapide : la tablette colle le code ou choisit une image, comme le téléphone, et garde le QR code de la
// télé pour qui préfère passer par son téléphone.
import { expect, test } from "@playwright/test";
import { appareil, deplier, ouvrir } from "./outils";

test("tablette : code à coller, image à choisir, et QR code à scanner", async ({ page }, info) => {
  test.skip(!["pc", "safari"].includes(appareil(info)), "taille de la tablette");
  await page.setViewportSize({ width: 1180, height: 820 });
  await ouvrir(page, info, "reglages&device=tablet");
  await page.getByRole("tab", { name: "Services" }).click();
  await deplier(page, "Configuration rapide");
  const carte = page.locator(".fold.open .card");

  // Sans déplier le QR code : l'image de l'invitation est lue, et ses adresses montrées avant tout accord.
  await expect(carte.getByPlaceholder("MAKU-INVITE:…")).toBeVisible();
  const image = await page.evaluate(async () => {
    const { encodeInvite } = await import(/* @vite-ignore */ "/src/lib/invite.ts" as string);
    const { default: qrcode } = await import(/* @vite-ignore */ "/node_modules/.vite/deps/qrcode-generator.js" as string);
    const qr = qrcode(0, "M");
    qr.addData(encodeInvite({ seerr: "https://demandes.exemple.test" }));
    qr.make();
    const n = qr.getModuleCount();
    const c = document.createElement("canvas");
    c.width = c.height = (n + 8) * 6;
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = "#000";
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) g.fillRect((x + 4) * 6, (y + 4) * 6, 6, 6);
    return c.toDataURL("image/png").split(",")[1];
  });
  await carte.locator("input[type=file]").setInputFiles({ name: "invitation.png", mimeType: "image/png", buffer: Buffer.from(image, "base64") });
  const accord = page.getByRole("alertdialog");
  await expect(accord).toContainText("https://demandes.exemple.test");
  await accord.getByRole("button").first().click();

  // Le code collé mène au même accord.
  await carte.getByPlaceholder("MAKU-INVITE:…").fill(
    await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/invite.ts" as string)).encodeInvite({ tracearr: "https://stats.exemple.test" }) as string),
  );
  await carte.getByRole("button", { name: "Appliquer" }).click();
  await expect(accord).toContainText("https://stats.exemple.test");
  await accord.getByRole("button").first().click();

  // Et le téléphone reste possible, avec son mode d'emploi à côté du QR code.
  await carte.getByRole("button", { name: "Afficher le QR code" }).click();
  await expect(carte.locator(".qr-open")).toContainText("Scanne ce code avec ton téléphone");
  await expect(carte.getByPlaceholder("MAKU-INVITE:…")).toBeVisible();
});

test("téléviseur : le QR code seul, sans code à coller ni image à choisir", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "reglages");
  await page.getByRole("tab", { name: "Services" }).focus();
  await deplier(page, "Configuration rapide");
  const carte = page.locator(".settings .card", { hasText: "Configuration rapide" });
  await expect(carte.getByRole("button", { name: "Afficher le QR code" })).toBeVisible();
  await expect(carte.getByPlaceholder("MAKU-INVITE:…")).toHaveCount(0);
  await expect(carte.locator("input[type=file]")).toHaveCount(0);
});
