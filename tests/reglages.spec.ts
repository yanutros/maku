// Réglages : plus aucune case à cocher, et sur TV haut / bas passent par chaque ligne, dans l'ordre.
import { expect, test } from "@playwright/test";
import { appareil, deplier, groupe, ouvrir, selectionVisible, touche } from "./outils";

const RUBRIQUES = ["Compte", "Lecteur", "Interface", "Services"];

test("aucune case à cocher : des interrupteurs partout", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "les rubriques s'ouvrent au clic : ordinateur, téléphone");
  await ouvrir(page, info, "reglages");
  for (const nom of RUBRIQUES) {
    // Ordinateur : la barre de sections ; téléphone : la bande des rubriques.
    const lien = appareil(info) === "telephone" ? page.locator(".settings .menu button", { hasText: nom }) : page.getByRole("tab", { name: nom });
    // Une rubrique renommée ou disparue ne fait pas passer le test à vide.
    await expect(lien, `rubrique ${nom}`).toHaveCount(1);
    await lien.first().click();
    await page.waitForTimeout(200);
    const cases = await page.locator('input[type="checkbox"]:not(.switch)').count();
    expect(cases, `case à cocher dans ${nom}`).toBe(0);
  }
});

test("les réglages s'affichent", { tag: "@images" }, async ({ page }, info) => {
  await ouvrir(page, info, "reglages-interface");
  await expect(page.locator(".settings .panel")).toBeVisible();
  await expect(page).toHaveScreenshot("reglages-interface.png");
});

test("TV : haut / bas passent par chaque ligne des Réglages, sans en sauter", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande : téléviseur");
  await ouvrir(page, info, "reglages-interface");
  // Entrer dans la page depuis son onglet (la rubrique Interface reste ouverte).
  await page.getByRole("tab", { name: "Interface" }).focus();
  await page.waitForTimeout(400);
  await touche(page, "ArrowDown");
  expect(await page.evaluate(() => !!document.activeElement?.closest(".settings .panel")), "bas n'entre pas dans la page").toBe(true);
  for (let i = 0; i < 10; i++) {
    const avant = await page.evaluate(() => (document.activeElement as HTMLElement).getBoundingClientRect().bottom);
    await touche(page, "ArrowDown");
    const saut = await page.evaluate((avantBas) => {
      const el = document.activeElement as HTMLElement;
      const top = el.getBoundingClientRect().top;
      if (top <= avantBas - 8) return null; // plus rien en dessous
      // Un élément sélectionnable du panneau, entre l'ancienne et la nouvelle ligne : il a été sauté.
      const panneau = document.querySelector(".settings .panel")!;
      const saute = [...panneau.querySelectorAll<HTMLElement>("button:not(:disabled), input, [tabindex='0']")].find((x) => {
        const r = x.getBoundingClientRect();
        return r.height > 4 && r.top >= avantBas - 8 && r.bottom <= top + 8 && x !== el && !el.contains(x);
      });
      return saute ? saute.outerHTML.slice(0, 120) : "";
    }, avant);
    if (saut === null) break;
    expect(saut, "ligne sautée à la flèche bas").toBe("");
    await selectionVisible(page);
  }
});

test("TV : les rubriques des Réglages sont des onglets sur une ligne, au-dessus d'une page en pleine largeur", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "télécommande : téléviseur");
  await ouvrir(page, info, "reglages");
  const onglets = page.locator(".settings .tabs [role=tab]");
  await expect(onglets).toHaveText(["Compte", "Lecteur", "Interface", "Services"]);
  // Plus de colonne de rubriques à côté du menu de Maku.
  await expect(page.locator(".settings .menu")).toHaveCount(0);
  // Une ligne, au-dessus de la page, qui prend toute la largeur à droite du menu.
  const hauts = await onglets.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
  expect(new Set(hauts).size).toBe(1);
  const bande = (await page.locator(".settings .tabs").boundingBox())!;
  const panneau = (await page.locator(".settings .panel").boundingBox())!;
  const tete = (await page.locator(".settings .desk-head").boundingBox())!;
  expect(panneau.y).toBeGreaterThan(bande.y + bande.height);
  expect(panneau.width).toBeGreaterThan(tete.width - 2);
  // Toute la largeur à droite du menu de Maku : plus de la moitié de l'écran, là où la colonne en prenait un quart.
  expect(panneau.width).toBeGreaterThan(page.viewportSize()!.width * 0.85);
  // Le nom de la rubrique n'est écrit qu'une fois : dans son onglet.
  await expect(page.locator(".settings .panel h1.title")).toBeHidden();

  // Droite passe à la rubrique suivante, qui s'affiche au passage.
  await onglets.nth(0).focus();
  await touche(page, "ArrowRight");
  await expect(onglets.nth(1)).toBeFocused();
  await expect(onglets.nth(1)).toHaveAttribute("aria-selected", "true");
  // Bas entre dans la page ; haut revient à l'onglet de la rubrique ouverte.
  await touche(page, "ArrowDown");
  expect(await page.evaluate(() => !!document.activeElement?.closest(".settings .panel"))).toBe(true);
  await selectionVisible(page);
  for (let i = 0; i < 12 && !(await page.evaluate(() => !!document.activeElement?.closest(".settings .tabs"))); i++) await touche(page, "ArrowUp");
  await expect(onglets.nth(1)).toBeFocused();
});

