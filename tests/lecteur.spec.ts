// Lecteur vidéo : bouton lecture / pause, boutons du haut sur TV, et commandes qui s'effacent comme dans Plex.
import { expect, test } from "@playwright/test";
import { appareil, ouvrir, retour, touche } from "./outils";

test("comme le mini lecteur : la lecture au milieu, la progression et trois boutons en bas, rien ne se chevauche", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "le téléviseur a sa propre barre");
  await ouvrir(page, info, "lecteur");
  await lecteur(page, { nextKey: "1", title: "Un titre bien trop long pour tenir sur la barre d'un petit écran, et même au-delà, encore et encore" });
  const overlay = page.locator(".overlay");
  await expect(overlay.locator(".bottom button")).toHaveCount(3);
  expect(await overlay.locator(".middle button, .bottom button").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")))).toEqual(["Reculer de 10 s", "Lecture", "Avancer de 10 s", "Épisode suivant", "Sous-titres", "Réglages"]);
  // Le bouton lecture est au centre exact de l'image, et le plus grand.
  const { width, height } = page.viewportSize()!;
  const main = (await overlay.locator(".icon-btn.main").boundingBox())!;
  expect(Math.abs(main.x + main.width / 2 - width / 2)).toBeLessThan(1.5);
  expect(Math.abs(main.y + main.height / 2 - height / 2)).toBeLessThan(1.5);
  expect(main.width).toBeGreaterThan((await overlay.locator(".middle button").first().boundingBox())!.width);
  // En portrait comme en paysage : tout est dans l'écran, et rien n'en couvre un autre.
  for (const [w, h] of appareil(info) === "telephone" ? [[390, 844], [844, 390], [320, 568]] : [[width, height], [560, 420]]) {
    await page.setViewportSize({ width: w, height: h });
    const fautes = await page.evaluate(() => {
      const els = [...document.querySelectorAll(".overlay :is(.top > button, .titles, .volume, .window-tools > button, .middle button, .seek, .bottom > button)")].map((e) => [e.className, e.getBoundingClientRect()] as const).filter(([, r]) => r.width);
      const dehors = els.filter(([, r]) => r.left < 0 || r.top < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5).map(([c]) => c + " dehors");
      const mele = els.flatMap(([c, a], i) => els.slice(i + 1).filter(([, b]) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5).map(([d]) => c + " sur " + d));
      return [...dehors, ...mele];
    });
    expect(fautes, `${w} × ${h}`).toEqual([]);
    // Écran étroit : la progression a sa propre ligne, sur toute la largeur.
    if (w <= 560) expect((await overlay.locator(".seek").boundingBox())!.width).toBeGreaterThan(w * 0.85);
  }
});

test("Réglages du lecteur : les listes, l'épisode précédent et le signalement ; chaque liste ramène au panneau", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "le téléviseur a son panneau");
  await ouvrir(page, info, "lecteur");
  await lecteur(page, { prevKey: "1" });
  const menu = page.locator(".overlay .menu");
  const bouton = page.locator('.overlay .pill[aria-label="Réglages"]');
  await bouton.click();
  await expect(menu.getByRole("button")).toHaveText([/^\s*Qualité\s*Originale$/, /^\s*Sous-titres\s*Aucun$/, /^\s*Audio/, /Épisode précédent/, /Signaler un problème/]);
  await menu.getByRole("button", { name: "Qualité" }).click();
  await expect(menu.getByRole("button", { name: "Originale" })).toBeVisible();
  await menu.getByRole("button", { name: /^Retour/ }).click();
  await expect(menu.getByRole("button", { name: "Épisode précédent" })).toBeVisible();
  // Un second appui sur le bouton referme.
  await bouton.click();
  await expect(menu).toHaveCount(0);
  // Les sous-titres ont leur bouton : leur liste s'ouvre sans passer par les Réglages.
  await page.locator('.overlay .pill[aria-label="Sous-titres"]').click();
  await expect(menu.getByRole("button", { name: "Aucun" })).toBeVisible();
  await expect(menu.getByRole("button", { name: /^Retour/ })).toHaveCount(0);
  // D'un bouton à l'autre, la liste change sans se fermer.
  await bouton.click();
  await expect(menu.getByRole("button", { name: "Qualité" })).toBeVisible();
});

test("lecteur : en verre avec Liquid Glass, sur un fond uni en classique", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "le téléviseur n'a pas de style");
  await ouvrir(page, info, "lecteur");
  const fond = () => page.locator(".overlay .seek").evaluate((el) => getComputedStyle(el).backgroundImage);
  expect(await fond()).toBe("none");
  await page.evaluate(async () => ((await import(/* @vite-ignore */ "/src/lib/look.svelte.ts" as string)).look.style = "glass"));
  await expect.poll(fond).toContain("linear-gradient");
});

