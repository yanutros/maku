// Menu de gauche (ordinateur, tablette, téléviseur) : la page ouverte se reconnaît à sa lueur et à son icône.
import { expect, test } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

test("menu de gauche : la page ouverte garde sa lueur, sans barre au bord", async ({ page }, info) => {
  test.skip(appareil(info) === "telephone", "le téléphone a sa barre en bas");
  await ouvrir(page, info, "films");
  const active = page.locator("aside .item.active");
  const style = () =>
    active.evaluate((el) => {
      const c = getComputedStyle(el);
      return { barre: getComputedStyle(el, "::before").content, ombre: c.boxShadow, lueur: c.backgroundImage.includes("gradient") };
    });
  expect(await style()).toEqual({ barre: "none", ombre: "none", lueur: true });
});