test("TV : pas de barres de défilement", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "téléviseur");
  await ouvrir(page, info, "reglages-interface");
  const largeur = await page.evaluate(() => getComputedStyle(document.querySelector(".content")!).scrollbarWidth);
  expect(largeur).toBe("none");
});

test("services : le relais Maku Server trouvé a son panneau, comme Seerr et Tracearr", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "telephone", "même page sur les autres appareils");
  await ouvrir(page, info, "reglages&relay");
  if (appareil(info) === "telephone") await page.locator(".settings .menu button", { hasText: "Services" }).click();
  else await page.getByRole("tab", { name: "Services" }).click();
  const titre = groupe(page, "Maku Server local détecté").titre;
  await expect(titre).toContainText("Connecté");
  await deplier(page, "Maku Server local détecté");
  await expect(groupe(page, "Maku Server local détecté").carte).toContainText("Seerr et Tracearr passent par lui");
  // Son adresse n'est pas écrite : trop longue pour un téléphone, et inutile ici.
  await expect(page.locator(".settings")).not.toContainText("serveur.local");
});

test("services : le plugin Maku de Jellyfin a son panneau, et Seerr s'y connecte sans mot de passe", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "telephone", "même page sur les autres appareils");
  await ouvrir(page, info, "reglages&plugin");
  if (appareil(info) === "telephone") await page.locator(".settings .menu button", { hasText: "Services" }).click();
  else await page.getByRole("tab", { name: "Services" }).click();
  const titre = groupe(page, "Plugin Maku détecté").titre;
  await expect(titre).toContainText("Connecté");
  await deplier(page, "Plugin Maku détecté");
  await expect(groupe(page, "Plugin Maku détecté").carte).toContainText("Seerr et Tracearr passent par lui");
  await expect(groupe(page, "Maku Server local détecté").titre).toHaveCount(0);
  // Seerr par le plugin : ni identifiant ni mot de passe, un simple « Connexion ».
  await deplier(page, "Seerr");
  const seerr = groupe(page, "Seerr").carte;
  await expect(seerr).toContainText("à ton nom, sans mot de passe");
  await expect(seerr.locator("input[type=password]")).toHaveCount(0);
  await expect(seerr.getByRole("button", { name: "Connexion", exact: true })).toBeVisible();
  // Tracearr d'un compte Jellyfin : Quick Connect, sans mot de passe.
  await deplier(page, "Tracearr");
  const tracearr = groupe(page, "Tracearr").carte;
  await expect(tracearr.locator("input[type=password]")).toHaveCount(0);
  await expect(tracearr.getByRole("button", { name: "Connexion" })).toBeVisible();
});

