// Images d'un serveur que la page n'arrive pas à charger (certificat refusé par la WebView d'un vieux téléviseur, par
// exemple) : Maku les charge à sa place, affiches et fonds compris (src/lib/imageRescue.ts, `serve_rescued_image`).
import { expect, test, type Page } from "@playwright/test";
import { appareil, ouvrir } from "./outils";

const SERVEUR = "https://serveur-demo.invalid:32400";
const PAR_MAKU = "http://makuimg.localhost/";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

/** La page ne joint pas le serveur ; Maku, si : ses images sont servies (`makuimg`), et notées. */
async function reseau(page: Page) {
  const parMaku: string[] = [];
  await page.route(`${SERVEUR}/**`, (r) => r.abort("connectionrefused"));
  await page.route(`${PAR_MAKU}**`, (r) => {
    parMaku.push(decodeURIComponent(new URL(r.request().url()).pathname.slice(1)));
    return r.fulfill({ status: 200, contentType: "image/png", body: PNG });
  });
  return parMaku;
}

/** Pont Android simulé : les lignes du journal de diagnostic. */
async function journal(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __journal: string[]; MakuBridge: Record<string, unknown> };
    w.__journal = [];
    const rien = () => "";
    w.MakuBridge = {
      claim: () => true,
      diagLog: (_cle: string, ligne: string) => void w.__journal.push(ligne),
      diagText: rien,
      isTv: () => false,
      insets: () => "0,0",
      audioPassthrough: () => "[]",
      setIconTheme: rien,
      mediaStop: rien,
      mediaUpdate: rien,
      setVideoMode: rien,
      leave: rien,
    };
  });
  return () => page.evaluate(() => (window as unknown as { __journal: string[] }).__journal);
}

const images = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("img")].map((i) => ({ src: i.currentSrc || i.src, ok: i.complete && i.naturalWidth > 0 })),
  );
const fonds = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[style*='background-image']")].map((e) => e.style.backgroundImage));

test("images du serveur bloquées pour la page : Maku les charge, affiches et fonds", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc" && appareil(info) !== "tv", "même mécanisme partout");
  const parMaku = await reseau(page);
  const lignes = await journal(page);
  await ouvrir(page, info, "accueil&imagesbloquees");
  // Les affiches passent par Maku et s'affichent ; plus aucune n'est demandée au serveur par la page.
  await expect.poll(async () => (await images(page)).filter((i) => i.src.startsWith(PAR_MAKU) && i.ok).length).toBeGreaterThan(3);
  await expect.poll(async () => (await images(page)).filter((i) => i.src.startsWith(SERVEUR)).length).toBe(0);
  // Les fonds posés en CSS aussi (le carrousel de l'accueil sur ordinateur ; sur la télé, le fond est une image).
  if (appareil(info) === "pc") await expect.poll(async () => (await fonds(page)).some((f) => f.includes(PAR_MAKU))).toBe(true);
  expect((await fonds(page)).filter((f) => f.includes(SERVEUR))).toEqual([]);
  // Une seule question à Maku pour décider, et ce sont bien les images du serveur qu'il sert.
  expect(await page.evaluate(() => (window as unknown as { __serverImages: string[] }).__serverImages.length)).toBe(1);
  expect(parMaku.length).toBeGreaterThan(3);
  expect(parMaku.every((u) => u.startsWith(`${SERVEUR}/photo/`))).toBe(true);
  // Le journal dit le genre d'adresse du serveur (sans l'hôte), et ce qui s'est passé.
  expect(await lignes()).toEqual(
    expect.arrayContaining([
      "Serveur : https · plex.direct, IP publique, port 32400",
      "Images : la page n'arrive pas à charger celles du serveur (https · plex.direct, IP publique, port 32400), Maku les charge à sa place",
    ]),
  );
  expect((await lignes()).join(" ")).not.toContain("serveur-demo");
  // Retenu pour les prochains lancements.
  expect(await page.evaluate(() => localStorage.getItem("maku.imageRescue"))).toBe(JSON.stringify([SERVEUR]));
  // Les réponses suivantes arrivent déjà redirigées : une autre page ne passe plus par un échec.
  await page.evaluate(() => {
    (window as unknown as { __erreurs: number }).__erreurs = 0;
    document.addEventListener("error", () => (window as unknown as { __erreurs: number }).__erreurs++, true);
  });
  await page.evaluate(async () => (await import(/* @vite-ignore */ "/src/lib/nav.svelte.ts" as string)).go({ name: "section", key: "1", title: "Films", kind: "movie" }));
  await expect.poll(async () => (await images(page)).filter((i) => i.src.startsWith(PAR_MAKU) && i.ok).length).toBeGreaterThan(3);
  expect((await images(page)).filter((i) => i.src.startsWith(SERVEUR))).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { __erreurs: number }).__erreurs)).toBe(0);
});

