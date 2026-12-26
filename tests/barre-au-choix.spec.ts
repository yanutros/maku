// Téléphone : les boutons de la barre de navigation, tous de la même taille, se choisissent dans Réglages → Interface.
// Ce qui n'est pas dans la barre est dans l'onglet Bibliothèques.
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { appareil, deplier, ouvrir } from "./outils";

test.beforeEach(({}, info) => test.skip(appareil(info) !== "telephone", "barre du téléphone"));

const ORIGINE = ["Accueil", "Biblio", "Découvrir", "Stats", "Réglages"];
const barre = (page: Page) => page.locator("nav.tabs");
const apercu = (page: Page) => page.getByRole("group", { name: "Aperçu de la barre de navigation" });
const noms = (l: Locator) => l.locator("button > span:not(.count)").allTextContents();
const bouton = (l: Locator, nom: string) => l.locator("button").filter({ has: l.page().getByText(nom, { exact: true }) });
const choix = (page: Page, nom: string) => bouton(page.locator(".choices"), nom);
const enregistrer = (page: Page) => page.locator(".editor").getByRole("button", { name: "Enregistrer" });
const pilules = (page: Page) => page.locator(".library .name").allTextContents();
const module = <T>(page: Page, f: string, lire: string, arg?: unknown): Promise<T> =>
  page.evaluate(async ([f, lire, arg]) => new Function("m", "arg", `return ${lire}`)(await import(/* @vite-ignore */ f as string), arg), [f, lire, arg] as const) as Promise<T>;
const NAV = "/src/lib/nav.svelte.ts";
const aller = (page: Page, vue: unknown) => module(page, NAV, "void m.go(arg)", vue);

async function reglages(page: Page, info: TestInfo, options = "&admin") {
  await ouvrir(page, info, `reglages-interface${options}`);
  await deplier(page, "Boutons de la barre");
  await expect(apercu(page)).toBeVisible();
  await expect.poll(() => module(page, NAV, "m.nav.menuSettled")).toBe(true);
}

for (const langue of ["fr", "en", "es", "de", "nl"])
  test(`tous les boutons ont la même taille, et chaque nom tient en entier dans l'arrondi de sa pilule (${langue})`, async ({ page }, info) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await ouvrir(page, info, "vide&admin");
    await page.addInitScript((l) => {
      localStorage.setItem("plexr.language", l);
      // La même police sur l'ordinateur de chacun et dans la CI (Liberation Sans a les largeurs d'Arial), un peu plus
      // large que celle d'Android : celle de secours de Linux l'est bien plus qu'aucun téléphone.
      const poser = () => {
        const s = document.createElement("style");
        s.textContent = 'body { font-family: Arial, "Liberation Sans" !important; }';
        document.documentElement.append(s);
      };
      if (document.documentElement) poser();
      else new MutationObserver((_, o) => { if (document.documentElement) { o.disconnect(); poser(); } }).observe(document, { childList: true });
    }, langue);
    await page.reload();
    expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain("Arial");
    await expect(page.locator("html")).toHaveAttribute("lang", langue);
    await expect.poll(() => module(page, NAV, "m.nav.menuSettled")).toBe(true);
    await module(page, NAV, "void Object.assign(m.nav, { menuSettled: false })");
    // Tous les boutons de Maku passent dans la barre, trois par trois.
    for (const trio of [["discover", "stats", "settings"], ["downloads", "calendar", "admin:dashboard"], ["admin:settings", "admin:requests", "admin:books"]]) {
      await module(page, "/src/lib/phoneBar.svelte.ts", "m.savePhoneBar(arg.map((id) => ({ id, view: {} })))", ["home", "libraries", ...trio]);
      for (const width of [360, 393, 430]) {
        await page.setViewportSize({ width, height: 780 });
        const vus = await barre(page).locator("button").evaluateAll((l) =>
          l.map((b) => {
            const nom = b.querySelector("span")!;
            const texte = document.createRange();
            texte.selectNodeContents(nom);
            const [p, r] = [b.getBoundingClientRect(), texte.getBoundingClientRect()];
            // Les coins du bas du nom (sans l'interligne) sont dans l'arrondi, avec un peu d'air.
            const rayon = p.height / 2;
            const bas = r.bottom - (r.height - parseFloat(getComputedStyle(b).fontSize)) / 2;
            const place = rayon - Math.hypot(Math.max(0, p.left + rayon - r.left), bas - (p.top + rayon));
            return { nom: nom.textContent, w: p.width, h: p.height, police: parseFloat(getComputedStyle(b).fontSize), coupe: nom.scrollWidth > nom.clientWidth, place };
          }));
        expect(vus).toHaveLength(5);
        expect(Math.max(...vus.map((v) => v.w)) - Math.min(...vus.map((v) => v.w))).toBeLessThan(0.5);
        expect(new Set(vus.map((v) => v.h)).size).toBe(1);
        expect(new Set(vus.map((v) => v.police)).size).toBe(1);
        // Au-dessus de la plus petite taille permise (phoneBar.css) : le plus long nom a trouvé sa place. Avec la police
        // de Windows, plus étroite que celle-ci, il reste à 9 px au moins.
        expect(vus[0].police).toBeGreaterThan(8.6);
        expect(vus.filter((v) => v.coupe || v.place < 1.5)).toEqual([]);
      }
    }
  });