test("TV : pas de boutons retour, volume ni plein écran en haut", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "lecteur");
  await expect(page.locator(".overlay .bar")).toBeVisible();
  await expect(page.locator(".overlay .top button, .overlay .top input")).toHaveCount(0);
});

test("ordinateur : en pause, les commandes partent quand la souris sort de la fenêtre", async ({ page }, info) => {
  test.skip(appareil(info) === "tv" || appareil(info) === "telephone", "souris");
  await ouvrir(page, info, "lecteur"); // la démo est en pause
  const overlay = page.locator(".overlay");
  await page.mouse.move(400, 300);
  await expect(overlay).not.toHaveClass(/hidden/);
  await overlay.dispatchEvent("pointerleave", { pointerType: "mouse" });
  await expect(overlay).toHaveClass(/hidden/);
  // La souris revient : les commandes aussi.
  await page.mouse.move(420, 320);
  await expect(overlay).not.toHaveClass(/hidden/);
});

test("TV : en pause, les commandes partent seules ; le premier OK ne fait que les réafficher", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  await ouvrir(page, info, "lecteur"); // la démo est en pause
  const overlay = page.locator(".overlay");
  await expect(overlay).toHaveClass(/hidden/, { timeout: 12000 });
  // Effacées, la sélection attend sur la barre de progression.
  await expect(page.locator(".overlay .bar")).toBeFocused();
  const avant = await page.evaluate(() => document.activeElement?.className ?? "");
  // Chaque commande envoyée au lecteur (la démo n'a pas mpv) : le premier OK n'en envoie aucune.
  await page.evaluate(() => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> }; sent: unknown[] };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.sent = [];
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      if (c === "player_command") w.sent.push(a);
      return invoke(c, a, o);
    };
  });
  await page.keyboard.press("Enter");
  await expect(overlay).not.toHaveClass(/hidden/);
  expect(await page.evaluate(() => (window as unknown as { sent: unknown[] }).sent.length), "OK a mis en pause ou en lecture").toBe(0);
  expect(await page.evaluate(() => document.activeElement?.className ?? "")).toBe(avant);
  // Commandes affichées : OK agit de nouveau sur le bouton sélectionné.
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => (window as unknown as { sent: unknown[] }).sent.length)).toBeGreaterThan(0);
});

test("TV : Retour ferme le menu des pistes ouvert, sans quitter le film", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  await ouvrir(page, info, "lecteur");
  await page.locator(".overlay .pill").first().click();
  await expect(page.locator(".overlay .menu")).toBeVisible();
  await page.goBack(); // touche Retour de la télécommande
  await expect(page.locator(".overlay .menu")).toHaveCount(0);
  await expect(page.locator(".overlay")).not.toHaveClass(/hidden/);
  // Le suivant efface les commandes, sans quitter le film ; la sélection attend sur la barre.
  await retour(page);
  await expect(page.locator(".overlay")).toHaveClass(/hidden/);
  await expect(page.locator(".overlay .bar")).toBeFocused();
  // Commandes effacées : Retour quitte le film.
  await retour(page);
  await expect(page.locator(".overlay")).toHaveCount(0);
});

