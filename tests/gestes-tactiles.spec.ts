// Écrans tactiles : après un glissé vif que Maku suit lui-même, le navigateur avalait l'appui suivant (ownGesture.ts).
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

test.beforeEach(({}, info) => test.skip(appareil(info) !== "telephone", "gestes au doigt"));

/** Un glissé vif de `dx` px au doigt depuis le milieu de `cible`, puis, une fois tout posé, un appui sur `puis`. */
async function glisserPuisToucher(page: Page, cible: string, [dx, dy]: [number, number], puis: () => Promise<{ x: number; y: number }>) {
  const cdp = await page.context().newCDPSession(page);
  const envoyer = (type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  const b = (await page.locator(cible).boundingBox())!;
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  await envoyer("touchStart", x, y);
  for (let i = 1; i <= 5; i++) {
    await page.waitForTimeout(12);
    await envoyer("touchMove", x + (dx * i) / 5, y + (dy * i) / 5);
  }
  await envoyer("touchEnd");
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    const w = window as unknown as { __clics: number };
    w.__clics = 0;
    window.addEventListener("click", (e) => e.isTrusted && w.__clics++, true);
  });
  const p = await puis();
  await page.touchscreen.tap(p.x, p.y);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __clics: number }).__clics)).toBe(1);
}

test("vidéo : la barre de progression glissée, le premier appui suivant compte", async ({ page }, info) => {
  await ouvrir(page, info, "lecteur");
  await glisserPuisToucher(page, ".overlay [role=slider]", [80, 0], async () => ({ x: 60, y: page.viewportSize()!.height / 2 }));
});

for (const [quoi, cible, geste] of [["la carte déplacée", ".float-player .meta", [-60, 120]], ["la progression glissée", ".float-player .seek", [50, 0]]] as const) {
  test(`lecteur flottant : ${quoi}, le premier appui suivant compte`, async ({ page }, info) => {
    await ouvrir(page, info, "musique");
    await page.evaluate(async () => Object.assign((await import("/src/lib/floatPlayer.svelte.ts" as string)).floatPlayer, { on: true, x: 1, y: 0.2 }));
    await expect(page.locator(".float-player .seek")).toBeVisible();
    await glisserPuisToucher(page, cible, [...geste], async () => {
      const b = (await page.locator(".float-player .ctl.play").boundingBox())!;
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    });
  });
}