test("services : un compte Emby se connecte à Tracearr avec son identifiant et son mot de passe", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "telephone", "même page sur les autres appareils");
  await ouvrir(page, info, "reglages&emby&tracearrlogin");
  if (appareil(info) === "telephone") await page.locator(".settings .menu button", { hasText: "Services" }).click();
  else await page.getByRole("tab", { name: "Services" }).click();
  await deplier(page, "Tracearr");
  const tracearr = groupe(page, "Tracearr").carte;
  await expect(tracearr).toContainText("Avec ton compte Emby, pour 30 jours");
  // Seerr aussi parle d'Emby.
  await deplier(page, "Seerr");
  const seerr = groupe(page, "Seerr").carte;
  await expect(seerr.getByRole("button", { name: "Connexion" })).toBeVisible();
  // Connecté : la notification ne parle pas de compte Plex.
  await seerr.getByLabel("Identifiant").fill("moi");
  await seerr.locator("input[type=password]").fill("secret");
  await seerr.getByRole("button", { name: "Connexion" }).click();
  const notification = page.locator(".toast").filter({ hasText: "Connecté à Seerr" });
  await expect(notification).toBeVisible();
  await expect(notification).not.toContainText("Plex");
  await deplier(page, "Tracearr");
  await tracearr.getByLabel("Identifiant").fill("moi");
  await tracearr.locator("input[type=password]").fill("faux");
  const bouton = tracearr.getByRole("button", { name: "Connexion" });
  await bouton.click();
  // Refusé : le message de Tracearr, titre compris.
  await expect(tracearr.locator(".error-card .title")).toHaveText("Tracearr");
  await expect(tracearr.locator(".error-card")).toContainText("Invalid username or password");
  await tracearr.locator("input[type=password]").fill("secret");
  await bouton.click();
  // Connecté : Mes statistiques s'ouvre.
  await expect(page.locator(".settings")).toHaveCount(0);
  const recues = await page.evaluate(() => (window as unknown as { __tracearrEmby: unknown[] }).__tracearrEmby);
  expect(recues).toEqual([
    { username: "moi", password: "faux" },
    { username: "moi", password: "secret" },
  ]);
});

test("interface : le fond se choisit parmi cinq teintes, et reste sur l'appareil", async ({ page }, info) => {
  await ouvrir(page, info, "reglages-interface");
  // Téléviseur : la rubrique suit la sélection de ses onglets ; on la pose sur Interface.
  if (appareil(info) === "tv") {
    await page.getByRole("tab", { name: "Interface" }).focus();
    await page.waitForTimeout(400);
  }
  await deplier(page, "Apparence");
  const fond = page.getByRole("radiogroup", { name: "Fond" });
  const teinte = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  // Télécommande au téléviseur (sélection puis OK), clic ailleurs.
  const choisir = async (nom: string) => {
    const pastille = fond.getByRole("radio", { name: nom, exact: true });
    if (appareil(info) === "tv") {
      await pastille.focus();
      await touche(page, "Enter");
    } else await pastille.click();
  };
  // Par défaut : la nuit de Maku.
  await expect(fond.getByRole("radio", { name: "Nuit", exact: true })).toHaveAttribute("aria-checked", "true");
  expect(await teinte()).toBe("rgb(20, 21, 24)");

  await choisir("Ardoise");
  await expect(fond.getByRole("radio", { name: "Ardoise", exact: true })).toHaveAttribute("aria-checked", "true");
  expect(await teinte()).toBe("rgb(47, 56, 62)");
  await choisir("Minuit");
  expect(await teinte()).toBe("rgb(17, 24, 39)");
  await choisir("Marine");
  expect(await teinte()).toBe("rgb(22, 30, 45)");
  await choisir("Graphite");
  expect(await teinte()).toBe("rgb(26, 26, 26)");

  // Gardé sur l'appareil (les tests effacent les préférences à chaque chargement : on vérifie ce qui est enregistré,
  // puis qu'il est appliqué au démarrage).
  expect(await page.evaluate(() => localStorage.getItem("plexr.background"))).toBe("graphite");
  await page.evaluate(async () => {
    delete document.documentElement.dataset.background;
    const { applyBackground, savedBackground } = await import("/src/lib/theme.ts");
    applyBackground(savedBackground());
  });
  expect(await teinte()).toBe("rgb(26, 26, 26)");
});

test("interface : les réglages reviennent au redémarrage, même si le stockage du navigateur a été vidé", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "telephone", "même mécanisme partout");
  await ouvrir(page, info, "reglages-interface");
  await deplier(page, "Apparence");
  await page.getByRole("radiogroup", { name: "Couleur" }).getByRole("radio", { name: "Violet" }).click();
  await page.getByRole("radiogroup", { name: "Fond" }).getByRole("radio", { name: "Marine", exact: true }).click();
  // Le temps que la copie parte vers la configuration de Maku.
  await page.waitForTimeout(800);
  // Redémarrage : les tests vident le stockage du navigateur à chaque chargement, comme une perte de ces données.
  await page.reload();
  await page.locator("main").waitFor({ state: "attached" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "violet");
  await expect(page.locator("html")).toHaveAttribute("data-background", "marine");
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(22, 30, 45)");
});