test("vidéo figée : un message propose de réessayer, d'avancer de 10 s, de décoder le son ici ou de faire convertir par le serveur", async ({ page }, info) => {
  await ouvrir(page, info, "lecteur-fige");
  const message = page.getByRole("dialog", { name: /La lecture est bloquée à 3:07/ });
  await expect(message).toBeVisible();
  await expect(message.getByRole("button")).toHaveText(["Réessayer", "Passer 10 s", "Son décodé par l'appareil", "Conversion par le serveur"]);
  // Les commandes restent affichées tant que la vidéo est figée.
  await page.waitForTimeout(5000);
  await expect(page.locator(".overlay")).not.toHaveClass(/hidden/);
  if (appareil(info) === "tv") {
    // Télécommande : la sélection est sur « Réessayer », et les flèches restent dans le message.
    await expect(message.getByRole("button", { name: "Réessayer" })).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(message.getByRole("button", { name: "Passer 10 s" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(message.locator(":focus")).toHaveCount(1);
  }
  await message.getByRole("button", { name: "Réessayer" }).click();
  await expect(message).toHaveCount(0);
});

test("vidéo figée : « Conversion par le serveur » ferme le message", async ({ page }, info) => {
  await ouvrir(page, info, "lecteur-fige");
  const message = page.getByRole("dialog", { name: /La lecture est bloquée/ });
  await message.getByRole("button", { name: "Conversion par le serveur" }).click();
  await expect(message).toHaveCount(0);
});

test("vidéo figée avec le son envoyé tel quel : Maku retient « Décodé ici » et relance sans message", async ({ page }, info) => {
  await ouvrir(page, info, "lecteur-fige-son");
  await expect(page.locator(".toast")).toHaveText(/le son est désormais décodé par l'appareil/);
  await expect(page.getByRole("dialog", { name: /La lecture est bloquée/ })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("maku.passthrough"))).toBe("off");
});

test("écran de fin : la jaquette de la saison, et le numéro de l'épisode sans accent (S2 · E4)", async ({ page }, info) => {
  await ouvrir(page, info, "fin-episode");
  const fin = page.getByRole("dialog", { name: "Épisode suivant" });
  await expect(fin).toBeVisible();
  await expect(fin.locator(".episode")).toHaveText("S2 · E4 — Aurore");
  // La jaquette de la saison (en hauteur, comme une affiche), et non une image de l'épisode.
  const jaquette = fin.locator(".thumb.poster img");
  await expect(jaquette).toBeVisible();
  const r = (await fin.locator(".thumb.poster").boundingBox())!;
  expect(Math.round((r.height / r.width) * 10)).toBe(15);
  // La jaquette de démo de la saison porte « Saison 2 » ; celle de la série, non.
  await expect(jaquette).toHaveAttribute("src", /SAISON%202/);
});

/** Note chaque commande envoyée au lecteur (la démo n'a pas mpv). */
async function noterCommandes(page: import("@playwright/test").Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> }; sent: unknown[] };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.sent = [];
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      if (c === "player_command") w.sent.push(a);
      return invoke(c, a, o);
    };
  });
  return () => page.evaluate(() => (window as unknown as { sent: unknown[] }).sent.length);
}

test("téléphone : toucher l'image affiche ou efface les commandes, sans mettre en pause", async ({ page }, info) => {
  test.skip(appareil(info) !== "telephone", "écran tactile");
  await ouvrir(page, info, "lecteur");
  const overlay = page.locator(".overlay");
  const envoyees = await noterCommandes(page);
  const taille = page.viewportSize()!;
  const toucher = () => page.touchscreen.tap(taille.width / 2, taille.height / 3);
  await expect(overlay).not.toHaveClass(/hidden/);
  // Commandes affichées : un appui sur l'image les efface.
  await toucher();
  await expect(overlay).toHaveClass(/hidden/);
  // Commandes effacées : le premier appui ne fait que les afficher.
  await toucher();
  await expect(overlay).not.toHaveClass(/hidden/);
  // Le temps qu'un clic aurait mis à devenir une pause : rien n'est parti vers le lecteur.
  await page.waitForTimeout(400);
  expect(await envoyees(), "toucher l'image a mis en pause ou en lecture").toBe(0);
  // La pause a son bouton.
  await page.locator(".overlay .icon-btn.main").tap();
  await expect.poll(envoyees).toBe(1);
});

test("ordinateur : un clic sur l'image met toujours en pause", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "souris");
  await ouvrir(page, info, "lecteur");
  const envoyees = await noterCommandes(page);
  await page.mouse.click(640, 250);
  await expect.poll(envoyees).toBe(1);
});

// ---------- Téléviseur : la barre de lecture, faite pour la télécommande ----------

type Fenetre = { __TAURI_INTERNALS__: { invoke: (c: string, a: unknown, o: unknown) => Promise<unknown> }; ordres: unknown[][] };

/** Note les ordres envoyés au lecteur (la démo n'a pas mpv), avec leurs valeurs. */
async function noterOrdres(page: import("@playwright/test").Page) {
  await page.evaluate(() => {
    const w = window as unknown as Fenetre;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.ordres = [];
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      if (c === "player_command") w.ordres.push((a as { args: unknown[] }).args);
      return invoke(c, a, o);
    };
  });
  return () => page.evaluate(() => (window as unknown as Fenetre).ordres);
}

/** Le lecteur de la démo (film de 2 h 08, arrêté à 41:12, en pause), modifié au besoin. */
const lecteur = (page: import("@playwright/test").Page, etat: Record<string, unknown> = {}) =>
  page.evaluate(async (etat) => {
    const { player } = await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string);
    Object.assign(player, etat);
    return { position: player.position as number, scrubbing: player.scrubbing as boolean };
  }, etat);

