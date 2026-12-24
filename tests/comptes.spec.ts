// Dashboard › Utilisateurs : la liste des comptes et la fiche de celui qu'on choisit, sur toute la hauteur de la page.
import { expect, type Page, test } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

test.beforeEach(({}, info) => test.skip(appareil(info) === "tv", "pas d'administration au téléviseur"));

async function comptes(page: Page, info: Parameters<typeof ouvrir>[1], options = "&kavitarelay") {
  await ouvrir(page, info, `vide&admin${options}`);
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "admin", page: "dashboard" }));
  await page.getByRole("tab", { name: "Utilisateurs" }).click();
  await expect(page.locator(".users .user").first()).toBeVisible();
}

test("ordinateur : la fiche va jusqu'en bas de la fenêtre, la liste et elle défilent chacune de leur côté", async ({ page }, info) => {
  test.skip(appareil(info) === "telephone", "ordinateur");
  for (const height of [800, 1100]) {
    await page.setViewportSize({ width: 1400, height });
    await comptes(page, info);
    const [liste, fiche] = [(await page.locator(".users .side").boundingBox())!, (await page.locator(".users .detail").boundingBox())!];
    expect(height - (fiche.y + fiche.height)).toBeLessThan(30);
    expect(Math.abs(liste.height - fiche.height)).toBeLessThan(1);
    // La page elle-même ne défile pas.
    expect(await page.locator("main > .content").evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
  }
  // Tout sur la même fiche, sans onglets.
  const fiche = page.locator(".users .detail");
  await expect(fiche.getByRole("tab")).toHaveCount(0);
  await expect(fiche.getByRole("heading")).toHaveText(["Camille", "Bibliothèques", /^Livres \(Kavita\)/, "Autorisations", "Restrictions"]);
  // Petite fenêtre : la fiche défile, son en-tête reste.
  await page.setViewportSize({ width: 1100, height: 700 });
  await fiche.locator(".body").evaluate((e) => e.scrollTo(0, 9999));
  expect(await fiche.locator(".body").evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
  await expect(fiche.getByRole("button", { name: "Retirer l'accès" })).toBeInViewport();
  // Un autre compte : la fiche reprend en haut.
  await page.locator(".user", { hasText: "Hugo" }).click();
  expect(await fiche.locator(".body").evaluate((e) => e.scrollTop)).toBe(0);
});

test("la liste se cherche et se filtre ; elle suit les livres ouverts", async ({ page }, info) => {
  await comptes(page, info);
  const noms = page.locator(".users .user strong");
  await expect(noms).toHaveText(["Camille", "Hugo", "Ancien ami"]);
  await page.getByRole("searchbox", { name: "Chercher un compte" }).fill("  HÙG ");
  await expect(noms).toHaveText(["Hugo"]);
  await page.getByRole("searchbox", { name: "Chercher un compte" }).fill("zzz");
  await expect(page.getByText("Aucun compte ne correspond.")).toBeVisible();
  await page.getByRole("searchbox", { name: "Chercher un compte" }).fill("");
  await page.getByRole("button", { name: /^Avec livres/ }).click();
  await expect(noms).toHaveText(["Ancien ami"]);
});

test("Plex : la dernière bibliothèque ne se ferme pas ; retirer un accès demande une confirmation, par compte", async ({ page }, info) => {
  await comptes(page, info, "");
  // Sans Kavita : ni livres, ni filtre.
  await expect(page.getByText("2 comptes")).toBeVisible();
  await page.locator(".user", { hasText: "Hugo" }).click();
  await expect(page.getByText("Livres (Kavita)")).toHaveCount(0);
  const biblis = page.getByRole("group", { name: "Bibliothèques de Hugo" });
  await biblis.getByRole("checkbox", { name: "Films" }).click();
  await expect(biblis.getByRole("checkbox", { name: "Films" })).not.toBeChecked();
  await expect(biblis.getByRole("checkbox", { name: "Séries TV" })).toBeEnabled();
  await biblis.getByRole("checkbox", { name: "Séries TV" }).click();
  await expect(biblis.getByRole("checkbox", { name: "Séries TV" })).toBeChecked();
  const retirer = page.locator(".detail .actions button");
  await retirer.click();
  await expect(retirer).toHaveClass(/danger/);
  if (appareil(info) === "telephone") await page.locator(".detail .head").getByRole("button", { name: "Retour" }).click();
  await page.locator(".user", { hasText: "Camille" }).click();
  await expect(retirer).not.toHaveClass(/danger/);
});

test("téléphone : la fiche remplace la liste, Retour y ramène", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "téléphone");
  await comptes(page, info);
  await expect(page.locator(".detail")).toBeHidden();
  await page.locator(".user", { hasText: "Hugo" }).click();
  await expect(page.locator(".users .side")).toBeHidden();
  await page.goBack();
  await expect(page.locator(".users .side")).toBeVisible();
  await expect(page.locator(".detail")).toBeHidden();
  await page.getByRole("button", { name: "Inviter" }).click();
  await expect(page.getByRole("heading", { name: /Inviter/ })).toBeVisible();
  await page.goBack();
  await expect(page.locator(".users .side")).toBeVisible();
});

