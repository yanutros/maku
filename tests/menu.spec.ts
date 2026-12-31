// Barre de navigation simplifiée (TV) : une pilule qui ne se déplie pas, des icônes qui ne se touchent pas.
import { expect, test } from "@playwright/test";
import { appareil, ouvrir, touche } from "./outils";

test("TV : la pilule ne se déplie pas, ses icônes restent espacées", { tag: "@images" }, async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "vide", { simple: true });
  await expect(page.locator("aside.pill")).toBeVisible();
  await touche(page, "ArrowLeft", 4);
  const largeur = (await page.locator("aside.pill").boundingBox())!.width;
  expect(largeur, "la pilule s'est dépliée").toBeLessThan(80);
  await expect(page).toHaveScreenshot("pilule.png");
  // Entre deux icônes, bouton des Réglages du bas compris : au moins la place du cadre de sélection (contour de 3 px décalé de 2 px, de chaque côté).
  const ecarts = await page.evaluate(() => {
    const items = [...document.querySelectorAll<HTMLElement>("aside.pill nav .item, aside.pill .profile, aside.pill .item.settings")].map((e) => e.getBoundingClientRect());
    return items.slice(1).map((r, i) => r.top - items[i].bottom);
  });
  for (const e of ecarts) expect(e, "deux icônes de la pilule se touchent").toBeGreaterThanOrEqual(10);
});

for (const hauteur of [720, 420])
  test(`TV : l'anneau de la première et de la dernière icône de la pilule est entier (écran de ${hauteur} px)`, async ({ page }, info) => {
    test.skip(appareil(info) !== "tv", "téléviseur");
    // En 420 px, la pilule ne tient pas en hauteur et défile.
    await page.setViewportSize({ width: 1280, height: hauteur });
    await ouvrir(page, info, "reglages", { simple: true });
    const zone = page.locator("aside.pill .scroll");
    expect(await zone.evaluate((e) => e.scrollHeight > e.clientHeight + 1)).toBe(hauteur === 420);
    // Points de l'anneau (bord extérieur) hors de la zone de défilement, qui est arrondie et coupe ce qui dépasse.
    const rognes = () =>
      zone.evaluate((z) => {
        const a = document.activeElement as HTMLElement;
        if (!z.contains(a)) return -1;
        const s = getComputedStyle(a);
        const b = a.getBoundingClientRect();
        const r = b.width / 2 + parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth);
        const c = z.getBoundingClientRect();
        const coin = Math.min(parseFloat(getComputedStyle(z).borderTopLeftRadius), c.width / 2);
        let dehors = 0;
        for (let i = 0; i < 72; i++) {
          const x = b.left + b.width / 2 + r * Math.cos((i * Math.PI) / 36);
          const y = b.top + b.height / 2 + r * Math.sin((i * Math.PI) / 36);
          const dx = Math.max(c.left + coin - x, x - (c.right - coin), 0);
          const dy = Math.max(c.top + coin - y, y - (c.bottom - coin), 0);
          if (Math.hypot(dx, dy) > coin + 0.5) dehors++;
        }
        return dehors;
      });
    const icones = zone.locator("button:visible");
    await icones.first().focus();
    // Jusqu'en bas à la télécommande, puis jusqu'en haut ; deux appuis de trop ne font pas sortir du menu.
    const n = (await icones.count()) + 1;
    await touche(page, "ArrowDown", n);
    await expect(icones.last()).toBeFocused();
    await expect.poll(rognes).toBe(0);
    await touche(page, "ArrowUp", n);
    await expect(icones.first()).toBeFocused();
    await expect.poll(rognes).toBe(0);
  });

test("menu de gauche : le logo et le bouton replier/déplier restent en haut quand le menu défile", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "safari", "menu d'ordinateur");
  // Fenêtre basse : le menu ne tient pas en hauteur et défile.
  await page.setViewportSize({ width: 1280, height: 380 });
  await ouvrir(page, info, "accueil");
  const menu = page.locator("aside");
  const bouton = menu.locator(".brand .toggle");
  const defiler = (y: number) => menu.locator(".scroll").evaluate((e, top) => e.scrollTo({ top, behavior: "instant" }), y);
  const sousLeDoigt = () =>
    bouton.evaluate((b) => {
      const r = b.getBoundingClientRect();
      return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    });
  const flou = () => menu.locator(".brand").evaluate((e) => {
      const c = getComputedStyle(e, "::before");
      return Number(c.opacity) === 1 ? c.backdropFilter || c.getPropertyValue("-webkit-backdrop-filter") : "éteint";
    });

  for (const replie of [false, true]) {
    await defiler(0);
    await expect(menu).not.toHaveClass(/scrolled/);
    const depart = (await bouton.boundingBox())!;
    expect(await menu.locator(".scroll").evaluate((e) => e.scrollHeight > e.clientHeight + 40)).toBe(true);
    await defiler(9999);
    // Le bandeau n'a pas bougé : même place, toujours cliquable, et le logo avec lui quand le menu est déplié.
    await expect(menu).toHaveClass(/scrolled/);
    const apres = (await bouton.boundingBox())!;
    expect(Math.abs(apres.y - depart.y)).toBeLessThan(1);
    expect(await sousLeDoigt()).toBe(true);
    if (!replie) await expect(menu.locator(".brand svg").nth(1)).toBeInViewport();
    // Les entrées qui passent dessous sont floutées.
    await expect.poll(flou).toContain("blur");
    // Et elles s'effacent en fondu sous le bandeau, au lieu d'être coupées net.
    const fondu = await menu.locator(".scroll").evaluate((e) => getComputedStyle(e).maskImage || getComputedStyle(e).getPropertyValue("-webkit-mask-image"));
    expect(fondu).toContain("linear-gradient");
    // Rien ne se voit derrière le bouton et le logo : les entrées ont disparu avant d'y arriver (à 8 px près, sous l'icône).
    const [invisibleJusqua, entierA] = [...fondu.matchAll(/([\d.]+)px/g)].map((m) => Number(m[1]));
    const haut = (await menu.locator(".scroll").boundingBox())!.y;
    expect(haut + invisibleJusqua).toBeGreaterThanOrEqual(apres.y + apres.height - 8);
    expect(entierA).toBeGreaterThan(invisibleJusqua + 10);
    // Le dernier élément du menu reste atteignable sous le bandeau.
    await expect(menu.locator(".profile, .profile-card").first()).toBeInViewport();
    // Le bouton agit toujours, menu défilé : il replie, puis déplie.
    await bouton.click();
    if (replie) await expect(menu).not.toHaveClass(/collapsed/);
    else await expect(menu).toHaveClass(/collapsed/);
  }
});