const DEPART = 41 * 60 + 12;

test("TV : la sélection part de la barre de progression ; les boutons, le titre et l'heure de fin en haut", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  await ouvrir(page, info, "lecteur");
  const overlay = page.locator(".overlay");
  const barre = overlay.locator(".bar");
  await expect(barre).toBeFocused();
  // Plus de boutons lecture, ±10 s ni arrêt : OK, les flèches et Retour les remplacent.
  await expect(overlay.locator(".icon-btn")).toHaveCount(0);
  const boutons = overlay.locator(".tv-actions button");
  await expect(boutons).toHaveCount(3);
  expect(await boutons.evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")))).toEqual(["Sous-titres", "Réglages", "Signaler un problème"]);
  // Les boutons au-dessus de la barre, à droite ; rien ne se chevauche.
  const b = (await barre.boundingBox())!;
  const reglages = (await boutons.nth(1).boundingBox())!;
  expect(reglages.y + reglages.height).toBeLessThanOrEqual(b.y);
  expect(reglages.x).toBeGreaterThan(1920 * 0.8);
  // De part et d'autre de la barre : le temps écoulé et le temps restant.
  await expect(overlay.locator(".mini-row .time")).toHaveText(["41:12", "−1:26:48"]);
  // En haut : le titre à gauche ; l'heure (20:00 dans les tests) et celle de la fin du film à droite.
  await expect(overlay.locator(".tv-title strong")).not.toBeEmpty();
  expect((await overlay.locator(".tv-title").boundingBox())!.x).toBeLessThan(200);
  await expect(overlay.locator(".tv-clock")).toHaveText(/20:00\s*Se termine à 21:26/);
  expect((await overlay.locator(".tv-clock").boundingBox())!.x).toBeGreaterThan(1920 * 0.7);
  // La barre sélectionnée n'a pas de cadre autour d'elle : sa tête de lecture, toujours visible, la désigne.
  expect(await barre.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("none");
  expect((await barre.locator(".thumb").boundingBox())!.width).toBeGreaterThan(14);
  // L'heure avance, en pause aussi ; celle de la fin du film avec elle.
  await page.clock.setFixedTime(new Date("2026-11-08T20:07:00+01:00"));
  await expect(overlay.locator(".tv-clock")).toHaveText(/20:07\s*Se termine à 21:33/, { timeout: 15000 });
  // Une série : l'épisode suivant s'ajoute, avant le signalement.
  await lecteur(page, { nextKey: "9" });
  expect(await boutons.evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")))).toEqual(["Sous-titres", "Réglages", "Épisode suivant", "Signaler un problème"]);
});

test("TV : gauche recule de 10 s, droite avance de 30 s ; les appuis s'additionnent et le film ne saute qu'une fois", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  await ouvrir(page, info, "lecteur");
  const ordres = await noterOrdres(page);
  const compteur = page.locator(".overlay .nudge");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  // Le total s'affiche du côté de la flèche, la barre suit aussitôt, la sélection ne quitte pas la barre.
  await expect(compteur).toHaveText("+1:30");
  expect((await compteur.boundingBox())!.x).toBeGreaterThan(1920 / 2);
  await expect(page.locator(".overlay .mini-row .time").first()).toHaveText("42:42");
  await expect(page.locator(".overlay .bar")).toBeFocused();
  // L'instant visé s'affiche au-dessus de la tête de lecture.
  await expect(page.locator(".overlay .hover-time")).toHaveText("42:42");
  const tete = (await page.locator(".overlay .bar .thumb").boundingBox())!;
  const instant = (await page.locator(".overlay .hover-time").boundingBox())!;
  expect(Math.abs(instant.x + instant.width / 2 - (tete.x + tete.width / 2))).toBeLessThan(3);
  expect(await ordres(), "le film a sauté avant que la télécommande soit au repos").toEqual([]);
  expect((await lecteur(page)).scrubbing).toBe(true);
  // Au repos : un seul saut, à l'endroit choisi ; le lecteur reprend la main sur la position.
  await expect.poll(ordres).toEqual([["seek", DEPART + 90, "absolute"]]);
  expect((await lecteur(page)).scrubbing).toBe(false);
  await expect(page.locator(".overlay .hover-time")).toHaveCount(0);
  await expect(compteur).toHaveCount(0);
  // Gauche : 10 s, de l'autre côté de l'image ; le compteur repart de zéro.
  await page.keyboard.press("ArrowLeft");
  await expect(compteur).toHaveText("−0:10");
  expect((await compteur.boundingBox())!.x).toBeLessThan(1920 / 2);
  await expect.poll(ordres).toEqual([["seek", DEPART + 90, "absolute"], ["seek", DEPART + 80, "absolute"]]);
  // Changer de sens avant le repos : le compteur repart, le film ne saute qu'à l'endroit final.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await expect(compteur).toHaveText("−0:10");
  await expect.poll(async () => (await ordres()).slice(2)).toEqual([["seek", DEPART + 100, "absolute"]]);
  // Un appui un peu plus tard, le compteur encore affiché : il s'additionne, et le compteur reste le temps de le lire.
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(800);
  await page.keyboard.press("ArrowRight");
  await expect(compteur).toHaveText("+1:00");
  await page.waitForTimeout(700);
  await expect(compteur).toHaveText("+1:00");
  await expect(compteur).toHaveCount(0);
  await expect.poll(ordres).toHaveLength(5);
  await page.evaluate(() => void ((window as unknown as Fenetre).ordres.length = 3));
  // Ni avant le début, ni jusqu'à la fin (le film se terminerait sous le doigt).
  await lecteur(page, { position: 4 });
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await ordres())[3]).toEqual(["seek", 0, "absolute"]);
  await lecteur(page, { position: 128 * 60 - 20 });
  await page.keyboard.press("ArrowRight");
  await expect(compteur).toHaveText("+0:15");
  await expect.poll(async () => (await ordres())[4]).toEqual(["seek", 128 * 60 - 5, "absolute"]);
  // Durée pas encore connue : rien ne bouge (le film ne repart pas du début).
  await lecteur(page, { duration: 0, position: 12 });
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(600);
  expect(await ordres()).toHaveLength(5);
  expect((await lecteur(page)).position).toBe(12);
  await expect(compteur).toHaveCount(0);
});