test("une erreur des Réglages garde son titre, à la taille des autres", async ({ page }, info) => {
  test.skip(appareil(info) === "tv", "pas d'image à importer au téléviseur");
  await ouvrir(page, info, "reglages");
  const lien = appareil(info) === "telephone" ? page.locator(".settings .menu button", { hasText: "Services" }) : page.getByRole("tab", { name: "Services" });
  await lien.first().click();
  await deplier(page, "Configuration rapide");
  // Une image sans QR code : Configuration rapide répond par une carte d'erreur.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
  await page.locator('input[type="file"][accept="image/*"]').first().setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: png });
  const titre = page.locator(".settings .error-card .title");
  // Le grand titre de la page est caché sur ordinateur ; celui de la carte, non.
  await expect(titre).toBeVisible();
  await expect(titre).toHaveText("Aucun QR code trouvé dans cette image.");
  expect(await titre.evaluate((e) => getComputedStyle(e).fontSize)).toBe("14px");
});

test("une invitation montre ses adresses et attend un accord avant de s'y connecter", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "le code se colle sur ordinateur ; même mécanisme ailleurs");
  await ouvrir(page, info, "reglages");
  await page.getByRole("tab", { name: "Services" }).first().click();
  await deplier(page, "Configuration rapide");
  const code = await page.evaluate(async () => {
    const { encodeInvite } = await import(/* @vite-ignore */ "/src/lib/invite.ts" as string);
    return encodeInvite({ seerr: "https://demandes.exemple.test", tracearr: "https://stats.exemple.test" });
  });
  // Les commandes envoyées au moteur de Maku, pour voir ce qui part et quand.
  const appels = () => page.evaluate(() => (window as unknown as { __appels?: string[] }).__appels ?? []);
  await page.evaluate(async () => {
    const { api } = await import(/* @vite-ignore */ "/src/lib/api.ts" as string);
    const w = window as unknown as { __appels: string[] };
    w.__appels = [];
    for (const nom of ["seerrInvited", "tracearrConfigure"] as const) {
      const vrai = api[nom];
      api[nom] = (...a: unknown[]) => (w.__appels.push(nom + " " + a[0]), vrai(...a));
    }
  });
  const coller = async () => {
    await page.getByPlaceholder("MAKU-INVITE:…").fill(code);
    await page.getByRole("button", { name: "Appliquer" }).click();
  };
  const accord = page.getByRole("alertdialog");
  await coller();
  // Les deux adresses, en entier, et rien d'envoyé.
  await expect(accord).toContainText("https://demandes.exemple.test");
  await expect(accord).toContainText("https://stats.exemple.test");
  await page.waitForTimeout(300);
  expect(await appels()).toEqual([]);
  // Le focus est sur le refus : un appui machinal (télécommande, Entrée) n'accepte pas.
  await expect(accord.getByRole("button", { name: "Annuler" })).toBeFocused();
  await expect(page.locator(".settings .steps")).toHaveCount(0);
  // Refus : la demande disparaît, toujours rien d'envoyé.
  await accord.getByRole("button", { name: "Annuler" }).click();
  await expect(accord).toHaveCount(0);
  expect(await appels()).toEqual([]);
  // Accord : Maku se connecte aux adresses montrées.
  await coller();
  await accord.getByRole("button", { name: "Connecter", exact: true }).click();
  await expect(accord).toHaveCount(0);
  await expect.poll(appels).toEqual(["seerrInvited https://demandes.exemple.test", "tracearrConfigure https://stats.exemple.test"]);
  await expect(page.locator(".settings .steps li")).toHaveCount(2);
});

test("au lancement, seule la langue choisie est chargée, et le lecteur de QR code attend une image", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même chargement partout");
  const charges: string[] = [];
  page.on("request", (r) => charges.push(new URL(r.url()).pathname));
  await ouvrir(page, info, "reglages");
  const langues = () => charges.filter((c) => /\/locales\/\w+\.json$/.test(c)).map((c) => c.slice(-7, -5));
  const qr = () => charges.some((c) => c.includes("jsqr"));
  expect(langues()).toEqual(["fr"]);
  // Les textes sont bien là : un titre traduit, pas une clé.
  await expect(page.getByRole("tab", { name: "Services" }).first()).toBeVisible();
  expect(qr()).toBe(false);
  await page.getByRole("tab", { name: "Services" }).first().click();
  await deplier(page, "Configuration rapide");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
  await page.locator('input[type="file"][accept="image/*"]').first().setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: png });
  await expect(page.locator(".settings .error-card .title")).toHaveText("Aucun QR code trouvé dans cette image.");
  expect(qr()).toBe(true);
});

