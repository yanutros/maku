// Retour, ailleurs qu'au téléviseur (voir retour.spec.ts pour lui) : la page réapparaît là où on l'avait quittée, sans se
// montrer d'abord en haut, même quand le serveur prend son temps.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

const aller = (page: Page, vue: Record<string, unknown>) => page.evaluate(async (v) => (await import("/src/lib/nav.svelte.ts" as string)).go(v), vue);
const section = (key: string, title: string, kind: string, plus: object = {}) => ({ name: "section", key, title, kind, ...plus });

/** `carte` : ce qu'on ouvre, loin du haut de la page. */
const PAGES: { nom: string; vue: Record<string, unknown> | "artiste"; carte: string; oubliee?: boolean }[] = [
  { nom: "artiste", vue: "artiste", carte: ".detail section .card[data-key], .detail section [data-key] .card" },
  { nom: "artiste, page trop ancienne pour être gardée", vue: "artiste", carte: ".detail section .card[data-key], .detail section [data-key] .card", oubliee: true },
  { nom: "films", vue: section("1", "Films", "movie", { tab: "library" }), carte: "main [data-key]" },
  { nom: "films, page trop ancienne pour être gardée", vue: section("1", "Films", "movie", { tab: "library" }), carte: "main [data-key]", oubliee: true },
  { nom: "albums", vue: section("3", "Musique", "artist", { musicTab: "library", musicShelf: "albums" }), carte: "main [data-key]" },
  { nom: "morceaux", vue: section("3", "Musique", "artist", { musicTab: "library", musicShelf: "tracks" }), carte: "main .track[data-key]" },
  { nom: "acteur", vue: { name: "person", id: "1", personName: "Acteur", photo: null }, carte: "main [data-key]" },
  { nom: "accueil", vue: { name: "home" }, carte: "main [data-key]" },
];

type Image = { defile: number; haut: number | null };

for (const { nom, vue, carte, oubliee } of PAGES)
  test(`Retour, ${nom} : la page réapparaît à l'endroit quitté, sans passer par le haut`, async ({ page }, info) => {
    test.skip(appareil(info) === "tv");
    await ouvrir(page, info, "vide");
    // Comme un vrai serveur, les listes gardent leurs numéros d'une lecture à l'autre (la démo renumérote les morceaux).
    await page.evaluate(() => {
      const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a?: object) => Promise<unknown> } }).__TAURI_INTERNALS__;
      const vrai = tauri.invoke;
      const lues = new Map<string, Promise<unknown>>(); // chaque liste, entière
      tauri.invoke = (c, a) => {
        if (c !== "plex_section_items") return vrai(c, a);
        const { start, size, ...liste } = a as { start: number; size: number };
        const cle = JSON.stringify(liste);
        if (!lues.has(cle)) lues.set(cle, vrai(c, { ...liste, start: 0, size: 9999 }));
        return lues.get(cle)!.then((r) => {
          const { items, ...reste } = r as { items: unknown[] };
          return structuredClone({ ...reste, items: items.slice(start, start + size) });
        });
      };
    });
    const cible =
      vue === "artiste"
        ? await page.evaluate(async () => {
            const { invoke } = (window as unknown as { __TAURI_INTERNALS__: { invoke: (c: string, a: object) => Promise<{ items: { title: string; ratingKey: string }[] }> } }).__TAURI_INTERNALS__;
            const { items } = await invoke("plex_section_items", { key: "3", kind: 8, start: 0, size: 50 });
            return { name: "item", ratingKey: items.find((i) => i.title === "Les Nuits Pastel")!.ratingKey };
          })
        : vue;
    await aller(page, cible);
    await page.locator(carte).first().waitFor();
    await page.waitForTimeout(500);
    // Vers le bas de la page, puis un titre visible : c'est lui qu'on ouvre, et qu'on doit retrouver.
    await page.evaluate((carte) => {
      const content = document.querySelector(".content")!;
      const y = (e: Element) => e.getBoundingClientRect().top + content.scrollTop;
      const visibles = [...document.querySelectorAll<HTMLElement>(carte)].filter((e) => e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().left < innerWidth - 200);
      content.scrollTop = y(visibles.find((e) => y(e) > 1000) ?? visibles.at(-1)!) - 220;
    }, carte);
    await page.waitForTimeout(500);
    const quitte = await page.evaluate((carte) => {
      const w = window as unknown as { __image: () => Image };
      const content = document.querySelector(".content")!;
      const el = [...document.querySelectorAll<HTMLElement>(carte)].find((e) => {
        const r = e.getBoundingClientRect();
        return r.top > 100 && r.top < innerHeight - 150 && r.left >= 0 && r.right <= innerWidth && r.height > 0;
      })!;
      const cle = el.closest<HTMLElement>("[data-key]")!.dataset.key;
      const rang = [...document.querySelectorAll("[data-key]")].indexOf(el.closest("[data-key]")!);
      w.__image = () => {
        const la = document.querySelectorAll("[data-key]")[rang];
        return { defile: Math.round(content.scrollTop), haut: la ? Math.round(la.getBoundingClientRect().top) : null };
      };
      const avant = w.__image();
      (el.matches("button, a") ? el : (el.querySelector<HTMLElement>("button, a") ?? el)).focus({ preventScroll: true });
      return { ...avant, cle: cle! };
    }, carte);
    expect(quitte.defile).toBeGreaterThan(150);
    await aller(page, { name: "item", ratingKey: quitte.cle });
    await page.waitForTimeout(500);
    // Le serveur prend 400 ms de plus par réponse, comme sur un vrai réseau.
    await page.evaluate(() => {
      const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke: (...a: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
      const vrai = tauri.invoke;
      tauri.invoke = async (...a) => (await new Promise((r) => setTimeout(r, 400)), vrai(...a));
    });
    if (oubliee) await page.evaluate(async () => (await import("/src/lib/replay.ts" as string)).forgetPages());

    const { images, attente } = (await page.evaluate(async () => {
      const images: unknown[] = [];
      await new Promise((r) => (addEventListener("popstate", r, { once: true }), history.back()));
      const debut = performance.now();
      let attente = 0;
      while (performance.now() < debut + 2200) {
        // Demandée après celle de la page, notre mesure passe après sa remise en place : c'est ce qui va être dessiné.
        await new Promise((r) => setTimeout(r));
        await new Promise<void>((r) =>
          requestAnimationFrame(() => {
            if (Number(getComputedStyle(document.querySelector(".content")!).opacity) > 0) {
              attente ||= performance.now() - debut;
              images.push((window as unknown as { __image: () => unknown }).__image());
            }
            r();
          }),
        );
      }
      return { images, attente };
    })) as { images: Image[]; attente: number };
    expect(images.length).toBeGreaterThan(5);
    const ailleurs = images.filter((i) => i.haut === null || Math.abs(i.haut - quitte.haut!) > 4);
    expect(ailleurs.slice(0, 3), JSON.stringify(quitte)).toEqual([]);
    // Gardée, elle est là aussitôt, sans attendre le serveur.
    if (!oubliee) expect(attente).toBeLessThan(300);
  });