test("une image absente du serveur (404) : elle seule est mise de côté, et n'est pas redemandée", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même mécanisme partout");
  await reseau(page);
  const lignes = await journal(page);
  await page.addInitScript(() => {
    const w = window as unknown as { __demoHooks: unknown; __essais: number };
    w.__essais = 0;
    w.__demoHooks = { server_image: { error: () => (w.__essais++, "HTTP status client error (404 Not Found) for url (…)") } };
  });
  await ouvrir(page, info, "vide");
  const charger = (nom: string) =>
    page.evaluate(async (src) => {
      const img = new Image();
      await new Promise((done) => {
        img.onerror = done;
        img.src = src;
        document.body.append(img);
      });
      await new Promise((r) => setTimeout(r, 50));
      const { imageMissing } = await import(/* @vite-ignore */ "/src/lib/imageRescue.ts" as string);
      return [(window as unknown as { __essais: number }).__essais, imageMissing(src)];
    }, `${SERVEUR}/photo/:/transcode?url=${nom}`);
  expect(await charger("logo-a")).toEqual([1, true]);
  // La même : plus d'essai. Une autre du même serveur : essayée, le serveur n'est pas tenu pour injoignable.
  expect(await charger("logo-a")).toEqual([1, true]);
  expect(await charger("logo-b")).toEqual([2, true]);
  expect((await lignes()).join("\n")).not.toContain("ni la page ni Maku");
  // Au bout de 10 minutes, elle est redemandée : le serveur a pu répondre 404 à tort.
  const absente = (minutes: number) =>
    page.evaluate(
      async ([src, minutes]) => {
        const { imageMissing } = await import(/* @vite-ignore */ "/src/lib/imageRescue.ts" as string);
        const now = Date.now;
        Date.now = () => now() + minutes * 60_000;
        try {
          return imageMissing(src);
        } finally {
          Date.now = now;
        }
      },
      [`${SERVEUR}/photo/:/transcode?url=logo-b`, minutes] as const,
    );
  expect([await absente(9), await absente(11)]).toEqual([true, false]);
});

test("logo absent du serveur : le titre en texte, sans le redemander au passage suivant", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même mécanisme partout");
  await reseau(page);
  const logo = `${SERVEUR}/photo/:/transcode?url=clearLogo`;
  const demandes: string[] = [];
  page.on("request", (r) => r.url() === logo && demandes.push(r.url()));
  await page.addInitScript(() => {
    (window as unknown as { __demoHooks: unknown }).__demoHooks = { server_image: { error: () => "HTTP status client error (404 Not Found) for url (…)" } };
  });
  await ouvrir(page, info, "vide");
  const montrer = () =>
    page.evaluate(async (logo) => {
      const { mount, unmount } = await import(/* @vite-ignore */ "/node_modules/svelte/src/index-client.js" as string);
      const { default: TitleLogo } = await import(/* @vite-ignore */ "/src/components/TitleLogo.svelte" as string);
      const target = document.body.appendChild(document.createElement("div"));
      const c = mount(TitleLogo, { target, props: { logo, title: "Le Phare" } });
      await new Promise((r) => setTimeout(r, 300));
      const texte = target.querySelector(".title-text")?.textContent;
      await unmount(c);
      return texte;
    }, logo);
  expect(await montrer()).toBe("Le Phare");
  const avant = demandes.length;
  expect(avant).toBeGreaterThan(0);
  expect(await montrer()).toBe("Le Phare");
  expect(demandes).toHaveLength(avant);
});

test("images du serveur bloquées, et Maku n'y arrive pas non plus : rien n'est changé", async ({ page }, info) => {
  test.skip(appareil(info) !== "pc", "même mécanisme partout");
  const parMaku = await reseau(page);
  const lignes = await journal(page);
  await page.addInitScript(() => {
    const w = window as unknown as { __demoHooks: unknown; __echecs: number };
    w.__echecs = 0;
    w.__demoHooks = { server_image: { error: () => (w.__echecs++, "dns error: failed to lookup address information") } };
  });
  await ouvrir(page, info, "accueil&imagesbloquees");
  await expect.poll(async () => (await images(page)).filter((i) => i.src.startsWith(SERVEUR)).length).toBeGreaterThan(3);
  // Laisse aux autres images le temps d'échouer : une seule question à Maku, puis plus rien avant 5 minutes.
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { __echecs: number }).__echecs)).toBe(1);
  // Une image de ce serveur qui échoue ensuite (une autre rangée, une autre page) : pas de nouvel essai tout de suite.
  await page.evaluate(async (serveur) => {
    const img = new Image();
    await new Promise((done) => {
      img.onerror = done;
      img.src = `${serveur}/photo/:/transcode?url=%2Flibrary%2Fmetadata%2F999%2Fthumb`;
      document.body.append(img);
    });
  }, SERVEUR);
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => (window as unknown as { __echecs: number }).__echecs)).toBe(1);
  expect((await images(page)).filter((i) => i.src.startsWith(PAR_MAKU))).toEqual([]);
  expect(parMaku).toEqual([]);
  expect(await lignes()).toContain(
    "Images : ni la page ni Maku n'arrivent à charger celles du serveur (https · plex.direct, IP publique, port 32400) : dns error: failed to lookup address information",
  );
  expect(await page.evaluate(() => localStorage.getItem("maku.imageRescue"))).toBeNull();
});