test.describe("système en allemand", () => {
  test.use({ locale: "de-DE" });
  test("une autre langue que le français se charge seule, et s'affiche", async ({ page }, info) => {
    test.skip(appareil(info) !== "pc", "même chargement partout");
    const charges: string[] = [];
    page.on("request", (r) => charges.push(new URL(r.url()).pathname));
    await ouvrir(page, info, "reglages");
    expect(charges.filter((c) => /\/locales\/\w+\.json$/.test(c)).map((c) => c.slice(-7, -5))).toEqual(["de"]);
    await expect(page.getByRole("tab", { name: "Player" }).first()).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "de");
  });
});


test("téléviseur : sous le code de la configuration rapide, le mode d'emploi n'est pas redit", async ({ page }, info) => {
  test.skip(appareil(info) !== "tv", "le code à scanner est proposé au téléviseur et à la tablette");
  // `&android` : la démonstration se présente comme un appareil Android, où le code est proposé.
  await ouvrir(page, info, "reglages&android");
  // La rubrique suit la sélection de ses onglets.
  await page.getByRole("tab", { name: "Services" }).focus();
  const consigne = page.getByText("Scanne ce code avec ton téléphone (même Wi-Fi)", { exact: false });
  await expect(consigne).toHaveCount(1);
  const bouton = page.locator(".settings .card.list .line .btn").first();
  await bouton.focus();
  await touche(page, "Enter");
  await expect(page.locator(".qr-open")).toBeVisible();
  await expect(consigne).toHaveCount(1);
  // La consigne reste sur la ligne, au-dessus du code.
  await expect(page.locator(".settings .card.list .line").first()).toContainText("Scanne ce code avec ton téléphone");
});

test("interface : chaque serveur garde sa couleur", async ({ page }, info) => {
  const type = appareil(info);
  test.skip(type === "tv" || type === "safari", "même code partout");
  await page.goto(`/?demo=vide&deconnecte&souvenir&premier${type === "telephone" ? "&device=phone" : ""}`);
  const teinte = page.locator("html");
  const entrer = async (serveur: string) => {
    await page.locator(`.server-btn.${serveur}`).click();
    await page.locator("main").waitFor();
  };
  const reglages = (rubrique: string) =>
    page.evaluate(async (page) => (await import("/src/lib/nav.svelte.ts")).goTop({ name: "settings", page } as never), rubrique);
  const choisir = async (couleur: string) => {
    await reglages("interface");
    await deplier(page, "Apparence");
    await page.getByRole("radiogroup", { name: "Couleur" }).getByRole("radio", { name: couleur }).click();
  };
  const quitter = async () => {
    await reglages("account");
    await page.getByRole("button", { name: "Changer de serveur" }).click();
    if (type === "telephone") await page.getByRole("button", { name: /Changer de serveur|Confirmer/ }).click();
  };

  await entrer("plex");
  await choisir("Rouge");
  await expect(teinte).toHaveAttribute("data-theme", "rouge");
  await quitter();
  // Rien de choisi sur Emby : la couleur de Maku, pas celle de Plex.
  await entrer("emby");
  await expect(teinte).toHaveAttribute("data-theme", "jaune");
  await choisir("Vert");
  await quitter();
  await entrer("plex");
  await expect(teinte).toHaveAttribute("data-theme", "rouge");
  await reglages("interface");
  await deplier(page, "Apparence");
  await expect(page.getByRole("radio", { name: "Rouge" })).toBeChecked();
  if (type === "telephone") {
    // Le titre, puis les pastilles dessous ; les sept fonds tiennent sur une ligne.
    const ligne = page.locator(".settings .line").filter({ has: page.getByRole("radiogroup", { name: "Couleur" }) });
    const titre = (await ligne.locator("strong").boundingBox())!;
    const pastilles = (await ligne.locator(".themes").boundingBox())!;
    expect(pastilles.y).toBeGreaterThanOrEqual(titre.y + titre.height);
    const fonds = page.getByRole("radiogroup", { name: "Fond" });
    const debut = (await fonds.getByRole("radio").first().boundingBox())!;
    const fin = (await fonds.getByRole("radio").last().boundingBox())!;
    expect(fin.y).toBe(debut.y);
    const carte = (await ligne.boundingBox())!;
    expect(fin.x + fin.width).toBeLessThanOrEqual(carte.x + carte.width + 0.5);
  }
  await quitter();
  await entrer("emby");
  await expect(teinte).toHaveAttribute("data-theme", "vert");
  // Au démarrage, avant de savoir quel serveur est en cours : la dernière couleur affichée, sans éclair de jaune.
  await page.reload();
  await page.locator(".server-btn.emby").waitFor();
  await expect(teinte).toHaveAttribute("data-theme", "vert");
});