test("TV : le lecteur fermé en plein déplacement, le saut n'a pas lieu et la vidéo suivante garde sa position", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  await ouvrir(page, info, "lecteur");
  const ordres = await noterOrdres(page);
  await page.keyboard.press("ArrowRight");
  expect((await lecteur(page)).scrubbing).toBe(true);
  await lecteur(page, { active: false });
  await expect(page.locator(".overlay")).toHaveCount(0);
  await page.waitForTimeout(600);
  expect(await ordres()).toEqual([]);
  expect((await lecteur(page)).scrubbing).toBe(false);
});

test("TV : écran de fin ou vidéo figée, Retour quitte le film du premier coup", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  for (const vue of ["fin-episode", "lecteur-fige"]) {
    await ouvrir(page, info, vue);
    await expect(page.locator(".overlay")).toBeVisible();
    await retour(page);
    await expect(page.locator(".overlay"), vue).toHaveCount(0);
  }
});

test("TV : « Passer l'intro » garde la sélection quand les commandes s'effacent, et reste à un seul OK", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  await ouvrir(page, info, "lecteur");
  const overlay = page.locator(".overlay");
  await lecteur(page, { paused: false, markers: [{ kind: "intro", startMs: (DEPART - 20) * 1000, endMs: (DEPART + 70) * 1000 }] });
  const passer = overlay.getByRole("button", { name: "Passer l'intro" });
  await expect(passer).toBeFocused();
  await expect(overlay).toHaveClass(/hidden/, { timeout: 8000 });
  await expect(passer).toBeFocused();
  const ordres = await noterOrdres(page);
  await page.keyboard.press("Enter");
  await expect.poll(ordres).toEqual([["seek", DEPART + 70, "absolute"]]);
});