for (const { nom, vue } of [
  { nom: "Découvrir", vue: { name: "discover" } },
  { nom: "tableau de bord", vue: { name: "admin", page: "dashboard" } },
])
  test(`Retour, ${nom} : sans jaquette pour repère, et ses données en retard, la page garde sa hauteur`, async ({ page }, info) => {
    test.skip(appareil(info) !== "pc");
    // Machine chargée : la hauteur mesurée d'une carte n'est connue qu'à l'image suivante.
    await page.addInitScript(() => {
      const Vrai = ResizeObserver;
      window.ResizeObserver = class extends Vrai {
        constructor(cb: ResizeObserverCallback) {
          super((...a) => requestAnimationFrame(() => cb(...a)));
        }
      };
    });
    await ouvrir(page, info, "vide&admin");
    // Une police plus large que celle d'ici : à côté d'une jaquette pas encore réduite, le texte des cartes passe à la ligne.
    await page.addStyleTag({ content: ".session .body { letter-spacing: 0.12em }" });
    await aller(page, vue);
    await page.waitForTimeout(1300);
    // Un texte au milieu de l'écran : au Retour, il est à la même place sur chaque image où la page se voit.
    const texte = await page.evaluate(async () => {
      const content = document.querySelector(".content")!;
      content.scrollTop = 900;
      await new Promise((r) => setTimeout(r, 500));
      const w = window as unknown as { __ecart: () => number | null };
      const textes = () => [...content.querySelectorAll("*")].filter((e) => !e.children.length && e.textContent!.trim().length > 2);
      const haut = (e: Element) => e.getBoundingClientRect().top;
      const choisi = textes().filter((e) => haut(e) > 150 && haut(e) < 650)[0];
      const [mot, place] = [choisi.textContent, haut(choisi)];
      w.__ecart = () => {
        const ecarts = textes().filter((e) => e.textContent === mot).map((e) => Math.abs(haut(e) - place));
        return ecarts.length ? Math.round(Math.min(...ecarts)) : null;
      };
      return mot;
    });
    expect(texte).toBeTruthy();
    await aller(page, { name: "search", query: "" });
    await page.waitForTimeout(400);
    await page.evaluate(() => {
      const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke: (...a: unknown[]) => Promise<unknown> } }).__TAURI_INTERNALS__;
      const vrai = tauri.invoke;
      tauri.invoke = async (...a) => (await new Promise((r) => setTimeout(r, 400)), vrai(...a));
    });
    const ecarts = await page.evaluate(async () => {
      const ecarts: (number | null)[] = [];
      await new Promise((r) => (addEventListener("popstate", r, { once: true }), history.back()));
      const fin = performance.now() + 1800;
      while (performance.now() < fin) {
        await new Promise((r) => setTimeout(r));
        await new Promise<void>((r) =>
          requestAnimationFrame(() => {
            if (Number(getComputedStyle(document.querySelector(".content")!).opacity) > 0) ecarts.push((window as unknown as { __ecart: () => number | null }).__ecart());
            r();
          }),
        );
      }
      return ecarts;
    });
    expect(ecarts.length).toBeGreaterThan(5);
    expect(ecarts.filter((e) => e === null || e > 4).slice(0, 3)).toEqual([]);
  });