test("interface : la couleur choisie avant la mise à jour reste celle des serveurs sans la leur", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "une fois suffit");
  await page.addInitScript(() => localStorage.setItem("plexr.theme", "violet"));
  await page.goto("/?demo=reglages-interface");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "violet");
  await deplier(page, "Apparence");
  await expect(page.getByRole("radio", { name: "Violet" })).toBeChecked();
});

test("interface : le mode unifié prend la couleur du serveur principal, sauf s'il a la sienne", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "une fois suffit");
  await page.addInitScript(() => localStorage.getItem("maku.serverThemes") ?? localStorage.setItem("maku.serverThemes", JSON.stringify({ "plex:demo": "vert" })));
  await page.goto("/?demo=reglages-interface&unifie");
  const teinte = page.locator("html");
  await expect(teinte).toHaveAttribute("data-theme", "vert");
  await deplier(page, "Apparence");
  await expect(page.getByRole("radio", { name: "Vert" })).toBeChecked();
  await page.getByRole("radiogroup", { name: "Couleur" }).getByRole("radio", { name: "Violet" }).click();
  await page.reload();
  await deplier(page, "Apparence");
  await expect(page.getByRole("radio", { name: "Violet" })).toBeChecked();
  // Le serveur principal garde la sienne.
  await page.goto("/?demo=reglages-interface");
  await expect(teinte).toHaveAttribute("data-theme", "vert");
});

test("choix du serveur Plex : à la couleur de Plex, pas à celle du serveur quitté", async ({ page }, info) => {
  const type = appareil(info);
  test.skip(type === "tv" || type === "safari", "même code partout");
  await page.goto(`/?demo=vide&deconnecte&souvenir&premier&serveurs${type === "telephone" ? "&device=phone" : ""}`);
  const teinte = page.locator("html");
  const reglages = (rubrique: string) =>
    page.evaluate(async (page) => (await import("/src/lib/nav.svelte.ts")).goTop({ name: "settings", page } as never), rubrique);
  const choisir = async (couleur: string) => {
    await reglages("interface");
    await deplier(page, "Apparence");
    await page.getByRole("radiogroup", { name: "Couleur" }).getByRole("radio", { name: couleur }).click();
  };
  const quitter = async () => {
    await reglages("account");
    await page.getByRole("button", { name: "Changer de serveur" }).click();
    if (type === "telephone") await page.getByRole("button", { name: /Changer de serveur|Confirmer/ }).click();
  };
  const service = (nom: string) => page.locator(`.server-btn.${nom}`).click();
  const serveur = (nom: string) => page.locator(".profile", { hasText: nom });

  // Maison en rouge, puis Chalet en violet : le dernier serveur Plex utilisé.
  for (const [nom, couleur] of [["Maison", "Rouge"], ["Chalet", "Violet"]]) {
    await service("plex");
    await serveur(nom).click();
    await page.locator("main").waitFor();
    await choisir(couleur);
    await quitter();
  }
  await service("emby");
  await page.locator("main").waitFor();
  await choisir("Vert");
  await quitter();
  await service("plex");
  await expect(serveur("Maison")).toBeVisible();
  await expect(teinte).toHaveAttribute("data-theme", "violet");
  // Chaque cercle est à la couleur de son serveur.
  const accent = (nom: string) => serveur(nom).evaluate((el) => getComputedStyle(el).getPropertyValue("--accent"));
  expect(await accent("Maison")).toBe("#e50914");
  expect(await accent("Chalet")).toBe("#aa5cc3");
});