test("livres : « Fermer tous les livres » est dans l'en-tête, sans rien décaler ; les bibliothèques sont des pilules", async ({ page }, info) => {
  await comptes(page, info);
  await page.locator(".user", { hasText: "Hugo" }).click();
  const livres = page.locator("section", { hasText: "Livres (Kavita)" });
  const tuile = livres.locator(".tile").first();
  // Le titre seul, comme pour les bibliothèques du serveur, au milieu comme son icône.
  await expect(livres.locator(".tile")).toHaveText(["Mangas", "Romans", "BD"]);
  const milieu = async (sel: string) => { const r = (await tuile.locator(sel).boundingBox())!; return r.y + r.height / 2; };
  expect(Math.abs((await milieu(".tile-text")) - (await milieu("svg")))).toBeLessThan(1);
  const tout = livres.getByRole("button", { name: "Fermer tous les livres" });
  await expect(tout).toHaveCount(0);
  await livres.getByRole("checkbox", { name: /Mangas/ }).click();
  await expect(tout).toBeVisible();
  // Bouton dans l'en-tête, au-dessus des bibliothèques, à leur bord droit (au téléphone, le nom du compte passe sous le titre).
  const [b, t, s] = [(await tout.boundingBox())!, (await tuile.boundingBox())!, (await livres.boundingBox())!];
  expect(b.y + b.height).toBeLessThanOrEqual(t.y);
  expect(Math.abs(b.x + b.width - (s.x + s.width))).toBeLessThan(2);
  if (appareil(info) !== "telephone") {
    // Comme « Retirer l'accès » juste au-dessus : une croix ronde, sans texte, qui dit au survol ce qu'elle fait.
    const retirer = page.getByRole("button", { name: "Retirer l'accès" });
    const r = (await retirer.boundingBox())!;
    expect([b.width, b.height, b.x].map(Math.round)).toEqual([40, 40, Math.round(r.x)]);
    expect([r.width, r.height].map(Math.round)).toEqual([40, 40]);
    for (const [bouton, dit] of [[retirer, /^Retirer l'accès$/], [tout, /^Fermer tous les livres\. Son compte Kavita/]] as const) {
      await expect(bouton).toHaveText("");
      await expect(bouton).toHaveAttribute("title", dit);
    }
    // Un clic ne retire rien : la confirmation s'écrit en toutes lettres.
    await retirer.click();
    await expect(page.locator(".detail > .head .btn")).toHaveText("Confirmer : retirer l'accès de Hugo");
    // Aucun trait sous l'en-tête de la fiche.
    await expect(page.locator(".detail > .head")).toHaveCSS("border-bottom-width", "0px");
    const haut = t.y;
    await tout.click();
    await expect(tout).toHaveCount(0);
    await expect(page.getByText("Son compte Kavita et sa progression restent")).toBeVisible();
    expect(Math.abs((await tuile.boundingBox())!.y - haut)).toBeLessThan(1);
  }
  else {
    // Pas de survol au téléphone : le nom est écrit. À côté du titre, pas seul sur sa ligne.
    await expect(tout).toHaveText("Fermer tous les livres");
    await expect(page.locator(".detail > .head .btn").last()).toHaveText("Retirer l'accès");
    const nom = (await livres.getByText("Livres (Kavita)").boundingBox())!;
    expect(b.y).toBeLessThan(nom.y + nom.height);
  }
  // Entièrement arrondies, comme les boutons.
  for (const e of await page.locator(".detail .tile").all())
    expect(await e.evaluate((x) => parseFloat(getComputedStyle(x).borderTopLeftRadius) >= x.getBoundingClientRect().height / 2)).toBe(true);
});

test("ordinateur : d'un onglet à l'autre du Dashboard, le bandeau et les onglets ne bougent pas", async ({ page }, info) => {
  test.skip(appareil(info) === "telephone", "ordinateur");
  // Fenêtre étroite : la phrase du tableau de bord de Jellyfin passe sur deux lignes, celle des utilisateurs non.
  for (const [width, options, phrase] of [
    [1400, "", "Les amis avec qui le serveur est partagé : leurs bibliothèques et leurs droits."],
    [1400, "&plugin", "Les comptes du serveur : leurs bibliothèques et leurs droits."],
    [1180, "&plugin", "Les comptes du serveur : leurs bibliothèques et leurs droits."],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await comptes(page, info, options);
    await expect(page.locator(".banner h2")).toHaveText("Utilisateurs");
    await expect(page.locator(".banner p")).toHaveText(phrase);
    const onglets = page.locator(".banner-tabs");
    const places = async () => [await page.locator(".banner").boundingBox(), await onglets.boundingBox(), await page.locator(".banner-icon").boundingBox(), (await page.locator(".page > :nth-child(2)").boundingBox())!.y];
    const utilisateurs = await places();
    await page.getByRole("tab", { name: "Tableau de bord" }).click();
    await expect(page.locator(".banner h2")).toHaveText("Tableau de bord");
    if (width < 1400) expect((await page.locator(".banner p").boundingBox())!.height).toBeGreaterThan(30);
    expect(await places()).toEqual(utilisateurs);
    // La phrase ne touche pas les onglets.
    const bas = await page.locator(".banner p").evaluate((e) => e.getBoundingClientRect().bottom);
    expect(bas).toBeLessThanOrEqual((await onglets.boundingBox())!.y);
    // Rien ne sépare les onglets du reste du bandeau.
    expect(await onglets.evaluate((e) => getComputedStyle(e).borderTopWidth)).toBe("0px");
  }
});