for (const largeur of [1280, 2000])
    test(`« Passer le générique » reste dans le coin quand les commandes s'affichent (${largeur} px)`, async ({ page }, info) => {
      test.skip(appareil(info) !== "pc" && largeur !== 1280, "largeurs : ordinateur");
      if (appareil(info) === "pc") await page.setViewportSize({ width: largeur, height: 900 });
      const appareilDemo = { tv: "&device=tv", telephone: "&device=phone" }[appareil(info) as string] ?? "";
      await page.addInitScript(() => localStorage.clear());
      await page.goto(`/?demo=lecteur${appareilDemo}`);
      await page.waitForLoadState("networkidle");
      const overlay = page.locator(".overlay");
      await lecteur(page, { title: "Un titre bien trop long pour tenir sur la barre d'un petit écran, et même au-delà", markers: [{ kind: "credits", startMs: (DEPART - 20) * 1000, endMs: (DEPART + 70) * 1000 }] });
      const passer = overlay.getByRole("button", { name: "Passer le générique" });
      const place = async (cachees: boolean) => {
        await overlay.evaluate((o, c) => o.classList.toggle("hidden", c), cachees);
        await page.waitForTimeout(400);
        return (await passer.boundingBox())!;
      };
      // Libellé plus long (allemand, police large) : le titre lui laisse la place.
      await passer.evaluate((b) => (b.style.letterSpacing = "3px"));
      const avec = await place(false);
      // Il ne couvre aucune commande, ni le titre.
      const couverts = await page.evaluate(() => {
        const s = document.querySelector(".overlay .skip")!.getBoundingClientRect();
        return [...document.querySelectorAll(".overlay :is(.top, .middle, .bottom) :is(button, .bar, .time, .seek, .titles)")]
          .filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.left < s.right && r.right > s.left && r.top < s.bottom && r.bottom > s.top; })
          .map((e) => e.className);
      });
      expect(couverts).toEqual([]);
      // Et rien ne le couvre : le clic arrive.
      expect(await passer.evaluate((b) => { const r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.bottom - 4)); })).toBe(true);
      if (process.env.SCR) await page.screenshot({ path: `${process.env.SCR}/passer-${info.project.name}-${largeur}.png` });
      // Un menu ouvert passe devant lui.
      if (appareil(info) !== "tv") {
        await overlay.locator(".bottom .pill").last().click();
        const menu = overlay.locator(".bottom .menu");
        await expect(menu).toBeVisible();
        expect(await menu.evaluate((m) => {
          const a = m.getBoundingClientRect(), s = document.querySelector(".overlay .skip")!.getBoundingClientRect();
          const x = (Math.max(a.left, s.left) + Math.min(a.right, s.right)) / 2, y = (Math.max(a.top, s.top) + Math.min(a.bottom, s.bottom)) / 2;
          const croise = Math.min(a.right, s.right) - Math.max(a.left, s.left) > 2 && Math.min(a.bottom, s.bottom) - Math.max(a.top, s.top) > 2;
          return !croise || m.contains(document.elementFromPoint(x, y));
        })).toBe(true);
      }
      const sans = await place(true);
      expect(avec.x).toBe(sans.x);
      // Il monte juste au-dessus de la barre.
      if (appareil(info) === "pc") expect(sans.y - avec.y).toBeLessThan(60);
    });

test("TV : commandes effacées, gauche et droite agissent sans les afficher ; OK les affiche", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  await ouvrir(page, info, "lecteur");
  const overlay = page.locator(".overlay");
  await lecteur(page, { paused: false });
  await expect(overlay).toHaveClass(/hidden/, { timeout: 8000 });
  const ordres = await noterOrdres(page);
  await page.keyboard.press("ArrowRight");
  await expect(overlay.locator(".nudge")).toHaveText("+0:30");
  await expect.poll(ordres).toEqual([["seek", DEPART + 30, "absolute"]]);
  await page.keyboard.press("ArrowLeft");
  await expect.poll(ordres).toHaveLength(2);
  await expect(overlay).toHaveClass(/hidden/);
  // Haut ou bas ne font que les afficher, sur la barre.
  await page.keyboard.press("ArrowUp");
  await expect(overlay).not.toHaveClass(/hidden/);
  await expect(overlay.locator(".bar")).toBeFocused();
  expect(await ordres()).toHaveLength(2);
});