test("choix du serveur Plex : juste après la mise à jour, la couleur déjà choisie pour un serveur Plex", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "une fois suffit");
  await page.addInitScript(() => {
    localStorage.setItem("maku.serverThemes", JSON.stringify({ "emby:demo": "vert", "plex:maison": "rouge" }));
    localStorage.setItem("maku.lastTheme", "vert");
  });
  await page.goto("/?demo=vide&deconnecte&souvenir&premier&serveurs");
  await page.locator(".server-btn.plex").click();
  await expect(page.locator(".profile").first()).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "rouge");
});

test("services : « Connexion » à droite de chaque champ, et une croix pour se déconnecter", async ({ page }, info) => {
  const type = appareil(info);
  test.skip(type === "safari", "même page que l'ordinateur");
  await ouvrir(page, info, "reglages&kavita");
  await page.locator(".settings :is(nav.menu button, [role=tab])").filter({ hasText: "Services" }).click();
  const champs = ["Adresse de Seerr", "Adresse de Tracearr", ...(type === "tv" ? [] : ["Clé d'API Kavita"]), "Clé d'API TMDB"];
  for (const nom of champs) {
    await deplier(page, nom.includes("TMDB") ? "TMDB" : ["Seerr", "Tracearr", "Kavita"].find((s) => nom.includes(s))!);
    const champ = page.getByLabel(nom);
    const carte = page.locator(".settings section.card").filter({ has: champ });
    const bouton = carte.getByRole("button", { name: nom.includes("TMDB") ? "Enregistrer" : "Connexion", exact: true });
    const [c, b] = [(await champ.boundingBox())!, (await bouton.boundingBox())!];
    expect(b.x, nom).toBeGreaterThanOrEqual(c.x + c.width);
    expect(Math.abs(b.y + b.height / 2 - c.y - c.height / 2), nom).toBeLessThan(3);
    // Au téléphone, une icône ; ailleurs, le mot.
    await expect(bouton).toHaveText(type === "telephone" ? "" : nom.includes("TMDB") ? "Enregistrer" : "Connexion");
  }
  // La croix, entre l'adresse et « Connexion » ; un premier appui montre ce qu'elle fait, le second déconnecte.
  const tracearr = page.locator(".settings section.card").filter({ has: page.getByLabel("Adresse de Tracearr") });
  await deplier(page, "Tracearr");
  const croix = tracearr.getByRole("button", { name: "Se déconnecter" });
  const [c, b] = [(await croix.boundingBox())!, (await tracearr.getByRole("button", { name: "Connexion", exact: true }).boundingBox())!];
  expect(c.x + c.width).toBeLessThanOrEqual(b.x);
  expect(Math.abs(c.width - c.height)).toBeLessThan(1);
  await expect(croix).toHaveText("");
  if (type === "tv") {
    // Les flèches vont du champ à la croix, puis à « Connexion ».
    await page.getByLabel("Adresse de Tracearr").focus();
    await page.keyboard.press("ArrowRight");
    await expect(croix).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(tracearr.getByRole("button", { name: "Connexion", exact: true })).toBeFocused();
  }
  await croix.click();
  await expect(croix).toHaveText("Se déconnecter");
  // Le champ lui laisse la place : rien ne se chevauche ni ne sort de la carte.
  const [champ, texte, connexion, carte] = await Promise.all(
    [page.getByLabel("Adresse de Tracearr"), croix, tracearr.getByRole("button", { name: "Connexion", exact: true }), tracearr].map(async (l) => (await l.boundingBox())!),
  );
  expect(champ.x + champ.width).toBeLessThanOrEqual(texte.x);
  expect(texte.x + texte.width).toBeLessThanOrEqual(connexion.x);
  expect(connexion.x + connexion.width).toBeLessThan(carte.x + carte.width - 10);
});

test("services : connexion à Tracearr en attente du navigateur, la consigne sous le champ", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "telephone", "même page ailleurs");
  await ouvrir(page, info, "reglages&tracearrlogin");
  await page.locator(".settings :is(nav.menu button, [role=tab])").filter({ hasText: "Services" }).click();
  const tracearr = page.locator(".settings section.card").filter({ has: page.getByLabel("Adresse de Tracearr") });
  await deplier(page, "Tracearr");
  await tracearr.getByRole("button", { name: "Connexion", exact: true }).click();
  await expect(tracearr.getByRole("status")).toContainText("dans le navigateur");
});
