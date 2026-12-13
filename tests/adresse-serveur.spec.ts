// L'adresse du serveur revérifiée après un changement de réseau (serverCheck.ts) : hors du Wi-Fi, la première
// tentative échoue souvent (le réseau mobile n'est pas encore utilisable) et Maku gardait l'adresse de la maison.
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

test.beforeEach(({}, info) => {
  test.skip(appareil(info) !== "pc", "règle commune à tous les appareils");
});

type Etape = "échec" | "changée" | "inchangée";

/**
 * Une revérification pilotée à la main : `reponses` donne l'issue de chaque demande à Maku, les minuteries sont
 * notées au lieu d'attendre, et `gestes` dit quoi faire (`check`, `lost`, `minuterie` pour laisser passer l'attente,
 * `+35000` pour avancer l'horloge).
 */
async function jouer(page: Page, reponses: Etape[], gestes: string[]) {
  return page.evaluate(
    async ({ reponses, gestes }) => {
      const { serverChecker } = await import(/* @vite-ignore */ "/src/lib/serverCheck.ts" as string);
      const journal: string[] = [];
      const minuteries: { fn: () => void; ms: number; annulee: boolean }[] = [];
      let demandes = 0;
      let changements = 0;
      let suites = 0;
      let heure = 1_000_000;
      const c = serverChecker({
        reconnect: async () => {
          const r = reponses[demandes++] ?? "inchangée";
          if (r === "échec") throw new Error("aucune adresse ne répond https://serveur.exemple:32400/identity");
          return r === "changée";
        },
        changed: () => void changements++,
        after: () => void suites++,
        log: (m: string) => journal.push(m),
        timer: (fn: () => void, ms: number) => minuteries[minuteries.push({ fn, ms, annulee: false }) - 1],
        cancel: (h: { annulee: boolean }) => void (h.annulee = true),
        now: () => heure,
      });
      const repos = () => new Promise((r) => setTimeout(r, 0));
      for (const g of gestes) {
        if (g === "check") void c.check("changement de réseau");
        else if (g === "réseau") void c.check("changement de réseau", true);
        else if (g === "lost") void c.lost("progression non envoyée");
        else if (g === "minuterie") minuteries.filter((m) => !m.annulee).at(-1)!.fn();
        else heure += Number(g);
        await repos();
      }
      return { journal, demandes, changements, suites, attentes: minuteries.map((m) => (m.annulee ? -m.ms : m.ms)) };
    },
    { reponses, gestes },
  );
}

test("une revérification réussie : l'adresse changée fait relire la page, une adresse inchangée non", async ({ page }, info) => {
  await ouvrir(page, info);
  const change = await jouer(page, ["changée"], ["check"]);
  expect(change).toEqual({
    journal: ["Serveur : adresse revérifiée (changement de réseau) : elle a changé"],
    demandes: 1,
    changements: 1,
    suites: 1,
    attentes: [],
  });
  const pareil = await jouer(page, ["inchangée"], ["check"]);
  expect(pareil.journal).toEqual(["Serveur : adresse revérifiée (changement de réseau) : inchangée"]);
  expect([pareil.changements, pareil.suites]).toEqual([0, 1]);
});

test("après un échec, la revérification est refaite à 3 s, 10 s puis 30 s, puis abandonnée", async ({ page }, info) => {
  await ouvrir(page, info);
  const r = await jouer(page, ["échec", "échec", "échec", "échec"], ["check", "minuterie", "minuterie", "minuterie"]);
  expect(r.demandes).toBe(4);
  expect(r.attentes).toEqual([3000, 10000, 30000]);
  // L'adresse du serveur n'est pas écrite au journal.
  const echec = "Serveur : adresse non revérifiée (changement de réseau) : Error: aucune adresse ne répond (adresse) ; ";
  expect(r.journal).toEqual([
    echec + "nouvel essai dans 3 s",
    echec + "nouvel essai dans 10 s",
    echec + "nouvel essai dans 30 s",
    echec + "abandon",
  ]);
  expect([r.changements, r.suites]).toEqual([0, 0]);
});

test("un nouvel essai qui réussit arrête la série, et la suivante repart de 3 s", async ({ page }, info) => {
  await ouvrir(page, info);
  const r = await jouer(page, ["échec", "échec", "changée", "échec"], ["check", "minuterie", "minuterie", "check"]);
  expect(r.attentes).toEqual([3000, 10000, 3000]);
  expect(r.journal[2]).toBe("Serveur : adresse revérifiée (changement de réseau) : elle a changé");
  expect([r.changements, r.suites]).toEqual([1, 1]);
  // De même quand la série suivante vient d'une demande qui échoue.
  const perdue = await jouer(page, ["échec", "inchangée", "échec"], ["check", "minuterie", "35000", "lost"]);
  expect(perdue.attentes).toEqual([3000, 3000]);
});

test("un nouveau signal oublie l'essai en attente et repart de zéro", async ({ page }, info) => {
  await ouvrir(page, info);
  const r = await jouer(page, ["échec", "échec", "échec"], ["check", "minuterie", "check"]);
  // L'attente de 10 s est annulée (notée en négatif), et le nouvel essai repart de 3 s.
  expect(r.attentes).toEqual([3000, -10000, 3000]);
  expect(r.demandes).toBe(3);
});