test("TV : touche maintenue, la tête de lecture file de plus en plus vite et le film ne saute qu'au relâchement", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  await ouvrir(page, info, "lecteur");
  const overlay = page.locator(".overlay");
  await lecteur(page, { paused: false });
  await expect(overlay).toHaveClass(/hidden/, { timeout: 8000 });
  const ordres = await noterOrdres(page);
  const avance = async () => (await lecteur(page)).position - DEPART;
  // Un appui, puis la touche reste enfoncée (le système répète l'appui).
  await page.keyboard.down("ArrowRight");
  expect(await avance()).toBe(30);
  for (let i = 0; i < 4; i++) {
    await page.waitForTimeout(100);
    await page.keyboard.down("ArrowRight");
  }
  // Maintenue, la barre s'affiche avec l'instant visé.
  await expect(overlay).not.toHaveClass(/hidden/);
  await expect(overlay.locator(".hover-time")).toBeVisible();
  // Une minute de film par seconde : 0,4 s de maintien ajoutent autour de 24 s.
  const lent = await avance();
  expect(lent).toBeGreaterThan(30 + 18);
  expect(lent).toBeLessThan(30 + 40);
  // Une répétition qui tarde ne compte que pour un quart de seconde.
  await page.waitForTimeout(330);
  await page.keyboard.down("ArrowRight");
  const tardive = (await avance()) - lent;
  expect(tardive).toBeGreaterThan(14.9);
  expect(tardive).toBeLessThan(15.1);
  // Après une seconde et demie de maintien : cinq minutes par seconde.
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(100);
    await page.keyboard.down("ArrowRight");
  }
  const avant = await avance();
  await page.waitForTimeout(330);
  await page.keyboard.down("ArrowRight");
  const vite = (await avance()) - avant;
  expect(vite).toBeGreaterThan(74.9);
  expect(vite).toBeLessThan(75.1);
  expect(await ordres(), "le film a sauté pendant le maintien").toEqual([]);
  await page.keyboard.up("ArrowRight");
  const fin = (await lecteur(page)).position;
  await expect.poll(ordres).toEqual([["seek", fin, "absolute"]]);
  // Un nouvel appui repart du pas simple.
  await page.keyboard.press("ArrowRight");
  expect((await lecteur(page)).position).toBe(fin + 30);
});

test("TV : haut rejoint les boutons, bas revient à la barre ; d'un bouton à l'autre, le film ne bouge pas", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  await ouvrir(page, info, "lecteur");
  const ordres = await noterOrdres(page);
  const overlay = page.locator(".overlay");
  const boutons = overlay.locator(".tv-actions button");
  await touche(page, "ArrowUp");
  await expect(boutons.nth(0)).toBeFocused();
  // La tête de lecture reste visible quand la sélection quitte la barre.
  expect((await overlay.locator(".bar .thumb").boundingBox())!.width).toBeGreaterThan(13);
  await touche(page, "ArrowRight");
  await expect(boutons.nth(1)).toBeFocused();
  await touche(page, "ArrowLeft");
  await expect(boutons.nth(0)).toBeFocused();
  // Au bord de la rangée, la flèche ne déplace ni la sélection ni le film.
  await touche(page, "ArrowLeft");
  await touche(page, "ArrowDown");
  await expect(overlay.locator(".bar")).toBeFocused();
  // Bas depuis la barre : rien.
  await touche(page, "ArrowDown");
  await expect(overlay.locator(".bar")).toBeFocused();
  expect(await ordres()).toEqual([]);
  expect((await lecteur(page)).position).toBe(DEPART);
  // OK sur la barre : pause ou lecture.
  await page.keyboard.press("Enter");
  await expect.poll(ordres).toEqual([["cycle", "pause"]]);
  // Les commandes s'effacent pendant que la sélection est sur un bouton : elle revient sur la barre.
  await lecteur(page, { paused: false });
  await touche(page, "ArrowUp");
  await expect(boutons.nth(0)).toBeFocused();
  await expect(overlay).toHaveClass(/hidden/, { timeout: 8000 });
  await expect(overlay.locator(".bar")).toBeFocused();
});