test("l'aperçu change aussitôt, la vraie barre seulement une fois enregistrée ; ce qui en sort va dans Bibliothèques, et revient", async ({ page }, info) => {
  await reglages(page, info);
  expect(await noms(apercu(page))).toEqual(ORIGINE);
  await expect(enregistrer(page)).toBeDisabled();
  // Le premier bouton remplaçable est déjà choisi.
  await expect(bouton(apercu(page), "Découvrir")).toHaveAttribute("aria-pressed", "true");
  await choix(page, "Musique").click();
  await bouton(apercu(page), "Stats").click();
  await choix(page, "Demandes").click();
  const voulue = ["Accueil", "Biblio", "Musique", "Demandes", "Réglages"];
  expect(await noms(apercu(page))).toEqual(voulue);
  // Ce qui sort de l'aperçu est proposé à nouveau, ce qui y entre ne l'est plus.
  await expect(choix(page, "Découvrir")).toBeVisible();
  await expect(choix(page, "Musique")).toHaveCount(0);
  expect(await noms(barre(page))).toEqual(ORIGINE);
  await enregistrer(page).click();
  expect(await noms(barre(page))).toEqual(voulue);
  await expect(enregistrer(page)).toBeDisabled();
  await bouton(barre(page), "Biblio").click();
  await expect(page.locator(".library").first()).toBeVisible();
  expect(await pilules(page)).toEqual(["Découvrir", "Mes statistiques", "Films", "Séries TV", "Dashboard", "Réglages serveur"]);
  // Un nouveau lancement relit la barre.
  expect(await module(page, "/src/lib/phoneBar.svelte.ts?neuf", "m.phoneBar([]).map((x) => x.label)")).toEqual(voulue);
  // Et l'inverse : la barre d'origine, la musique et les demandes de nouveau dans Bibliothèques.
  await aller(page, { name: "settings", page: "interface" });
  await page.getByRole("button", { name: "Rétablir les boutons d'origine" }).click();
  expect(await noms(apercu(page))).toEqual(ORIGINE);
  expect(await noms(barre(page))).toEqual(voulue);
  await enregistrer(page).click();
  expect(await noms(barre(page))).toEqual(ORIGINE);
  await bouton(barre(page), "Biblio").click();
  await expect(page.locator(".library").first()).toBeVisible();
  expect(await pilules(page)).toEqual(["Films", "Séries TV", "Musique", "Dashboard", "Réglages serveur", "Demandes"]);
});

test("Accueil et Bibliothèques se déplacent sans pouvoir être remplacés ; Annuler rend la barre d'avant", async ({ page }, info) => {
  await reglages(page, info);
  await bouton(apercu(page), "Accueil").click();
  await expect(page.getByText("Toujours dans la barre")).toBeVisible();
  for (const b of await page.locator(".choices button").all()) await expect(b).toBeDisabled();
  await expect(page.getByRole("button", { name: "Déplacer Accueil à gauche" })).toBeDisabled();
  await page.getByRole("button", { name: "Déplacer Accueil à droite" }).click();
  expect(await noms(apercu(page))).toEqual(["Biblio", "Accueil", "Découvrir", "Stats", "Réglages"]);
  await expect(bouton(apercu(page), "Accueil")).toHaveAttribute("aria-pressed", "true");
  await page.locator(".editor").getByRole("button", { name: "Annuler" }).click();
  expect(await noms(apercu(page))).toEqual(ORIGINE);
  await expect(enregistrer(page)).toBeDisabled();
});

test("un bouton de l'aperçu se glisse au doigt à sa nouvelle place", async ({ page }, info) => {
  await reglages(page, info);
  await apercu(page).evaluate((e) => e.scrollIntoView({ block: "center" }));
  const milieu = async (nom: string) => {
    const b = (await bouton(apercu(page), nom).boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const cdp = await page.context().newCDPSession(page);
  const [de, vers] = [await milieu("Réglages"), await milieu("Accueil")];
  const doigt = (type: "touchStart" | "touchMove" | "touchEnd", x = 0) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: de.y }] });
  await doigt("touchStart", de.x);
  await page.waitForTimeout(300);
  for (let i = 1; i <= 8; i++) await doigt("touchMove", de.x + ((vers.x - de.x) * i) / 8);
  await doigt("touchEnd");
  await expect.poll(() => noms(apercu(page))).toEqual(["Réglages", "Accueil", "Biblio", "Découvrir", "Stats"]);
  expect(await noms(barre(page))).toEqual(ORIGINE);
});