test("une demande qui échoue relance la revérification, au plus une fois par demi-minute", async ({ page }, info) => {
  await ouvrir(page, info);
  const r = await jouer(page, [], ["lost", "lost", "29999", "lost", "1", "lost"]);
  expect(r.demandes).toBe(2);
  expect(r.journal[0]).toBe("Serveur : adresse revérifiée (progression non envoyée) : inchangée");
  // Rien non plus tant qu'un nouvel essai est déjà prévu : il arrivera de lui-même.
  const prevu = await jouer(page, ["échec"], ["check", "60000", "lost"]);
  expect(prevu.demandes).toBe(1);
  expect(prevu.attentes).toEqual([3000]);
});

test("après un changement de réseau, une adresse inchangée est contrôlée de nouveau à 5 s puis 15 s", async ({ page }, info) => {
  await ouvrir(page, info);
  // Le Wi-Fi répond encore au moment du signal : c'est le deuxième contrôle qui voit la nouvelle adresse.
  const r = await jouer(page, ["inchangée", "changée"], ["réseau", "minuterie"]);
  expect(r.attentes).toEqual([5000]);
  expect(r.journal).toEqual([
    "Serveur : adresse revérifiée (changement de réseau) : inchangée",
    "Serveur : adresse revérifiée (changement de réseau) : elle a changé",
  ]);
  expect(r.changements).toBe(1);
  // Toujours inchangée : deux contrôles, pas davantage.
  const stable = await jouer(page, [], ["réseau", "minuterie", "minuterie"]);
  expect([stable.demandes, stable.attentes]).toEqual([3, [5000, 15000]]);
  // Une adresse changée du premier coup n'est pas contrôlée de nouveau, et un simple retour dans Maku non plus.
  expect((await jouer(page, ["changée"], ["réseau"])).attentes).toEqual([]);
  expect((await jouer(page, [], ["check"])).attentes).toEqual([]);
  // Un échec entre deux contrôles est repris comme les autres, puis les contrôles continuent.
  const coupe = await jouer(page, ["inchangée", "échec", "inchangée"], ["réseau", "minuterie", "minuterie"]);
  expect(coupe.attentes).toEqual([5000, 3000, 15000]);
  // Un retour dans Maku pendant l'attente annule le contrôle prévu.
  expect((await jouer(page, [], ["réseau", "check"])).attentes).toEqual([-5000]);
});

/** Les demandes de revérification faites à Maku par la page, avec leur issue imposée. */
async function noterReconnexions(page: Page, reponses: ("échec" | boolean)[]) {
  await page.evaluate((reponses) => {
    const w = window as unknown as {
      __TAURI_INTERNALS__: { invoke: (c: string, a?: unknown, o?: unknown) => Promise<unknown> };
      reconnexions: number;
    };
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.reconnexions = 0;
    w.__TAURI_INTERNALS__.invoke = (c, a, o) => {
      if (c === "reconnect_server") {
        const r = reponses[w.reconnexions++] ?? false;
        return r === "échec" ? Promise.reject(new Error("aucune adresse ne répond")) : Promise.resolve(r);
      }
      if (c === "report_timeline") return Promise.reject(new Error("le serveur ne répond pas"));
      return invoke(c, a, o);
    };
  }, reponses);
  return () => page.evaluate(() => (window as unknown as { reconnexions: number }).reconnexions);
}

test("le signal de changement de réseau d'Android revérifie l'adresse, et recommence après un échec", async ({ page }, info) => {
  await ouvrir(page, info);
  const reconnexions = await noterReconnexions(page, ["échec", false]);
  await page.evaluate(() => (window as unknown as { __makuNetwork: () => void }).__makuNetwork());
  await expect.poll(reconnexions).toBe(1);
  // Le nouvel essai vient trois secondes plus tard, sans autre signal.
  await expect.poll(reconnexions, { timeout: 6000 }).toBe(2);
  // L'adresse est inchangée : elle est contrôlée de nouveau cinq secondes plus tard.
  await expect.poll(reconnexions, { timeout: 8000 }).toBe(3);
});

test("une progression de lecture non envoyée fait revérifier l'adresse", async ({ page }, info) => {
  // Le lecteur d'Android, simulé par son pont : c'est la page qui envoie la progression.
  await page.addInitScript(() => {
    const known: Record<string, (...a: string[]) => unknown> = { claim: () => true, videoOpen: () => undefined, isTv: () => false, insets: () => "0,0" };
    (window as unknown as { MakuBridge: unknown }).MakuBridge = new Proxy(known, { get: (t, name: string) => t[name] ?? (() => undefined) });
  });
  await ouvrir(page, info, "lecteur&android");
  const reconnexions = await noterReconnexions(page, [false]);
  expect(await reconnexions()).toBe(0);
  // Arrêt de la lecture : la progression part vers le serveur, qui ne répond pas.
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/player.svelte.ts" as string)).stop());
  await expect.poll(reconnexions).toBe(1);
});