test("TV : sous-titres et réglages s'ouvrent en panneau à droite ; Retour revient d'un cran", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande");
  await ouvrir(page, info, "lecteur");
  await lecteur(page, {
    tracks: [
      { id: 1, type: "audio", lang: "eng", title: "Original" },
      { id: 2, type: "audio", lang: "fre", title: "VF" },
      { id: 1, type: "sub", lang: "fre", title: "Complets" },
      { id: 2, type: "sub", lang: "eng", title: "Anglais" },
    ],
    aid: 2,
    sid: 2,
  });
  const ordres = await noterOrdres(page);
  const overlay = page.locator(".overlay");
  const boutons = overlay.locator(".tv-actions button");
  // Sans piste audio connue, la ligne « Audio » des réglages ne répète pas son nom.
  await lecteur(page, { aid: null });
  await boutons.nth(1).click();
  await expect(page.getByRole("dialog", { name: "Réglages" }).locator("button").nth(2)).toHaveText("Audio");
  await retour(page);
  await lecteur(page, { aid: 2 });
  await touche(page, "ArrowLeft");
  await touche(page, "ArrowDown");
  // Sous-titres : la liste, la sélection sur la piste en cours.
  await touche(page, "ArrowUp");
  await touche(page, "Enter");
  const panneau = page.getByRole("dialog", { name: "Sous-titres" });
  await expect(panneau).toBeVisible();
  const boite = (await panneau.boundingBox())!;
  expect(boite.x).toBeGreaterThan(1920 / 2);
  expect(boite.x + boite.width).toBeLessThanOrEqual(1920);
  await expect(panneau.locator("button.selected")).toBeFocused();
  await expect(panneau.locator("button.selected")).toContainText("Anglais");
  // Les flèches restent dans le panneau, le film ne bouge pas.
  await touche(page, "ArrowLeft");
  await touche(page, "ArrowUp");
  await expect(panneau.locator("button", { hasText: "Complets" })).toBeFocused();
  expect((await lecteur(page)).position).toBe(DEPART);
  // Retour ferme le panneau : la sélection revient à son bouton, les commandes restent.
  await retour(page);
  await expect(panneau).toHaveCount(0);
  await expect(boutons.nth(0)).toBeFocused();
  await expect(overlay).not.toHaveClass(/hidden/);
  // Réglages : trois lignes, chacune avec son choix en cours.
  await touche(page, "ArrowRight");
  await touche(page, "Enter");
  const reglages = page.getByRole("dialog", { name: "Réglages" });
  await expect(reglages.locator("button")).toHaveCount(3);
  await expect(reglages.locator("button").nth(0)).toBeFocused();
  await expect(reglages.locator("button").nth(0)).toHaveText(/Qualité\s*Originale/);
  // Le panneau passe devant les boutons de la barre.
  expect(await page.evaluate(() => !!document.elementFromPoint(1920 - 80, 1080 - 100)?.closest(".side"))).toBe(true);
  await expect(reglages.locator("button").nth(1)).toHaveText(/Sous-titres\s*.*Anglais/);
  await expect(reglages.locator("button").nth(2)).toHaveText(/Audio\s*.*VF/);
  // Audio : sa liste remplace le panneau ; Retour revient aux réglages, sur la ligne Audio.
  await touche(page, "ArrowDown", 2);
  await touche(page, "Enter");
  const audio = page.getByRole("dialog", { name: "Audio" });
  await expect(audio.locator("button.selected")).toBeFocused();
  await expect(audio.locator("button.selected")).toContainText("VF");
  await retour(page);
  await expect(reglages.locator("button").nth(2)).toBeFocused();
  // Sous-titres depuis les réglages : Retour revient aux réglages aussi, sur sa ligne.
  await touche(page, "ArrowUp");
  await touche(page, "Enter");
  await expect(page.getByRole("dialog", { name: "Sous-titres" })).toBeVisible();
  await expect(boutons.nth(1)).toHaveClass(/on/);
  await expect(boutons.nth(0)).not.toHaveClass(/on/);
  await retour(page);
  await expect(reglages.locator("button").nth(1)).toBeFocused();
  // Qualité : un choix ferme le panneau, la sélection revient sur la barre.
  await touche(page, "ArrowUp");
  await touche(page, "Enter");
  const qualite = page.getByRole("dialog", { name: "Qualité" });
  await expect(qualite.locator("button.selected")).toBeFocused();
  await retour(page);
  await retour(page);
  await expect(reglages).toHaveCount(0);
  await expect(boutons.nth(1)).toBeFocused();
  // Rouverts, les réglages repartent de leur première ligne.
  await touche(page, "Enter");
  await touche(page, "ArrowDown", 2);
  await touche(page, "Enter");
  await retour(page);
  await retour(page);
  await touche(page, "Enter");
  await expect(reglages.locator("button").nth(0)).toBeFocused();
  // La recherche de sous-titres ouverte depuis les réglages : Retour ferme tout, la sélection revient au bouton.
  await touche(page, "ArrowDown");
  await touche(page, "Enter");
  await page.getByRole("dialog", { name: "Sous-titres" }).locator("button", { hasText: "Rechercher des sous-titres…" }).click();
  const recherche = page.getByRole("dialog", { name: "Rechercher des sous-titres" });
  await expect(recherche).toBeVisible();
  await retour(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(boutons.nth(1)).toBeFocused();
  // Les sous-titres par leur bouton, après un passage par les réglages : Retour ferme le panneau.
  await touche(page, "ArrowLeft");
  await touche(page, "Enter");
  await expect(boutons.nth(0)).toHaveClass(/on/);
  await expect(boutons.nth(1)).not.toHaveClass(/on/);
  await retour(page);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(boutons.nth(0)).toBeFocused();
  // Une piste choisie : le panneau se ferme, la sélection revient sur la barre de progression.
  await touche(page, "Enter");
  await touche(page, "ArrowUp");
  await touche(page, "Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(ordres).toEqual([["set_property", "sid", 1]]);
  await expect(overlay.locator(".bar")).toBeFocused();
});