test("un bouton choisi ouvre sa page et s'allume ; une page rangée dans Bibliothèques allume cet onglet, avec un retour", async ({ page }, info) => {
  await reglages(page, info);
  await choix(page, "Films").click();
  await bouton(apercu(page), "Réglages").click();
  await choix(page, "Demandes").click();
  await enregistrer(page).click();
  const allume = () => barre(page).locator("[aria-current=page] > span:not(.count)").textContent();
  const retour = page.locator(".phone-header").getByRole("button", { name: "Retour" });
  await bouton(barre(page), "Films").click();
  await expect.poll(allume).toBe("Films");
  await expect(page.locator(".phone-header .brand")).toContainText(/films/i);
  await expect(bouton(barre(page), "Demandes").locator(".count")).toBeVisible();
  await bouton(barre(page), "Demandes").click();
  await expect.poll(allume).toBe("Demandes");
  await bouton(barre(page), "Biblio").click();
  await page.locator(".library", { hasText: "Réglages" }).filter({ hasNotText: "serveur" }).click();
  await expect(page.locator(".settings")).toBeVisible();
  expect(await allume()).toBe("Biblio");
  await retour.click();
  await expect(page.locator(".library").first()).toBeVisible();
  // Dans la barre, une rubrique n'a pas de retour.
  await aller(page, { name: "stats" });
  await expect.poll(allume).toBe("Stats");
  await expect(retour).toHaveCount(0);
});

test("un bouton que le serveur n'a plus laisse sa place à un d'origine, une fois que le serveur a répondu", async ({ page }, info) => {
  await reglages(page, info);
  const lire = (sections: unknown[]) => module<string[]>(page, "/src/lib/phoneBar.svelte.ts", "m.phoneBar(arg).map((x) => x.label)", sections);
  const place = (view: unknown, id: string) => ({ id, view });
  const bar = [place({ name: "home" }, "home"), place({ name: "section", key: "77", title: "Courts", kind: "movie" }, "lib:77"), place({ name: "calendar" }, "calendar"), place({ name: "libraries" }, "libraries"), place({ name: "settings" }, "settings")];
  await module(page, "/src/lib/phoneBar.svelte.ts", "m.savePhoneBar(arg)", bar);
  const films = [{ key: "1", title: "Films", kind: "movie" }];
  // Le serveur n'a pas encore tout dit : la barre garde ses boutons, sans clignoter.
  expect(await lire([])).toEqual(["Accueil", "Courts", "Calendrier", "Biblio", "Réglages"]);
  await module(page, NAV, "m.nav.menuSettled = false");
  expect(await lire(films)).toEqual(["Accueil", "Courts", "Calendrier", "Biblio", "Réglages"]);
  await module(page, NAV, "m.nav.menuSettled = true");
  expect(await lire(films)).toEqual(["Accueil", "Découvrir", "Stats", "Biblio", "Réglages"]);
  // La bibliothèque revient, sous son nouveau nom.
  expect(await lire([...films, { key: "77", title: "Courts métrages", kind: "movie" }])).toEqual(["Accueil", "Courts métrages", "Découvrir", "Biblio", "Réglages"]);
  // Chaque serveur a sa barre.
  await module(page, NAV, "m.nav.serverId = 'un-autre'");
  expect(await lire(films)).toEqual(ORIGINE);
});

test("une barre illisible, ou sans l'accueil, est ignorée", async ({ page }, info) => {
  await reglages(page, info);
  const relue = (i: number, bar: unknown) =>
    page.evaluate(async ([i, bar]) => {
      const { nav } = await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string);
      localStorage.setItem("maku.phoneBar", JSON.stringify({ [nav.serverId]: bar }));
      return (await import(/* @vite-ignore */ `/src/lib/phoneBar.svelte.ts?essai${i}`)).phoneBar([]).map((x: { label: string }) => x.label);
    }, [i, bar] as const);
  const ids = (...l: string[]) => l.map((id) => ({ id }));
  expect(await relue(0, ids("settings", "libraries", "home", "stats", "discover"))).toEqual(["Réglages", "Biblio", "Accueil", "Stats", "Découvrir"]);
  for (const [i, bar] of [ids("calendar", "libraries", "discover", "stats", "settings"), ids("home", "libraries", "stats", "stats", "settings"), ids("home", "libraries"), "abc", [1, 2, 3, 4, 5]].entries())
    expect(await relue(i + 1, bar)).toEqual(ORIGINE);
});
